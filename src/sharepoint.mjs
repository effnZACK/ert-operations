import {entraClientFields} from './entra-client.mjs'
import {Fault} from './domain.mjs'

const base = 'https://graph.microsoft.com/v1.0/'
const guid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const sitePattern = /^[a-z0-9.-]+\.sharepoint\.com,[a-f0-9-]{36},[a-f0-9-]{36}$/i
const listFields = {
  boats: ['Title'],
  schedule: ['Title', 'Crew', 'Year', 'BoatLookupLookupId', 'StartDate', 'EndDate'],
  tracker: ['ScheduleID', 'TrainingStatus', 'CompletionDate'],
  fleetAssignments: ['VesselLocationID', 'Fleet', 'EffectiveFrom']
}

const sourceId = value => /^[1-9][0-9]{0,14}$/.test(String(value ?? '')) ? String(value) : null
function dateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return null
  const day = value.slice(0, 10)
  const parsed = new Date(day)
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === day ? day : null
}
export function reconcileTraining({boats, schedule, tracker, fleetAssignments}, crosswalk, grants, today) {
  const issues = {invalidSourceIds: 0, missingBoats: 0, missingFleetLinks: 0, ambiguousFleetLinks: 0, orphanTracker: 0,
    duplicateTracker: 0, invalidWindows: 0, staleGrants: 0, unknownStatus: 0}
  const boatsById = new Map()
  const scheduleIds = new Set(schedule.map(row => sourceId(row.id)).filter(Boolean))
  for (const row of boats) {
    const id = sourceId(row.id)
    if (!id || !row.fields?.Title || boatsById.has(id)) throw new Fault(502, 'Boat master identifiers need owner review')
    boatsById.set(id, row.fields.Title)
  }
  const trackerBySchedule = new Map()
  const ambiguousTracker = new Set()
  for (const row of tracker) {
    const id = sourceId(row.fields?.ScheduleID)
    if (!id || !scheduleIds.has(id)) { issues.orphanTracker++; continue }
    if (trackerBySchedule.has(id)) ambiguousTracker.add(id)
    else trackerBySchedule.set(id, row.fields)
  }
  issues.duplicateTracker = ambiguousTracker.size
  const byLocation = new Map()
  for (const row of fleetAssignments) {
    const fields = row.fields ?? {}
    const id = sourceId(fields.VesselLocationID)
    const effective = dateOnly(fields.EffectiveFrom)
    if (!id || !effective || typeof fields.Fleet !== 'string' || !fields.Fleet.trim()) {
      issues.invalidSourceIds++
      continue
    }
    if (effective > today) continue
    const prior = byLocation.get(id)
    if (!prior || prior.effective < effective) byLocation.set(id, {effective, fleet: fields.Fleet.trim(), ambiguous: false})
    else if (prior.effective === effective) prior.ambiguous = true
  }
  const seen = new Set()
  const jobs = []
  for (const row of schedule) {
    const id = sourceId(row.id)
    if (!id) { issues.invalidSourceIds++; continue }
    if (seen.has(id)) throw new Fault(502, 'Duplicate rotation identifiers need owner review')
    seen.add(id)
    const fields = row.fields ?? {}
    const vesselId = sourceId(fields.BoatLookupLookupId)
    if (!boatsById.has(vesselId)) { issues.missingBoats++; continue }
    const locationId = Object.hasOwn(crosswalk, vesselId) ? sourceId(crosswalk[vesselId]) : null
    const fleet = byLocation.get(locationId)
    if (!fleet) issues.missingFleetLinks++
    if (fleet?.ambiguous) issues.ambiguousFleetLinks++
    const fleetId = fleet && !fleet.ambiguous ? fleet.fleet : null
    const record = trackerBySchedule.get(id)
    const originalStatus = record?.TrainingStatus
    const status = originalStatus === 'Completed' ? 'completed' :
      originalStatus === 'In Progress' ? 'in_progress' : originalStatus ? 'needs_review' : 'available'
    if (status === 'needs_review') issues.unknownStatus++
    const startsOn = dateOnly(fields.StartDate)
    const endsOn = dateOnly(fields.EndDate)
    const invalidWindow = Boolean(fields.StartDate && !startsOn || fields.EndDate && !endsOn ||
      (startsOn === null) !== (endsOn === null) || startsOn && startsOn > endsOn)
    if (invalidWindow) issues.invalidWindows++
    const grant = Object.hasOwn(grants, id) ? grants[id] : undefined
    const validGrant = grant && fleetId && grant.fleetId === fleetId && grant.vesselId === vesselId &&
      (!grant.through || dateOnly(grant.through) === grant.through && grant.through >= today) &&
      !ambiguousTracker.has(id) && !invalidWindow && status !== 'needs_review'
    if (grant && !validGrant) issues.staleGrants++
    jobs.push({
      id, vessel: boatsById.get(vesselId), vesselId, fleetId, crew: fields.Crew ?? '',
      startsOn, endsOn, year: Number(fields.Year) || null, completedOn: dateOnly(record?.CompletionDate),
      status: ambiguousTracker.has(id) || invalidWindow ? 'needs_review' :
        status === 'available' && validGrant ? 'assigned' : status,
      released: false, claimable: false, instructorId: validGrant ? grant.actorId : null, version: null
    })
  }
  for (const id of Object.keys(grants)) if (!seen.has(id)) issues.staleGrants++
  const vessels = [...boatsById].map(([vesselId,vessel]) => {
    const location = Object.hasOwn(crosswalk,vesselId) ? sourceId(crosswalk[vesselId]) : null
    const fleet = byLocation.get(location)
    return {vesselId,vessel,fleetId:fleet && !fleet.ambiguous ? fleet.fleet : null}
  })
  return {jobs, issues, vessels}
}

