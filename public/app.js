import {draftsFor, localData} from './db.js'

const $ = id => document.getElementById(id)
const statusNames = {available: 'Available', assigned: 'Assigned', in_progress: 'In progress', completed: 'Completed'}
const classes = ['First Aid', 'CPR', 'Confined Space', 'Firefighting', 'Basic Rescue', 'Incident Command', 'Drug and Alcohol']
let config
let actor
let jobs = []
let opened
let syncing = false
const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Chicago'}).format()
const say = message => { $('notice').textContent = message }

async function get(path, data) {
  const response = await fetch(path, data === undefined ? {cache: 'no-store'} : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)
  })
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.error), {status: response.status})
  return result
}

function node(tag, text = '') {
  const value = document.createElement(tag)
  value.textContent = text
  return value
}

function button(title, action, primary = false) {
  const control = node('button', title)
  control.type = 'button'
  if (primary) control.className = 'primary'
  control.addEventListener('click', async () => {
    control.disabled = true
    try { await action() } catch (error) { say(error.message || 'Try again when connected.') }
    finally { control.disabled = false }
  })
  return control
}

function field(title, control, name, options = {}) {
  const label = node('label', title)
  const input = node(control)
  input.name = name
  for (const [key, value] of Object.entries(options)) input[key] = value
  label.append(input)
  return label
}

function form(title, fields, submit) {
  const wrapper = node('details')
  wrapper.append(node('summary', title))
  const content = node('form')
  const create = node('button', 'Save')
  create.className = 'primary'
  content.append(...fields, create)
  content.addEventListener('submit', async event => {
    event.preventDefault()
    create.disabled = true
    try {
      await submit(Object.fromEntries(new FormData(content)))
      content.reset()
    } catch (error) { say(error.message || 'Save failed.') } finally { create.disabled = false }
  })
  wrapper.append(content)
  return wrapper
}

function select(title, name, options) {
  const label = field(title, 'select', name, {required: true})
  for (const option of options) label.lastChild.append(node('option', option))
  return label
}

const request = (job, action, data = {}) => ({
  jobId: job.id, version: job.version, operationId: crypto.randomUUID(), action, data
})

async function command(job, action, data = {}) {
  await get('/api/v1/commands', request(job, action, data))
  say('Saved.')
  await refresh()
}

async function saveAttendance(job, data) {
  const entry = request(job, 'attendance', {
    className: data.className, attendees: Number(data.attendees), sessionDate: data.sessionDate
  })
  const pending = await draftsFor(actor.id)
  if (pending.some(row => row.entry.jobId === job.id)) throw new Error('Sync or discard the earlier draft for this job first.')
  const row = {key: entry.operationId, actorId: actor.id, entry, expires: Date.now() + 72 * 60 * 60 * 1000}
  await localData('readwrite', store => store.put(row))
  say('Attendance saved on this device.')
  await sync()
  await renderDrafts()
}

async function sync() {
  if (!navigator.onLine || syncing || !actor || config?.mode !== 'synthetic') return
  syncing = true
  try {
    const rows = await draftsFor(actor.id)
    let changed = false
    for (const row of rows) {
      if (row.expires <= Date.now()) {
        await localData('readwrite', store => store.delete(row.key))
        say('An offline attendance draft expired. Check your training notes before entering it again.')
        continue
      }
      try {
        await get('/api/v1/commands', row.entry)
        await localData('readwrite', store => store.delete(row.key))
        changed = true
      } catch (error) {
        if (!error.status) {
          say('Attendance is on this device. Sync will retry when you reconnect.')
          break
        }
        if (error.status === 401) {
          say('Your saved draft is on this device. Sign in again before syncing.')
          break
        }
        if (error.status >= 500) {
          say('Attendance is on this device. The service is temporarily unavailable.')
          break
        }
        say('Draft needs review. ' + error.message)
        row.blocked = error.message
        await localData('readwrite', store => store.put(row))
      }
    }
    if (changed) {
      say('Attendance synchronized.')
      await refresh()
    }
  } finally { syncing = false }
}

