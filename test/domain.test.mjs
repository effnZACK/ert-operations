import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID, generateKeyPairSync, sign} from 'node:crypto'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {actors, syntheticStore} from '../src/synthetic.mjs'
import {visible, inWindow} from '../src/domain.mjs'
import {createEntra, verifyIdToken} from '../src/entra.mjs'
import {createSharePointReader, reconcileTraining} from '../src/sharepoint.mjs'

const date = '2026-12-10'
const instructor = actors['demo-instructor']
const owner = actors['demo-owner']
const command = (action, data = {}, version = 1, jobId = 'job-101') =>
  ({jobId, action, data, version, operationId: randomUUID()})

test('retiring expenses keeps stored history and receipts across unrelated writes', () => {
  const seed = syntheticStore(':memory:')
  const snapshot = seed.snapshot()
  seed.close()
  const savedJob = snapshot.jobs.find(([id])=>id === 'job-101')
  const legacyReport = {date,cents:621,description:'Legacy practice row',status:'approved',
    submittedBy:instructor.id,decisions:[{status:'approved',on:date,by:owner.id,note:'Fixture'}]}
  const legacyReceipt = [owner.id,randomUUID(),'legacy-fixture-fingerprint','job-101',1]
  savedJob[1] = JSON.stringify({...JSON.parse(savedJob[1]),expenses:[legacyReport]})
  snapshot.receipts.push(legacyReceipt)
  const store = syntheticStore(':memory:',snapshot)
  try {
    assert.throws(()=>store.command(instructor,command('expense',legacyReport),date),{status:403})
    store.command(instructor,command('start'),date)
    const next = store.snapshot()
    assert.deepEqual(JSON.parse(next.jobs.find(([id])=>id === 'job-101')[1]).expenses,[legacyReport])
    assert.deepEqual(next.receipts[0],legacyReceipt)
  } finally {store.close()}
})

test('ASC keeps legacy Crew B in the flagged archive, and GRN requires both crews', async () => {
  const {seasonSchedule,trainingProgress} = await import('../src/annual.mjs')
  const asc = {vesselId:'vessel-3',vessel:'Lake Meridian',fleetId:'demo-south'}
  const grn = {vesselId:'vessel-1',vessel:'Northstar',fleetId:'demo-north'}
  const year = 2027
  const today = '2027-02-01'
  const done = (vessel,crew,id)=>({...vessel,id,year,crew,status:'completed',completedOn:today,
    startsOn:null,endsOn:null,version:2,attendance:[],equipment:[],documents:[],
    instructorId:actors['demo-other'].id})
  const records = [done(asc,'A Crew','asc-a'),done(asc,'B Crew','asc-b'),done(grn,'A Crew','grn-a')]
  assert.deepEqual(trainingProgress([asc,grn],records,year,today),
    {year,vessels:2,completedVessels:1,requiredCrews:3,completedCrews:2})
  assert.equal(trainingProgress([asc,grn],[...records,done(grn,'B Crew','grn-b')],year,today).completedVessels,2)
  assert.equal(trainingProgress([asc,grn],records,2028,'2028-02-01').completedCrews,0)
  assert.deepEqual(seasonSchedule([asc],records,owner,year,today,true).map(row=>row.cohort),['A'])
  assert.equal(visible(actors['demo-other'],records[1],today,records),false)
  const seed = syntheticStore(':memory:')
  const snapshot = seed.snapshot()
  seed.close()
  snapshot.jobs.push(...records.map(row=>[row.id,JSON.stringify(row)]))
  const store = syntheticStore(':memory:',snapshot)
  try {
    assert.throws(()=>store.command(actors['demo-other'],command('complete',{confirmed:true},2,'asc-b'),today),{status:404})
    assert.throws(()=>store.annual.suggestion(actors['demo-other'],asc.vesselId,year,today),{status:404})
    assert.throws(()=>store.annual.command(owner,{year,vesselId:asc.vesselId,cohort:'B',
      action:'assign',version:0,operationId:randomUUID(),data:{instructorId:actors['demo-other'].id}},today),{status:404})
    // Completion history is written by the legacy job writer, then restored with the existing snapshot tables.
    store.annual.recordCompletion(records[1],actors['demo-other'].id,today)
    const archived = store.annual.archive(year).completions.find(row=>row.jobId === 'asc-b')
    assert.equal(archived.reviewRequired,true)
    assert.equal(store.list().find(row=>row.id === 'asc-b').status,'completed')
  } finally {store.close()}
})

test('Coming Soon uses a seven-day calendar window and keeps locked Crew B hidden', async () => {
  const {seasonSchedule} = await import('../src/annual.mjs')
  const vessel = {vesselId:'vessel-1',vessel:'Northstar',fleetId:'demo-north'}
  const date = '2027-01-03'
  const job = {...vessel,year:2027,crew:'A Crew',status:'assigned',instructorId:instructor.id,endsOn:'2027-01-12'}
  const board = startsOn=>seasonSchedule([vessel],[{...job,startsOn},
    {...job,startsOn:'2027-01-07',crew:'B Crew'}],instructor,2027,date,true)
  assert.equal(board('2027-01-10')[0].comingSoon,true)
  assert.equal(board('2027-01-11')[0].comingSoon,false)
  assert.deepEqual(board('2027-01-10').map(row=>row.cohort),['A'])
})