export function createSharePointReader(config, getToken, request = fetch) {
  if (!sitePattern.test(config.site ?? '') || !sitePattern.test(config.equipmentSite ?? '') ||
      Object.keys(listFields).some(name => !guid.test(config[name] ?? ''))) {
    throw new Error('Set explicit training and equipment sites and four SharePoint list bindings')
  }
  const controlList = config.deniedList
  const controlItem = sourceId(config.deniedItem)
  if (controlList && (!guid.test(controlList) || !controlItem ||
      Object.keys(listFields).some(binding => config[binding].toLowerCase() === controlList.toLowerCase()))) {
    throw new Error('Configure a known denied item outside the approved SharePoint bindings')
  }
  const crosswalk = config.vesselLocations ?? {}
  const grants = config.rotationAssignments ?? {}
  if (typeof crosswalk !== 'object' || Array.isArray(crosswalk) ||
      typeof grants !== 'object' || Array.isArray(grants) ||
      new Set(Object.values(crosswalk).map(String)).size !== Object.keys(crosswalk).length ||
      Object.entries(crosswalk).some(([boat, location]) => !sourceId(boat) || !sourceId(location)) ||
      Object.entries(grants).some(([id, grant]) => !sourceId(id) ||
        !grant || !sourceId(grant.vesselId) || typeof grant.vesselId !== 'string' ||
        typeof grant.actorId !== 'string' || !grant.actorId ||
        typeof grant.fleetId !== 'string' || !grant.fleetId)) {
    throw new Error('Invalid approved vessel crosswalk or rotation grant')
  }
  async function list(binding, token) {
    const site = binding === 'fleetAssignments' ? config.equipmentSite : config.site
    const stem = 'sites/' + site + '/lists/' + config[binding] + '/items'
    let next = new URL(stem, base)
    const approvedPath = decodeURIComponent(next.pathname)
    next.searchParams.set('$expand', 'fields($select=' + listFields[binding].join(',') + ')')
    next.searchParams.set('$top', '100')
    const rows = []
    const visited = new Set()
    while (next) {
      if (next.origin !== 'https://graph.microsoft.com' || decodeURIComponent(next.pathname) !== approvedPath ||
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
  return async function snapshot(today) {
    const token = await getToken()
    let controlStatus
    if (controlList) {
      const control = new URL('sites/' + config.site + '/lists/' + controlList + '/items/' + controlItem,base)
      control.searchParams.set('$select','id')
      const response = await request(control,{
        headers:{Authorization:'Bearer ' + token},redirect:'error',signal:AbortSignal.timeout(8000)
      })
      await response.body?.cancel()
      controlStatus = response.status
      if (![403,404].includes(controlStatus)) {
        throw new Fault(502,'SharePoint could not verify the reader access boundary (Graph HTTP ' + controlStatus + ')')
      }
    }
    const pairs = await Promise.all(Object.keys(listFields).map(async name => [name, await list(name, token)]))
    const result = reconcileTraining(Object.fromEntries(pairs), crosswalk, grants, today)
    if (controlStatus) Object.assign(result.issues,{outsideListDenied:true,outsideListStatus:controlStatus})
    return result
  }
}

export function workloadToken(tenant, clientId, credential, request = fetch) {
  if (!guid.test(tenant ?? '') || !guid.test(clientId ?? '') || !credential) throw new Error('SharePoint workload credentials are incomplete')
  const tokenUrl = 'https://login.microsoftonline.com/' + tenant + '/oauth2/v2.0/token'
  const clientFields = entraClientFields(clientId,tokenUrl,credential)
  let cached
  return async () => {
    if (cached?.expires > Date.now()) return cached.token
    const response = await request(tokenUrl, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        ...clientFields(), grant_type: 'client_credentials',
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
