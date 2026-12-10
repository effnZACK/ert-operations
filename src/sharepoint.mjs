import {Fault} from './domain.mjs'

const base = 'https://graph.microsoft.com/v1.0/'
const guid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const bindings = {
  boats: ['Title'],
  schedule: ['Title', 'Crew', 'Year', 'BoatLookupLookupId', 'StartDate', 'EndDate'],
  tracker: ['ScheduleID', 'TrainingStatus', 'CompletionDate']
}

export function createSharePointReader(config, getToken, request = fetch) {
  if (!/^[a-z0-9.-]+\.sharepoint\.com,[a-f0-9-]{36},[a-f0-9-]{36}$/i.test(config.site) ||
      Object.keys(bindings).some(name => !guid.test(config[name] ?? ''))) {
    throw new Error('Set an explicit SharePoint site and three training list bindings')
  }
  async function list(binding, token) {
    const stem = 'sites/' + config.site + '/lists/' + config[binding] + '/items'
    let next = new URL(stem, base)
    const approvedPath = next.pathname
    next.searchParams.set('$expand', 'fields($select=' + bindings[binding].join(',') + ')')
    next.searchParams.set('$top', '100')
    const rows = []
    const visited = new Set()
    while (next) {
      if (next.origin !== 'https://graph.microsoft.com' || next.pathname !== approvedPath ||
          next.username || next.password || next.hash || visited.has(next.href) || visited.size >= 100) {
        throw new Fault(502, 'SharePoint returned unsupported pagination')
      }
      visited.add(next.href)
      const result = await request(next, {
        headers: {Authorization: 'Bearer ' + token}, redirect: 'error', signal: AbortSignal.timeout(8000)
      })
      if (result.status === 429 || result.status === 503) throw new Fault(503, 'SharePoint is busy. Retry shortly.')
      if (!result.ok) throw new Fault(502, 'SharePoint read failed')
      const data = await result.json()
      if (!Array.isArray(data.value)) throw new Fault(502, 'SharePoint returned an unsupported response')
      rows.push(...data.value)
      next = data['@odata.nextLink'] ? new URL(data['@odata.nextLink'], base) : null
    }
    return rows
  }
  return async function jobs() {
    const token = await getToken()
    const [boats, schedule, tracker] = await Promise.all(Object.keys(bindings).map(binding => list(binding, token)))
    const boatById = new Map(boats.map(row => [String(row.id), row.fields?.Title]))
    const trackerById = new Map()
    for (const row of tracker) {
      const key = String(row.fields?.ScheduleID)
      if (trackerById.has(key)) throw new Fault(502, 'Duplicate schedule status records need owner review')
      trackerById.set(key, row.fields)
    }
    return schedule.flatMap(row => {
      const fields = row.fields ?? {}
      const vesselId = String(fields.BoatLookupLookupId ?? '')
      if (!boatById.has(vesselId) || !boatById.get(vesselId)) return []
      const status = trackerById.get(String(row.id))?.TrainingStatus
      return [{
        id: String(row.id), vessel: boatById.get(vesselId), vesselId,
        fleetId: config.fleets?.[vesselId] ?? null, crew: fields.Crew ?? '',
        startsOn: fields.StartDate?.slice(0, 10) ?? null,
        endsOn: fields.EndDate?.slice(0, 10) ?? null,
        status: status === 'Completed' ? 'completed' : status === 'In Progress' ? 'in_progress' : status ? 'needs_review' : 'available',
        released: false, claimable: false, instructorId: null, version: null
      }]
    })
  }
}

export function workloadToken(tenant, clientId, secret, request = fetch) {
  if (!guid.test(tenant ?? '') || !guid.test(clientId ?? '') || !secret) throw new Error('SharePoint workload credentials are incomplete')
  let cached
  return async () => {
    if (cached?.expires > Date.now()) return cached.token
    const response = await request('https://login.microsoftonline.com/' + tenant + '/oauth2/v2.0/token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        client_id: clientId, client_secret: secret, grant_type: 'client_credentials',
        scope: 'https://graph.microsoft.com/.default'
      })
    })
    if (!response.ok) throw new Fault(502, 'SharePoint identity could not authenticate')
    const result = await response.json()
    if (!result.access_token || !Number.isFinite(Number(result.expires_in))) throw new Fault(502, 'SharePoint identity response was incomplete')
    cached = {token: result.access_token, expires: Date.now() + Math.max(0, Number(result.expires_in) - 60) * 1000}
    return cached.token
  }
}