test('rotation windows include both ends and preserve undated annual jobs', () => {
  assert.equal(inWindow({startsOn: date, endsOn: date}, date), true)
  assert.equal(inWindow({startsOn: date, endsOn: null}, date), false)
  assert.equal(inWindow({startsOn: null, endsOn: null}, date), true)
})

test('scope requires exact vessel and fleet, customer account and release', () => {
  const store = syntheticStore(':memory:')
  const [job, , other, released] = store.list()
  assert.equal(visible(instructor, other, date), false)
  assert.equal(visible(actors['demo-customer'], job, date), false)
  assert.equal(visible(actors['demo-customer'], released, date), true)
  assert.equal(visible({...actors['demo-customer'], customerId: 'elsewhere'}, released, date), false)
  assert.throws(() => store.command(instructor, command('assign', {instructorId: instructor.id}), date), {status: 403})
  assert.throws(() => store.command(owner, command('assign', {instructorId: 'demo-other'}), date), {status: 422})
  store.close()
})

test('replay survives service restart and changes cannot reuse an operation ID', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ert-receipt-'))
  try {
    const path = join(folder, 'store.sqlite')
    let store = syntheticStore(path)
    const start = command('start')
    assert.equal(store.command(instructor, start, date).replayed, false)
    const attendance = command('attendance', {sessionDate: date, attendees: 3, className: 'CPR'}, 2)
    store.command(instructor, attendance, date)
    assert.throws(() => store.command(instructor, command('complete', {confirmed: false}, 3), date), {status: 422})
    store.close()
    store = syntheticStore(path)
    assert.equal(store.command(instructor, attendance, date).replayed, true)
    assert.throws(() => store.command(instructor, {...attendance, data: {...attendance.data, attendees: 4}}, date), {status: 409})
    assert.throws(() => store.command({...instructor, scopes: []}, attendance, date), {status: 404})
    assert.equal(store.list()[0].attendance.length, 1)
    store.command(instructor, command('complete', {confirmed: true}, 3), date)
    store.command(owner, command('release', {confirmed: true}, 4), date)
    store.command(owner, command('reopen', {reason: 'Correct attendance'}, 5), date)
    assert.equal(store.list()[0].released, false)
    store.close()
  } finally { rmSync(folder, {recursive: true, force: true}) }
})

test('a stale version and invalid dates cannot overwrite approved schedule', () => {
  const store = syntheticStore(':memory:')
  assert.throws(() => store.command(owner, command('schedule', {startsOn:'2026-02-30', endsOn:date}), date), {status: 422})
  store.command(owner, command('schedule', {startsOn:date, endsOn:date}), date)
  assert.throws(() => store.command(instructor, command('start'), date), {status: 409})
  store.close()
})

test('Microsoft token must match signature, issuer, audience, tenant, nonce and time', () => {
  const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048})
  const key = {...publicKey.export({format:'jwk'}), kid:'fixture', use:'sig'}
  const tenant = '10000000-0000-0000-0000-000000000000'
  const clientId = '20000000-0000-0000-0000-000000000000'
  const oid = '30000000-0000-0000-0000-000000000000'
  const nonce = '123'
  const claims = {iss:'https://login.microsoftonline.com/' + tenant + '/v2.0', tid:tenant, aud:clientId, oid,
    nonce, sub:'fixture-user', exp:120, nbf:90}
  const create = (claims, alg = 'RS256') => {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
    const raw = encode({alg,kid:'fixture'}) + '.' + encode(claims)
    return raw + '.' + sign('RSA-SHA256', Buffer.from(raw), privateKey).toString('base64url')
  }
  const opts = {tenant, clientId, nonce}
  assert.equal(verifyIdToken(create(claims), [key], opts, 100), oid)
  for (const change of [{iss:'wrong'}, {tid:'wrong'}, {nonce:'wrong'}, {aud:'wrong'}, {exp:90}, {nbf:200}, {oid:'wrong'}]) {
    assert.throws(() => verifyIdToken(create({...claims, ...change}), [key], opts, 100), {status: 401})
  }
  assert.throws(() => verifyIdToken(create(claims,'none'), [key], opts, 100), {status: 401})
  assert.throws(() => verifyIdToken(create(claims), [], opts, 100), {status: 401})
})

const sourceFixture = {
  boats:[{id:'8',fields:{Title:'Test boat',PilotHouse:'private'}}],
  schedule:[{id:'24',fields:{BoatLookupLookupId:'8',Crew:'A',Year:2026,StartDate:date,EndDate:date}}],
  tracker:[{id:'7',fields:{ScheduleID:24,TrainingStatus:'In Progress',CompletedBy:'Not an identity'}}],
  fleetAssignments:[{id:'2',fields:{VesselLocationID:'81',Fleet:'fleet-fixture',EffectiveFrom:'2026-01-01'}}]
}
const mapping = {'8':'81'}
const grants = {'24':{actorId:'assigned', vesselId:'8', fleetId:'fleet-fixture', through:date}}

