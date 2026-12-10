export class Fault extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export const jobFields = [
  'id', 'vessel', 'fleetId', 'vesselId', 'crew', 'startsOn', 'endsOn',
  'status', 'instructorId', 'version'
]

export function publicJob(job) {
  return Object.fromEntries(jobFields.map(name => [name, job[name]]))
}

export function inWindow(job, today) {
  return (job.startsOn === null && job.endsOn === null) ||
    (Boolean(job.startsOn && job.endsOn) && today >= job.startsOn && today <= job.endsOn)
}

export function visible(actor, job, today) {
  if (actor.role === 'owner') return true
  if (!actor.scopes.some(scope => scope.fleetId === job.fleetId && scope.vesselId === job.vesselId)) return false
  if (actor.role === 'customer') return job.customerId === actor.customerId && job.released === true
  if (actor.role !== 'instructor') return false
  return job.instructorId === actor.id ||
    (job.status === 'available' && !job.instructorId && job.claimable && inWindow(job, today))
}

const statuses = new Set(['available', 'assigned', 'in_progress', 'completed'])
const actions = {
  instructor: new Set(['claim', 'start', 'attendance', 'equipment', 'expense', 'document', 'complete']),
  owner: new Set(['assign', 'schedule', 'release', 'reopen'])
}

export function allow(actor, job, action, today) {
  if (!visible(actor, job, today)) throw new Fault(404, 'Job unavailable')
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
      break
    case 'attendance':
      requireStatus(job, 'in_progress')
      job.attendance.push({
        className: trainingClass(data.className),
        sessionDate: calendarDate(data.sessionDate),
        attendees: integer(data.attendees, 'Attendance count', 0, 500),
        recordedBy: actor.id
      })
      break
    case 'equipment':
      requireStatus(job, 'assigned', 'in_progress', 'completed')
      job.equipment.push({description: text(data.description, 'Issue', 700), status: 'owner_review'})
      break
    case 'expense':
      requireStatus(job, 'assigned', 'in_progress', 'completed')
      job.expenses.push({
        cents: integer(data.cents, 'Amount in cents', 1, 1000000),
        date: calendarDate(data.date),
        description: text(data.description, 'Expense description', 300),
        status: 'owner_review'
      })
      break
    case 'document':
      requireStatus(job, 'in_progress')
      job.documents.push({title: text(data.title, 'Document title', 150), status: 'reference_only'})
      break
    case 'complete':
      requireStatus(job, 'in_progress')
      if (!job.attendance.length || data.confirmed !== true) throw new Fault(422, 'Confirm completion after recording attendance')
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
