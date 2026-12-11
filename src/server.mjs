import http from 'node:http'
import {readFile} from 'node:fs/promises'
import {createHash, timingSafeEqual} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {actors, syntheticStore, syntheticRoster} from './synthetic.mjs'
import {Fault, publicJob, visible, crewAComplete, applicableCrews, applicableJob} from './domain.mjs'
import {configuredCredential} from './entra-client.mjs'
import {createEntra, newToken} from './entra.mjs'
import {instructorResources} from './instructor-resources.mjs'
import {portalActors,portalPreview,submitPortalSample,checkPortalSampleAssignment} from './portal-preview.mjs'
import {portalRequestQueue,applyPortalRequestReview} from './portal-request-review.mjs'
import {categories, locations} from './equipment.mjs'
import {createArchiveDelivery} from './archive-delivery.mjs'
import {annualPdf} from './archive.mjs'
import {crewCode,seasonJobs,rotationFollowUps,seasonSchedule,yearProjection,trainingProgress} from './annual.mjs'
import {createSharePointReader, workloadToken} from './sharepoint.mjs'

import {createRotationDraftStore} from './rotation-drafts.mjs'

import {rotationPublicationReview} from './rotation-publication-review.mjs'

const files = new Map(Object.entries({
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/db.js': ['db.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
  '/sw.js': ['sw.js', 'text/javascript'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/ert-logo.webp': ['ert-logo.webp', 'image/webp']
}))
const policy = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:",
  "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'"
].join('; ')

function headers(res) {
  res.setHeader('Content-Security-Policy', policy)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
}

function send(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'})
  res.end(JSON.stringify(value))
}

function cookies(req, secure) {
  const name = secure ? '__Host-ert' : 'ert-local'
  const token = (req.headers.cookie ?? '').split('; ').find(value => value.startsWith(name + '='))?.slice(name.length + 1)
  return {token, set: (value, age) => name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age + (secure ? '; Secure' : '')}
}

function sameSecret(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false
  const x = Buffer.from(actual)
  const y = Buffer.from(expected)
  return x.length === y.length && timingSafeEqual(x, y)
}

async function body(req) {
  if ((req.headers['content-type'] ?? '').split(';')[0] !== 'application/json') throw new Fault(415, 'Use JSON')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 12000) throw new Fault(413, 'Request is too large')
    chunks.push(chunk)
  }
  let value
  try { value = JSON.parse(Buffer.concat(chunks).toString()) } catch { throw new Fault(400, 'Invalid JSON') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Fault(400, 'Use a JSON object')
  return value
}

function bounded(map, key, value, age) {
  const now = Date.now()
  for (const [id, entry] of map) if (entry.expires <= now) map.delete(id)
  if (map.size >= 2000) throw new Fault(503, 'Sign-in temporarily unavailable')
  map.set(key, {...value, expires: now + age})
}

function active(map, token) {
  const entry = map.get(token)
  if (entry?.expires > Date.now()) return entry
  map.delete(token)
}

function csvCell(value) {
  let clean = String(value ?? '')
  if (/^[\u0000-\u0020]*[=+\-@\t\r]/.test(clean)) clean = "'" + clean
  return '"' + clean.replaceAll('"', '""') + '"'
}