test('Graph only reads configured lists, joins IDs and rejects foreign pagination', async () => {
  const cfg = {site:'fixture.sharepoint.com,11111111-1111-1111-1111-111111111111,22222222-2222-2222-2222-222222222222',
    equipmentSite:'fixture.sharepoint.com,11111111-1111-1111-1111-111111111111,66666666-6666-6666-6666-666666666666',
    boats:'33333333-3333-3333-3333-333333333333', schedule:'44444444-4444-4444-4444-444444444444',
    tracker:'55555555-5555-5555-5555-555555555555', fleetAssignments:'77777777-7777-7777-7777-777777777777',
    vesselLocations:mapping, rotationAssignments:grants}
  const rows = Object.fromEntries(Object.entries(sourceFixture).map(([key, value]) => [cfg[key],value]))
  const calls = []
  const read = createSharePointReader(cfg, async () => 'fixture-token', async (url, params) => {
    assert.equal(url.origin,'https://graph.microsoft.com')
    assert.equal(params.method, undefined)
    assert.equal(params.headers.Authorization,'Bearer fixture-token')
    assert.equal(params.redirect,'error')
    assert.ok(url.searchParams.get('$expand').startsWith('fields($select='))
    assert.doesNotMatch(url.searchParams.get('$expand'),/PilotHouse|CompletedBy/)
    calls.push(url.pathname)
    return Response.json({value:rows[url.pathname.split('/').at(-2)]})
  })
  const result = await read(date)
  assert.deepEqual(result.jobs[0], {id:'24',vessel:'Test boat',vesselId:'8',fleetId:'fleet-fixture',crew:'A',
    startsOn:date,endsOn:date,year:2026,completedOn:null,status:'in_progress',
    released:false,claimable:false,instructorId:'assigned',version:null})
  assert.equal(calls.length,4)
  assert.ok(calls.find(path => path.includes(cfg.fleetAssignments)).includes(cfg.equipmentSite))
  assert.equal(Object.values(result.issues).every(n => n === 0), true)
  const foreign = createSharePointReader(cfg, async () => 'fixture-token', async url => {
    assert.equal(url.origin,'https://graph.microsoft.com')
    return Response.json({value:[], '@odata.nextLink':'https://example.com/metadata'})
  })
  await assert.rejects(foreign(date), {status:502})
})

test('missing, ambiguous and expired crosswalk entries fail closed for instructor', () => {
  const person = {id:'assigned',role:'instructor',scopes:[{vesselId:'8',fleetId:'fleet-fixture'}]}
  const valid = reconcileTraining(sourceFixture, mapping, grants, date)
  assert.equal(visible(person, valid.jobs[0], date),true)
  assert.equal(visible({...person,id:'same-fleet-instructor'},valid.jobs[0],date),false)
  const duplicate = {...sourceFixture,tracker:[...sourceFixture.tracker,...sourceFixture.tracker]}
  const noLink = reconcileTraining(sourceFixture,{},grants,date)
  const dup = reconcileTraining(duplicate,mapping,grants,date)
  const expired = reconcileTraining(sourceFixture,mapping,grants,'2026-12-11')
  const conflictingFleet = reconcileTraining({...sourceFixture,fleetAssignments:[
    ...sourceFixture.fleetAssignments,
    {id:'3',fields:{VesselLocationID:'81',Fleet:'other-fleet',EffectiveFrom:'2026-01-01'}}
  ]},mapping,grants,date)
  assert.equal(noLink.issues.missingFleetLinks,1)
  assert.equal(dup.issues.duplicateTracker,1)
  assert.equal(expired.issues.staleGrants,1)
  assert.equal(conflictingFleet.issues.ambiguousFleetLinks,1)
  for (const outcome of [noLink,dup,expired,conflictingFleet]) assert.equal(visible(person,outcome.jobs[0],date),false)
})

test('offline attendance batch is all-or-nothing and checks semantic duplicates', () => {
  const store = syntheticStore(':memory:')
  try {
    store.command(instructor,command('start'),date)
    const row = {className:'CPR',sessionDate:date,attendees:12,slot:1}
    const duplicate = command('attendance_batch',{entries:[row,row]},2)
    assert.throws(()=>store.command(instructor,duplicate,date),{status:409})
    assert.equal(store.list()[0].attendance.length,0)
    const batch = command('attendance_batch',{entries:[row,{...row,slot:2}]},2)
    store.command(instructor,batch,date)
    assert.equal(store.command(instructor,batch,date).replayed,true)
    assert.throws(()=>store.command(instructor,command('attendance',row,3),date),{status:409})
    assert.equal(store.list()[0].attendance.length,2)
  } finally {store.close()}
})

