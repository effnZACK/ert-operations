import {draftsFor, localData, updateDraft, deleteDraft, rotationPlans, saveRotationPlan, rotationPlan} from './db.js'

const $ = id => document.getElementById(id)
const statusNames = {available:'Pending', assigned:'Pending', in_progress:'In progress', completed:'Complete'}
const crewA = crew=>/^(?:crew )?a(?: crew)?$/i.test(crew?.trim() ?? '')
const availabilityNames = {locked:'Locked',available:'Available',unavailable:'Unavailable',pending:'Pending',in_progress:'Training in progress',completed:'Training complete'}
const trainingStatus = job => job.markedPending && job.status === 'in_progress' ? 'Pending' : (statusNames[job.status] ?? job.status)
const classes = ['First Aid', 'CPR', 'Confined Space', 'Firefighting', 'Basic Rescue', 'Incident Command', 'Drug and Alcohol']
let config
let actor
let jobs = []
let season = []
let opened
let ownerEdit = 0
let syncing = false
let offlinePack = false
let practiceRole = location.pathname === '/' && new URLSearchParams(location.search).has('practice')
  ? sessionStorage.getItem('ert-practice-role') ?? 'demo-owner' : null
const packKey = 'synthetic-vessel-jobs'
const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Chicago'}).format()
const jobFilterKey = () => 'ert-vessel-jobs-view:' + actor.id + ':' + Boolean(config.practice)
function selectJobFilter(value) {
  $('job-filter').value = value
  if (actor.role === 'instructor') sessionStorage.setItem(jobFilterKey(),value)
}
const say = message => { $('notice').textContent = message }

