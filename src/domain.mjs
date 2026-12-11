export class Fault extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export const jobFields = [
  'id', 'vessel', 'fleetId', 'vesselId', 'crew', 'startsOn', 'endsOn',
  'status', 'instructorId', 'version', 'year', 'completedOn', 'annualCycle', 'markedPending', 'rosterOnly'
]

export function publicJob(job) {
  return Object.fromEntries(jobFields.map(name => [name, job[name]]))
}

export function crewCode(crew) {
  return /^(?:crew )?([ab])(?: crew)?$/i.exec(String(crew ?? '').trim())?.[1].toUpperCase()
}

export function crewAComplete(vessel,year,jobs,today = year + '-12-31') {
  if (!Number.isInteger(year) || !vessel.fleetId) return false
  const matches = jobs.filter(job => job.vesselId === vessel.vesselId && job.year === year && crewCode(job.crew) === 'A')
  const [a] = matches
  return matches.length === 1 && a.fleetId === vessel.fleetId && a.status === 'completed' &&
    typeof a.completedOn === 'string' && datePattern.test(a.completedOn) && a.completedOn.startsWith(year+'-') && a.completedOn <= today &&
    Number.isFinite(Date.parse(a.completedOn)) && new Date(a.completedOn).toISOString().slice(0,10) === a.completedOn
}

export function inWindow(job, today) {
  return (crewCode(job.crew) !== 'B' && job.startsOn === null && job.endsOn === null) ||
    (Boolean(job.startsOn && job.endsOn) && (!Number.isInteger(job.year) ||
      [job.startsOn,job.endsOn].every(date=>date.startsWith(job.year+'-'))) && today >= job.startsOn && today <= job.endsOn)
}

export function visible(actor, job, today, jobs = []) {
  if (actor.role === 'owner') return true
  if (!actor.scopes.some(scope => scope.fleetId === job.fleetId && scope.vesselId === job.vesselId)) return false
  if (actor.role === 'customer') return job.customerId === actor.customerId && job.released === true
  if (actor.role !== 'instructor' || (crewCode(job.crew) === 'B' && !crewAComplete(job,job.year,jobs,today))) return false
  return job.instructorId === actor.id ||
    (job.status === 'available' && !job.instructorId && job.claimable && inWindow(job, today))
}

const statuses = new Set(['available', 'assigned', 'in_progress', 'completed'])
const actions = {
  instructor: new Set(['claim', 'start', 'attendance', 'attendance_batch', 'training_update', 'training_notes', 'equipment', 'expense', 'document', 'complete', 'mark_pending']),
  owner: new Set(['assign', 'schedule', 'release', 'reopen'])
}

export function allow(actor, job, action, today, jobs = []) {
  if (!visible(actor, job, today,jobs)) throw new Fault(404, 'Job unavailable')
  if (!actions[actor.role]?.has(action)) throw new Fault(403, 'Action unavailable')
  if (actor.role === 'instructor' && action !== 'claim' && job.instructorId !== actor.id) {
    throw new Fault(403, 'This job must be assigned to you')
  }
}

const datePattern = /^\d{4}-\d{2}-\d{2}$/
function calendarDate(value) {
  if (typeof value !== 'string' || !datePattern.test(value)) throw new Fault(422, 'Use a valid calendar date')
  const parsed = new Date(value)
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Fault(422, 'Use a valid calendar date')
  }
  return value
}

function text(value, name, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new Fault(422, name + ' is required and must be at most ' + max + ' characters')
  }
  return value.trim()
}

function integer(value, name, low, high) {
  if (!Number.isSafeInteger(value) || value < low || value > high) {
    throw new Fault(422, name + ' is out of range')
  }
  return value
}

function requireStatus(job, ...allowed) {
  if (!allowed.includes(job.status)) throw new Fault(409, 'This action is unavailable at the current job status')
}

function trainingClass(value) {
  if (!['First Aid', 'CPR', 'Confined Space', 'Firefighting', 'Basic Rescue', 'Incident Command', 'Drug and Alcohol'].includes(value)) {
    throw new Fault(422, 'Select a training class')
  }
  return value
}

function attendanceRows(job, data, action, actor) {
  const inputs = action === 'attendance' ? [data] : data.entries
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 20) throw new Fault(422, 'Submit 1 to 20 attendance sessions')
  const key = item => JSON.stringify([item.className, item.sessionDate, item.slot ?? 1])
  const known = new Set(job.attendance.map(key))
  return inputs.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Fault(422, 'Invalid attendance session')
    const clean = {className: trainingClass(row.className), sessionDate: calendarDate(row.sessionDate),
      attendees: integer(row.attendees, 'Attendance count', 0, 500), recordedBy: actor.id}
    const slot = integer(row.slot ?? 1, 'Session number', 1, 20)
    if (slot !== 1) clean.slot = slot
    const identity = key(clean)
    if (known.has(identity)) throw new Fault(409, 'That class, date and session number are already recorded')
    known.add(identity)
    return clean
  })
}

export function expenseReviewChange(expense, action, note, today, actor) {
  if (actor.role !== 'owner') throw new Fault(403,'Owner access required')
  if (!['approve','decline'].includes(action)) throw new Fault(422,'Choose an expense decision')
  if (expense.status !== 'owner_review') throw new Fault(409,'This expense has already been reviewed')
  const status = action === 'approve' ? 'approved' : 'declined'
  return {...expense,status,version:(expense.version ?? 0)+1,
    decisions:[{status,note:text(note,'Decision note',700),on:today,by:actor.id}]}
}