test('Entra code exchange binds PKCE, token nonce and immutable object assignment', async () => {
  const {privateKey,publicKey} = generateKeyPairSync('rsa',{modulusLength:2048})
  const tenant = '10000000-0000-0000-0000-000000000000'
  const clientId = '20000000-0000-0000-0000-000000000000'
  const oid = '30000000-0000-0000-0000-000000000000'
  const allowed = {id:'assigned',role:'instructor',scopes:[{fleetId:'fleet-fixture',vesselId:'8'}]}
  const ownerOid = '50000000-0000-0000-0000-000000000000'
  const signedOwner = {id:'owner',role:'owner',scopes:[]}
  const conf = {tenant,clientId,clientSecret:'fixture-only',origin:'https://ert.example.com',
    mapping:{[oid]:allowed,[ownerOid]:signedOwner}}
  const key = {...publicKey.export({format:'jwk'}),kid:'fixture',use:'sig'}
  let transaction
  const entra = createEntra(conf, async (url, options) => {
    if (url.endsWith('/keys')) return Response.json({keys:[key]})
    assert.equal(options.body.get('redirect_uri'),'https://ert.example.com/auth/callback')
    assert.equal(options.body.get('code_verifier'),transaction.verifier)
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
    const code = options.body.get('code')
    const actualOid = code === 'unknown-actor' ? '40000000-0000-0000-0000-000000000000' :
      code === 'owner-code' ? ownerOid : oid
    const now = Math.floor(Date.now()/1000)
    const raw = encode({alg:'RS256',kid:'fixture'}) + '.' + encode({
      iss:'https://login.microsoftonline.com/'+tenant+'/v2.0',aud:clientId,tid:tenant,
      oid:actualOid,sub:'test-subject',nonce:transaction.nonce,nbf:now-10,exp:now+90
    })
    return Response.json({id_token:raw+'.'+sign('RSA-SHA256',Buffer.from(raw),privateKey).toString('base64url')})
  })
  const start = entra.begin()
  transaction = start.transaction
  const link = new URL(start.url)
  assert.equal(link.searchParams.get('code_challenge_method'),'S256')
  assert.equal(link.searchParams.get('state'),transaction.state)
  assert.deepEqual(await entra.finish('test-code',transaction),allowed)
  const result = await entra.finish('owner-code',transaction)
  assert.match(result.planningProfile,/^[A-Za-z0-9_-]{43}$/)
  assert.equal(result.planningProfile,(await entra.finish('owner-code',transaction)).planningProfile)
  assert.equal(signedOwner.planningProfile,undefined)
  await assert.rejects(entra.finish('unknown-actor',transaction),{status:403})
})

test('owner equipment preserves leading zeros and changes location and history exactly once', () => {
  const store = syntheticStore(':memory:')
  const assetId = 'asset-101'
  assert.equal(store.equipment.list()[0].barcode, '000101')
  const move = {assetId, version:1, action:'move', operationId:randomUUID(), data:{destination:'Toledo Warehouse'}}
  assert.throws(() => store.equipment.command(instructor, move, date), {status:403})
  assert.equal(store.equipment.command(owner, move, date).replayed, false)
  assert.equal(store.equipment.command(owner, move, date).replayed, true)
  const asset = store.equipment.list()[0]
  assert.equal(asset.location,'Toledo Warehouse')
  assert.deepEqual(asset.history.map(row => [row.from,row.to]),[['Training storage','Toledo Warehouse']])
  assert.throws(() => store.equipment.command(owner,{...move,operationId:randomUUID()},date),{status:409})
  store.equipment.command(owner,{assetId,version:2,action:'inspect_extend',operationId:randomUUID(),data:{}},'2024-02-29')
  assert.equal(store.equipment.list()[0].expirationDate,'2025-02-28')
  assert.throws(() => store.equipment.command(owner,{assetId:'new',version:0,action:'create',operationId:randomUUID(),
    data:{barcode:'000101',title:'Duplicate',category:'Gas monitor',location:'Toledo Warehouse'}},date),{status:409})
  store.close()
})

test('annual rotations preserve approvals, enforce assignment scopes and keep historical completion', () => {
  const store = syntheticStore(':memory:')
  const commandCycle = (action,data,version,cohort = 'A',year = 2026) => ({
    operationId:randomUUID(),vesselId:'vessel-1',year,cohort,action,data,version
  })
  try {
    const request = commandCycle('request_dates',{contactKind:'fleet',contact:'Fleet scheduler'},0)
    const dates = {startsOn:date,endsOn:'2026-12-21'}
    assert.throws(() => store.annual.command(instructor,request,date),{status:403})
    assert.throws(() => store.annual.command(owner,{...request,year:2025},date),{status:409})
    store.annual.command(owner,request,date)
    assert.equal(store.annual.command(owner,request,date).replayed,true)
    assert.throws(() => store.annual.command(owner,commandCycle('record_dates',{...dates,startsOn:'2025-12-10'},1),date),{status:422})
    store.annual.command(owner,commandCycle('record_dates',dates,1),date)
    assert.equal(store.list()[0].startsOn,null)
    assert.deepEqual(store.annual.view(2026,date).cycles[0].flags,['unconfirmed'])
    assert.throws(() => store.annual.command(owner,commandCycle('assign',{instructorId:'demo-other'},2),date),{status:422})
    store.annual.command(owner,commandCycle('confirm_dates',{...dates,source:'Fleet scheduler reply'},2),date)
    assert.equal(store.list()[0].instructorId,instructor.id)
    assert.equal(store.list()[0].startsOn,date)
    const proposed = {...dates,endsOn:'2026-12-22'}
    store.annual.command(owner,commandCycle('record_dates',proposed,3),date)
    assert.equal(store.list()[0].endsOn,dates.endsOn)
    assert.deepEqual(store.annual.view(2026,date).cycles[0].flags,['revision_pending'])
    store.annual.command(owner,commandCycle('request_dates',{contactKind:'vessel',contact:'Captain'},0,'B'),date)
    const crewB = store.annual.view(2026,date).cycles.find(row => row.cohort === 'B')
    assert.equal(crewB.crewAContext.endsOn,dates.endsOn)
    assert.equal(crewB.startsOn,null)
    assert.deepEqual(store.annual.view(2027,'2027-01-10').cycles,[])
    store.command(instructor,command('start',{},2),date)
    const approved = commandCycle('confirm_dates',{...proposed,source:'Revised fleet reply'},4)
    assert.equal(store.annual.command(owner,approved,date).status,'revised')
    assert.equal(store.annual.command(owner,approved,date).replayed,true)
    assert.equal(store.list()[0].status,'in_progress')
    assert.equal(store.annual.notices(instructor).length,2)
    assert.deepEqual(store.annual.notices(actors['demo-other']),[])
    assert.deepEqual(store.annual.notices({...instructor,scopes:[]}),[])
    store.command(instructor,command('attendance',{className:'CPR',sessionDate:date,attendees:4},4),date)
    store.command(instructor,command('complete',{confirmed:true},5),date)
    assert.equal(store.annual.command(owner,commandCycle('complete_cycle',{jobId:'job-101'},5),date).status,'completed')
    assert.throws(() => store.annual.command(owner,commandCycle('record_dates',proposed,6),date),{status:409})
    assert.throws(() => store.command(owner,command('reopen',{reason:'Change history'},6),date),{status:409})
    assert.throws(() => store.command(owner,command('schedule',dates,1,'job-102'),'2027-01-01'),{status:409})
    const archive = store.annual.archive(2026)
    assert.equal(archive.completions.find(item => item.jobId === 'job-101').attendance[0].attendees,4)
    assert.equal(archive.events.find(item => item.kind === 'record_dates').record.status,'tentative')
    assert.equal(archive.completions.find(item => item.jobId === 'job-104').completedOn,'2026-01-15')
  } finally {store.close()}
})