async function get(path, data) {
  const isPractice = practiceRole && path.startsWith('/api/v1/') && path !== '/api/v1/config'
  const headers = isPractice ? {'X-ERT-Practice-Role':practiceRole} : {}
  const response = await fetch(isPractice ? path.replace('/api/v1/','/api/practice/v1/') : path, data === undefined
    ? {cache:'no-store',headers}
    : {method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(data)})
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

function form(title, fields, submit, {reset = true} = {}) {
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
      if (reset) content.reset()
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
  if (actor.role === 'instructor' && ['start','complete','mark_pending'].includes(action)) selectJobFilter('season')
  await refresh()
}

function attendanceForm(job, offline = false) {
  return form(offline ? 'Record offline attendance' : 'Record attendance', [
    select('Class', 'className', classes),
    field('Session date', 'input', 'sessionDate', {type:'date', required:true, value:today()}),
    field('Session number for this class and date', 'input', 'slot', {type:'number', min:1, max:20, required:true, value:1}),
    field('Attendance count', 'input', 'attendees', {type:'number', min:0, max:500, required:true})
  ], data => saveAttendance(job, data))
}

const sessionIdentity = row => JSON.stringify([row.className, row.sessionDate, row.slot ?? 1])

async function saveTrainingDraft(job, update, defaultEntry) {
  const key = JSON.stringify([actor.id, job.id, Boolean(config.practice)])
  const expires = Date.now() + 72 * 60 * 60 * 1000
  const prior = await draftsFor(actor.id)
  if (prior.some(row => row.entry.jobId === job.id && Boolean(row.practice) === Boolean(config.practice) && row.key !== key)) {
    throw new Error('Sync the older saved draft for this job first.')
  }
  await updateDraft(key, saved => {
    if (!saved || saved.expires <= Date.now()) {
      return {key, actorId:actor.id, practice:Boolean(config.practice), entry:defaultEntry, expires}
    }
    if (saved.sealed || saved.blocked || saved.entry.version !== job.version) {
      throw new Error('Sync or resolve the pending submission for this job first.')
    }
    return {...saved, entry:update(saved.entry)}
  })
}

async function saveAttendance(job, data) {
  const session = {className:data.className, attendees:Number(data.attendees), sessionDate:data.sessionDate, slot:Number(data.slot)}
  await saveTrainingDraft(job, entry => {
    const entries = entry.data.entries
    if (entries.some(row => sessionIdentity(row) === sessionIdentity(session))) {
      throw new Error('That class, date and session number are already in the saved draft.')
    }
    if (entries.length >= 20) throw new Error('Sync these 20 sessions before adding more.')
    return {...entry,data:{...entry.data,entries:[...entries,session]}}
  }, request(job, 'attendance_batch', {entries:[session]}))
  say('Attendance saved on this device.')
  await sync()
  await renderDrafts()
}

async function saveOfflineOutcome(job, outcome, completedOn) {
  const data = outcome === 'complete' ? {outcome,completedOn,confirmed:true} : {outcome}
  await saveTrainingDraft(job, entry => ({...entry,action:'training_update',data:{...data,entries:entry.data.entries}}),
    request(job,'training_update',{...data,entries:[]}))
  say(outcome === 'complete' ? 'Completion saved on this device.' : 'Pending status saved on this device.')
  await sync()
  await renderDrafts()
}

function offlineTraining(job) {
  const controls = [attendanceForm(job,true)]
  if (job.annualCycle) {
    controls.push(button('Save pending offline',()=>saveOfflineOutcome(job,'pending')))
    controls.push(form('Save completion offline',[
      field('Training completion date','input','completedOn',{type:'date',required:true,value:actor.trainingToday ?? today()}),
      field('Confirm training is complete','input','confirmed',{type:'checkbox',required:true})
    ], data=>saveOfflineOutcome(job,'complete',data.completedOn)))
  }
  return controls
}

async function saveSuggestion(slot,version,dates) {
  const entry = {vesselId:slot.vesselId,cohort:'B',year:config.planningYear,version,
    action:'suggest_crew_b',operationId:crypto.randomUUID(),data:dates}
  const key = JSON.stringify([actor.id,'Crew B',slot.vesselId,entry.year,Boolean(config.practice)])
  await updateDraft(key,saved => {
    if (saved && saved.expires > Date.now()) throw new Error('Review or sync your saved Crew B suggestion first.')
    return {key,actorId:actor.id,practice:Boolean(config.practice),vessel:slot.vessel,entry,
      expires:Date.now()+72*60*60*1000}
  })
  say('Crew B suggestion saved on this device for sync.')
  await sync()
  await renderDrafts()
}

async function sync() {
  if (!navigator.onLine || offlinePack || syncing || !actor || config?.mode !== 'synthetic') return
  syncing = true
  try {
    const rows = await draftsFor(actor.id)
    let changed = false
    let proposed = false
    let outcomeSaved = false
    for (const row of rows) {
      if (Boolean(row.practice) !== Boolean(config.practice)) continue
      const proposal = row.entry.action === 'suggest_crew_b'
      if (row.expires <= Date.now()) {
        await deleteDraft(row.key, row.entry.operationId)
        say('An offline draft expired. Review your notes before re-entering it.')
        continue
      }
      const operationId = row.entry.operationId
      try {
        const current = await updateDraft(row.key, candidate => candidate?.entry.operationId === operationId
          ? {...candidate, sealed:true} : undefined)
        if (!current) continue
        await get(proposal ? '/api/v1/scheduling/crew-b-suggestion' : '/api/v1/commands',current.entry)
        proposed ||= proposal
        outcomeSaved ||= current.entry.action === 'training_update'
        await deleteDraft(row.key, operationId)
        changed = true
      } catch (error) {
        if (!error.status) {
          say('The draft is on this device. Sync will retry when you reconnect.')
          break
        }
        if (error.status === 401) {
          say('Your saved draft is on this device. Sign in again before syncing.')
          break
        }
        if (error.status >= 500) {
          say('The draft is on this device. The service is temporarily unavailable.')
          break
        }
        say('Draft needs review. ' + error.message)
        await updateDraft(row.key, candidate => candidate?.entry.operationId === operationId ? {...candidate, blocked:error.message, sealed:true} : undefined)
      }
    }
    if (changed) {
      say(proposed ? 'Crew B dates submitted for owner approval.' : outcomeSaved ? 'Training outcome synchronized.' : 'Attendance synchronized.')
      await refresh()
    }
  } finally { syncing = false }
}

async function renderDrafts() {
  $('pending-drafts')?.remove()
  if (!actor || config?.mode !== 'synthetic') return
  const rows = (await draftsFor(actor.id)).filter(row=>Boolean(row.practice) === Boolean(config.practice) &&
    (row.entry.action !== 'suggest_crew_b' || (navigator.onLine && season.some(slot=>
      slot.canSuggest && slot.vesselId === row.entry.vesselId))))
  const visibleRows = rows.filter(row=>row.entry.action === 'suggest_crew_b' || jobs.some(job=>
    job.id === row.entry.jobId && (navigator.onLine || crewA(job.crew))))
  if (!visibleRows.length) return
  const section = node('section')
  section.id = 'pending-drafts'
  section.append(node('h3', 'On this device'))
  for (const row of visibleRows) {
    const entries = row.entry.data.entries ?? [row.entry.data]
    const line = node('ul')
    if (row.entry.action === 'suggest_crew_b') {
      const {startsOn,endsOn} = row.entry.data
      line.append(node('li',row.vessel + ' · Crew B · ' + startsOn + ' to ' + endsOn))
    } else for (const session of entries) line.append(node('li', session.className + ' · ' + session.sessionDate +
      ' · Session ' + (session.slot ?? 1) + ' · ' + session.attendees + ' recorded'))
    if (row.entry.action === 'training_update') {
      line.append(node('li',row.entry.data.outcome === 'complete'
        ? 'Completion awaiting sync · ' + row.entry.data.completedOn : 'Pending status awaiting sync'))
    }
    if (row.blocked) line.append(node('li', row.blocked))
    const discard = button('Discard this draft', async () => {
      if (!confirm('Discard this unsent draft from this device?')) return
      await deleteDraft(row.key,row.entry.operationId)
      await renderDrafts()
      say('Draft removed from this device.')
    })
    section.append(line)
    const actions = node('div')
    actions.className = 'actions'
    actions.append(discard)
    section.append(actions)
  }
  const actions = node('div')
  actions.className = 'actions'
  const send = button('Sync saved drafts', async () => { await sync(); await renderDrafts() })
  send.disabled = !navigator.onLine
  actions.append(send)
  section.append(actions)
  $('detail').append(section)
}

function serviceDecisionForm(report, options) {
  const action = choice('Decision',options)
  action.lastChild.name = 'action'
  let pending
  return form('Record Service Decision',[action,field('Service note','textarea','note',{required:true,maxLength:700})],async ({action,note})=>{
    if (!pending || pending.action !== action || pending.note !== note) {
      pending = {jobId:report.jobId,reportNumber:report.reportNumber,version:report.version,
        operationId:crypto.randomUUID(),action,note}
    }
    await get('/api/v1/owner/equipment-reports',pending)
    await equipmentInventory()
    say('Service decision saved.')
  })
}

const reportStatuses = {owner_review:'Needs Review',in_service:'Service In Progress',resolved:'Resolved'}

function equipmentReports(reports) {
  const active = reports.filter(report=>report.status !== 'resolved')
  const review = node('section')
  review.append(node('h3','Service Reports'))
  if (!active.length) review.append(node('p','No equipment reports need follow-up.'))
  const renderReport = report => {
    const card = node('details')
    card.append(node('summary',report.vessel + ' · ' + reportStatuses[report.status]),
      node('p',report.description),node('p',[report.crew,report.reportedOn,report.barcode && 'Barcode ' + report.barcode].filter(Boolean).join(' · ')))
    if (report.asset) card.append(node('p',report.asset.title + ' · ' + report.asset.location))
    if (report.decisions?.length) {
      const history = node('ul')
      for (const entry of report.decisions) history.append(node('li',entry.on + ' · ' + reportStatuses[entry.status] + ' · ' + entry.note))
      card.append(history)
    }
    if (report.status !== 'resolved') {
      const options = [{id:'resolve',name:'Resolve Report'}]
      if (report.status === 'owner_review') options.unshift({id:'begin',name:'Start Service'})
      card.append(serviceDecisionForm(report,options))
    }
    return card
  }
  review.append(...active.map(renderReport))
  const resolved = reports.filter(report=>report.status === 'resolved')
  if (resolved.length) {
    const history = node('details')
    history.append(node('summary','Resolved Reports (' + resolved.length + ')'),...resolved.map(renderReport))
    review.append(history)
  }
  return review
}

async function equipmentInventory() {
  const [data,reports] = await Promise.all([get('/api/v1/owner/equipment'),get('/api/v1/owner/equipment-reports')])
  showPanel('equipment-panel')
  const panel = $('equipment-panel')
  panel.hidden = false
  const search = node('input')
  search.placeholder = 'Search barcode or name'
  search.setAttribute('aria-label', 'Search equipment')
  const results = node('div')
  results.className = 'actions'
  const item = node('div')
  const list = () => {
    const query = search.value.trim().toUpperCase()
    results.replaceChildren(...data.assets.filter(asset =>
      asset.barcode.includes(query) || asset.title.toUpperCase().includes(query)
    ).map(asset => button(asset.title + ' · ' + asset.barcode, () => showAsset(asset))))
  }
  search.addEventListener('input', list)
  async function save(asset, action, values) {
    await get('/api/v1/owner/equipment', {assetId:asset?.id ?? 'new', version:asset?.version ?? 0,
      operationId:crypto.randomUUID(), action, data:values})
    say('Equipment saved.')
    await equipmentInventory()
  }
  function editor(asset) {
    const category = select('Category', 'category', data.categories)
    if (asset) category.lastChild.value = asset.category
    const values = [
      field('Barcode', 'input', 'barcode', {required:true, value:asset?.barcode ?? ''}),
      field('Equipment name', 'input', 'title', {required:true, value:asset?.title ?? ''}),
      category,
      field('Inspection date', 'input', 'inspectionDate', {type:'date', value:asset?.inspectionDate ?? ''}),
      field('Expiration date', 'input', 'expirationDate', {type:'date', value:asset?.expirationDate ?? ''}),
      field('Notes', 'textarea', 'notes', {value:asset?.notes ?? ''})
    ]
    if (!asset) values.push(select('Location', 'location', data.locations))
    return form(asset ? 'Edit equipment' : 'Add equipment', values, updated => save(asset, asset ? 'edit' : 'create', updated))
  }
  function showAsset(asset) {
    const controls = node('div')
    controls.className = 'actions'
    controls.append(button('Inspect only', () => save(asset, 'inspect', {})),
      button('Inspect and extend one year', () => save(asset, 'inspect_extend', {})))
    const move = form('Move equipment', [
      select('Destination', 'destination', data.locations.filter(place => place !== asset.location)),
      field('Move notes', 'input', 'notes', {maxLength:700})], values => save(asset,'move',values))
    const history = node('ul')
    for (const event of asset.history) history.append(node('li', event.date + ' · ' + event.from + ' → ' + event.to +
      (event.notes ? ' · ' + event.notes : '')))
    item.replaceChildren(node('h2', asset.title), node('p', asset.location + ' · ' + asset.category),
      node('p','Inspection ' + (asset.inspectionDate ?? 'unset') + ' · Expiration ' + (asset.expirationDate ?? 'unset')),
      controls, editor(asset), move, node('h3','Movement history'), history)
  }
  const tools = node('div')
  tools.className = 'toolbar'
  tools.append(field('Search Equipment','input','equipmentSearch',{type:'search'}))
  tools.firstChild.replaceChild(search,tools.firstChild.lastChild)
  panel.replaceChildren(node('h2', 'Equipment'), equipmentReports(reports), tools, results, editor(null), item)
  list()
}

const scheduleFlags = {unconfirmed:'Dates unconfirmed', outdated:'Outdated rotation', missing_dates:'Dates missing',
  revision_pending:'Revision awaiting approval', missing_cycle:'No current-year cycle on record',
  source_review:'Source records need review', future_rotation:'Future training year'}
const cycleNames = {tentative:'Tentative', confirmed:'Confirmed', revised:'Revised', completed:'Completed'}

function showPanel(id) {
  const resourceView = id === 'resources-panel'
  if (actor?.role === 'instructor') $('workspace-title').textContent = resourceView ? 'Instructor Resources' : 'Vessel Jobs'
  $('resources-tab').setAttribute('aria-current',resourceView ? 'page' : 'false')
  $('instructor-jobs-tab').setAttribute('aria-current',resourceView ? 'false' : 'page')
  $('schedule-notices').hidden = resourceView || $('schedule-notices').childElementCount < 2
  for (const panel of ['job-workspace','equipment-panel','annual-panel','portal-panel','resources-panel','equipment-requests-panel']) $(panel).hidden = panel !== id
}

function choice(title, options, value) {
  const label = field(title,'select','choice',{required:true})
  label.lastChild.setAttribute('aria-label',title)
  for (const option of options) {
    const entry = node('option',option.name)
    entry.value = option.id
    label.lastChild.append(entry)
  }
  label.lastChild.value = value ?? options[0]?.id ?? ''
  return label
}

const vesselCrews = vessel => vessel?.applicableCrews ?? ['A','B']

function draftWindows(fields,year) {
  return Object.fromEntries(['A','B'].map(crew => {
    const startsOn = fields['start'+crew]
    const endsOn = fields['end'+crew]
    if (!startsOn && !endsOn) return [crew,null]
    const pattern = new RegExp('^' + year + '-[0-9]{2}-[0-9]{2}$')
    if (!pattern.test(startsOn) || !pattern.test(endsOn) || startsOn > endsOn) {
      throw new Error('Enter both Crew ' + crew + ' dates in order within ' + year + ', or clear both dates.')
    }
    return [crew,{startsOn,endsOn}]
  }))
}

const rotationDraftPath = '/api/v1/owner/scheduling/drafts'

async function exportRotationPlans({planningProfile,year,vessels,sharedDrafts}) {
  const roster = new Map(vessels.map(row => [row.vesselId,row]))
  const rows = sharedDrafts ? await get(rotationDraftPath) : await rotationPlans(planningProfile,year)
  const drafts = rows.filter(row => roster.has(row.vesselId) && Object.values(row.windows).some(Boolean))
  if (!drafts.length) return say('Save a draft before downloading the plan.')
  const csv = [['Vessel','BoatMaster ID','Training year','Crew','Start','End','Status']]
  for (const row of drafts) {
    for (const crew of vesselCrews(roster.get(row.vesselId))) {
      const dates = row.windows[crew]
      if (dates) csv.push([roster.get(row.vesselId).vessel,row.vesselId,year,crew,dates.startsOn,dates.endsOn,'Draft'])
    }
  }
  const cell = item => {
    const raw = String(item)
    const safe = /^[\s]*[=+@-]/.test(raw) ? "'" + raw : raw
    return '"' + safe.replaceAll('"','""') + '"'
  }
  const file = new Blob([csv.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n'],{type:'text/csv;charset=utf-8'})
  const url = URL.createObjectURL(file)
  const link = node('a')
  link.href = url
  link.download = 'ERT-' + year + '-rotation-drafts.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url),1000)
}

async function draftEditor(data,vessel,saved) {
  const {planningProfile,year,sharedDrafts} = data
  const device = await rotationPlan(planningProfile,year,vessel.vesselId)
  const record = saved ?? (sharedDrafts ? (await get(rotationDraftPath)).find(row=>row.vesselId === vessel.vesselId) : device)
  const editor = node('section')
  const entry = node('form')
  const submit = node('button','Save draft')
  submit.className = 'primary'
  for (const crew of vesselCrews(vessel)) {
    const dates = record?.windows?.[crew]
    const group = node('fieldset')
    const bounds = {type:'date',min:year+'-01-01',max:year+'-12-31'}
    group.append(node('legend','Crew '+crew),
      field('Crew '+crew+' start','input','start'+crew,{...bounds,value:dates?.startsOn ?? ''}),
      field('Crew '+crew+' end','input','end'+crew,{...bounds,value:dates?.endsOn ?? ''}))
    entry.append(group)
  }
  entry.append(submit)
  entry.addEventListener('submit',async event => {
    event.preventDefault()
    submit.disabled = true
    try {
      const windows = draftWindows(Object.fromEntries(new FormData(entry)),year)
      const version = record?.version ?? 0
      const saved = sharedDrafts ? await get(rotationDraftPath,{year,vesselId:vessel.vesselId,version,windows}) :
        await saveRotationPlan(planningProfile,year,vessel.vesselId,version,
          vesselCrews(vessel).includes('B') ? windows : {...windows,B:record?.windows?.B ?? null})
      editor.replaceWith(await draftEditor(data,vessel,saved))
      const where = sharedDrafts ? ' in shared staging.' : ' on this device.'
      say((Object.values(windows).some(Boolean) ? 'Draft saved' : 'Draft cleared') + where)
    } catch (error) {
      say(error.message)
    } finally {
      submit.disabled = false
    }
  })
  editor.append(node('h3',year + ' planning draft'),node('p',sharedDrafts
    ? 'Shared drafts are available on your signed-in devices. They have no effect on the instructor schedule.'
    : 'Drafts stay in this browser and have no effect on the shared schedule. Download a copy to keep with your records.'),
    entry,button('Download draft plan CSV',() => exportRotationPlans(data)))
  if (sharedDrafts && device?.windows) {
    editor.append(button('Copy this device draft into the form',() => {
      for (const crew of vesselCrews(vessel)) {
        entry.elements.namedItem('start'+crew).value = device.windows[crew]?.startsOn ?? ''
        entry.elements.namedItem('end'+crew).value = device.windows[crew]?.endsOn ?? ''
      }
      say('Review the copied dates, then save the shared draft.')
    }))
  }
  return editor
}

function dateForm(title,dates,save,label = 'Save Dates') {
  const disclosure = form(title,[
    field('Start Date','input','startsOn',{type:'date',required:true,value:dates?.startsOn ?? ''}),
    field('End Date','input','endsOn',{type:'date',required:true,value:dates?.endsOn ?? ''})
  ],save)
  disclosure.className = 'date-editor'
  const content = disclosure.querySelector('form')
  const actions = node('div')
  actions.className = 'actions'
  const submit = content.querySelector('button')
  submit.textContent = label
  actions.append(submit,button('Cancel',() => {
    content.reset()
    disclosure.open = false
    disclosure.querySelector('summary').focus()
  }))
  content.append(actions)
  return disclosure
}

const publicationLabels = {
  roster_ready:'Roster eligible',awaiting_crew_a:'Awaiting Crew A completion',missing:'Missing record',existing:'Existing record',protected:'Training started or completed',
  duplicate:'Duplicate records',fleet_review:'Review fleet link',source_review:'Review source record'
}

function publicationReview(data) {
  const section = node('details')
  section.append(node('summary','SharePoint Record Check'),
    node('p',data.year + ' · ' + data.vesselCount + ' vessels · ' + data.historyRows + ' earlier rotations retained'),
    node('p','This check inventories SharePoint records. It does not publish dates or authorize changes.'))
  const counts = node('ul')
  for (const [key,label] of Object.entries(publicationLabels)) {
    counts.append(node('li',label + ' · ' + data.counts[key]))
  }
  if (data.unmatchedYearRows) counts.append(node('li','Unmatched ' + data.year + ' records · ' + data.unmatchedYearRows))
  if (data.activeCrewMismatches || data.historicalCrewMismatches) counts.append(node('li','Crew applicability to review · ' +
    (data.activeCrewMismatches ?? 0) + ' active · ' + (data.historicalCrewMismatches ?? 0) + ' historical'))
  if (data.unknownYearRows) counts.append(node('li','Records with unknown year · ' + data.unknownYearRows))
  if (Object.keys(data.sourceWarnings).length) counts.append(node('li','Source warnings are open in reconciliation.'))
  const list = node('ul')
  for (const row of data.rows) list.append(node('li',row.vessel + ' · ' +
    row.slots.map(slot=>'Crew ' + slot.crew + ': ' + publicationLabels[slot.status]).join(' · ')))
  section.append(counts,list)
  return section
}

async function annualSchedule(selection = {}, target, edit = ownerEdit) {
  const path = '/api/v1/owner/scheduling'
  const data = await get(path + (selection.year ? '?year=' + encodeURIComponent(selection.year) : ''))
  if (target && edit !== ownerEdit) return
  if (!target) showPanel('annual-panel')
  const panel = target ?? $('annual-panel')
  const vessel = data.vessels.find(row => row.vesselId === selection.vesselId) ?? data.vessels[0]
  if (!vessel) return panel.replaceChildren(node('h2','Annual scheduling'),node('p','No vessels are available.'))
  const crews = vesselCrews(vessel)
  const cohort = crews.includes(selection.cohort) ? selection.cohort : crews[0]
  const cycle = data.cycles.find(row => row.vesselId === vessel.vesselId && row.cohort === cohort)
  const yearChoice = field('Training year','input','year',{type:'number',min:2000,max:data.activeYear,value:data.year,required:true})
  const vesselChoice = choice('Vessel',data.vessels.map(({vesselId,vessel}) => ({id:vesselId,name:vessel})),vessel.vesselId)
  const crewChoice = choice('Crew',crews.map(id=>({id,name:'Crew '+id})),cohort)
  const filters = node('div')
  filters.className = 'toolbar'
  if (!target) {
    filters.append(yearChoice,vesselChoice,crewChoice)
    filters.addEventListener('change', () => {
      annualSchedule({year:Number(yearChoice.lastChild.value),vesselId:vesselChoice.lastChild.value,
        cohort:crewChoice.lastChild.value}).catch(error => say(error.message))
    })
  }
  panel.replaceChildren(node('h2',target ? vessel.vessel : 'Schedule & Approvals'),filters,
    node('h3',(target ? '' : vessel.vessel + ' · ') + 'Crew ' + cohort + ' · ' + data.year),
    node('p',(cycleNames[cycle?.status] ?? (cohort === 'A' ? 'Dates optional' : 'Awaiting rotation dates')) +
      (cycle?.startsOn ? ' · ' + cycle.startsOn + ' to ' + cycle.endsOn : '')))
  const schedule = node('dl')
  schedule.className = 'crew-overview'
  for (const id of crews) {
    const row = data.cycles.find(row => row.vesselId === vessel.vesselId && row.cohort === id)
    const completed = data.training?.some(job => job.vesselId === vessel.vesselId && job.crew === id + ' Crew')
    const locked = id === 'B' && vessel.crewBLocked
    const value = node('dd',(row?.startsOn ? row.startsOn + ' to ' + row.endsOn : id === 'A' ? 'Dates optional' : 'Dates needed') +
      (locked ? ' · Locked until Crew A is complete' : completed || row?.status === 'completed' ? ' · Complete' : ' · Pending'))
    schedule.append(node('dt','Crew '+id),value)
  }
  panel.append(schedule)
  if (!target && data.progress) panel.append(node('p',data.progress.completedVessels + ' of ' + data.progress.vessels +
    ' vessels complete · ' + data.progress.completedCrews + ' of ' + data.progress.requiredCrews + ' crews complete'))
  if (!target && data.publicationReview) panel.append(publicationReview(data.publicationReview))
  const suggestions = data.cycles.filter(row => row.suggestion && !row.locked)
  if (!target && suggestions.length) {
    const review = node('section')
    review.append(node('h3','Crew B Suggestions Awaiting Approval'))
    for (const row of suggestions) review.append(button(row.vessel + ' · ' +
      row.suggestion.startsOn + ' to ' + row.suggestion.endsOn, () =>
      annualSchedule({year:data.year,vesselId:row.vesselId,cohort:'B'})))
    filters.before(review)
  }
  if (!target && data.followUps?.length) {
    const queue = node('details')
    queue.append(node('summary','Rotation follow-up (' + data.followUps.length + ')'))
    const list = node('ul')
    for (const row of data.followUps) {
      const item = node('li')
      item.append(button(row.vessel + ' · Crew ' + row.cohort, () =>
        annualSchedule({year:data.year,vesselId:row.vesselId,cohort:row.cohort})),
      node('span',' ' + scheduleFlags[row.reason] + (row.requestStatus === 'awaiting_reply' ? ' · Awaiting reply' : '')))
      list.append(item)
    }
    queue.append(list)
    filters.before(queue)
  }
  for (const flag of cycle?.flags ?? []) panel.append(node('p',scheduleFlags[flag]))
  const crewA = cohort === 'B' && data.cycles.find(row => row.vesselId === vessel.vesselId && row.cohort === 'A')
  if (crewA) panel.append(node('p','Crew A this year · ' + cycleNames[crewA.status] +
    (crewA.startsOn ? ' · ' + crewA.startsOn + ' to ' + crewA.endsOn : '') +
    (crewA.flags.length ? ' · ' + crewA.flags.map(flag=>scheduleFlags[flag]).join(' · ') : '')))
  if (!data.writable) {
    panel.append(node('p','The shared schedule is read-only in Microsoft staging.'))
    if (data.planningProfile && data.year === config.planningYear) {
      panel.append(await draftEditor(data,vessel))
    }
    return
  }
  const archive = node('a','Download annual PDF')
  archive.href = path + '?year=' + data.year + '&archive=pdf'
  const structured = node('a','Download structured history')
  structured.href = path + '?year=' + data.year + '&archive=json'
  structured.download = 'ert-training-' + data.year + '.json'
  const links = node('div')
  links.className = 'actions'
  links.append(archive,structured)
  if (config.archiveDelivery) {
    links.append(button('Save staging PDF to SharePoint',async () => {
      const result = await get(path + '/archive-delivery',{year:data.year})
      say('Saved ' + result.name + ' to the staging archive folder.')
    }))
  }
  if (!target && !config.practice) panel.append(links)
  if (data.year !== data.activeYear || cycle?.status === 'completed') return
  const save = action => async fields => {
    try {
      await get(path,{action,year:data.year,vesselId:vessel.vesselId,cohort,version:cycle?.version ?? 0,
        operationId:crypto.randomUUID(),data:fields})
    } catch (error) {
      if (error.status === 409) await annualSchedule({year:data.year,vesselId:vessel.vesselId,cohort},target,edit)
      throw error
    }
    await refresh()
    await annualSchedule({year:data.year,vesselId:vessel.vesselId,cohort},target,edit)
    say('Schedule saved.')
  }
  const dates = () => [
    field('Rotation starts','input','startsOn',{type:'date',required:true,value:cycle?.proposed?.startsOn ?? cycle?.startsOn ?? ''}),
    field('Rotation ends','input','endsOn',{type:'date',required:true,value:cycle?.proposed?.endsOn ?? cycle?.endsOn ?? ''})
  ]
  if (cycle?.suggestion && !cycle.locked) {
    const proposal = cycle.suggestion
    const review = node('section')
    const actions = node('div')
    actions.className = 'actions'
    actions.append(button('Approve Suggested Dates',() => save('approve_suggestion')({}),true),
      button('Reject Suggestion',() => save('decline_suggestion')({})))
    review.append(node('h3','Review Crew B Dates'),
      node('p',proposal.instructor + ' suggested ' + proposal.startsOn + ' to ' + proposal.endsOn),actions,
      dateForm('Edit and Approve',proposal,save('approve_suggestion'),'Approve Edited Dates'))
    panel.append(review)
  }
  if (cycle?.request) {
    const requestStates = {prepared:'Draft ready',awaiting_reply:'Awaiting reply',reply_recorded:'Reply recorded'}
    const subject = cycle.request.subject ?? 'Crew ' + cohort + ' rotation dates'
    panel.append(node('p',cycle.request.contact + ' · ' + requestStates[cycle.request.status]),
      field('Subject','input','subject',{readOnly:true,value:subject}),
      field('Request text to share','textarea','contactMessage',{readOnly:true,value:cycle.request.text,rows:6}),
      button('Copy email draft',async () => {
        await navigator.clipboard.writeText(subject + '\n\n' + cycle.request.text)
        say('Email draft copied.')
      }))
    if (cycle.request.status === 'prepared') {
      panel.append(button('Record request sent', () => save('log_request_sent')({})))
    }
  }
  const editDates = dateForm((cycle?.startsOn ? 'Edit' : 'Add') + ' Crew ' + cohort + ' Dates',cycle,save('confirm_dates'))
  if (target) editDates.open = true
  panel.append(editDates,
    form('Prepare a request for rotation dates',[
      select('Contact type','contactKind',['vessel','fleet']),
      field('Contact name','input','contact',{required:true,maxLength:100,value:cycle?.request?.contact ?? ''})
    ],save('request_dates')),
    form('Record tentative dates', dates(),save('record_dates'))
  )
  if (vessel.instructors.length) {
    const instructor = choice('Instructor',vessel.instructors,cycle?.instructorId)
    instructor.lastChild.name = 'instructorId'
    panel.append(form('Assign instructor',[instructor],save('assign')))
  }
  const jobs = data.training.filter(job => job.vesselId === vessel.vesselId && job.crew === cohort + ' Crew')
  if ((cohort === 'A' || cycle?.confirmation) && jobs.length) {
    const completion = choice('Training completion',jobs.map(job => ({id:job.id,name:'Completed ' + job.completedOn})))
    completion.lastChild.name = 'jobId'
    panel.append(form('Record Crew Completion',[completion],save('complete_cycle')))
  }
}

async function show(job, slot) {
  if (actor.role === 'instructor' && !navigator.onLine && (slot?.cohort === 'B' || (job && !crewA(job.crew)))) return
  opened = slot ? slot.vesselId + '-' + slot.cohort : job.id
  for (const item of $('jobs').querySelectorAll('button[data-id]')) item.setAttribute('aria-pressed', String(item.dataset.id === opened))
  const region = $('detail')
  region.replaceChildren(node('h2',slot?.vessel ?? job.vessel),node('p',
    slot ? 'Crew ' + slot.cohort + ' · ' + (slot.windowStatus === 'future' ? 'Coming Soon' : availabilityNames[slot.windowStatus ?? slot.availability])
      : job.crew + ' · ' + trainingStatus(job)))
  if (slot?.canSuggest) {
    const path = '/api/v1/scheduling/crew-b-suggestion'
    const selection = opened
    const {version,suggestion,crewA} = await get(path + '?vesselId=' + encodeURIComponent(slot.vesselId))
    if (opened !== selection || !navigator.onLine) return
    region.append(node('p',crewA?.startsOn ? 'Crew A · ' + crewA.startsOn + ' to ' + crewA.endsOn : 'Crew A is complete.'))
    if (suggestion) region.append(node('p','Awaiting owner approval · ' +
      suggestion.startsOn + ' to ' + suggestion.endsOn))
    const suggest = dateForm('Suggest Crew B Dates for Approval',suggestion,
      data => saveSuggestion(slot,version,data),'Submit for Approval')
    suggest.open = true
    region.append(suggest)
  }
  if (!job) { await renderDrafts(); return }
  if (slot) region.append(node('p',trainingStatus(job)))
  const selection = opened
  region.append(node('p', job.startsOn ? job.startsOn + ' to ' + job.endsOn : crewA(job.crew) ? 'Dates optional' : 'Dates needed'))
  if (job.flags?.length) region.append(node('p', job.flags.map(flag => scheduleFlags[flag]).join(' · ')))
  if (job.completedOn) region.append(node('p', 'Completed ' + job.completedOn))
  if (config.mode !== 'synthetic' || actor.role === 'customer' ||
      (!offlinePack && job.year !== config.planningYear)) return
  if (offlinePack || !navigator.onLine) {
    if (job.status === 'in_progress' && job.instructorId === actor.id) {
      region.append(...offlineTraining(job))
    }
    await renderDrafts()
    return
  }
  if (actor.role === 'instructor' && job.instructorId === actor.id && job.status === 'in_progress') {
    if (crewA(job.crew)) region.append(button('Download job for offline practice', () => packJob(job)))
  }
  if (actor.role === 'owner') {
    const queue = await get('/api/v1/owner/queue')
    region.append(node('p', queue.open + ' open jobs · ' + queue.equipment + ' equipment reports'))
    if (!job.annualCycle && ['assigned','available'].includes(job.status)) {
      const names = {'Morgan Reed': 'demo-instructor', 'Alex Scott': 'demo-other'}
      region.append(form('Assign instructor', [select('Instructor', 'instructor', Object.keys(names))],
        data => command(job, 'assign', {instructorId: names[data.instructor]})))
    }
    if (!job.annualCycle && job.status !== 'completed') {
      region.append(form('Change schedule', [field('Start', 'input', 'startsOn', {type: 'date', value: job.startsOn ?? ''}),
        field('End', 'input', 'endsOn', {type: 'date', value: job.endsOn ?? ''})],
      data => command(job, 'schedule', {startsOn: data.startsOn || null, endsOn: data.endsOn || null})))
    } else if (job.status === 'completed') {
      region.append(button('Release summary', () => command(job, 'release', {confirmed: confirm('Release this summary to its approved customer?')})),
        ...(job.annualCycle ? [] : [form('Reopen training', [field('Reason', 'textarea', 'reason', {required:true,maxLength:300})], data => command(job, 'reopen', data))]))
    }
  }
  if (actor.role === 'instructor') {
    if (slot?.canRecordDates && navigator.onLine) {
      region.append(dateForm('Record Crew A Dates',job,async data => {
        await get('/api/v1/scheduling/crew-a-dates',{action:'record_crew_a_dates',cohort:'A',
          year:config.planningYear,vesselId:slot.vesselId,version:slot.cycleVersion,
          operationId:crypto.randomUUID(),data})
        await refresh()
        say('Crew A dates saved.')
      }))
    }
    if (job.status === 'available' && (!slot || slot.canClaim)) region.append(button('Claim this job', () => command(job, 'claim'), true))
    if (job.status === 'assigned' && (!slot || slot.availability === 'available')) region.append(button('Start training', () => command(job, 'start'), true))
    if (job.annualCycle && job.status === 'in_progress' && !job.markedPending) {
      region.append(button('Mark pending', () => command(job,'mark_pending')))
    }
    if (job.status === 'in_progress') {
      region.append(attendanceForm(job))
      region.append(form('Save training notes', [field('Notes', 'textarea', 'notes', {required:true,maxLength:1200})],
        data => command(job,'training_notes',data)))
      region.append(form('Record training document reference', [field('Title', 'input', 'title', {required:true,maxLength:150})],
        data => command(job, 'document', data)))
      region.append(button('Mark complete', async () => {
        if (confirm('Mark this training as completed?')) await command(job, 'complete', {confirmed:true})
      }, true))
    }
    if (job.status !== 'available') {
      region.append(form('Report equipment issue', [field('Equipment barcode if available','input','barcode',{maxLength:50}),
        field('Issue', 'textarea', 'description', {required:true,maxLength:700})],
        data => command(job, 'equipment', data)))
    }
  }
  if (job.status === 'completed' && !config.practice) {
    const log = node('a', 'Download attendance summary CSV')
    log.href = '/api/v1/jobs/' + job.id + '/training-log'
    region.append(log)
  }
  if (navigator.onLine) {
    try {
      const detail = await get('/api/v1/jobs/' + job.id + '/details')
      if (opened !== selection) return
      if (detail.trainingNotes) region.append(node('h3', 'Training notes'), node('p', detail.trainingNotes))
      if (detail.attendance.length) {
        const rows = node('ul')
        for (const row of detail.attendance) rows.append(node('li', row.className + ' · ' + row.sessionDate + ' · Session ' + (row.slot ?? 1) + ' · ' + row.attendees + ' recorded'))
        region.append(node('h3', 'Recorded attendance'), rows)
      }
      for (const group of ['equipment','documents']) {
        if (!detail[group].length) continue
        const rows = node('ul')
        for (const row of detail[group]) rows.append(node('li', (row.description ?? row.title) + ' · ' + (group === 'equipment' ? reportStatuses[row.status] : row.status.replaceAll('_', ' '))))
        region.append(node('h3', group[0].toUpperCase() + group.slice(1)), rows)
      }
    } catch (error) { if (error.status) say(error.message) }
  }
  await renderDrafts()
}

async function packJob(job) {
  if (!crewA(job.crew)) return
  const view = {id:job.id, vessel:job.vessel, crew:job.crew, status:job.status, instructorId:actor.id,
    startsOn:job.startsOn, endsOn:job.endsOn, version:job.version, annualCycle:job.annualCycle}
  await localData('readwrite', store => store.put({key:packKey, actorId:actor.id, practice:Boolean(config.practice), job:view, trainingToday:actor.trainingToday,
    expires:Date.now()+72*60*60*1000}), 'job-packs')
  say('Synthetic job downloaded. You can reopen it offline on this device.')
}

async function openPack() {
  if (previewRoles.some(role=>role.id === practiceRole) || ['fleet_manager','vessel'].includes(actor?.role)) {
    say('Reconnect to open the portal preview.')
    return
  }
  const pack = await localData('readonly', store => store.get(packKey), 'job-packs')
  if (!pack || pack.expires <= Date.now() || !pack.actorId.startsWith('demo-') || !crewA(pack.job?.crew)) {
    say('Connect to load your jobs. There is no valid offline practice pack on this device.')
    return
  }
  offlinePack = true
  config = {mode:'synthetic',practice:Boolean(pack.practice)}
  actor = {id:pack.actorId, role:'instructor',trainingToday:pack.trainingToday}
  jobs = [pack.job]
  opened = pack.job.id
  $('login').hidden = true
  $('workspace').hidden = false
  $('identity').textContent = 'Synthetic offline practice pack'
  say('Offline. Only this downloaded practice job is available.')
  await renderJobs()
}

const fleetName = id => ({'demo-north':'North Fleet','demo-south':'South Fleet'})[id] ?? String(id ?? '').toUpperCase()

function refreshFleetFilter() {
  const filter = $('fleet-filter')
  const selected = filter.value
  const ids = [...new Set([...season,...jobs].map(row=>row.fleetId).filter(Boolean))].sort()
  filter.replaceChildren(node('option','All Fleets'))
  filter.options[0].value = ''
  for (const id of ids) {
    const item = node('option',fleetName(id))
    item.value = id
    filter.append(item)
  }
  filter.value = ids.includes(selected) ? selected : ''
}

async function refresh() {
  const [nextJobs,nextSeason] = await Promise.all([
    get('/api/v1/jobs'), actor.role === 'customer' ? [] : get('/api/v1/scheduling/season')
  ])
  jobs = nextJobs
  season = nextSeason
  refreshFleetFilter()
  await renderJobs()
  const notices = $('schedule-notices')
  const loaded = actor.role === 'instructor' ? await get('/api/v1/scheduling/notices') : []
  const changes = navigator.onLine ? loaded : loaded.filter(change=>change.cohort === 'A')
  notices.hidden = changes.length === 0 || !$('resources-panel').hidden
  notices.replaceChildren(node('h2','Schedule Changes'), ...changes.map(change => node('p',
    change.vessel + ' · Crew ' + change.cohort + ' · ' + (change.proposalRejected ? 'Suggestion rejected' :
      change.assignmentEnded ? 'Assignment ended' :
      (cycleNames[change.status] ?? change.status) + ' · ' + change.startsOn + ' to ' + change.endsOn))))
}
async function renderJobs() {
  const filter = $('job-filter').value
  const fleet = $('fleet-filter').value
  const query = $('vessel-search').value.trim().toLowerCase()
  const matches = (vessel,crew) => (vessel + ' ' + crew).toLowerCase().includes(query)
  const seasonView = !offlinePack && actor.role !== 'customer' && ['season','available','unavailable','soon','pending'].includes(filter)
  let entries
  if (seasonView) {
    const groups = Map.groupBy(season.filter(slot=>(!fleet || slot.fleetId === fleet) &&
      (actor.role !== 'instructor' || navigator.onLine || slot.cohort === 'A')), slot => slot.vesselId)
    entries = [...groups.values()].flatMap(slots => {
      const status = ['available','in_progress','pending','completed'].find(value =>
        slots.some(slot => slot.availability === value)) ?? 'unavailable'
      if (filter === 'soon' && !slots.some(slot=>slot.comingSoon)) return []
      if (filter === 'pending' && !slots.some(slot=>['assigned','in_progress','pending'].includes(slot.trainingStatus))) return []
      if (['available','unavailable'].includes(filter) && filter !== status) return []
      const matching = slots.filter(slot => matches(slot.vessel,'Crew ' + slot.cohort) &&
        (filter !== 'soon' || slot.comingSoon))
      return matching.length ? [{vessel:slots[0].vessel,status,slots:matching}] : []
    }).sort((a,b) => Number(b.status === 'available') - Number(a.status === 'available') || a.vessel.localeCompare(b.vessel))
  } else {
    entries = jobs.filter(job => (actor.role !== 'instructor' || navigator.onLine || crewA(job.crew)) && (!fleet || job.fleetId === fleet) && matches(job.vessel,job.crew) && (offlinePack ||
      (filter === 'historical' ? job.year < config.planningYear :
        job.status === 'completed' && (actor.role === 'customer' || job.year === config.planningYear))))
      .sort((a,b) => (b.completedOn ?? '').localeCompare(a.completedOn ?? ''))
  }
  const list = $('jobs')
  list.replaceChildren()
  let selected
  const addEntry = (parent,id,title,detail,job,slot) => {
    const entry = button('', () => show(job,slot))
    entry.dataset.id = id
    entry.setAttribute('aria-pressed',String(id === opened))
    entry.append(node('strong',title),node('span',detail))
    parent.append(entry)
    if (id === opened) selected = {job,slot}
  }
  const byJob = new Map(jobs.map(job => [job.id,job]))
  for (const entry of entries) {
    if (!seasonView) {
      addEntry(list,entry.id,entry.vessel,entry.crew + ' · ' + trainingStatus(entry),entry)
      continue
    }
    const group = node('section')
    group.className = 'vessel-row'
    const identity = node('div')
    identity.className = 'vessel-name'
    identity.append(node('h3',entry.vessel),node('span',fleetName(entry.slots[0].fleetId)))
    group.append(identity)
    for (const slot of entry.slots) {
      const job = byJob.get(slot.jobId)
      const crew = node('section')
      crew.className = 'crew-cell'
      const dates = slot.startsOn && slot.endsOn ? slot.startsOn + ' – ' + slot.endsOn : slot.cohort === 'A' ? 'Dates optional' : 'Dates needed'
      const availability = slot.comingSoon ? 'Coming Soon' : availabilityNames[slot.windowStatus] ?? 'Unavailable'
      const badge = node('span',availability)
      badge.className = 'badge ' + (slot.windowStatus ?? 'unavailable')
      crew.append(node('strong','Crew ' + slot.cohort),node('span',dates),badge,
        node('span',slot.locked ? 'Crew A must be complete' : job ? trainingStatus(job) : 'Pending'))
      if (slot.proposalPending) crew.append(node('span','Approval pending'))
      if (actor.role === 'owner') {
        const verb = config.mode === 'synthetic' ? (slot.startsOn ? 'Edit Dates' : 'Add Dates') : 'View Dates'
        const edit = button(verb,async () => {
          opened = undefined
          const detail = $('detail')
          const edit = ++ownerEdit
          await annualSchedule({vesselId:slot.vesselId,cohort:slot.cohort},detail,edit)
          if (edit !== ownerEdit) return
          detail.focus({preventScroll:true})
          detail.scrollIntoView({block:'nearest'})
        })
        edit.setAttribute('aria-label',verb + ' for ' + slot.vessel + ' Crew ' + slot.cohort)
        crew.append(edit)
      } else if (slot.jobId || slot.canSuggest) {
        addEntry(crew,slot.vesselId + '-' + slot.cohort,slot.canSuggest ? 'Suggest Crew B Dates' : 'View Crew ' + slot.cohort,
          '',job,slot)
      }
      group.append(crew)
    }
    list.append(group)
  }
  if (!entries.length) list.append(node('p','No jobs match this view.'))
  if (selected) await show(selected.job,selected.slot)
  else {
    $('detail').replaceChildren(node('p','Select a crew to see its next steps.'))
    await renderDrafts()
  }
}

let resourceViewId = 0
async function openResources() {
  const view = ++resourceViewId
  const panel = $('resources-panel')
  panel.replaceChildren(node('p','Loading resources…'))
  showPanel('resources-panel')
  const title = $('workspace-title')
  title.tabIndex = -1
  title.focus()
  if (!navigator.onLine) {
    panel.replaceChildren(node('p','Reconnect to open SharePoint resources.'))
    return
  }
  try {
    const data = await get('/api/v1/instructor/resources')
    if (view !== resourceViewId || panel.hidden) return
    const caption = data.sample ? 'Practice preview. Documents open from the signed instructor workspace.' :
      'Opens in SharePoint with your Microsoft account. These resources require an internet connection.'
    panel.replaceChildren(node('p',caption))
    const groups = node('div')
    groups.className = 'resource-groups'
    for (const [category,rows] of Map.groupBy(data.resources,row=>row.category)) {
      const group = node('section')
      group.className = 'resource-group'
      group.append(node('h2',category))
      for (const [section,entries] of Map.groupBy(rows,row=>row.section)) {
        const list = node('ul')
        for (const row of entries) {
          const item = node('li')
          const format = node('span',row.format)
          format.className = 'badge'
          if (row.url) {
            const link = node('a',row.title)
            link.href = row.url
            link.target = '_blank'
            link.rel = 'noopener noreferrer'
            item.append(link,format)
          } else item.append(node('span',row.title),format)
          list.append(item)
        }
        if (section) {
          const details = node('details')
          details.append(node('summary',section),list)
          group.append(details)
        } else group.append(list)
      }
      groups.append(group)
    }
    panel.append(groups)
  } catch (error) {
    if (view !== resourceViewId || panel.hidden) return
    panel.replaceChildren(node('p',error.status === 403 ? 'These resources require an authorized instructor account.' :
      'Resources could not be loaded. Reconnect and try again.'))
  }
}

const requestReviewPath = '/api/v1/owner/practice-equipment-requests'
const requestReviewStatuses = {
  received:'Awaiting Approval',approved:'Approved',dispatched:'Dispatched',
  partially_returned:'Partially Returned',returned:'Returned',completed:'Completed',legacy:'Earlier Practice Receipt'
}

async function openEquipmentRequests() {
  const {requests} = await get(requestReviewPath)
  const panel = $('equipment-requests-panel')
  panel.replaceChildren(node('h2','Equipment Requests'),
    node('p','Practice Data · Approval, Dispatch and Returns'))
  showPanel('equipment-requests-panel')
  if (!requests.length) panel.append(node('p','No practice requests have been submitted.'))
  for (const request of requests) {
    const card = node('article')
    card.className = 'portal-vessel'
    const status = node('span',requestReviewStatuses[request.status])
    status.className = 'badge'
    card.append(node('h3',request.destination + ' · ' + request.reference),status)
    const apply = (title,action,line) => button(title,async ()=>{
      try {
        await get(requestReviewPath,{id:request.id,version:request.version,operationId:crypto.randomUUID(), action,
          lineId:line?.lineId,sourceId:line?.sourceId})
        say('')
        await openEquipmentRequests()
      } catch (error) {
        if (error.status === 409 || !error.status) await openEquipmentRequests()
        throw error
      }
    })
    const list = node('ul')
    list.className = 'portal-basket'
    for (const line of request.lines) {
      const row = node('li')
      row.append(node('strong',line.quantity + ' × ' + line.title))
      const detail = [line.asset ? line.asset.identifier ?? line.sourceId : null,line.unit,
        line.charge === 'no_charge' ? 'No Charge' : null,line.note].filter(Boolean)
      if (detail.length) row.append(node('p',detail.join(' · ')))
      if (line.asset && request.events.some(event=>event.action === 'return' && event.lineId === line.lineId)) {
        row.append(node('span','Original Asset Returned'))
      } else if (line.asset && ['dispatched','partially_returned'].includes(request.status)) {
        const control = apply('Record Practice Return','return',line)
        control.setAttribute('aria-label','Record practice return for '+(line.asset.identifier ?? line.sourceId))
        row.append(control)
      }
      list.append(row)
    }
    card.append(list)
    if (request.status === 'received') card.append(apply('Approve Practice Request','approve'))
    if (request.status === 'approved') card.append(apply('Record Practice Dispatch','dispatch'))
    panel.append(card)
  }
}

const previewRoles = [
  {id:'demo-fleet-grn',name:'Fleet Manager · GRN'},{id:'demo-fleet-asc',name:'Fleet Manager · ASC'},
  {id:'demo-vessel-northstar',name:'Vessel · Northstar'},{id:'demo-vessel-lake',name:'Vessel · Lake Meridian'}
]

async function openPortalPreview() {
  const preview = await get('/api/v1/portal-preview')
  const manager = preview.role === 'fleet_manager'
  const portalTitle = manager ? 'Fleet Manager' : 'Vessel Portal'
  $('workspace-title').textContent = manager ? preview.fleetId + ' Fleet' : preview.vessels[0].name
  $('product-name').textContent = portalTitle
  $('identity').textContent = 'Staging Preview · Sample Data'
  $('schedule-notices').hidden = true
  const panel = $('portal-panel')
  const tabs = node('nav')
  tabs.className = 'actions portal-nav'
  tabs.setAttribute('aria-label','Portal Views')
  const content = node('section')
  content.className = 'panel portal-content'
  const heading = node('h2')
  heading.tabIndex = -1
  const requestPanel = node('section')
  requestPanel.className = 'panel portal-request'
  requestPanel.hidden = true
  let current = preview.vessels[0]
  let currentView
  let picker
  if (manager) {
    picker = field('Vessel','input','portalVessel',{type:'search',value:current.name,autocomplete:'off',
      placeholder:'Search authorized vessels'})
    picker.className = 'portal-picker'
    const options = node('div')
    options.className = 'actions portal-options'
    options.hidden = true
    const selectVessel = vessel => {
      current = vessel
      input.value = vessel.name
      options.hidden = true
      if (currentView) showView(...currentView,false)
      input.focus()
      options.hidden = true
    }
    const filter = (query='') => {
      const choices = preview.vessels.filter(vessel=>vessel.name.toLowerCase().includes(query.trim().toLowerCase()))
      options.replaceChildren(...choices.map(vessel=>button(vessel.name,()=>selectVessel(vessel))))
      if (!choices.length) options.append(node('p','No authorized vessels match this search.'))
      options.hidden = false
    }
    const input = picker.firstElementChild
    input.addEventListener('focus',()=>filter())
    input.addEventListener('input',()=>filter(input.value))
    input.addEventListener('keydown',event=>{
      if (event.key !== 'Escape') return
      options.hidden = true
      input.value = current.name
    })
    const label = picker
    picker = node('section')
    picker.className = 'panel portal-vessel-picker'
    picker.append(label,options)
    picker.addEventListener('focusout',event=>{
      if (!picker.contains(event.relatedTarget)) {
        options.hidden = true
        input.value = current.name
      }
    })
  }
  const layout = node('div')
  layout.className = 'portal-layout'
  layout.append(content,requestPanel)

  const basketKey = 'ert-practice-basket:' + (config.practiceOwner ?? 'local') + ':' + actor.id + ':' + preview.year
  let saved
  try { saved = JSON.parse(sessionStorage.getItem(basketKey)) } catch {}
  let destination = preview.vessels.find(vessel=>vessel.id === saved?.destinationId)
  const catalog = new Map([...(destination?.items ?? []),...(destination?.kitContents ?? [])].map(item=>[item.id,item]))
  let basket = destination && Array.isArray(saved?.lines)
    ? saved.lines.map(line=>({...line,item:catalog.get(line.sourceId)})) : []
  let operationId = basket.length ? saved?.operationId : undefined
  let lastReceipt = saved?.receipt
  let sending = false
  const basketButton = button('Request Basket',()=>!basket.length && lastReceipt ? showReceipt() : showBasket())
  function rememberBasket() {
    if (!basket.length) destination = undefined
    basketButton.textContent = basket.length ? 'Request Basket (' + basket.length + ')' :
      lastReceipt ? 'Last Practice Receipt' : 'Request Basket'
    sessionStorage.setItem(basketKey,JSON.stringify({destinationId:destination?.id,operationId,
      lines:basket.map(({item,...line})=>line),receipt:lastReceipt}))
  }

  function showReceipt() {
    requestPanel.replaceChildren(node('h2','Practice Request Recorded'),
      node('p',lastReceipt.reference+' · '+lastReceipt.destination+' · '+lastReceipt.lineCount+' lines'),
      button('Close Request',()=>{requestPanel.hidden = true;heading.focus()}))
    requestPanel.hidden = false
    requestPanel.querySelector('button').focus()
  }

  function showBasket(review = false) {
    review ||= Boolean(operationId)
    const title = node('h2',review ? 'Review Request' : 'Request Basket')
    title.tabIndex = -1
    const lines = node('ul')
    lines.className = 'portal-basket'
    for (const [index,line] of basket.entries()) {
      const row = node('li')
      row.append(node('strong',line.quantity + ' × ' + line.title),
        node('p',[line.identifier,line.unit,line.charge === 'no_charge' ? 'No Charge' : null,line.note].filter(Boolean).join(' · ')))
      if (!review) {
        const actions = node('div')
        actions.className = 'actions'
        const edit = button('Edit',()=>requestPreview(destination,line.item,index))
        edit.setAttribute('aria-label','Edit '+line.title)
        const remove = button('Remove',()=>{
          basket.splice(index,1)
          rememberBasket()
          showBasket()
        })
        remove.setAttribute('aria-label','Remove '+line.title)
        actions.append(edit,remove)
        row.append(actions)
      }
      lines.append(row)
    }
    const actions = node('div')
    actions.className = 'actions'
    if (basket.length && review) {
      const submit = button(operationId ? 'Retry Practice Request' : 'Submit Practice Request',async ()=>{
        operationId ??= crypto.randomUUID()
        rememberBasket()
        sending = true
        showBasket(true)
        try {
          const result = await get('/api/v1/portal-preview/requests',{operationId,vesselId:destination.id,
            lines:basket.map(({sourceId,assignmentRevision,quantity,note,title})=>({sourceId,assignmentRevision,quantity,note,title}))})
          lastReceipt = {reference:result.reference,destination:result.destination,lineCount:result.lines.length}
          basket = []
          operationId = undefined
          rememberBasket()
          say('')
          showReceipt()
        } catch (error) {
          if ([404,412,422].includes(error.status)) {
            operationId = undefined
            rememberBasket()
          }
          sending = false
          showBasket(true)
          throw new Error(error.status ? error.message : 'Confirmation pending. Retry the saved request to retrieve its receipt.')
        } finally {
          sending = false
        }
      },true)
      submit.disabled = sending
      actions.append(submit)
      if (!operationId) actions.append(button('Edit Basket',()=>showBasket()))
    } else if (basket.length) actions.append(button('Review Request',()=>showBasket(true),true))
    actions.append(button('Close Basket',()=>{requestPanel.hidden = true;basketButton.focus()}))
    requestPanel.replaceChildren(title,node('p',destination ? 'Destination: '+destination.name : 'Your basket is empty.'))
    if (operationId) requestPanel.append(node('p','Confirmation pending. The destination and lines are locked until the server responds.'))
    requestPanel.append(lines,actions)
    requestPanel.hidden = false
    title.focus()
  }

  function requestPreview(vessel,item,index) {
    if (index !== undefined && !item && basket[index]?.sourceId) {
      throw new Error('This saved item is no longer in the vessel inventory. Remove it and choose an item from the current list.')
    }
    if (operationId) return showBasket(true)
    if (destination && destination.id !== vessel.id) {
      say('Finish or clear the basket for '+destination.name+' before adding items for '+vessel.name+'.')
      showBasket()
      return
    }
    const existing = index === undefined ? null : basket[index]
    const replacement = item && item.kind !== 'consumable'
    const title = node('h2',replacement ? 'Replacement Request' : 'Item Request')
    title.tabIndex = -1
    const fields = [
      field('Item','input','item',{required:true,value:existing?.title ?? item?.title ?? '',readOnly:Boolean(item),maxLength:100}),
      field('Quantity','input','quantity',{type:'number',min:1,max:replacement ? 1 : 100,required:true,readOnly:Boolean(replacement),value:existing?.quantity ?? 1}),
      field(replacement ? 'Replacement Reason' : 'Notes','textarea','note',{required:Boolean(replacement),maxLength:400,value:existing?.note ?? ''})
    ]
    const editor = form('Request Details',fields,data=>{
      const duplicate = item && basket.findIndex(line=>line.sourceId === item.id)
      if (typeof duplicate === 'number' && duplicate !== -1 && duplicate !== index) throw new Error('Edit the existing basket line for this item.')
      if (index === undefined && basket.length >= 12) throw new Error('Review one request with up to 12 lines.')
      destination = vessel
      const line = {item,sourceId:item?.id,assignmentRevision:item?.revision,identifier:item?.identifier,
        title:data.item.trim(),quantity:Number(data.quantity),unit:item?.unit ?? 'each',charge:item?.charge,note:data.note.trim()}
      if (index === undefined) basket.push(line)
      else basket[index] = line
      rememberBasket()
      showBasket()
    },{reset:false})
    editor.open = true
    editor.querySelector('button').textContent = index === undefined ? 'Add to Basket' : 'Save Line'
    requestPanel.replaceChildren(title,node('p','Destination: '+vessel.name),
      ...(replacement ? [node('p',item.identifier ?? 'Asset identifier unavailable')] : []),editor,
      button('Close Request',()=>{requestPanel.hidden = true; heading.focus()}))
    requestPanel.hidden = false
    title.focus()
  }

  function inventory() {
    const grid = node('div')
    grid.className = 'portal-vessel-grid'
    for (const vessel of [current]) {
      const group = node('section')
      group.className = 'portal-vessel'
      const vesselHeading = node('h3',vessel.name)
      group.append(vesselHeading)
      for (const [type,items] of Map.groupBy(vessel.items,item=>item.type ?? 'Unclassified Equipment')) {
        const category = node('section')
        const heading = node('h4',type)
        const ready = items.filter(item=>item.status === 'Ready').length
        const unknown = items.filter(item=>!item.status).length
        const summary = node('p',unknown ? ready + ' Ready · ' + unknown + ' Status Unknown' :
          ready + ' of ' + items.length + ' Ready')
        summary.className = 'portal-readiness'
        category.append(heading,summary)
        const rows = node('ul')
        rows.className = 'portal-items'
        for (const item of items) {
          const line = node('li')
          const itemLabel = node('div')
          const status = node('span',item.status ?? 'Status Unknown')
          status.className = item.status === 'Ready' ? 'badge available' : 'badge future'
          const identifier = item.identifier ?? 'Asset Identifier Unavailable'
          const identity = node('span',identifier)
          identity.className = 'portal-asset-identifier'
          itemLabel.append(node('strong',item.title ?? 'Equipment Name Unavailable'),identity,status)
          const request = button('Request Replacement',()=>requestPreview(vessel,item))
          request.setAttribute('aria-label','Request replacement for ' + item.title + ' · ' + (item.identifier ?? item.id))
          line.append(itemLabel,request)
          rows.append(line)
        }
        category.append(rows)
        if (type === 'First Aid' && vessel.kitContents?.length) {
          const details = node('details')
          details.className = 'portal-kit'
          details.append(node('summary','First Aid Kit Contents · Sample'))
          for (const product of vessel.kitContents) {
            const actions = node('div')
            actions.className = 'actions'
            actions.append(node('strong',product.title),node('span',product.charge === 'no_charge' ? 'No Charge' : 'Billable'),
              button('Add '+product.title,()=>requestPreview(vessel,product)))
            details.append(actions)
          }
          category.append(details)
        }
        group.append(category)
      }
      const general = button('Request an Item',()=>requestPreview(vessel))
      general.setAttribute('aria-label','Request an item for ' + vessel.name)
      group.append(general)
      grid.append(group)
    }
    content.append(grid)
  }

  function training() {
    const complete = current.training.filter(row=>row.status === 'Complete').length
    content.append(node('p',complete + ' of ' + current.training.length + ' crews complete for ' + current.name))
    for (const vessel of [current]) {
      const list = node('ul')
      for (const row of vessel.training) list.append(node('li','Crew ' + row.crew + ' · ' + row.status +
        (row.completedOn ? ' · ' + row.completedOn : '')))
      content.append(node('h3',vessel.name),list)
    }
  }

  function collectors() {
    content.append(node('p','Specimen collector status from the sample register.'))
    for (const vessel of [current]) {
      content.append(node('h3',vessel.name))
      if (!vessel.collectors.length) {
        content.append(node('p','No sample collector records.'))
        continue
      }
      const list = node('ul')
      for (const row of vessel.collectors) list.append(node('li',row.label + ' · ' + row.status +
        (row.expires ? ' through ' + row.expires : ' · expiration unavailable')))
      content.append(list)
    }
  }

  const views = manager ? [['Inventory',inventory],['Training',training],['Specimen Collectors',collectors]] :
    [['Inventory',inventory],['Resources',()=>content.append(node('p','Vessel guides will appear here after their source and access are verified.'))]]
  function showView(label,render,focus) {
    currentView = [label,render]
    for (const tab of tabs.children) if (tab !== basketButton) tab.setAttribute('aria-current',tab.textContent === label ? 'page' : 'false')
    requestPanel.hidden = true
    heading.textContent = label
    content.replaceChildren(heading)
    render()
    if (focus) heading.focus()
  }
  for (const [label,render] of views) tabs.append(button(label,()=>showView(label,render,true)))
  tabs.append(basketButton)
  panel.replaceChildren(...(picker ? [picker] : []),tabs,layout)
  showView(...views[0],false)
  showPanel('portal-panel')
  rememberBasket()
  if (operationId) showBasket(true)
}

async function boot() {
  config = await get('/api/v1/config')
  $('demo').hidden = config.mode !== 'synthetic'
  $('microsoft').hidden = config.mode !== 'sharepoint_readonly'
  const requestedView = new URLSearchParams(location.search).get('view')
  const schedulingLink = requestedView === 'annual-scheduling'
  const equipmentRequestsLink = Boolean(practiceRole && requestedView === 'equipment-requests')
  const returnView = equipmentRequestsLink ? 'equipment-requests-practice' : schedulingLink ? 'annual-scheduling' : practiceRole ? 'scheduling-practice' : null
  $('microsoft').href = '/auth/microsoft' + (returnView ? '?view='+returnView : '')
  $('key-label').hidden = config.local
  if (config.local) {
    const roles = $('demo').elements.namedItem('actorId')
    for (const role of previewRoles) {
      if ([...roles.options].some(option=>option.value === role.id)) continue
      const option = node('option',role.name)
      option.value = role.id
      roles.append(option)
    }
  }
  try {
    if (practiceRole) {
      const role = practiceRole
      practiceRole = null
      const signed = await get('/api/v1/me')
      if (signed.practiceAvailable) {
        practiceRole = role
        config = {...config,mode:'synthetic',practice:true,practiceOwner:signed.id,archiveDelivery:false}
      }
    }
    actor = await get('/api/v1/me')
  } catch (error) {
    if (error.status !== 401) throw error
    $('login').hidden = false
    $('workspace').hidden = true
    if (config.mode === 'locked') say('Staging is waiting for its identity and SharePoint settings.')
    if (config.mode !== 'synthetic') await localData('readwrite', store => store.clear(), 'job-packs').catch(() => {})
    return
  }
  offlinePack = false
  $('sign-out').hidden = false
  $('job-filter').options[0].textContent = config.planningYear + ' Schedule'
  $('job-filter').value = actor.role === 'customer' ? 'completed' : actor.role === 'instructor' ? sessionStorage.getItem(jobFilterKey()) ?? 'available' : 'season'
  $('owner-tools').hidden = actor.role !== 'owner'
  $('instructor-tools').hidden = actor.role !== 'instructor'
  const practiceControls = $('practice-controls')
  practiceControls.hidden = !actor.practiceAvailable
  practiceControls.replaceChildren()
  if (config.practice) {
    const selectRole = choice('Practice Role',[
      {id:'demo-owner',name:'Owner'},{id:'demo-instructor',name:'Assigned Instructor'},
      {id:'demo-other',name:'Other Instructor'},...previewRoles
    ],practiceRole)
    selectRole.lastChild.addEventListener('change',() => {
      sessionStorage.setItem('ert-practice-role',selectRole.lastChild.value)
      location.reload()
    })
    practiceControls.append(selectRole,button('Exit Practice',()=>{location.href = '/'}))
  } else if (actor.practiceAvailable) {
    practiceControls.append(button('Open Scheduling Practice',()=>{location.href = '/?practice=1'}))
  }
  $('equipment-tab').hidden = config.mode !== 'synthetic'
  $('equipment-requests-tab').hidden = actor.role !== 'owner' || !(config.practice || config.local && config.mode === 'synthetic')
  if (actor.role === 'fleet_manager' || actor.role === 'vessel') {
    $('login').hidden = true
    $('workspace').hidden = false
    await localData('readwrite',store=>store.clear(),'job-packs').catch(()=>{})
    await openPortalPreview()
    return
  }
  $('workspace-title').textContent = 'Vessel Jobs'
  $('product-name').textContent = 'Instructor Workspace'
  showPanel('job-workspace')
  await localData('readwrite', store => {
    const found = store.get(packKey)
    found.onsuccess = () => {
      if (found.result && (found.result.actorId !== actor.id || found.result.expires <= Date.now())) store.delete(packKey)
    }
    return found
  }, 'job-packs').catch(() => {})
  $('login').hidden = true
  $('workspace').hidden = false
  $('identity').textContent = actor.name + (config.mode === 'synthetic' ? ' · Practice data' : ' · SharePoint read-only')
  await localData('readwrite', store => {
    const cursor = store.openCursor()
    cursor.onsuccess = () => {
      const row = cursor.result
      if (!row) return
      if (row.value.expires <= Date.now()) row.delete()
      row.continue()
    }
    return cursor
  }).catch(() => say('Device draft storage is unavailable. Reconnect before recording training.'))
  await refresh()
  await sync()
  await renderDrafts()
  if (schedulingLink && actor.role === 'owner') await annualSchedule()
  if (equipmentRequestsLink && config.practice && actor.role === 'owner') await openEquipmentRequests()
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
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith('ert-practice-basket:')) sessionStorage.removeItem(key)
    }
    await Promise.allSettled([localData('readwrite', store => store.clear()),
      localData('readwrite', store => store.clear(), 'job-packs')])
    location.reload()
  } catch (error) { say(error.message) }
})
$('instructor-jobs-tab').addEventListener('click',()=>showPanel('job-workspace'))
$('resources-tab').addEventListener('click',()=>openResources())
$('job-tab').addEventListener('click', () => {
  showPanel('job-workspace')
})
$('job-filter').addEventListener('change', () => {
  selectJobFilter($('job-filter').value)
  renderJobs().catch(error => say(error.message))
})
$('fleet-filter').addEventListener('change', () => renderJobs().catch(error => say(error.message)))
$('vessel-search').addEventListener('input', () => renderJobs().catch(error => say(error.message)))
$('annual-tab').addEventListener('click', () => annualSchedule().catch(error => say(error.message)))
$('equipment-tab').addEventListener('click', () => equipmentInventory().catch(error => say(error.message)))
$('equipment-requests-tab').addEventListener('click', () => openEquipmentRequests().catch(error => say(error.message)))
addEventListener('online', () => {
  if (offlinePack) {
    boot().catch(error=>say(error.message))
    return
  }
  if (actor?.role === 'instructor' && !$('resources-panel').hidden) openResources()
  refresh().then(sync).then(renderDrafts).catch(error=>say(error.message))
})
addEventListener('offline', () => {
  if (actor?.role === 'instructor') {
    if (!$('resources-panel').hidden) {
      resourceViewId++
      $('resources-panel').replaceChildren(node('p','Reconnect to open SharePoint resources.'))
    }
    $('schedule-notices').replaceChildren()
    renderJobs().catch(error=>say(error.message))
  }
  say('Offline. Attendance drafts for an open Crew A job can be saved on this device.')
})
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
boot().catch(async () => {
  if (!navigator.onLine) {
    try { await openPack(); return } catch {}
  }
  say('Open the workspace while connected to load your authorized jobs.')
})