async function renderDrafts() {
  $('pending-drafts')?.remove()
  if (!actor || config?.mode !== 'synthetic') return
  const rows = await draftsFor(actor.id)
  if (!rows.length) return
  const section = node('section')
  section.id = 'pending-drafts'
  section.append(node('h3', 'On this device'))
  for (const row of rows) {
    const line = node('p', row.entry.data.className + ' · ' + row.entry.data.sessionDate + ' · ' + row.entry.data.attendees + ' recorded')
    if (row.blocked) line.append(node('small', ' · ' + row.blocked))
    const discard = button('Discard this draft', async () => {
      if (!confirm('Discard this unsent draft from this device?')) return
      await localData('readwrite', store => store.delete(row.key))
      await renderDrafts()
      say('Draft removed from this device.')
    })
    section.append(line, discard)
  }
  section.append(button('Sync saved drafts', async () => { await sync(); await renderDrafts() }))
  $('detail').append(section)
}

async function show(job) {
  opened = job.id
  for (const item of $('jobs').querySelectorAll('button')) item.setAttribute('aria-pressed', String(item.dataset.id === opened))
  const region = $('detail')
  region.replaceChildren(node('h2', job.vessel), node('p', job.crew + ' · ' + (statusNames[job.status] ?? job.status)))
  region.append(node('p', job.startsOn ? job.startsOn + ' to ' + job.endsOn : 'Annual rotation'))
  if (config.mode !== 'synthetic' || actor.role === 'customer') return
  if (actor.role === 'owner') {
    const queue = await get('/api/v1/owner/queue')
    region.append(node('p', queue.open + ' open jobs · ' + queue.equipment + ' equipment reports · ' + queue.expenses + ' expenses'))
    if (['assigned','available'].includes(job.status)) {
      const names = {'Morgan Reed': 'demo-instructor', 'Alex Scott': 'demo-other'}
      region.append(form('Assign instructor', [select('Instructor', 'instructor', Object.keys(names))],
        data => command(job, 'assign', {instructorId: names[data.instructor]})))
    }
    if (job.status !== 'completed') {
      region.append(form('Change schedule', [field('Start', 'input', 'startsOn', {type: 'date', value: job.startsOn ?? ''}),
        field('End', 'input', 'endsOn', {type: 'date', value: job.endsOn ?? ''})],
      data => command(job, 'schedule', {startsOn: data.startsOn || null, endsOn: data.endsOn || null})))
    } else {
      region.append(button('Release summary', () => command(job, 'release', {confirmed: confirm('Release this summary to its approved customer?')})),
        form('Reopen training', [field('Reason', 'textarea', 'reason', {required:true,maxLength:300})], data => command(job, 'reopen', data)))
    }
  }
  if (actor.role === 'instructor') {
    if (job.status === 'available') region.append(button('Claim this job', () => command(job, 'claim'), true))
    if (job.status === 'assigned') region.append(button('Start training', () => command(job, 'start'), true))
    if (job.status === 'in_progress') {
      region.append(form('Record attendance', [select('Class', 'className', classes),
        field('Session date', 'input', 'sessionDate', {type:'date', required:true, value: today()}),
        field('Attendance count', 'input', 'attendees', {type:'number', min:0, max:500, required:true})],
      data => saveAttendance(job, data)))
      region.append(form('Record training document reference', [field('Title', 'input', 'title', {required:true,maxLength:150})],
        data => command(job, 'document', data)))
      region.append(button('Complete training', async () => {
        if (confirm('Mark this training as completed?')) await command(job, 'complete', {confirmed:true})
      }, true))
    }
    if (job.status !== 'available') {
      region.append(form('Report equipment issue', [field('Issue and equipment ID', 'textarea', 'description', {required:true,maxLength:700})],
        data => command(job, 'equipment', data)))
      region.append(form('Submit expense for review', [
        field('Date', 'input', 'date', {type:'date', required:true, value:today()}),
        field('Amount in dollars', 'input', 'amount', {type:'number', step:.01, min:.01, max:10000, required:true}),
        field('Purpose', 'input', 'description', {required:true,maxLength:300})],
      data => command(job, 'expense', {...data, cents:Math.round(Number(data.amount) * 100)})))
    }
  }
  if (job.status === 'completed') {
    const log = node('a', 'Download attendance summary CSV')
    log.href = '/api/v1/jobs/' + job.id + '/training-log'
    region.append(log)
  }
  if (navigator.onLine) {
    try {
      const detail = await get('/api/v1/jobs/' + job.id + '/details')
      if (opened !== job.id) return
      if (detail.attendance.length) {
        const rows = node('ul')
        for (const row of detail.attendance) rows.append(node('li', row.className + ' · ' + row.sessionDate + ' · ' + row.attendees + ' recorded'))
        region.append(node('h3', 'Recorded attendance'), rows)
      }
      for (const group of ['equipment','expenses','documents']) {
        if (!detail[group].length) continue
        const rows = node('ul')
        for (const row of detail[group]) rows.append(node('li', (row.description ?? row.title) + ' · ' + row.status.replaceAll('_', ' ')))
        region.append(node('h3', group[0].toUpperCase() + group.slice(1)), rows)
      }
    } catch (error) { if (error.status) say(error.message) }
  }
  await renderDrafts()
}

