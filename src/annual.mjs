import {Fault,visible,crewCode,crewAComplete,applicableCrews,applicableJob} from './domain.mjs'

export {crewCode}

const cohorts = new Set(['A', 'B'])
const activeStatuses = new Set(['confirmed', 'revised'])

function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date)
}

function sameYear(date, year) {
  return validDate(date) && date.startsWith(String(year) + '-')
}

function requiredText(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new Fault(422, label + ' is required')
  }
  return value.trim()
}

export function cycleFlags(cycle, today) {
  if (cycle.status === 'completed') return []
  const flags = []
  if (!activeStatuses.has(cycle.status)) flags.push('unconfirmed')
  if (cycle.proposed) flags.push('revision_pending')
  if (cycle.cohort === 'B' && (!cycle.startsOn || !cycle.endsOn)) flags.push('missing_dates')
  if (cycle.year < Number(today.slice(0, 4)) || (cycle.endsOn && cycle.endsOn < today)) flags.push('outdated')
  return flags
}

export function annualJob(vessel,year,cohort) {
  return {...vessel,id:'annual-' + vessel.vesselId + '-' + year + '-' + cohort,year,crew:cohort + ' Crew',
    status:'available',annualCycle:true,instructorId:null,startsOn:null,endsOn:null,released:false,
    claimable:cohort === 'A',version:0,attendance:[],equipment:[],documents:[]}
}

export function seasonJobs(vessels,jobs,year,synthetic) {
  const registered = new Set(jobs.filter(job=>job.year === year && crewCode(job.crew) === 'A').map(job=>job.vesselId))
  return [...jobs,...vessels.filter(v=>v.fleetId && !registered.has(v.vesselId)).map(v=>
    ({...annualJob(v,year,'A'),claimable:synthetic,rosterOnly:true}))]
}

export function seasonSchedule(vessels, jobs, actor, year, today, synthetic, cycles = []) {
  const owner = actor.role === 'owner'
  const instructor = actor.role === 'instructor'
  const rows = seasonJobs(vessels,jobs,year,synthetic).filter(job => job.year === year && crewCode(job.crew))
  return vessels.flatMap(vessel => {
    if (!owner && (!instructor || !actor.scopes.some(scope =>
      scope.vesselId === vessel.vesselId && scope.fleetId === vessel.fleetId))) return []
    const crewBReady = crewAComplete(vessel,year,jobs,today)
    return applicableCrews(vessel.fleetId).flatMap(cohort => {
      const locked = cohort === 'B' && !crewBReady
      if (locked && !owner) return []
      const matches = rows.filter(job => job.vesselId === vessel.vesselId && crewCode(job.crew) === cohort)
      const job = matches.length === 1 ? matches[0] : null
      const availableUndated = job && cohort === 'A' && job.startsOn === null && job.endsOn === null
      const dated = job && sameYear(job.startsOn,year) && sameYear(job.endsOn,year) && job.startsOn <= job.endsOn
      const inWindow = job && job.status !== 'needs_review' && (availableUndated ||
        (dated && job.startsOn <= today && today <= job.endsOn))
      const allowed = job && (owner || visible(actor,job,today,jobs))
      const canSuggest = synthetic && instructor && cohort === 'B' &&
        assignedForSuggestion(actor,vessel,year,jobs) && matches.length <= 1 &&
        !matches.some(match => ['completed','in_progress','needs_review'].includes(match.status))
      const rosterAvailable = instructor && cohort === 'A' && job && !job.instructorId &&
        (job.claimable || job.rosterOnly) && job.fleetId === vessel.fleetId
      if (!owner && !allowed && !canSuggest && !rosterAvailable) return []
      const availability = locked ? 'locked' : !allowed && !rosterAvailable ? 'unavailable' :
        job.status === 'in_progress' && job.markedPending ? 'pending' :
        ['in_progress','completed'].includes(job.status) ? job.status : inWindow ? 'available' : 'unavailable'
      const cycle = cycles.find(row=>row.vesselId === vessel.vesselId && row.cohort === cohort)
      const canViewDates = allowed || canSuggest || rosterAvailable
      const canRecordDates = synthetic && instructor && cohort === 'A' && allowed &&
        job.instructorId === actor.id && ['assigned','in_progress'].includes(job.status)
      const startsOn = canViewDates ? job?.startsOn ?? null : null
      const endsOn = canViewDates ? job?.endsOn ?? null : null
      const nextWeek = new Date(Date.parse(today)+7*86400000).toISOString().slice(0,10)
      const comingSoon = Boolean(!locked && dated && startsOn > today && startsOn <= nextWeek &&
        ['assigned','available'].includes(job.status) && (allowed || rosterAvailable))
      const windowStatus = comingSoon ? 'future' : locked ? 'locked' : availableUndated && inWindow ? 'available' :
        !dated || job.status === 'needs_review' || today < startsOn || today > endsOn ? 'unavailable' : 'available'
      return [{...vessel,cohort,startsOn,endsOn,windowStatus,jobId:allowed ? job.id : null,availability,locked,comingSoon,
        proposalPending:Boolean(!locked && synthetic && owner && cycle?.suggestion),
        trainingStatus:allowed ? (job.markedPending ? 'pending' : job.status) : null,
        canSuggest,canRecordDates,cycleVersion:canRecordDates ? cycle?.version ?? 0 : undefined,canClaim:Boolean(allowed && job.claimable && !job.instructorId && inWindow && !locked && year === Number(today.slice(0,4)))}]
    })
  })
}