export function transition(job, actor, action, data, today, findActor) {
  if (!statuses.has(job.status)) throw new Fault(409, 'Unrecognized job status')
  switch (action) {
    case 'claim':
      requireStatus(job, 'available')
      if (job.instructorId || !job.claimable || !inWindow(job, today)) throw new Fault(409, 'Job is no longer open')
      job.instructorId = actor.id
      job.status = 'assigned'
      break
    case 'assign': {
      requireStatus(job, 'available', 'assigned')
      const instructor = findActor(text(data.instructorId, 'Instructor', 100))
      if (instructor?.role !== 'instructor' || !instructor.scopes.some(scope =>
        scope.fleetId === job.fleetId && scope.vesselId === job.vesselId
      )) throw new Fault(422, 'Instructor is outside this vessel scope')
      job.instructorId = instructor.id
      job.status = 'assigned'
      break
    }
    case 'schedule': {
      requireStatus(job, 'available', 'assigned', 'in_progress')
      const start = data.startsOn === null ? null : calendarDate(data.startsOn)
      const end = data.endsOn === null ? null : calendarDate(data.endsOn)
      if ((start === null) !== (end === null) || (start && start > end)) throw new Fault(422, 'Use a matching date range or leave both blank')
      job.startsOn = start
      job.endsOn = end
      break
    }
    case 'start':
      requireStatus(job, 'assigned')
      if (!inWindow(job, today)) throw new Fault(409, 'The training window is closed')
      job.status = 'in_progress'
      job.trainingStartedOn = today
      job.markedPending = false
      break
    case 'attendance':
    case 'attendance_batch':
      requireStatus(job, 'in_progress')
      job.attendance.push(...attendanceRows(job, data, action, actor))
      break
    case 'training_update': {
      requireStatus(job,'in_progress')
      if (!job.annualCycle || crewCode(job.crew) !== 'A') throw new Fault(409,'Offline outcomes apply to annual Crew A training')
      const {outcome,entries,completedOn} = data
      if (!Array.isArray(entries) || !['pending','complete'].includes(outcome)) {
        throw new Fault(422,'Choose a training outcome')
      }
      const sessions = entries.length ? attendanceRows(job,{entries},'attendance_batch',actor) : []
      const day = outcome === 'complete' ? calendarDate(completedOn) : today
      if (sessions.some(session=>!session.sessionDate.startsWith(job.year+'-') || session.sessionDate > day)) {
        throw new Fault(422,'Use session dates in this season through the training outcome date')
      }
      if (outcome === 'complete') {
        const age = Date.parse(today) - Date.parse(day)
        if (data.confirmed !== true || !day.startsWith(job.year+'-') || age < 0 || age > 3 * 86400000 ||
            (job.trainingStartedOn && day < job.trainingStartedOn) ||
            job.attendance.some(session=>session.sessionDate.startsWith(job.year+'-') && session.sessionDate > day)) {
          throw new Fault(422,'Confirm a completion date in the current training season and offline window')
        }
        job.completedOn = day
        job.status = 'completed'
      }
      job.markedPending = outcome === 'pending'
      job.attendance.push(...sessions)
      break
    }
    case 'training_notes':
      requireStatus(job, 'in_progress')
      job.trainingNotes = text(data.notes, 'Training notes', 1200)
      break
    case 'equipment': {
      requireStatus(job, 'assigned', 'in_progress', 'completed')
      const issue = {description: text(data.description, 'Issue', 700), status: 'owner_review',
        reportedBy:actor.id, reportedOn:today}
      if (data.barcode) issue.barcode = text(data.barcode, 'Equipment barcode', 50)
      job.equipment.push(issue)
      break
    }
    case 'expense': {
      requireStatus(job, 'assigned', 'in_progress', 'completed')
      const date = calendarDate(data.date)
      if (date > today) throw new Fault(422,'Use an expense date on or before today')
      job.expenses.push({
        cents: integer(data.cents, 'Amount in cents', 1, 1000000),
        date,
        description: text(data.description, 'Expense description', 300),
        status: 'owner_review', submittedOn:today, submittedBy:actor.id
      })
      break
    }
    case 'document':
      requireStatus(job, 'in_progress')
      job.documents.push({title: text(data.title, 'Document title', 150), status: 'reference_only'})
      break
    case 'mark_pending':
      if (!job.annualCycle) throw new Fault(409,'Choose an annual training cycle')
      requireStatus(job,'assigned','in_progress')
      job.markedPending = true
      break
    case 'complete':
      requireStatus(job, 'in_progress')
      job.markedPending = false
      if (data.confirmed !== true || (!job.annualCycle && !job.attendance.length)) {
        throw new Fault(422, job.annualCycle ? 'Confirm completion' : 'Confirm completion after recording attendance')
      }
      job.status = 'completed'
      job.completedOn = today
      break
    case 'release':
      requireStatus(job, 'completed')
      if (data.confirmed !== true) throw new Fault(422, 'Confirm permission to release')
      job.released = true
      break
    case 'reopen':
      requireStatus(job, 'completed')
      job.correctionReason = text(data.reason, 'Correction reason', 300)
      job.status = 'in_progress'
      job.released = false
      job.completedOn = null
      break
    default:
      throw new Fault(403, 'Action unavailable')
  }
  job.version++
  return job
}