test('rotation follow-up uses current-year records and closes completed cycles', async () => {
  const {rotationFollowUps,yearProjection,rotationRequest} = await import('../src/annual.mjs')
  const vessels = [{vesselId:'a',vessel:'Northstar'},{vesselId:'b',vessel:'Harbor Light'},{vesselId:'c',vessel:'Lake Meridian'}]
  const jobs = [
    {vesselId:'a',year:2025,crew:'A Crew',status:'assigned',endsOn:'2025-12-20'},
    {vesselId:'a',year:2026,crew:'Crew B',status:'completed'},
    {vesselId:'b',year:2026,crew:'A',status:'assigned',endsOn:'2026-12-01'},
    {vesselId:'b',year:2027,crew:'A',status:'assigned',endsOn:'2027-12-20'},
    {vesselId:'c',year:2026,crew:'A',status:'available'},
    {vesselId:'c',year:2026,crew:'A',status:'available'}
  ]
  const cycles = [{vesselId:'b',year:2026,cohort:'B',status:'tentative',request:{status:'awaiting_reply'}},
    {vesselId:'c',year:2026,cohort:'B',status:'confirmed'}]
  assert.deepEqual(rotationFollowUps(vessels,jobs,cycles,date).map(row=>[row.vesselId,row.cohort,row.reason,row.requestStatus]),
    [['b','A','outdated',null],['c','A','source_review',null]])
  const projection = yearProjection(jobs,date)
  assert.equal(projection[0].historical,true)
  assert.equal(projection[3].upcoming,true)
  assert.equal(projection[3].historical,false)
  assert.match(rotationRequest('Northstar',2026,'A','Fleet Scheduler').text,/Hi Fleet Scheduler,[\s\S]*2026 Crew A[\s\S]*still tentative/)
})

test('archive delivery targets one folder and never overwrites or forwards its token', async () => {
  const {createArchiveDelivery} = await import('../src/archive-delivery.mjs')
  const {annualPdf} = await import('../src/archive.mjs')
  const fixture = {driveId:'fixture_drive',folderId:'fixture_folder',uploadHost:'fixture.sharepoint.com'}
  const pdf = annualPdf({year:2026,events:[],completions:[]})
  const calls = []
  let upload = 'https://fixture.sharepoint.com/upload?opaque=fixture'
  let conflict = false
  let folderName = 'Annual Training Archives'
  let expectedName
  const archive = createArchiveDelivery(fixture,async ()=>'fixture-credential',async (url,options) => {
    calls.push({url:String(url),method:options.method})
    assert.equal(options.redirect,'error')
    if (options.method === 'GET') {
      assert.equal(url,'https://graph.microsoft.com/v1.0/drives/fixture_drive/items/fixture_folder?$select=id,name,folder,parentReference')
      assert.equal(options.headers.Authorization,'Bearer fixture-credential')
      return Response.json({id:'fixture_folder',name:folderName,folder:{},parentReference:{driveId:'fixture_drive'}})
    }
    if (options.method === 'POST') {
      assert.match(url,/^https:\/\/graph.microsoft.com\/v1.0\/drives\/fixture_drive\/items\/fixture_folder:\/ert-training-2026-/)
      assert.equal(options.headers.Authorization,'Bearer fixture-credential')
      const {item} = JSON.parse(options.body)
      expectedName = item.name
      assert.equal(item['@microsoft.graph.conflictBehavior'],'fail')
      return Response.json({uploadUrl:upload})
    }
    assert.equal(options.headers.Authorization,undefined)
    assert.equal(options.headers['Content-Range'],'bytes 0-' + (pdf.length-1) + '/' + pdf.length)
    assert.deepEqual(options.body,pdf)
    return Response.json({id:'fixture_item',name:expectedName,size:pdf.length},{status:conflict ? 409 : 201})
  })
  const delivered = await archive(2026,pdf)
  assert.equal(delivered.itemId,'fixture_item')
  assert.equal(delivered.name,'ert-training-2026-' + delivered.sha256 + '.pdf')
  conflict = true
  await assert.rejects(archive(2026,pdf),{status:409})
  upload = 'https://another.sharepoint.com/upload'
  await assert.rejects(archive(2026,pdf),{status:502})
  folderName = 'Other Documents'
  const writes = calls.filter(call=>call.method==='POST').length
  await assert.rejects(archive(2026,pdf),{status:502})
  assert.equal(calls.filter(call=>call.method==='POST').length,writes)
  assert.equal(calls.filter(call=>call.method==='PUT').length,2)
})