function assignedForSuggestion(actor, vessel, year, jobs) {
  return actor.role === 'instructor' && actor.scopes.some(scope =>
    scope.vesselId === vessel.vesselId && scope.fleetId === vessel.fleetId) &&
    jobs.some(job => job.year === year && job.vesselId === vessel.vesselId && job.fleetId === vessel.fleetId &&
      crewCode(job.crew) && job.annualCycle && job.instructorId === actor.id)
}

export function trainingProgress(vessels,jobs,year,today = year + '-12-31') {
  const progress = {year,vessels:0,completedVessels:0,requiredCrews:0,completedCrews:0}
  for (const vessel of vessels.filter(row=>row.fleetId)) {
    const crews = applicableCrews(vessel.fleetId)
    const completed = crews.filter(crew=>{
      const records = jobs.filter(row=>row.vesselId === vessel.vesselId && row.fleetId === vessel.fleetId &&
        row.year === year && crewCode(row.crew) === crew)
      return records.length === 1 && records[0].status === 'completed' &&
        sameYear(records[0].completedOn,year) && records[0].completedOn <= today
    }).length
    progress.vessels++
    progress.requiredCrews += crews.length
    progress.completedCrews += completed
    if (completed === crews.length) progress.completedVessels++
  }
  return progress
}

export function rotationFollowUps(vessels, jobs, cycles, today, year = Number(today.slice(0,4))) {
  const roster = new Map()
  for (const job of jobs) {
    const crew = crewCode(job.crew)
    if (job.year !== year || !crew) continue
    const key = job.vesselId + ':' + crew
    roster.set(key, [...(roster.get(key) ?? []), job])
  }
  const reviewed = new Map(cycles.filter(cycle => cycle.year === year)
    .map(cycle => [cycle.vesselId + ':' + cycle.cohort, cycle]))
  return vessels.flatMap(vessel => applicableCrews(vessel.fleetId).flatMap(cohort => {
    const key = vessel.vesselId + ':' + cohort
    const cycle = reviewed.get(key)
    const matches = roster.get(key) ?? []
    if (cycle?.status === 'completed' || (matches.length === 1 && matches[0].status === 'completed')) return []
    if (cohort === 'B' && !crewAComplete(vessel,year,jobs,today)) return []
    if (cohort === 'A' && matches.length <= 1 && !cycle?.proposed && !cycle?.request &&
        (!matches.length || (!matches[0].startsOn && !matches[0].endsOn && matches[0].status !== 'needs_review'))) return []
    const [job] = matches
    let reason
    if (matches.length > 1 || job?.status === 'needs_review') reason = 'source_review'
    else if (cycle?.proposed || cycle?.suggestion) reason = 'revision_pending'
    else if ((cycle?.endsOn ?? job?.endsOn) && (cycle?.endsOn ?? job?.endsOn) < today) reason = 'outdated'
    else if (!cycle && !job) reason = 'missing_cycle'
    else if (!cycle || !activeStatuses.has(cycle.status)) reason = 'unconfirmed'
    if (!reason) return []
    return [{vesselId:vessel.vesselId,vessel:vessel.vessel,cohort,reason,
      requestStatus:cycle?.request?.status ?? null}]
  })).sort((a,b) => a.vessel.localeCompare(b.vessel,'en-US') || a.cohort.localeCompare(b.cohort,'en-US'))
}

