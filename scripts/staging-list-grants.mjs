import {pathToFileURL} from 'node:url'

const graph = 'https://graph.microsoft.com/v1.0'
const training = 'ertrainers.sharepoint.com,4ad30308-2615-4600-9371-6d17fb94928e,5e717524-fdfa-417f-b995-fdf21d19ef03'
const equipment = 'ertrainers.sharepoint.com,889ef77c-a2dc-45b1-945f-dcae8480c15e,7532b314-f6c4-4a1e-88b7-a41dc8382741'
const reader = '8cffb040-8d53-4592-9d01-d90f52030731'
const targets = new Map([
  ['boats', {site:training, id:'882117c3-3ae4-48d3-8afa-3bb0fabdda93', name:'BoatMaster'}],
  ['rotations', {site:training, id:'bcc91352-c0c2-4a4d-ba48-c9dd215d7c96', name:'Boat Crew Rotation Schedule'}],
  ['completion', {site:training, id:'bfd118a2-28f2-4541-8bee-c91bf949ba7f', name:'Training Completion Tracker'}],
  ['fleet', {site:equipment, id:'8e4e0f68-8bde-4f67-8ca2-e081de76a4ce', name:'ERT Fleet Assignments'}]
])

function applicationIds(permission) {
  return [permission.grantedToV2, permission.grantedTo,
    ...(permission.grantedToIdentitiesV2 ?? []), ...(permission.grantedToIdentities ?? [])]
    .map(identity => identity?.application?.id?.toLowerCase()).filter(Boolean)
}

export async function stagingListGrants(args, token, request = fetch) {
  const [mode, key] = args
  const selected = targets.get(key)
  if (!((!mode && !args.length) || (mode === 'inspect' && args.length === 1) ||
      (mode === 'grant' && args.length === 2 && selected))) {
    throw new Error('Use no arguments for the plan, inspect, or grant <boats|rotations|completion|fleet>.')
  }
  if (!mode) return [...targets].map(([key,target]) => ({key,...target,reader,role:'read'}))
  if (typeof token !== 'string' || !token || /\s/.test(token)) {
    throw new Error('Use an already authorized administrator session to set ERT_GRANT_ADMIN_TOKEN locally.')
  }

  async function call(url, method = 'GET', body) {
    const response = await request(url,{
      method, redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+token, ...(body ? {'Content-Type':'application/json'} : {})},
      ...(body ? {body:JSON.stringify(body)} : {})
    })
    if (response.status !== (method === 'POST' ? 201 : 200)) {
      throw new Error('Microsoft Graph rejected the '+method+' request (HTTP '+response.status+').')
    }
    return response.json()
  }

  async function inspect(target) {
    const endpoint = graph+'/sites/'+target.site+'/lists/'+target.id+'/permissions'
    const response = await call(endpoint)
    if (!Array.isArray(response.value) || response['@odata.nextLink']) {
      throw new Error('The permission listing is incomplete. Review it with the grant administrator before continuing.')
    }
    const grants = response.value.filter(permission => applicationIds(permission).includes(reader))
    const [grant] = grants
    if (grants.length > 1 || (grant && (!grant.id || grant.roles?.length !== 1 ||
        grant.roles[0] !== 'read' || applicationIds(grant).some(id => id !== reader)))) {
      throw new Error('The staging reader has an unexpected grant on '+target.name+'. Review it before continuing.')
    }
    return {endpoint, list:target.name, permissionId:grant?.id ?? null}
  }

  if (mode === 'inspect') {
    const entries = []
    for (const target of targets.values()) {
      const {list, permissionId} = await inspect(target)
      entries.push({list, permissionId})
    }
    return entries
  }

  const {endpoint, list, permissionId} = await inspect(selected)
  if (permissionId) return {list, permissionId, status:'already granted'}
  const created = await call(endpoint,'POST',{roles:['read'],grantedToV2:{application:{id:reader}}})
  try {
    const verified = await inspect(selected)
    if (!created.id || created.id !== verified.permissionId) throw new Error('The new grant did not verify.')
    return {list, permissionId:created.id, status:'created and verified'}
  } catch (cause) {
    throw new Error('A grant may now exist on '+list+'. Inspect before retrying. Returned ID: '+(created.id ?? 'missing')+'.',{cause})
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await stagingListGrants(process.argv.slice(2),process.env.ERT_GRANT_ADMIN_TOKEN),null,2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