test('separate Entra certificate credentials sign short-lived assertions without client secrets', async () => {
  const {execFileSync} = await import('node:child_process')
  const {readFileSync} = await import('node:fs')
  const {constants,createHash,X509Certificate,verify} = await import('node:crypto')
  const {entraClientFields,configuredCredential} = await import('../src/entra-client.mjs')
  const folder = mkdtempSync(join(tmpdir(),'ert-test-certificate-'))
  try {
    const keyPath = join(folder,'fixture.key')
    const certPath = join(folder,'fixture.pem')
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-noenc','-days','1','-subj','/CN=ERT fixture',
      '-keyout',keyPath,'-out',certPath],{stdio:'ignore'})
    const certificate = readFileSync(certPath,'utf8')
    const privateKey = readFileSync(keyPath,'utf8')
    const client = 'staging-fixture'
    const tokenUrl = 'https://login.microsoftonline.com/fixture/oauth2/v2.0/token'
    const credential = configuredCredential({certificate,privateKey})
    assert.throws(()=>configuredCredential({certificate,privateKey,secret:'fixture'}),/one credential type/)
    const getFields = entraClientFields(client,tokenUrl,credential)
    const assertion = getFields()
    assert.equal(assertion.client_secret,undefined)
    const [header,payload,signature] = assertion.client_assertion.split('.')
    const decoded = value => JSON.parse(Buffer.from(value,'base64url').toString())
    const cert = new X509Certificate(certificate)
    assert.equal(decoded(header)['x5t#S256'],createHash('sha256').update(cert.raw).digest('base64url'))
    assert.equal(decoded(header).alg,'PS256')
    const claims = decoded(payload)
    assert.equal(claims.aud,tokenUrl)
    assert.equal(claims.sub,client)
    assert.equal(claims.exp-claims.nbf,120)
    assert.equal(verify('sha256',Buffer.from(header+'.'+payload),{key:cert.publicKey,
      padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:constants.RSA_PSS_SALTLEN_DIGEST},
    Buffer.from(signature,'base64url')),true)
    assert.notEqual(decoded(getFields().client_assertion.split('.')[1]).jti,claims.jti)
  } finally { rmSync(folder,{recursive:true,force:true}) }
})

test('grant helper pins the ERT reader, role and four approved lists', async () => {
  const {stagingListGrants} = await import('../scripts/staging-list-grants.mjs')
  const plan = await stagingListGrants([],null,()=>assert.fail('plan must run offline'))
  assert.equal(plan.length,4)
  assert.equal(new Set(plan.map(row=>row.site)).size,2)
  assert.ok(plan.every(row=>row.role==='read'))
  await assert.rejects(stagingListGrants(['grant','other'],'fixture'),/Use no arguments/)
  const calls = []
  let granted = false
  const {site,id,reader} = plan[0]
  const permission = {id:'fixture-read',roles:['read'],grantedToV2:{application:{id:reader}}}
  const request = async (url, options) => {
    assert.equal(url,'https://graph.microsoft.com/v1.0/sites/'+site+'/lists/'+id+'/permissions')
    assert.equal(options.redirect,'error')
    calls.push(options.method)
    if (options.method==='GET') return Response.json({value:granted?[permission]:[]})
    assert.deepEqual(JSON.parse(options.body),{roles:['read'],grantedToV2:{application:{id:reader}}})
    granted = true
    return Response.json(permission,{status:201})
  }
  assert.equal((await stagingListGrants(['grant','boats'],'fixture',request)).status,'created and verified')
  assert.equal((await stagingListGrants(['grant','boats'],'fixture',request)).status,'already granted')
  assert.deepEqual(calls,['GET','POST','GET','GET'])
  await assert.rejects(stagingListGrants(['grant','boats'],'fixture',async ()=>
    Response.json({value:[{...permission,roles:['write']}]})),/unexpected grant/)
  await assert.rejects(stagingListGrants(['grant','boats'],'fixture',async ()=>
    Response.json({value:[], '@odata.nextLink':'https://other.example'})),/listing is incomplete/)
})