export function rotationRequest(vessel, year, cohort, contact) {
  return {
    subject: vessel + ' | ' + year + ' Crew ' + cohort + ' rotation dates',
    text: 'Hi ' + contact + ',\n\nCould you send the current ' + year + ' Crew ' + cohort +
      ' rotation dates for ' + vessel + '? Please include the start and end dates, identify any dates that are still tentative, ' +
      'and let us know if the rotation changes before training.\n\nThank you,\nEmergency Response Trainers'
  }
}

export function yearProjection(jobs, today) {
  const currentYear = Number(today.slice(0, 4))
  return jobs.map(job => {
    const upcoming = job.year > currentYear && job.status !== 'completed'
    const historical = !upcoming && (job.year !== currentYear || job.status === 'completed')
    const hasWindow = job.year && sameYear(job.startsOn, job.year) && sameYear(job.endsOn, job.year)
    const flags = job.status === 'completed' ? [] : [
      ...(upcoming ? ['future_rotation'] : job.year !== currentYear ? ['outdated'] : []),
      ...((!hasWindow && (crewCode(job.crew) !== 'A' || job.startsOn || job.endsOn)) ||
        (hasWindow && !job.annualCycle && job.sourceConfirmationUnknown) ? ['unconfirmed'] : []),
      ...(hasWindow && job.endsOn < today && job.year === currentYear ? ['outdated'] : [])
    ]
    return {...job, historical, upcoming, flags, ...(historical || upcoming ? {claimable:false} : {})}
  })
}