async function refresh() {
  jobs = await get('/api/v1/jobs')
  jobs.sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed') || (a.startsOn ?? '').localeCompare(b.startsOn ?? ''))
  $('jobs').replaceChildren(...jobs.map(job => {
    const entry = button('', () => show(job))
    entry.dataset.id = job.id
    entry.setAttribute('aria-pressed', String(job.id === opened))
    entry.append(node('strong', job.vessel), node('span', job.crew + ' · ' + (statusNames[job.status] ?? job.status)))
    return entry
  }))
  if (!jobs.length) $('jobs').append(node('p', 'There are no jobs in your current scope.'))
  const selected = jobs.find(job => job.id === opened)
  if (selected) await show(selected)
  else $('detail').replaceChildren(node('p', 'Select a job to see its next steps.'))
}

async function boot() {
  config = await get('/api/v1/config')
  $('demo').hidden = config.mode !== 'synthetic'
  $('microsoft').hidden = config.mode !== 'sharepoint_readonly'
  $('key-label').hidden = config.local
  try { actor = await get('/api/v1/me') } catch (error) {
    if (error.status !== 401) throw error
    $('login').hidden = false
    $('workspace').hidden = true
    if (config.mode === 'locked') say('Staging is waiting for its identity and SharePoint settings.')
    return
  }
  $('sign-out').hidden = false
  $('login').hidden = true
  $('workspace').hidden = false
  $('identity').textContent = actor.name + (config.mode === 'synthetic' ? ' · Synthetic staging' : ' · SharePoint read-only')
  await localData('readwrite', store => {
    const cursor = store.openCursor()
    cursor.onsuccess = () => {
      const row = cursor.result
      if (!row) return
      if (row.value.actorId !== actor.id || row.value.expires <= Date.now()) row.delete()
      row.continue()
    }
    return cursor
  }).catch(() => say('Device draft storage is unavailable. Reconnect before recording training.'))
  await refresh()
  await sync()
  await renderDrafts()
}

$('demo').addEventListener('submit', async event => {
  event.preventDefault()
  try {
    await get('/auth/demo', Object.fromEntries(new FormData(event.target)))
    event.target.reset()
    await boot()
  } catch (error) { say(error.message) }
})
$('sign-out').addEventListener('click', async () => {
  if (!navigator.onLine || syncing) return say('Reconnect and finish syncing before signing out.')
  try {
    const unsent = await draftsFor(actor.id).catch(() => [])
    if (unsent.length && !confirm('Signing out will discard unsent attendance drafts on this device. Continue?')) return
    await get('/auth/logout', {})
    await localData('readwrite', store => store.clear()).catch(() => {})
    location.reload()
  } catch (error) { say(error.message) }
})
addEventListener('online', () => sync().then(renderDrafts).catch(error => say(error.message)))
addEventListener('offline', () => say('Offline. Attendance drafts for the open job can be saved on this device.'))
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
boot().catch(() => say('Open the workspace while connected to load your authorized jobs.'))