test('configured SharePoint control must deny the same token before any approved read', async () => {
  const cfg = {site:'fixture.sharepoint.com,11111111-1111-1111-1111-111111111111,22222222-2222-2222-2222-222222222222',
    equipmentSite:'fixture.sharepoint.com,11111111-1111-1111-1111-111111111111,66666666-6666-6666-6666-666666666666',
    boats:'33333333-3333-3333-3333-333333333333', schedule:'44444444-4444-4444-4444-444444444444',
    tracker:'55555555-5555-5555-5555-555555555555', fleetAssignments:'77777777-7777-7777-7777-777777777777',
    deniedList:'88888888-8888-8888-8888-888888888888',deniedItem:'1'}
  const calls = []
  let status = 403
  const read = createSharePointReader(cfg,async ()=>'fixture-token',async (url,options)=>{
    assert.equal(url.origin,'https://graph.microsoft.com')
    assert.equal(options.headers.Authorization,'Bearer fixture-token')
    assert.equal(options.redirect,'error')
    const [, , , , , id, , item] = url.pathname.split('/')
    calls.push(id)
    if(id === cfg.deniedList) {
      assert.equal(item,cfg.deniedItem)
      assert.equal(url.searchParams.get('$select'),'id')
      return new Response(null,{status})
    }
    return Response.json({value:[]})
  })
  const forbidden = await read(date)
  assert.equal(forbidden.issues.outsideListDenied,true)
  assert.equal(forbidden.issues.outsideListStatus,403)
  assert.deepEqual(calls,[cfg.deniedList,cfg.boats,cfg.schedule,cfg.tracker,cfg.fleetAssignments])
  calls.length = 0
  status = 404
  assert.equal((await read(date)).issues.outsideListStatus,404)
  calls.length = 0
  status = 200
  await assert.rejects(read(date),{status:502,message:/Graph HTTP 200/})
  assert.deepEqual(calls,[cfg.deniedList])
  assert.throws(()=>createSharePointReader({...cfg,deniedList:cfg.boats},async ()=>'fixture-token'),/outside the approved SharePoint bindings/)
})

test('2027 cycles use inclusive dates and instructor suggestions require owner approval', async () => {
  const {seasonSchedule} = await import('../src/annual.mjs')
  const store = syntheticStore(':memory:')
  try {
    const owner = actors['demo-owner']
    const instructor = actors['demo-instructor']
    const prep = '2026-12-10'
    const vessel = {vesselId:'vessel-1',vessel:'Northstar',fleetId:'demo-north'}
    const board = date => seasonSchedule([vessel],store.list(),instructor,2027,date,true)
    let actionDay = prep
    const cycle = (actor,cohort,action,version,data = {}) => store.annual.command(actor,{
      vesselId:vessel.vesselId,year:2027,cohort,action,version,data,operationId:randomUUID()
    },actionDay,2027)
    const crewA = {startsOn:'2027-01-10',endsOn:'2027-01-12'}
    const crewB = {startsOn:'2027-02-10',endsOn:'2027-02-12'}
    assert.deepEqual(board(prep).map(row=>row.availability),['available'])
    assert.throws(()=>cycle(instructor,'B','suggest_crew_b',0,crewB),{status:404})
    assert.throws(()=>cycle(owner,'A','confirm_dates',0,{...crewA,startsOn:'2026-12-10'}),{status:422})
    cycle(owner,'A','assign',0,{instructorId:instructor.id})
    cycle(owner,'A','confirm_dates',1,crewA)
    assert.equal(board('2027-01-09')[0].availability,'unavailable')
    assert.equal(board('2027-01-10')[0].availability,'available')
    assert.equal(board('2027-01-12')[0].availability,'available')
    assert.equal(board('2027-01-13')[0].availability,'unavailable')
    const aJob = board('2027-01-10')[0].jobId
    const aCommand = (action,data) => store.command(instructor,command(action,data,
      store.list().find(job=>job.id === aJob).version,aJob),'2027-01-10',2027)
    assert.equal(board(prep)[1],undefined)
    assert.throws(()=>store.annual.suggestion(instructor,vessel.vesselId,2027),{status:404})
    aCommand('start',{})
    assert.throws(()=>cycle(instructor,'B','suggest_crew_b',0,crewB),{status:404})
    aCommand('complete',{confirmed:true})
    assert.equal(board('2027-01-09')[1],undefined)
    actionDay = '2027-01-10'
    assert.equal(board('2027-01-10')[1].canSuggest,true)
    assert.throws(()=>cycle(actors['demo-other'],'B','suggest_crew_b',0,crewB),{status:404})
    assert.throws(()=>cycle(instructor,'A','suggest_crew_b',2,crewB),{status:403})
    cycle(instructor,'B','suggest_crew_b',0,crewB)
    assert.equal(board('2027-02-11')[1].availability,'unavailable')
    assert.equal(store.annual.suggestion(instructor,vessel.vesselId,2027).suggestion.startsOn,crewB.startsOn)
    assert.throws(()=>cycle(instructor,'B','approve_suggestion',1),{status:403})
    assert.throws(()=>cycle(owner,'B','approve_suggestion',0),{status:409})
    cycle(owner,'B','approve_suggestion',1)
    cycle(owner,'B','assign',2,{instructorId:instructor.id})
    assert.equal(board('2027-02-11')[1].availability,'available')
    const revised = {startsOn:'2027-02-15',endsOn:'2027-02-20'}
    cycle(instructor,'B','suggest_crew_b',3,revised)
    assert.equal(board('2027-02-11')[1].availability,'available')
    assert.equal(board('2027-02-18')[1].availability,'unavailable')
    cycle(owner,'B','decline_suggestion',4)
    assert.equal(store.annual.suggestion(instructor,vessel.vesselId,2027).suggestion,null)
    const jobId = board('2027-02-11')[1].jobId
    const apply = (action,data) => store.command(instructor,command(action,data,
      store.list().find(job=>job.id === jobId).version,jobId),'2027-02-11',2027)
    apply('start',{})
    apply('attendance',{className:'CPR',sessionDate:'2027-02-11',attendees:5})
    apply('mark_pending',{})
    assert.equal(store.list().find(job=>job.id === jobId).markedPending,true)
    assert.equal(board('2027-02-11')[1].availability,'pending')
    apply('complete',{confirmed:true})
    assert.equal(board('2027-02-11')[1].availability,'completed')
    assert.equal(board('2027-02-13')[1].windowStatus,'unavailable')
    assert.equal(board('2027-02-11')[1].canSuggest,false)
    assert.throws(()=>apply('mark_pending',{}),{status:409})
    assert.equal(store.annual.archive(2027).completions.find(row=>row.crew === 'B Crew').attendance[0].attendees,5)
    assert.equal(store.annual.archive(2026).completions.length,1)
  } finally { store.close() }
})