export function annualStore(db, transact, hash, jobs, findActor, upsertJob) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS annual_cycles (
      vessel TEXT NOT NULL, year INTEGER NOT NULL, cohort TEXT NOT NULL, record TEXT NOT NULL,
      PRIMARY KEY(vessel, year, cohort)
    );
    CREATE TABLE IF NOT EXISTS annual_events (
      vessel TEXT NOT NULL, year INTEGER NOT NULL, cohort TEXT NOT NULL, revision INTEGER NOT NULL,
      actor TEXT NOT NULL, kind TEXT NOT NULL, recorded_on TEXT NOT NULL, record TEXT NOT NULL,
      PRIMARY KEY(vessel, year, cohort, revision)
    );
    CREATE TABLE IF NOT EXISTS annual_notices (
      id TEXT PRIMARY KEY, recipient TEXT NOT NULL, record TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS annual_receipts (
      actor TEXT NOT NULL, operation TEXT NOT NULL, fingerprint TEXT NOT NULL, record TEXT NOT NULL,
      PRIMARY KEY(actor, operation)
    );
    CREATE TABLE IF NOT EXISTS completion_history (
      job TEXT NOT NULL, version INTEGER NOT NULL, year INTEGER NOT NULL, record TEXT NOT NULL,
      PRIMARY KEY(job, version)
    );
  `)
  const findCycle = db.prepare('SELECT record FROM annual_cycles WHERE vessel = ? AND year = ? AND cohort = ?')
  const findReceipt = db.prepare('SELECT * FROM annual_receipts WHERE actor = ? AND operation = ?')
  const parse = row => row ? JSON.parse(row.record) : null
  const list = year => db.prepare('SELECT record FROM annual_cycles WHERE year = ? ORDER BY vessel, cohort').all(year).map(parse)
  const completionRows = year => db.prepare('SELECT record FROM completion_history WHERE year = ? ORDER BY job, version').all(year).map(parse)
  const eventRows = year => db.prepare('SELECT * FROM annual_events WHERE year = ? ORDER BY vessel, cohort, revision').all(year).map(row =>
    ({...row, record:parse(row)}))
  const vesselRows = () => [...new Map(jobs().map(job => [job.vesselId, {
    vesselId:job.vesselId, vessel:job.vessel, fleetId:job.fleetId
  }])).values()]

  return {
    view(year, today, planningYear = Number(today.slice(0,4))) {
      const cycles = list(year).filter(row=>applicableCrews(row.fleetId).includes(row.cohort))
      const aByVessel = new Map(cycles.filter(row => row.cohort === 'A').map(row => [row.vesselId, row]))
      const allJobs = jobs()
      const vessels = vesselRows().map(vessel => ({...vessel, applicableCrews:applicableCrews(vessel.fleetId),crewBLocked:!crewAComplete(vessel,year,allJobs,today), instructors:findActor().filter(actor =>
        actor.role === 'instructor' && actor.scopes.some(scope =>
          scope.fleetId === vessel.fleetId && scope.vesselId === vessel.vesselId
        )).map(({id,name}) => ({id,name}))}))
      const training = jobs().filter(job => job.year === year && job.status === 'completed' && applicableJob(job))
        .map(({id,vesselId,crew,completedOn}) => ({id,vesselId,crew,completedOn}))
      const activeYear = planningYear
      return {year, activeYear, writable:true, vessels, training, progress:trainingProgress(vessels,allJobs,year,today),
        followUps:year === activeYear ? rotationFollowUps(vessels,jobs(),cycles,today,year) : [], cycles:cycles.map(row => {
        const a = row.cohort === 'B' ? aByVessel.get(row.vesselId) : null
        return {...row, locked:row.cohort === 'B' && !crewAComplete(row,year,allJobs,today),flags:cycleFlags(row,today),
          crewAContext: a ? {status:a.status, startsOn:a.startsOn, endsOn:a.endsOn, completedOn:a.completedOn,
            flags:cycleFlags(a,today)} : null}
      })}
    },
    archive(year) {
      const cycles = list(year).map(row=>applicableCrews(row.fleetId).includes(row.cohort) ? row : {...row,reviewRequired:true})
      const events = eventRows(year).map(row=>applicableCrews(row.record.fleetId).includes(row.cohort) ? row : {...row,reviewRequired:true})
      const completions = completionRows(year).map(row=>applicableJob(row) ? row : {...row,reviewRequired:true})
      return {year,cycles,events,completions,progress:trainingProgress(vesselRows(),jobs(),year)}
    },
    notices(actor,today) {
      return db.prepare('SELECT record FROM annual_notices WHERE recipient = ? ORDER BY rowid DESC LIMIT 100').all(actor.id).map(parse)
        .filter(notice => actor.scopes.some(scope => scope.vesselId === notice.vesselId && scope.fleetId === notice.fleetId) &&
          (notice.cohort !== 'B' || applicableCrews(notice.fleetId).includes('B') && crewAComplete(notice,notice.year,jobs(),today)))
    },
    hasCompletion(jobId) {
      return Boolean(db.prepare('SELECT 1 FROM completion_history WHERE job = ? LIMIT 1').get(jobId))
    },
    recordCompletion(job, actorId, today) {
      const year = job.year ?? Number(today.slice(0,4))
      const stamp = {
        jobId:job.id, version:job.version, year, vesselId:job.vesselId, vessel:job.vessel, fleetId:job.fleetId,
        crew:job.crew, completedOn:job.completedOn, instructorId:actorId, attendance:job.attendance,
        startsOn:job.startsOn, endsOn:job.endsOn, trainingNotes:job.trainingNotes ?? ''
      }
      db.prepare('INSERT OR IGNORE INTO completion_history VALUES (?, ?, ?, ?)').run(job.id,job.version,year,JSON.stringify(stamp))
    },
    suggestion(actor, vesselId, year, today) {
      const vessel = vesselRows().find(row => row.vesselId === vesselId)
      const row = parse(findCycle.get(vesselId,year,'B'))
      if (!vessel || !applicableCrews(vessel.fleetId).includes('B') || !assignedForSuggestion(actor,vessel,year,jobs()) || !crewAComplete(vessel,year,jobs(),today)) {
        throw new Fault(404,'Crew B suggestion unavailable')
      }
      const suggestion = row?.suggestion
      const a = parse(findCycle.get(vesselId,year,'A'))
      const crewA = a && (activeStatuses.has(a.status) || a.status === 'completed')
        ? {startsOn:a.startsOn,endsOn:a.endsOn} : null
      return {version:row?.version ?? 0,crewA,suggestion:suggestion?.instructorId === actor.id ? suggestion : null}
    },
    command(actor, input, today, planningYear = Number(today.slice(0,4))) {
      const {vesselId, year, cohort, action, version, operationId, data} = input
      const proposing = action === 'suggest_crew_b' && actor.role === 'instructor' && cohort === 'B'
      const recordingA = action === 'record_crew_a_dates' && actor.role === 'instructor' && cohort === 'A'
      if (!proposing && !recordingA && actor.role !== 'owner') throw new Fault(403, 'Owner access required')
      if (action === 'suggest_crew_b' && !proposing) throw new Fault(403,'Instructor access required')
      if (!Number.isInteger(year) || !cohorts.has(cohort)) throw new Fault(422, 'Choose a valid training year and cycle')
      const fingerprint = hash({vesselId,year,cohort,action,version,data})
      return transact(() => {
        const vessel = vesselRows().find(row => row.vesselId === vesselId)
        if (!vessel || !applicableCrews(vessel.fleetId).includes(cohort) || (proposing && (!assignedForSuggestion(actor,vessel,year,jobs()) || !crewAComplete(vessel,year,jobs(),today)))) {
          throw new Fault(404,'Vessel unavailable')
        }
        if (recordingA) {
          const matches = jobs().filter(job=>job.vesselId === vesselId && job.year === year && crewCode(job.crew) === 'A')
          if (matches.length !== 1 || !visible(actor,matches[0],today,jobs()) || matches[0].instructorId !== actor.id) {
            throw new Fault(404,'Vessel unavailable')
          }
        }
        const receipt = findReceipt.get(actor.id,operationId)
        if (receipt) {
          if (receipt.fingerprint !== fingerprint) throw new Fault(409, 'Operation ID already used')
          return {...parse(receipt),replayed:true}
        }
        if (year !== planningYear) throw new Fault(409, 'Only the planning year can be scheduled')
        const prior = parse(findCycle.get(vesselId,year,cohort))
        if ((prior?.version ?? 0) !== version) throw new Fault(409, 'Schedule changed. Review the latest revision.')
        if (prior?.status === 'completed') throw new Fault(409, 'Completed cycle is historical')
        const row = prior ?? {...vessel, year, cohort, status:'tentative', startsOn:null, endsOn:null,
          instructorId:null, confirmation:null, request:null, completedOn:null, version:0, proposed:null}
        if (!row.instructorId) {
          const existing = jobs().find(job => job.year === year && job.vesselId === vesselId && crewCode(job.crew) === cohort)
          const assigned = existing?.instructorId && findActor(existing.instructorId)
          if (assigned?.role === 'instructor' && assigned.scopes.some(scope =>
            scope.fleetId === vessel.fleetId && scope.vesselId === vesselId)) row.instructorId = assigned.id
        }
        const before = {...row}
        const matchingJobs = () => jobs().filter(job => job.year === year && job.vesselId === vesselId &&
          crewCode(job.crew) === cohort)
        const validateDates = (dates,allowElapsed = false) => {
          if (!sameYear(dates.startsOn,year) || !sameYear(dates.endsOn,year) ||
              dates.startsOn > dates.endsOn || (!allowElapsed && dates.endsOn < today)) {
            throw new Fault(422, 'Enter an ordered window in the planning year that has not ended')
          }
        }
        if (proposing) {
          validateDates(data)
          if (matchingJobs().some(job => ['completed','in_progress'].includes(job.status))) {
            throw new Fault(409,'Crew B training has already started')
          }
          if (row.suggestion && row.suggestion.instructorId !== actor.id) {
            throw new Fault(409,'Another suggestion is awaiting owner review')
          }
          row.suggestion = {startsOn:data.startsOn,endsOn:data.endsOn,instructorId:actor.id,
            instructor:actor.name ?? 'Instructor',submittedOn:today}
        } else if (action === 'decline_suggestion') {
          if (!row.suggestion) throw new Fault(409,'There is no suggestion awaiting review')
          row.rejectedProposal = row.suggestion
          row.suggestion = null
        } else if (action === 'request_dates') {
          const contactKind = data.contactKind
          if (!['vessel','fleet'].includes(contactKind)) throw new Fault(422, 'Choose vessel or fleet contact')
          const contact = requiredText(data.contact,'Contact name',100)
          row.request = {contactKind, contact, recordedOn:today, status:'prepared',
            ...rotationRequest(vessel.vessel,year,cohort,contact)}
        } else if (action === 'log_request_sent') {
          if (row.request?.status !== 'prepared') throw new Fault(422,'Prepare a rotation request before recording delivery')
          row.request = {...row.request,status:'awaiting_reply',sentOn:today}
        } else if (['record_dates','confirm_dates','approve_suggestion','record_crew_a_dates'].includes(action)) {
          const approving = action === 'approve_suggestion'
          if (approving && !crewAComplete(vessel,year,jobs(),today)) throw new Fault(409,'Complete Crew A before approving Crew B')
          if (recordingA && !['assigned','in_progress'].includes(matchingJobs()[0]?.status)) throw new Fault(409,'This training record is protected')
          if (approving && !row.suggestion) throw new Fault(409,'There is no suggestion awaiting review')
          if (approving && matchingJobs().some(job => ['completed','in_progress'].includes(job.status))) {
            throw new Fault(409,'Crew B training has already started')
          }
          const dates = approving && !data.startsOn && !data.endsOn ? row.suggestion : data
          validateDates(dates,recordingA && matchingJobs()[0]?.status === 'in_progress')
          if (action !== 'record_dates') {
            row.startsOn = dates.startsOn
            row.endsOn = dates.endsOn
            row.proposed = null
            if (approving) row.suggestion = null
            const source = approving ? 'Instructor suggestion approved by owner' :
              requiredText(recordingA ? 'Assigned instructor' : data.source || 'Owner', 'Confirmation source',120)
            row.confirmation = {source, confirmedOn:today, ...(approving ? {originalProposal:before.suggestion} : {})}
            row.status = activeStatuses.has(before.status) || before.priorApproval ? 'revised' : 'confirmed'
            row.priorApproval = true
            if (row.request) row.request = {...row.request,status:'reply_recorded'}
          } else {
            if (activeStatuses.has(row.status)) row.proposed = {startsOn:data.startsOn,endsOn:data.endsOn}
            else {
              row.startsOn = data.startsOn
              row.endsOn = data.endsOn
              row.status = 'tentative'
              row.confirmation = null
            }
            if (row.request) row.request = {...row.request,status:'reply_recorded'}
          }
        } else if (action === 'assign') {
          const assigned = findActor(requiredText(data.instructorId,'Instructor',100))
          if (assigned?.role !== 'instructor' || !assigned.scopes.some(scope =>
            scope.fleetId === vessel.fleetId && scope.vesselId === vesselId)) {
            throw new Fault(422,'Instructor is outside this vessel scope')
          }
          row.instructorId = assigned.id
        } else if (action === 'complete_cycle') {
          const job = completionRows(year).findLast(entry => entry.jobId === data.jobId &&
            entry.vesselId === vesselId && crewCode(entry.crew) === cohort)
          const currentJob = jobs().find(entry => entry.id === data.jobId)
          if (!job || currentJob?.status !== 'completed' || currentJob.version !== job.version || (cohort === 'B' && !activeStatuses.has(row.status))) {
            throw new Fault(422, 'Select completed training for this vessel, year and cycle')
          }
          row.status = 'completed'
          row.completedOn = job.completedOn
          row.completion = {jobId:job.jobId, version:job.version}
        } else throw new Fault(422,'Unknown scheduling action')
        if (['confirm_dates','approve_suggestion','record_crew_a_dates','assign'].includes(action) &&
            (activeStatuses.has(row.status) || (cohort === 'A' && action === 'assign'))) {
          const matching = matchingJobs()
          if (matching.length > 1) throw new Fault(409,'Multiple jobs match this annual cycle')
          const existingJob = matching[0]
          if (existingJob?.status === 'completed') throw new Fault(409,'Completed training has a protected history')
          if (existingJob?.status === 'in_progress' && action === 'assign' && existingJob.instructorId !== row.instructorId) {
            throw new Fault(409, 'An in-progress job cannot be reassigned here')
          }
          const job = existingJob ?? annualJob(vessel,year,cohort)
          upsertJob({...job, annualCycle:true, instructorId:row.instructorId, startsOn:row.startsOn, endsOn:row.endsOn,
            status:job.status === 'in_progress' ? 'in_progress' : row.instructorId ? 'assigned' : 'available',
            claimable:cohort === 'A' && !row.instructorId,version:job.version+1})
        }
        row.version++
        db.prepare('INSERT INTO annual_cycles VALUES (?, ?, ?, ?) ON CONFLICT(vessel,year,cohort) DO UPDATE SET record=excluded.record')
          .run(vesselId,year,cohort,JSON.stringify(row))
        db.prepare('INSERT INTO annual_events VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(vesselId,year,cohort,row.version,actor.id,action,today,JSON.stringify(row))
        const changed = ['confirm_dates','approve_suggestion','record_crew_a_dates'].includes(action) && (!activeStatuses.has(before.status) ||
          before.startsOn !== row.startsOn || before.endsOn !== row.endsOn)
        const reassigned = action === 'assign' && activeStatuses.has(row.status) && before.instructorId !== row.instructorId
        if (changed || reassigned || ['approve_suggestion','decline_suggestion'].includes(action)) {
          const recipients = action === 'decline_suggestion' ? [before.suggestion?.instructorId] :
            [before.instructorId,row.instructorId,before.suggestion?.instructorId]
          for (const recipient of new Set(recipients.filter(Boolean))) {
            const id = [vesselId,year,cohort,row.version,recipient].join(':')
            db.prepare('INSERT INTO annual_notices VALUES (?, ?, ?)').run(id,recipient,JSON.stringify({
              id, vessel:row.vessel, vesselId, fleetId:row.fleetId, year, cohort, startsOn:row.startsOn, endsOn:row.endsOn, status:row.status,
              assignmentEnded:reassigned && recipient !== row.instructorId,
              proposalRejected:action === 'decline_suggestion'
            }))
          }
        }
        const result = {vesselId,year,cohort,version:row.version,status:row.status,replayed:false}
        db.prepare('INSERT INTO annual_receipts VALUES (?, ?, ?, ?)').run(actor.id,operationId,fingerprint,JSON.stringify(result))
        return result
      })
    }
  }
}