const safeId = /^[A-Za-z0-9_-]{1,100}$/
const operation = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export function createServer({mode, origin, demoKey, local = false, database = ':memory:', readJobs, entra, ownerIntegrationDigest, deliverArchive, rotationDrafts, clock = () => new Date(), planningYear, revision = 'local'}) {
  if (!['synthetic', 'sharepoint_readonly', 'locked'].includes(mode) ||
      (mode === 'synthetic' && !local && !(typeof demoKey === 'string' && demoKey.length >= 32)) ||
      (mode === 'sharepoint_readonly' && (!readJobs || !entra || local)) ||
      (rotationDrafts && (mode !== 'sharepoint_readonly' || planningYear !== 2027)) ||
      (ownerIntegrationDigest && !/^[a-f0-9]{64}$/.test(ownerIntegrationDigest))) {
    throw new Error('Unsafe or incomplete ERT runtime configuration')
  }
  const synthetic = mode === 'synthetic' ? syntheticStore(database) : null
  let localPortalRequests = []
  const sessions = new Map()
  const flows = new Map()
  const server = http.createServer(async (req, res) => {
    headers(res)
    let practiceDb
    try {
      const url = new URL(req.url, origin)
      const secure = origin.startsWith('https://')
      const cookie = cookies(req, secure)
      if (url.origin !== origin) throw new Fault(400, 'Invalid request origin')
      const practice = url.pathname.startsWith('/api/practice/v1/')
      const path = practice ? '/api/v1/' + url.pathname.slice('/api/practice/v1/'.length) : url.pathname
      let db = synthetic
      const calendarToday = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Chicago'}).format(clock())
      const scheduleYear = planningYear ?? Number(calendarToday.slice(0,4))
      const today = practice && scheduleYear > Number(calendarToday.slice(0,4)) ? scheduleYear + '-01-01' : calendarToday
      if (req.method === 'POST' && req.headers.origin !== origin) throw new Fault(403, 'Cross-origin request denied')
      if (req.method === 'GET' && path === '/healthz') return send(res, 200, {status: 'ok', mode, revision})
      if (req.method === 'GET' && path === '/api/v1/config') {
        return send(res,200,{mode,local,archiveDelivery:Boolean(db && deliverArchive),planningYear:scheduleYear})
      }
      if (req.method === 'POST' && path === '/auth/demo' && db) {
        const data = await body(req)
        const roles = local ? {...actors,...portalActors} : actors
        if (!Object.hasOwn(roles,data.actorId ?? '') || (!local && !sameSecret(data.key, demoKey))) {
          throw new Fault(401, 'Staging login rejected')
        }
        const token = newToken()
        sessions.delete(cookie.token)
        bounded(sessions, token, {actor: roles[data.actorId]}, 3600000)
        res.setHeader('Set-Cookie', cookie.set(token, 3600))
        return send(res, 200, {ok: true})
      }
      if (req.method === 'GET' && path === '/auth/microsoft' && entra) {
        const {transaction, url:authorizeUrl} = entra.begin()
        const token = newToken()
        const view = url.searchParams.get('view')
        const returnTo = view === 'annual-scheduling' ? '/?view=annual-scheduling' :
          view === 'scheduling-practice' ? '/?practice=1' :
          view === 'equipment-requests-practice' ? '/?practice=1&view=equipment-requests' : '/'
        bounded(flows, token, {...transaction,returnTo}, 300000)
        res.writeHead(302, {Location: authorizeUrl, 'Set-Cookie': cookie.set(token, 300)})
        return res.end()
      }
      if (req.method === 'GET' && path === '/auth/callback' && entra) {
        const flow = active(flows, cookie.token)
        flows.delete(cookie.token)
        if (!flow || !sameSecret(url.searchParams.get('state'), flow.state)) throw new Fault(401, 'Sign-in request expired')
        const actor = await entra.finish(url.searchParams.get('code'), flow)
        const token = newToken()
        bounded(sessions, token, {actor}, 3600000)
        res.writeHead(303, {Location: flow.returnTo, 'Set-Cookie': cookie.set(token, 3600)})
        return res.end()
      }
      if (req.method === 'POST' && path === '/auth/logout') {
        sessions.delete(cookie.token)
        res.setHeader('Set-Cookie', cookie.set('', 0))
        return send(res, 200, {ok: true})
      }
      if (req.method === 'GET' && files.has(path)) {
        const [name, mime] = files.get(path)
        const bytes = await readFile(new URL('../public/' + name, import.meta.url))
        res.writeHead(200, {'Content-Type': mime, 'Content-Length': bytes.length})
        return res.end(bytes)
      }
      if (!path.startsWith('/api/')) throw new Fault(404, 'Page unavailable')
      const snapshot = () => {
        if (!db) return readJobs(today)
        const jobs = db.list()
        const vessels = syntheticRoster(jobs).map(({vesselId,vessel,fleetId})=>({vesselId,vessel,fleetId}))
        return {jobs,vessels,issues:{}}
      }
      if (path === '/api/v1/integrations/command-center/summary') {
        if (practice || req.method !== 'GET' || !ownerIntegrationDigest || mode === 'locked') throw new Fault(404, 'Operation unavailable')
        const key = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/)?.[1]
        if (!key || !sameSecret(createHash('sha256').update(key).digest('hex'), ownerIntegrationDigest)) {
          throw new Fault(401, 'Integration authentication required')
        }
        const {jobs:allJobs, issues, vessels} = await snapshot()
        const jobs = allJobs.filter(applicableJob)
        return send(res, 200, {
          schemaVersion: 1, source: mode, available: jobs.filter(job => job.status === 'available').length,
          assigned: jobs.filter(job => job.status === 'assigned').length,
          inProgress: jobs.filter(job => job.status === 'in_progress').length,
          completed: jobs.filter(job => job.status === 'completed').length,
          dataQuality: issues, annualTraining:trainingProgress(vessels,jobs,scheduleYear,today)
        })
      }
      const signed = active(sessions, cookie.token)?.actor
      if (!signed) throw new Fault(401, 'Sign in to continue')
      const canPractice = Boolean(rotationDrafts && signed.role === 'owner' && signed.planningProfile)
      let actor = signed
      if (practice) {
        if (!canPractice) throw new Fault(403,'Owner practice access required')
        const role = req.headers['x-ert-practice-role']
        if (Object.hasOwn(portalActors,role ?? '')) actor = portalActors[role]
        else if (['demo-owner','demo-instructor','demo-other'].includes(role)) actor = actors[role]
        else throw new Fault(403,'Choose a practice role')
      }
      if (req.method === 'GET' && path === '/api/v1/me') return send(res,200,{
        id:actor.id,name:actor.name || (actor.role === 'owner' ? 'ERT owner' : 'Instructor'),role:actor.role,
        practiceAvailable:canPractice,trainingToday:db || practice ? today : undefined
      })
      if (['fleet_manager','vessel'].includes(actor.role)) {
        if (practice || local && db) {
          if (req.method === 'GET' && path === '/api/v1/portal-preview') {
            return send(res,200,portalPreview(actor,{year:scheduleYear,today,
              vesselId:url.searchParams.get('vessel'),itemId:url.searchParams.get('item')}))
          }
          if (req.method === 'POST' && path === '/api/v1/portal-preview/requests') {
            const input = await body(req)
            const submit = previous=>submitPortalSample(actor,input,previous,scheduleYear,today)
            if (practice) return send(res,200,await rotationDrafts.submitPortalSample(signed.planningProfile,submit))
            const {records,result} = submit(localPortalRequests)
            localPortalRequests = records
            return send(res,200,result)
          }
        }
        throw new Fault(404,'Operation unavailable')
      }
      if (path === '/api/v1/owner/practice-equipment-requests') {
        if (!(practice || local && db) || actor.role !== 'owner') throw new Fault(404,'Operation unavailable')
        if (req.method === 'GET') return send(res,200,portalRequestQueue(practice ?
          await rotationDrafts.readPortalSamples(signed.planningProfile) : localPortalRequests))
        if (req.method === 'POST') {
          const input = await body(req)
          const at = clock().toISOString()
          const apply = records=>applyPortalRequestReview(records,input,at,checkPortalSampleAssignment)
          if (practice) return send(res,200,await rotationDrafts.submitPortalSample(signed.planningProfile,apply))
          const {records,result} = apply(localPortalRequests)
          localPortalRequests = records
          return send(res,200,result)
        }
        throw new Fault(404,'Operation unavailable')
      }
      if (path.startsWith('/api/v1/portal-preview')) throw new Fault(404,'Operation unavailable')
      if (path === '/api/v1/instructor/resources') {
        if (req.method !== 'GET') throw new Fault(404,'Operation unavailable')
        return send(res,200,instructorResources(actor,practice || mode === 'synthetic'))
      }
      if (practice && req.method === 'GET') {
        practiceDb = syntheticStore(':memory:',await rotationDrafts.readPractice(signed.planningProfile))
        db = practiceDb
      }
      const mutate = run => practice ? rotationDrafts.updatePractice(signed.planningProfile,snapshot => {
        const fixture = syntheticStore(':memory:',snapshot)
        try { return {result:run(fixture),snapshot:fixture.snapshot()} }
        finally { fixture.close() }
      }) : run(db)
      const canWrite = Boolean(db || practice)
      const scheduleCommand = async () => {
        const input = await body(req)
        if (!safeId.test(input.vesselId ?? '') || !operation.test(input.operationId ?? '') ||
            !Number.isSafeInteger(input.version) || !input.data ||
            typeof input.data !== 'object' || Array.isArray(input.data)) throw new Fault(422,'Scheduling fields are incomplete')
        return input
      }
      if (path === '/api/v1/scheduling/season' && req.method === 'GET') {
        const {jobs,vessels = []} = await snapshot()
        const cycles = db ? db.annual.archive(scheduleYear).cycles : []
        return send(res,200,seasonSchedule(vessels,jobs,actor,scheduleYear,today,Boolean(db),cycles))
      }
      if (path === '/api/v1/scheduling/crew-b-suggestion') {
        if (!canWrite || actor.role !== 'instructor') throw new Fault(403,'Instructor staging access required')
        if (req.method === 'GET') return send(res,200,db.annual.suggestion(
          actor,url.searchParams.get('vesselId'),scheduleYear,today))
        if (req.method === 'POST') {
          const input = await scheduleCommand()
          if (input.action !== 'suggest_crew_b') throw new Fault(403,'Only Crew B suggestions are accepted')
          return send(res,200,await mutate(store=>store.annual.command(actor,input,today,scheduleYear)))
        }
      }
      if (path === '/api/v1/scheduling/crew-a-dates' && req.method === 'POST') {
        if (!canWrite || actor.role !== 'instructor') throw new Fault(403,'Instructor staging access required')
        const input = await scheduleCommand()
        if (input.cohort !== 'A' || input.action !== 'record_crew_a_dates') throw new Fault(403,'Only Crew A dates are accepted')
        return send(res,200,await mutate(store=>store.annual.command(actor,input,today,scheduleYear)))
      }
      if (path === '/api/v1/scheduling/notices' && req.method === 'GET') {
        return send(res, 200, db && actor.role === 'instructor' ? db.annual.notices(actor,today) : [])
      }
      if (path === '/api/v1/owner/scheduling/drafts') {
        if (actor.role !== 'owner' || !actor.planningProfile) throw new Fault(403,'Owner draft access required')
        if (!rotationDrafts) throw new Fault(404,'Shared drafts are disabled')
        if (req.method !== 'GET' && req.method !== 'POST') throw new Fault(404,'Operation unavailable')
        const {vessels = []} = await snapshot()
        const roster = new Map(vessels.map(row=>[row.vesselId,row]))
        const showDraft = row => applicableCrews(roster.get(row.vesselId).fleetId).includes('B') ? row :
          {...row,windows:{...row.windows,B:null}}
        if (req.method === 'GET') {
          return send(res,200,(await rotationDrafts.read(actor.planningProfile)).filter(row=>roster.has(row.vesselId)).map(showDraft))
        }
        const input = await body(req)
        if (input.year !== scheduleYear) throw new Fault(422,'Drafts are limited to the 2027 planning year')
        if (!roster.has(input.vesselId)) throw new Fault(404,'Vessel unavailable')
        const preserveB = !applicableCrews(roster.get(input.vesselId).fleetId).includes('B')
        if (preserveB && input.windows?.B != null) throw new Fault(422,'Crew B does not apply to this vessel')
        return send(res,200,showDraft(await rotationDrafts.save(actor.planningProfile,input.vesselId,input.version,input.windows,{preserveB})))
      }
      if (path === '/api/v1/owner/scheduling/archive-delivery') {
        if (!db || actor.role !== 'owner') throw new Fault(403,'Owner archive access required')
        if (req.method !== 'POST' || !deliverArchive) throw new Fault(404,'Archive delivery is disabled')
        const input = await body(req)
        const year = input.year
        if (!Number.isInteger(year) || year < 2000 || year > Number(today.slice(0,4))) {
          throw new Fault(422,'Choose a current or historical training year')
        }
        const archive = db.annual.archive(year)
        if (!archive.events.length && !archive.completions.length) throw new Fault(422,'There is no training history for this year')
        return send(res,200,await deliverArchive(year,annualPdf(archive)))
      }
      if (path === '/api/v1/owner/scheduling') {
        if (actor.role !== 'owner') throw new Fault(403, 'Owner scheduling access required')
        if (req.method === 'GET') {
          const year = Number(url.searchParams.get('year') ?? scheduleYear)
          if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Fault(422, 'Enter a training year')
          const format = url.searchParams.get('archive')
          if (!db) {
            if (format) throw new Fault(403,'Archive export is available in synthetic staging')
            const {vessels = [],jobs,issues} = await snapshot()
            const activeYear = scheduleYear
            const cycles = yearProjection(jobs.filter(job => job.year === year && applicableJob(job)),today).map(job => ({
              vesselId:job.vesselId,cohort:crewCode(job.crew),
              status:job.status === 'completed' ? 'completed' : 'tentative', startsOn:job.startsOn,endsOn:job.endsOn,
              flags:job.status === 'completed' ? [] : [...new Set([...job.flags,'unconfirmed'])]
            }))
            return send(res,200,{year,activeYear,writable:false,vessels:vessels.map(vessel=>
              ({...vessel,applicableCrews:applicableCrews(vessel.fleetId),crewBLocked:!crewAComplete(vessel,year,jobs,today)})),cycles,
              progress:trainingProgress(vessels,jobs,year,today),
              planningProfile:year === activeYear ? actor.planningProfile : undefined,
              sharedDrafts:Boolean(year === activeYear && rotationDrafts && actor.planningProfile),
              publicationReview:year === activeYear ? rotationPublicationReview({vessels,jobs,issues},year,today) : undefined,
              followUps:year === activeYear ? rotationFollowUps(vessels,jobs,[],today,year) : []})
          }
          if (format === 'pdf') {
            const file = annualPdf(db.annual.archive(year))
            res.writeHead(200, {'Content-Type':'application/pdf',
              'Content-Disposition':'attachment; filename="ert-training-' + year + '-staging.pdf"'})
            return res.end(file)
          }
          return send(res,200,format === 'json' ? db.annual.archive(year) : db.annual.view(year,today,scheduleYear))
        }
        if (req.method === 'POST') {
          if (!canWrite) throw new Fault(403,'Scheduling changes are available in synthetic staging')
          const input = await scheduleCommand()
          return send(res,200,await mutate(store=>store.annual.command(actor,input,today,scheduleYear)))
        }
      }
      if (path === '/api/v1/owner/equipment-reports') {
        if (actor.role !== 'owner' || !canWrite) throw new Fault(403,'Synthetic owner equipment access required')
        if (req.method === 'GET') return send(res,200,db.equipmentReports(actor))
        if (req.method === 'POST') {
          const data = await body(req)
          if (!safeId.test(data.jobId ?? '') || !operation.test(data.operationId ?? '') ||
              !Number.isSafeInteger(data.version) || data.version < 0 ||
              !Number.isSafeInteger(data.reportNumber) || data.reportNumber < 1) {
            throw new Fault(422,'Equipment review fields are incomplete')
          }
          return send(res,200,await mutate(store=>store.reviewEquipment(actor,data,today)))
        }
      }
      if (path === '/api/v1/owner/equipment') {
        if (actor.role !== 'owner' || !canWrite) throw new Fault(403, 'Synthetic owner equipment access required')
        if (req.method === 'GET') return send(res, 200, {assets:db.equipment.list(), categories, locations})
        if (req.method === 'POST') {
          const data = await body(req)
          if (!safeId.test(data.assetId ?? '') || !safeId.test(data.action ?? '') ||
              !operation.test(data.operationId ?? '') || !Number.isSafeInteger(data.version) ||
              !data.data || typeof data.data !== 'object' || Array.isArray(data.data)) {
            throw new Fault(422, 'Equipment command fields are incomplete')
          }
          return send(res, 200, await mutate(store=>store.equipment.command(actor,data,today)))
        }
      }
      if (req.method === 'POST' && path === '/api/v1/commands') {
        if (!canWrite) throw new Fault(403, 'SharePoint connection is read-only')
        const data = await body(req)
        if (!safeId.test(data.jobId ?? '') || !safeId.test(data.action ?? '') ||
            !operation.test(data.operationId ?? '') || !Number.isSafeInteger(data.version) ||
            !data.data || typeof data.data !== 'object' || Array.isArray(data.data)) {
          throw new Fault(422, 'Command fields are incomplete')
        }
        return send(res, 200, await mutate(store=>store.command(actor,data,today,scheduleYear)))
      }
      if (req.method !== 'GET') throw new Fault(404, 'Operation unavailable')
      const list = async (includeRoster = false) => {
        const {jobs,vessels = []} = await snapshot()
        const rows = includeRoster && db ? seasonJobs(vessels,jobs,scheduleYear,true) : jobs
        return yearProjection(db ? rows : rows.map(job => ({...job,sourceConfirmationUnknown:true})),today)
      }
      if (path === '/api/v1/jobs') {
        const jobs = await list(true)
        return send(res, 200, jobs.filter(job => visible(actor, job, today,jobs)).map(job => { const view = publicJob(job); if (actor.role === "customer") delete view.instructorId; if (job.historical !== undefined) Object.assign(view,{historical:job.historical,upcoming:job.upcoming,flags:job.flags}); return view }))
      }
      if (path === '/api/v1/owner/reconciliation') {
        if (actor.role !== 'owner') throw new Fault(403, 'Owner access required')
        return send(res, 200, (await snapshot()).issues)
      }
      if (path === '/api/v1/owner/queue') {
        if (actor.role !== 'owner') throw new Fault(403, 'Owner access required')
        const jobs = await list()
        return send(res, 200, {open: jobs.filter(job => !job.historical && !job.upcoming).length,
          equipment: jobs.reduce((total, job) => total + (job.equipment ?? []).filter(report=>report.status !== 'resolved').length, 0)})
      }
      const match = path.match(/^\/api\/v1\/jobs\/([\w-]{1,100})\/(training-log|details)$/)
      if (!match) throw new Fault(404, 'Operation unavailable')
      const jobs = await list(true)
      const job = jobs.find(job => job.id === match[1])
      if (!job || !visible(actor, job, today,jobs)) throw new Fault(404, 'Job unavailable')
      if (actor.role === 'customer') throw new Fault(403, 'Approved summary only')
      if (match[2] === 'details') {
        return send(res, 200, {...publicJob(job), attendance: job.attendance ?? [], trainingNotes: job.trainingNotes ?? '',
          equipment: (job.equipment ?? []).map(({description,status,barcode})=>({description,status,barcode})),
          documents: job.documents ?? []})
      }
      if (!db || job.status !== 'completed') throw new Fault(409, 'A completed training log is required')
      const rows = url.searchParams.get('format') !== 'sessions'
        ? [['Vessel', 'Crew', 'Class', 'Date', 'Attendance count'], ...job.attendance.map(row =>
          [job.vessel, job.crew, row.className, row.sessionDate, row.attendees])]
        : [['Vessel', 'Crew', 'Class', 'Date', 'Session', 'Attendance count'], ...job.attendance.map(row =>
          [job.vessel, job.crew, row.className, row.sessionDate, row.slot ?? 1, row.attendees])]
      res.writeHead(200, {'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="ert-training-log.csv"'})
      return res.end(rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n')
    } catch (error) {
      if (!res.headersSent) send(res, error.status ?? 500, {error: error.status ? error.message : 'Unexpected server error'})
      else res.end()
    } finally { practiceDb?.close() }
  })
  server.on('close', () => synthetic?.close())
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  const local = !env.RENDER && !env.ERT_MODE
  const port = Number(env.PORT ?? 3000)
  const mode = env.ERT_MODE || (local ? 'synthetic' : 'locked')
  const origin = new URL(env.ERT_ORIGIN || env.RENDER_EXTERNAL_URL || 'http://localhost:' + port).origin
  if (!local && mode !== 'locked' && !origin.startsWith('https://')) throw new Error('Configure the HTTPS ERT origin')
  const credential = prefix => configuredCredential({secret:env[prefix + '_SECRET'],
    certificate:env[prefix + '_CERTIFICATE'],privateKey:env[prefix + '_PRIVATE_KEY']})
  const entra = mode === 'sharepoint_readonly' && createEntra({
    tenant: env.ERT_ENTRA_TENANT, clientId: env.ERT_ENTRA_CLIENT, credential:credential('ERT_ENTRA'),
    mapping: JSON.parse(env.ERT_ENTRA_ACTORS ?? '{}'), origin
  })
  const readJobs = mode === 'sharepoint_readonly' && createSharePointReader({...JSON.parse(env.ERT_GRAPH_LISTS ?? '{}'),deniedList:env.ERT_GRAPH_DENIED_LIST,deniedItem:env.ERT_GRAPH_DENIED_ITEM},
    workloadToken(env.ERT_ENTRA_TENANT, env.ERT_GRAPH_CLIENT, credential('ERT_GRAPH')))
  let deliverArchive
  if (env.ERT_ARCHIVE_MODE) {
    if (mode !== 'synthetic' || env.ERT_ARCHIVE_MODE !== 'synthetic' ||
        [env.ERT_ENTRA_CLIENT,env.ERT_GRAPH_CLIENT].includes(env.ERT_ARCHIVE_CLIENT)) {
      throw new Error('Archive delivery requires a separate identity and a synthetic staging runtime')
    }
    deliverArchive = createArchiveDelivery({driveId:env.ERT_ARCHIVE_DRIVE,folderId:env.ERT_ARCHIVE_FOLDER,
      uploadHost:env.ERT_ARCHIVE_HOST},workloadToken(env.ERT_ENTRA_TENANT,env.ERT_ARCHIVE_CLIENT,credential('ERT_ARCHIVE')))
  }
  const rotationDrafts = env.ERT_ROTATION_DRAFT_BLOB_SAS_URL
    ? createRotationDraftStore(env.ERT_ROTATION_DRAFT_BLOB_SAS_URL) : undefined
  const server = createServer({mode, origin, local, deliverArchive, rotationDrafts, database: env.ERT_SYNTHETIC_DATABASE ?? ':memory:',
    planningYear: 2027, demoKey: env.ERT_DEMO_KEY, entra, readJobs, ownerIntegrationDigest: env.ERT_COMMAND_CENTER_DIGEST, revision: env.RENDER_GIT_COMMIT ?? 'local'})
  process.on('SIGTERM', () => server.close())
  server.listen(port, local ? '127.0.0.1' : '0.0.0.0', () => console.log('ERT server listening on port', port))
}