test('shared planning drafts use one private blob and merge concurrent vessel updates', async () => {
  const {createRotationDraftStore} = await import('../src/rotation-drafts.mjs')
  const {fixtureBlob,blobFixture} = await import('./rotation-draft-fixture.mjs')
  const blob = blobFixture()
  const desktop = createRotationDraftStore(fixtureBlob,blob.request)
  const phone = createRotationDraftStore(fixtureBlob,blob.request)
  const owner = 'signed-fixture-owner'
  const dates = {A:{startsOn:'2027-02-20',endsOn:'2027-02-23'},B:null}
  for (const url of [fixtureBlob.replace('sp=rw','sp=rwd'),fixtureBlob.replace('sr=b','sr=c'),
    fixtureBlob.replace('/rotation-drafts-2027.json','/production.json'),fixtureBlob.replace('https:','http:')]) {
    assert.throws(()=>createRotationDraftStore(url,blob.request),/dedicated staging blob/)
  }
  assert.deepEqual(await desktop.read(owner),[])
  assert.equal((await desktop.save(owner,'1',0,dates)).version,1)
  assert.deepEqual((await phone.read(owner))[0].windows,dates)
  assert.equal((await phone.save(owner,'1',0,dates)).version,1)
  assert.equal(blob.writes(),1)
  await assert.rejects(phone.save(owner,'1',0,{A:null,B:null}),{status:409})
  await assert.rejects(phone.read('other-owner'),{status:503})
  await assert.rejects(phone.save(owner,'1',1,{A:{startsOn:'2027-02-29',endsOn:'2027-03-01'},B:null}),{status:422})
  await Promise.all([phone.save(owner,'2',0,dates),desktop.save(owner,'3',0,dates)])
  assert.deepEqual((await desktop.read(owner)).map(row=>row.vesselId).sort(),['1','2','3'])
  assert.equal((await desktop.save(owner,'1',1,{A:null,B:null})).version,2)
  await assert.rejects(phone.save(owner,'1',0,dates),{status:409})
  assert.equal((await phone.read(owner)).find(row=>row.vesselId === '1').windows.A,null)
})

test('2027 publication review preserves history and separates missing and blocked crew records', async () => {
  const {rotationPublicationReview} = await import('../src/rotation-publication-review.mjs')
  const vessels = [
    {vesselId:'1',vessel:'Northstar',fleetId:'north'},
    {vesselId:'2',vessel:'Harbor Light',fleetId:'north'},
    {vesselId:'3',vessel:'Lake Meridian',fleetId:null},
    {vesselId:'4',vessel:'Port Light',fleetId:'north'}
  ]
  const job = (vesselId, crew, extra = {}) => ({vesselId,crew,year:2027,status:'available',...extra})
  const jobs = [
    job('1','Crew A',{year:2026,status:'completed'}),
    job('1','Crew B',{status:'in_progress',instructorId:'fixture-instructor'}),
    job('2','Crew A'),job('2','A Crew'),
    job('2','Crew B',{startsOn:'2026-12-30',endsOn:'2027-01-02'}),
    job('4','Crew A'),job('4','Crew B',{status:'needs_review'}),
    job('4','Crew C'),job('1','Crew A',{year:null})
  ]
  const input = {vessels,jobs,issues:{invalidWindows:1,outsideListStatus:404}}
  const original = structuredClone(input)
  const report = rotationPublicationReview(input,2027)
  assert.equal(report.historyRows,1)
  assert.equal(report.unknownYearRows,1)
  assert.equal(report.unmatchedYearRows,1)
  assert.deepEqual(report.counts,{roster_ready:1,awaiting_crew_a:0,missing:0,existing:1,protected:1,duplicate:1,fleet_review:2,source_review:2})
  assert.deepEqual(report.sourceWarnings,{invalidWindows:1})
  assert.deepEqual(report.rows[0].slots,[{crew:'A',status:'roster_ready'},{crew:'B',status:'protected'}])
  assert.ok(!JSON.stringify(report).includes('fixture-instructor'))
  assert.deepEqual(input,original)
})
