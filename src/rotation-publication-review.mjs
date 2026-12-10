import {crewCode,crewAComplete} from './domain.mjs'

const crews = ['A','B']
const statuses = ['roster_ready','awaiting_crew_a','missing','existing','protected','duplicate','fleet_review','source_review']

export function rotationPublicationReview({vessels,jobs,issues = {}},year,today) {
  const roster = new Set(vessels.map(vessel=>vessel.vesselId))
  const bySlot = new Map()
  let unmatchedYearRows = 0
  let unknownYearRows = 0
  let historyRows = 0
  for (const job of jobs) {
    if (!Number.isInteger(job.year)) {
      unknownYearRows++
      continue
    }
    if (job.year < year) historyRows++
    if (job.year !== year) continue
    const crew = crewCode(job.crew)
    if (!roster.has(job.vesselId) || !crew) {
      unmatchedYearRows++
      continue
    }
    const key = job.vesselId + ':' + crew
    if (!bySlot.has(key)) bySlot.set(key,[])
    bySlot.get(key).push(job)
  }

  const counts = Object.fromEntries(statuses.map(status=>[status,0]))
  const rows = vessels.map(({vesselId,vessel,fleetId}) => {
    const slots = crews.map(crew => {
      const matches = bySlot.get(vesselId + ':' + crew) ?? []
      const job = matches[0]
      const crossYear = [job?.startsOn,job?.endsOn].some(date=>date && !date.startsWith(year+'-'))
      let status = 'existing'
      if (matches.length > 1) status = 'duplicate'
      else if (!fleetId) status = 'fleet_review'
      else if (!job) status = crew === 'A' ? 'roster_ready' :
        crewAComplete({vesselId,fleetId},year,jobs,today) ? 'missing' : 'awaiting_crew_a'
      else if (job.status === 'needs_review' || crossYear) status = 'source_review'
      else if (['completed','in_progress'].includes(job.status)) status = 'protected'
      counts[status]++
      return {crew,status}
    })
    return {vessel,slots}
  })
  const sourceWarnings = Object.fromEntries([
    'invalidSourceIds','missingBoats','missingFleetLinks','ambiguousFleetLinks',
    'orphanTracker','duplicateTracker','invalidWindows','unknownStatus'
  ].filter(key=>Number.isSafeInteger(issues[key]) && issues[key] > 0).map(key=>[key,issues[key]]))
  return {year,vesselCount:vessels.length,historyRows,unmatchedYearRows,unknownYearRows,counts,sourceWarnings,rows}
}
