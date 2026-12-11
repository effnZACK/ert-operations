import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from '../src/server.mjs'
import {createRotationDraftStore} from '../src/rotation-drafts.mjs'
import {fixtureBlob,blobFixture} from './rotation-draft-fixture.mjs'

const origin = 'http://localhost'
const bridgeKey = 'fixture-command-center-key-for-test-only'
const server = createServer({mode:'synthetic',local:true,origin,clock:()=>new Date('2026-12-10T18:00:00Z'),
  ownerIntegrationDigest:createHash('sha256').update(bridgeKey).digest('hex')})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const address = 'http://127.0.0.1:' + server.address().port
try {
  async function call(path, {cookie, data, source = origin, bearer} = {}) {
    const headers = cookie ? {Cookie:cookie} : {}
    if (bearer) headers.Authorization = 'Bearer ' + bearer
    let init = {headers}
    if (data !== undefined) init = {method:'POST', headers:{...headers, Origin:source,'Content-Type':'application/json'},body:JSON.stringify(data)}
    return fetch(address + path, init)
  }
  async function login(actorId) {
    const response = await call('/auth/demo',{data:{actorId}})
    assert.equal(response.status,200)
    return response.headers.get('set-cookie').split(';')[0]
  }
  function event(action,data,version,operationId=randomUUID()) {
    return {action,data,version,operationId,jobId:'job-101'}
  }
  assert.equal((await call('/healthz')).status,200)
  assert.equal((await call('/api/v1/jobs')).status,401)
  assert.equal((await call('/manifest.webmanifest')).status,200)
  const logo = await call('/ert-logo.webp')
  assert.equal(logo.headers.get('content-type'),'image/webp')
  assert.equal(createHash('sha256').update(Buffer.from(await logo.arrayBuffer())).digest('hex'),
    '42379f160215b7c978bbac1f04f398a87d5eaa8e4891fd0ef31342e466c229c0')
  const cookie = await login('demo-instructor')
  const owner = await login('demo-owner')
  const summaryPath = '/api/v1/integrations/command-center/summary'
  assert.equal((await call(summaryPath,{cookie:owner})).status,401)
  assert.equal((await call(summaryPath,{bearer:'incorrect'})).status,401)
  const shared = await (await call(summaryPath,{bearer:bridgeKey})).json()
  assert.deepEqual(Object.keys(shared).sort(),['annualTraining','assigned','available','completed','dataQuality','inProgress','schemaVersion','source'])
  assert.equal(shared.inProgress,1)
  assert.equal(shared.annualTraining.requiredCrews,5)
  assert.equal((await call('/api/v1/jobs',{bearer:bridgeKey})).status,401)
  assert.equal((await call(summaryPath,{bearer:bridgeKey,data:{}})).status,404)
  const schedule = '/api/v1/owner/scheduling'
  assert.equal((await call(schedule,{bearer:bridgeKey})).status,401)
  assert.equal((await call(schedule,{cookie})).status,403)
  assert.equal((await call(schedule+'?archive=pdf',{cookie})).status,403)
  const annual = (action,data,version) => ({action,data,version,operationId:randomUUID(),
    year:2026,vesselId:'vessel-2',cohort:'B'})
  const followUps = (await (await call(schedule,{cookie:owner})).json()).followUps
  assert.ok(!followUps.some(row => row.cohort === 'B'))
  assert.deepEqual((await (await call(schedule+'?year=2025',{cookie:owner})).json()).followUps,[])
  assert.equal((await call(schedule+'/archive-delivery',{cookie,data:{year:2026}})).status,403)
  assert.equal((await call(schedule+'/archive-delivery',{cookie:owner,data:{year:2026}})).status,404)
  assert.match(await (await call('/?view=annual-scheduling')).text(),/Vessel Jobs/)
  const approved = annual('confirm_dates',{startsOn:'2026-12-10',endsOn:'2026-12-22',source:'Fixture fleet'},0)
  assert.equal((await call(schedule,{cookie:owner,data:approved})).status,200)
  const assigned = annual('assign',{instructorId:'demo-instructor'},1)
  assert.equal((await call(schedule,{cookie:owner,data:assigned})).status,200)
  assert.equal((await (await call(schedule,{cookie:owner})).json()).cycles[0].status,'confirmed')
  assert.equal((await (await call('/api/v1/scheduling/notices',{cookie})).json()).length,0)
  const archive = await call(schedule+'?archive=pdf',{cookie:owner})
  assert.equal(archive.headers.get('content-type'),'application/pdf')
  assert.match(await archive.text(),/^%PDF-1.4[\s\S]*Harbor Light[\s\S]*%%EOF/)
  const other = await login('demo-other')
  const customer = await login('demo-customer')
  assert.equal((await call('/api/v1/jobs/job-103/details',{cookie})).status,404)
  assert.equal((await call('/api/v1/jobs/job-101/details',{cookie:other})).status,404)
  assert.equal((await call('/api/v1/owner/queue',{cookie})).status,403)
  assert.equal((await call('/api/v1/jobs/job-104/training-log',{cookie:customer})).status,403)
  const customerJobs = await (await call('/api/v1/jobs',{cookie:customer})).json()
  assert.deepEqual(customerJobs.map(job => job.id),['job-104'])
  assert.equal(customerJobs[0].instructorId,undefined)
  assert.equal((await call('/api/v1/commands',{cookie,data:event('start',{},1),source:'https://example.com'})).status,403)
  assert.equal((await call('/api/v1/commands',{cookie,data:event('start',{},1)})).status,200)
  const entry = event('attendance',{className:'CPR',sessionDate:'2026-12-10',attendees:4},2)
  const retries = await Promise.all([1,2].map(() => call('/api/v1/commands',{cookie,data:entry}).then(response => response.json())))
  assert.deepEqual(retries.map(x=>x.replayed).sort(),[false,true])
  assert.equal((await call('/api/v1/commands',{cookie,data:event('equipment',{description:'Training monitor issue',barcode:'000101'},3)})).status,200)
  assert.equal((await call('/api/v1/commands',{cookie,data:event('expense',{cents:2499,date:'2026-12-10',description:'Retired command'},4)})).status,403)
  assert.equal((await call('/api/v1/commands',{cookie,data:event('document',{title:'Instructor notes'},4)})).status,200)
  assert.equal((await call('/api/v1/commands',{cookie,data:event('complete',{confirmed:true},5)})).status,200)
  const queue = await (await call('/api/v1/owner/queue',{cookie:owner})).json()
  assert.equal(queue.equipment,1)
  assert.equal(Object.hasOwn(queue,'expenses'),false)
  const reportsPath = '/api/v1/owner/equipment-reports'
  assert.equal((await call(reportsPath,{cookie})).status,403)
  assert.equal((await call(reportsPath,{bearer:bridgeKey})).status,401)
  const reports = await (await call(reportsPath,{cookie:owner})).json()
  assert.deepEqual(reports[0].asset,{title:'Training gas monitor',location:'Training storage'})
  const decision = {jobId:'job-101',reportNumber:1,version:0,
    operationId:randomUUID(),action:'begin',note:'Investigating monitor alert'}
  assert.equal((await call(reportsPath,{cookie,data:decision})).status,403)
  assert.equal((await call(reportsPath,{cookie:owner,data:{...decision,reportNumber:99}})).status,404)
  const began = await Promise.all([decision,decision].map(data=>call(reportsPath,{cookie:owner,data}).then(response=>response.json())))
  assert.deepEqual(began.map(reply=>reply.replayed).sort(),[false,true])
  const finish = {...decision,action:'resolve',note:'Replaced monitor in practice',operationId:randomUUID()}
  assert.equal((await call(reportsPath,{cookie:owner,data:finish})).status,409)
  assert.equal((await call(reportsPath,{cookie:owner,data:{...finish,version:1}})).status,200)
  const reviewed = (await (await call(reportsPath,{cookie:owner})).json())[0]
  assert.deepEqual(reviewed.decisions.map(row=>row.status),['in_service','resolved'])
  const ownJob = await (await call('/api/v1/jobs/job-101/details',{cookie})).json()
  assert.deepEqual(ownJob.equipment,[{description:'Training monitor issue',status:'resolved',barcode:'000101'}])
  assert.equal(ownJob.version,6)
  assert.equal(Object.hasOwn(ownJob,'expenses'),false)
  assert.equal((await (await call('/api/v1/owner/queue',{cookie:owner})).json()).equipment,0)
  const inventory = await (await call('/api/v1/owner/equipment',{cookie:owner})).json()
  assert.equal(inventory.assets[0].version,1)
  const retired = '/api/v1/owner/expenses'
  assert.equal((await call(retired,{cookie:owner})).status,404)
  assert.equal((await call(retired,{cookie:owner,data:{}})).status,404)
  const csv = await (await call('/api/v1/jobs/job-101/training-log',{cookie})).text()
  assert.match(csv, /"Northstar","A Crew","CPR","2026-12-10","4"/)
  assert.equal((await call('/auth/logout',{cookie,data:{}})).status,200)
  assert.equal((await call('/api/v1/jobs',{cookie})).status,401)
  console.log('External HTTP verification passed: actor scope, Command Center isolation, annual scheduling, retries and protected exports.')
} finally {
  server.close()
  await once(server,'close')
}

const readOnlyOrigin = 'https://ert-fixture.test'
const vessels = [{vesselId:'1',vessel:'Northstar',fleetId:'fleet-fixture'},
  {vesselId:'2',vessel:'Harbor Light',fleetId:'fleet-fixture'}]
const jobs = [{id:'legacy',vesselId:'1',vessel:'Northstar',fleetId:'fleet-fixture',crew:'A',year:2025,
  startsOn:'2025-11-01',endsOn:'2025-11-09',status:'assigned',instructorId:'instructor',claimable:false}]
const entra = {
  begin:()=>({transaction:{state:'fixture'},url:'https://login.fixture.test'}),
  finish:async code => code === 'owner' ? {id:'owner',role:'owner',scopes:[],planningProfile:'signed-fixture-profile'} :
    {id:'instructor',role:'instructor',scopes:[{vesselId:'1',fleetId:code === 'grn' ? 'GRN' : 'fleet-fixture'}]}
}
const draftBlob = blobFixture()
const readOnly = createServer({mode:'sharepoint_readonly',origin:readOnlyOrigin,entra,planningYear:2027,
  rotationDrafts:createRotationDraftStore(fixtureBlob,draftBlob.request),
  readJobs:async()=>({vessels,jobs,issues:{}}),clock:()=>new Date('2026-12-10T18:00:00Z')})
readOnly.listen(0,'127.0.0.1')
await once(readOnly,'listening')
const readOnlyAddress = 'http://127.0.0.1:' + readOnly.address().port
const scheduling = '/api/v1/owner/scheduling'

async function microsoftSession(role,view) {
  const start = await fetch(readOnlyAddress+'/auth/microsoft?view='+encodeURIComponent(view),{redirect:'manual'})
  assert.equal(start.status,302)
  assert.equal(start.headers.get('location'),'https://login.fixture.test')
  const cookie = start.headers.get('set-cookie').split(';')[0]
  const result = await fetch(readOnlyAddress+'/auth/callback?code='+role+'&state=fixture',{headers:{cookie},redirect:'manual'})
  assert.equal(result.status,303)
  assert.equal(result.headers.get('location'),view === 'annual-scheduling' ? '/?view=annual-scheduling' :
    view === 'scheduling-practice' ? '/?practice=1' :
    view === 'equipment-requests-practice' ? '/?practice=1&view=equipment-requests' : '/')
  return result.headers.get('set-cookie').split(';')[0]
}

try {
  const owner = await microsoftSession('owner','annual-scheduling')
  const info = await (await fetch(readOnlyAddress+scheduling,{headers:{cookie:owner}})).json()
  assert.equal(info.writable,false)
  assert.equal(info.sharedDrafts,true)
  assert.equal(info.publicationReview.year,2027)
  assert.equal(info.publicationReview.vesselCount,2)
  assert.equal(info.publicationReview.historyRows,1)
  assert.equal(info.publicationReview.counts.roster_ready,2)
  assert.equal(info.publicationReview.counts.awaiting_crew_a,2)
  assert.equal(info.planningProfile,'signed-fixture-profile')
  const past = await (await fetch(readOnlyAddress+scheduling+'?year=2025',{headers:{cookie:owner}})).json()
  assert.equal(past.planningProfile,undefined)
  assert.equal(past.publicationReview,undefined)
  assert.equal(info.followUps.length,0)
  const denied = await fetch(readOnlyAddress+scheduling,{method:'POST',
    headers:{cookie:owner,origin:readOnlyOrigin,'Content-Type':'application/json'},body:'{}'})
  assert.equal(denied.status,403)
  const instructor = await microsoftSession('instructor','https://example.com')
  assert.equal((await fetch(readOnlyAddress+scheduling,{headers:{cookie:instructor}})).status,403)
  const history = await (await fetch(readOnlyAddress+'/api/v1/jobs',{headers:{cookie:instructor}})).json()
  assert.equal(history[0].historical,true)
  const drafts = readOnlyAddress + scheduling + '/drafts'
  const edit = (cookie,change,origin = readOnlyOrigin) => fetch(drafts,{method:'POST',headers:{
    cookie,origin,'Content-Type':'application/json'},body:JSON.stringify(change)})
  const windows = {A:{startsOn:'2027-01-10',endsOn:'2027-01-14'},B:null}
  const change = {year:2027,vesselId:'1',version:0,windows}
  assert.equal((await fetch(drafts)).status,401)
  assert.equal((await edit(instructor,change)).status,403)
  assert.equal((await edit(owner,change,'https://example.com')).status,403)
  assert.equal((await edit(owner,{...change,vesselId:'3'})).status,404)
  assert.equal((await edit(owner,{...change,year:2026})).status,422)
  assert.equal(draftBlob.writes(),0)
  assert.equal((await edit(owner,change)).status,200)
  const secondDevice = await microsoftSession('owner','annual-scheduling')
  const sharedDrafts = await (await fetch(drafts,{headers:{cookie:secondDevice}})).json()
  assert.deepEqual(sharedDrafts,[{vesselId:'1',version:1,windows}])
  assert.equal((await edit(secondDevice,{...change,windows:{A:null,B:null}})).status,409)
  const planAfterSave = await (await fetch(readOnlyAddress+scheduling,{headers:{cookie:owner}})).json()
  assert.deepEqual(planAfterSave.cycles,info.cycles)
  assert.deepEqual(planAfterSave.publicationReview,info.publicationReview)
  assert.equal(planAfterSave.writable,false)
  assert.equal((await fetch(readOnlyAddress+'/api/v1/owner/equipment-reports',{headers:{cookie:owner}})).status,403)
  assert.equal((await fetch(readOnlyAddress+'/api/v1/owner/expenses',{headers:{cookie:owner}})).status,404)
  const practice = '/api/practice/v1'
  const as = (path,cookie,role,data) => fetch(readOnlyAddress+practice+path,{
    method:data === undefined ? 'GET' : 'POST',
    headers:{cookie,origin:readOnlyOrigin,'X-ERT-Practice-Role':role,'Content-Type':'application/json'},
    body:data === undefined ? undefined : JSON.stringify(data)})
  const resourcesPath = '/instructor/resources'
  const resourceCall = (session) => fetch(readOnlyAddress+'/api/v1'+resourcesPath,{headers:session ? {cookie:session} : {}})
  assert.equal((await resourceCall(null)).status,401)
  assert.equal((await resourceCall(owner)).status,403)
  const signedInstructorResponse = await resourceCall(instructor)
  assert.equal(signedInstructorResponse.headers.get('cache-control'),'no-store')
  const liveReferences = await signedInstructorResponse.json()
  assert.equal(liveReferences.sample,false)
  assert.ok(liveReferences.resources.every(entry=>new URL(entry.url).hostname === 'ertrainers.sharepoint.com'))
  assert.ok(liveReferences.resources.some(entry=>entry.title === 'Blank Training Log'))
  assert.ok(liveReferences.resources.some(entry=>entry.title === 'Cable Grab' && entry.section === 'Equipment / Cargo Hold Videos'))
  assert.equal(liveReferences.resources.length,43)
  assert.equal(liveReferences.resources.some(entry=>entry.title === 'CS Answer Key'),false)
  assert.equal(liveReferences.resources.some(entry=>entry.title === 'GRN Class Offering'),false)
  assert.equal(liveReferences.resources.some(entry=>entry.title === 'Vessel Contacts'),false)
  const grnInstructor = await microsoftSession('grn','scheduling-practice')
  const withGrn = await (await resourceCall(grnInstructor)).json()
  assert.equal(withGrn.resources.some(entry=>entry.title === 'GRN Class Offering'),true)
  const materialPreview = await (await as(resourcesPath,owner,'demo-instructor')).json()
  assert.equal(materialPreview.sample,true)
  assert.ok(materialPreview.resources.every(entry=>!Object.hasOwn(entry,'url')))
  const ascPreview = await (await as(resourcesPath,owner,'demo-other')).json()
  assert.equal(ascPreview.resources.some(entry=>entry.title === 'GRN Class Offering'),false)
  assert.equal((await as(resourcesPath,owner,'demo-vessel-northstar')).status,404)
  assert.equal((await as(resourcesPath,instructor,'demo-instructor')).status,403)
  const rotate = (action,cohort,version,data,vesselId='vessel-1') => ({
    action,cohort,version,data,vesselId,year:2027,operationId:randomUUID()})
  const ownerSchedule = '/owner/scheduling'
  const submit = '/scheduling/crew-b-suggestion'
  const demoOwner = 'demo-owner'
  const demoInstructor = 'demo-instructor'
  const crewB = {startsOn:'2027-02-10',endsOn:'2027-02-12'}
  assert.equal((await as('/jobs',instructor,demoOwner)).status,403)
  assert.equal((await as(ownerSchedule,owner,demoOwner,rotate('assign','A',0,{instructorId:demoInstructor}))).status,200)
  assert.equal((await as(ownerSchedule,owner,demoOwner,rotate('confirm_dates','B',0,crewB))).status,200)
  const proposed = rotate('suggest_crew_b','B',1,{startsOn:'2027-02-15',endsOn:'2027-02-17'})
  assert.equal((await as(submit,secondDevice,'demo-other',proposed)).status,404)
  assert.equal((await as(submit,secondDevice,demoInstructor,proposed)).status,404)
  assert.equal((await as('/jobs/annual-vessel-1-2027-B/details',secondDevice,demoInstructor)).status,404)
  const aWork = (action,version,data={}) => as('/commands',owner,demoInstructor,{
    action,version,data,jobId:'annual-vessel-1-2027-A',operationId:randomUUID()})
  assert.equal((await aWork('start',1)).status,200)
  assert.equal((await as(submit,secondDevice,demoInstructor,proposed)).status,404)
  assert.equal((await aWork('complete',2,{confirmed:true})).status,200)
  assert.equal((await as(submit,secondDevice,demoInstructor,proposed)).status,200)
  const replay = await (await as(submit,secondDevice,demoInstructor,proposed)).json()
  assert.equal(replay.replayed,true)
  const waiting = await (await as(ownerSchedule,owner,demoOwner)).json()
  assert.equal(waiting.cycles.find(row=>row.cohort === 'B').startsOn,crewB.startsOn)
  assert.equal((await as(ownerSchedule,owner,demoOwner,rotate('decline_suggestion','B',2,{}))).status,200)
  assert.equal((await as(submit,secondDevice,demoInstructor,{...proposed,version:3,operationId:randomUUID()})).status,200)
  const agreed = {startsOn:'2027-02-16',endsOn:'2027-02-18'}
  assert.equal((await as(ownerSchedule,owner,demoOwner,rotate('approve_suggestion','B',4,agreed))).status,200)
  assert.equal((await aWork('equipment',3,{description:'Fixture service request without a barcode'})).status,200)
  const servicePath = '/owner/equipment-reports'
  assert.equal((await as(servicePath,secondDevice,demoInstructor)).status,403)
  const practiceReport = (await (await as(servicePath,secondDevice,demoOwner)).json())[0]
  assert.equal(practiceReport.asset,null)
  const closeReport = {jobId:practiceReport.jobId,reportNumber:practiceReport.reportNumber,version:practiceReport.version,
    action:'resolve',note:'Reviewed without an asset match',operationId:randomUUID()}
  assert.equal((await as(servicePath,secondDevice,demoOwner,closeReport)).status,200)
  const syncedJob = await (await as('/jobs/annual-vessel-1-2027-A/details',owner,demoInstructor)).json()
  assert.deepEqual(syncedJob.equipment,[{description:'Fixture service request without a barcode',status:'resolved'}])
  assert.equal((await aWork('expense',4,{description:'Retired command',cents:470,date:'2026-12-31'})).status,403)
  assert.equal((await as('/owner/expenses',secondDevice,demoOwner)).status,404)
  assert.equal((await as('/owner/expenses',secondDevice,demoOwner,{})).status,404)
  assert.equal(Object.hasOwn(syncedJob,'expenses'),false)
  const portal = '/portal-preview'
  const freshOwner = await microsoftSession('owner','equipment-requests-practice')
  assert.equal((await as(portal,'','demo-fleet-grn')).status,401)
  assert.equal((await as(portal,instructor,'demo-fleet-grn')).status,403)
  assert.equal((await as(portal,freshOwner,'demo-instructor')).status,404)
  assert.equal((await as(portal,owner,'demo-fleet-grn',{item:'fixture'})).status,404)
  assert.equal((await as('/jobs',owner,'demo-fleet-grn')).status,404)
  assert.equal((await as('/owner/equipment',owner,'demo-vessel-northstar')).status,404)
  const grn = await (await as(portal,freshOwner,'demo-fleet-grn')).json()
  assert.deepEqual(grn.vessels.map(row=>row.name),['Northstar','Harbor Light'])
  assert.equal(grn.progress.requiredCrews,4)
  assert.equal(grn.vessels[0].collectors[1].status,'Unknown')
  assert.equal((await as(portal+'?vessel=lake-meridian',owner,'demo-fleet-grn')).status,404)
  const asc = await (await as(portal,owner,'demo-fleet-asc')).json()
  assert.equal(asc.progress.requiredCrews,1)
  assert.deepEqual(asc.vessels[0].training.map(row=>row.crew),['A'])
  const vesselPortal = await (await as(portal,secondDevice,'demo-vessel-northstar')).json()
  assert.deepEqual(vesselPortal.vessels.map(row=>row.name),['Northstar'])
  assert.equal(Object.hasOwn(vesselPortal.vessels[0],'collectors'),false)
  assert.equal(Object.hasOwn(vesselPortal,'progress'),false)
  const northAssets = vesselPortal.vessels[0].items
  assert.deepEqual(northAssets.filter(item=>item.type === 'Gas Detection').map(item=>item.identifier),
    ['DEMO-GM-001','DEMO-GM-002','DEMO-GM-003'])
  assert.deepEqual([...new Set(northAssets.map(item=>item.type))],
    ['Gas Detection','SCBA','Calibration Equipment','First Aid','Rescue Equipment'])
  assert.deepEqual(grn.vessels[0].items,northAssets)
  assert.equal(northAssets.find(item=>item.type === 'Rescue Equipment').status,null)

  assert.equal((await as(portal+'?vessel=harbor-light',owner,'demo-vessel-northstar')).status,404)
  assert.equal((await as(portal+'?vessel=northstar&item=harbor-kit',owner,'demo-vessel-northstar')).status,404)
  const basket = {vesselId:'northstar',operationId:randomUUID(),lines:[
    {sourceId:'north-bandage',quantity:2},{sourceId:'north-meter-2',assignmentRevision:1,quantity:1,note:'Sample monitor fault'}
  ]}
  const submitBasket = (options,session=owner,role='demo-vessel-northstar')=>
    as('/portal-preview/requests',session,role,options)
  assert.equal((await submitBasket(basket,instructor)).status,403)
  assert.equal((await submitBasket({...basket,vesselId:'harbor-light'})).status,404)
  assert.equal((await submitBasket({...basket,lines:[{sourceId:'harbor-kit',quantity:1}]})).status,404)
  assert.equal((await submitBasket({...basket,lines:[{sourceId:'north-meter-2',assignmentRevision:1,quantity:2,note:'Sample'}]})).status,422)
  assert.equal((await submitBasket({...basket,lines:[{sourceId:'north-bandage',quantity:0}]})).status,422)
  assert.equal((await submitBasket({...basket,lines:[{...basket.lines[1],assignmentRevision:0}]})).status,412)
  assert.equal((await submitBasket({...basket,lines:[basket.lines[1],basket.lines[1]]})).status,422)
  assert.equal((await submitBasket(basket,owner,'demo-fleet-asc')).status,404)

  const commits = await Promise.all([owner,secondDevice].map(async cookie=>{
    const response = await submitBasket(basket,cookie)
    assert.equal(response.status,200)
    return response.json()
  }))
  assert.deepEqual(commits.map(row=>row.replayed).sort(),[false,true])
  assert.equal(commits[0].reference,commits[1].reference)
  assert.deepEqual(commits[0].lines.map(row=>[row.kind,row.charge,row.quantity,row.unit]),
    [['consumable','no_charge',2,'sample pack'],['replacement',undefined,1,'each']])
  assert.equal((await submitBasket({...basket,lines:[{sourceId:'north-bandage',quantity:3}]})).status,409)
  assert.deepEqual(commits[0].lines[1].asset,{identifier:'DEMO-GM-002',equipmentType:'Gas Detection',
    assignmentRevision:1,vesselId:'northstar'})
  assert.equal(commits[0].lines[1].sourceId,'north-meter-2')
  assert.equal((await submitBasket({...basket,operationId:randomUUID()},owner,'demo-fleet-grn')).status,422)
  assert.deepEqual((await (await as(portal,secondDevice,'demo-vessel-northstar')).json()).vessels[0].items,northAssets)

  const retained = JSON.parse(await draftBlob.request(fixtureBlob,{method:'GET',redirect:'error'}).then(response=>response.text()))
  assert.equal(retained.portalRequests.length,1)
  const queuePath = '/owner/practice-equipment-requests'
  const review = (data,session=owner,role=demoOwner)=>as(queuePath,session,role,data)
  assert.equal((await review(undefined,'')).status,401)
  assert.equal((await review(undefined,instructor)).status,403)
  assert.equal((await review(undefined,owner,'demo-vessel-northstar')).status,404)
  assert.equal((await review(undefined,owner,demoInstructor)).status,404)
  assert.equal((await fetch(readOnlyAddress+'/api/v1'+queuePath,{headers:{cookie:owner}})).status,404)
  const received = (await (await review()).json()).requests[0]
  const action = (action,version,fields={})=>({id:received.id,version,operationId:randomUUID(),action,...fields})
  assert.equal(received.status,'received')
  assert.equal((await review(action('dispatch',0))).status,409)
  const approval = action('approve',0)
  const approved = await Promise.all([owner,secondDevice].map(async cookie=>(await (await review(approval,cookie)).json())))
  assert.deepEqual(approved.map(row=>row.replayed).sort(),[false,true])
  assert.ok(approved.every(row=>row.status === 'approved'))
  assert.equal((await review(action('dispatch',0))).status,409)
  assert.equal((await (await review(action('dispatch',1))).json()).status,'dispatched')
  const lineId = received.lines[1].lineId
  assert.equal((await review(action('return',2,{lineId,sourceId:'north-meter-1'}))).status,422)
  const arrival = action('return',2,{lineId,sourceId:'north-meter-2'})
  const returned = await (await review(arrival)).json()
  assert.equal(returned.status,'returned')
  assert.equal(returned.events[2].sourceId,'north-meter-2')
  assert.equal((await (await review(arrival,secondDevice)).json()).replayed,true)
  assert.equal((await review(action('return',3,{lineId,sourceId:'north-meter-2'}))).status,409)
  const [recorded] = (await (await review(undefined,secondDevice)).json()).requests
  assert.deepEqual(recorded.lines,received.lines)
  assert.deepEqual((await (await as(portal,secondDevice,'demo-vessel-northstar')).json()).vessels[0].items,northAssets)

  const persisted = await (await as(ownerSchedule,secondDevice,demoOwner)).json()
  assert.equal(persisted.cycles.find(row=>row.cohort === 'B').startsOn,agreed.startsOn)
  const notices = await (await as('/scheduling/notices',secondDevice,demoInstructor)).json()
  assert.ok(notices.some(row=>row.cohort === 'B' && row.startsOn === agreed.startsOn))
  assert.ok(notices.some(row=>row.proposalRejected))
  assert.equal((await (await fetch(drafts,{headers:{cookie:owner}})).json())[0].windows.A.startsOn,windows.A.startsOn)
  assert.deepEqual((await (await fetch(readOnlyAddress+scheduling,{headers:{cookie:owner}})).json()).cycles,info.cycles)
  console.log('Isolated practice passed across signed sessions: owner edit, instructor proposal replay, reject, edit and approve, notices and real read-only boundary.')
  console.log('External HTTP verification passed: Microsoft return path, read-only follow-up and instructor denial.')
} finally {
  readOnly.close()
  await once(readOnly,'close')
}

let now = new Date('2026-12-10T18:00:00Z')
const season = createServer({mode:'synthetic',local:true,origin,planningYear:2027,clock:()=>now})
season.listen(0,'127.0.0.1')
await once(season,'listening')
try {
  const base = 'http://127.0.0.1:' + season.address().port
  const call = (path,cookie,data) => fetch(base+path,{method:data === undefined ? 'GET' : 'POST',
    headers:{Cookie:cookie ?? '',Origin:origin,'Content-Type':'application/json'},
    body:data === undefined ? undefined : JSON.stringify(data)})
  const session = async actorId => (await call('/auth/demo',null,{actorId})).headers.get('set-cookie').split(';')[0]
  const owner = await session('demo-owner')
  const instructor = await session('demo-instructor')
  const outside = await session('demo-other')
  const schedule = '/api/v1/owner/scheduling'
  const suggestion = '/api/v1/scheduling/crew-b-suggestion'
  const plan = (cohort,action,version,data = {}) => ({cohort,action,version,data,
    vesselId:'vessel-1',year:2027,operationId:randomUUID()})
  const board = async (cohort,cookie = instructor) => (await (await call('/api/v1/scheduling/season',cookie)).json())
    .find(row=>row.vesselId === 'vessel-1' && row.cohort === cohort)
  assert.equal((await (await call(schedule,owner)).json()).year,2027)
  assert.equal((await board('A')).availability,'available')
  const ascCommand = {...plan('B','confirm_dates',0,{startsOn:'2027-01-10',endsOn:'2027-01-11'}),vesselId:'vessel-3'}
  assert.equal((await call(schedule,owner,ascCommand)).status,404)
  const ownerBoard = await (await call('/api/v1/scheduling/season',owner)).json()
  assert.deepEqual(ownerBoard.filter(row=>row.vesselId === 'vessel-3').map(row=>row.cohort),['A'])
  assert.equal(await board('B'),undefined)
  assert.equal((await board('B',owner)).locked,true)
  assert.equal(await board('A',outside),undefined)
  const startsOn = '2027-01-10'
  const endsOn = '2027-01-12'
  assert.equal((await call(schedule,owner,plan('A','assign',0,{instructorId:'demo-instructor'}))).status,200)
  assert.equal((await call(schedule,owner,plan('A','confirm_dates',1,{startsOn,endsOn}))).status,200)
  assert.equal((await call(suggestion,outside,plan('B','suggest_crew_b',0,{startsOn,endsOn}))).status,404)
  assert.equal((await call(suggestion,instructor,plan('B','suggest_crew_b',0,{startsOn,endsOn}))).status,404)
  assert.equal((await board('A')).availability,'unavailable')
  now = new Date('2027-01-10T06:00:00Z') // Midnight Central.
  const slot = await board('A')
  assert.equal(slot.availability,'available')
  const update = (action,version,data={}) => call('/api/v1/commands',instructor,
    {action,version,data,jobId:slot.jobId,operationId:randomUUID()})
  assert.equal((await update('start',2)).status,200)
  assert.equal((await update('mark_pending',3)).status,200)
  assert.equal((await board('A')).availability,'pending')
  assert.equal(await board('B'),undefined)
  assert.equal((await update('complete',4,{confirmed:true})).status,200)
  assert.equal((await board('A')).availability,'completed')
  assert.equal((await board('B')).canSuggest,true)
  assert.equal((await call(suggestion,instructor,plan('B','suggest_crew_b',0,{startsOn,endsOn}))).status,200)
  assert.equal((await call(suggestion,instructor,plan('B','approve_suggestion',1))).status,403)
  assert.equal((await call(schedule,owner,plan('B','approve_suggestion',1))).status,200)
  now = new Date('2027-01-13T06:00:00Z')
  assert.equal((await board('A')).windowStatus,'unavailable')
  const pendingVessel = 'annual-vessel-2-2027-A'
  const requestDates = {...plan('A','request_dates',0,{contact:'Fixture Scheduler',contactKind:'fleet'}),vesselId:'vessel-2'}
  assert.equal((await call(schedule,owner,requestDates)).status,200)
  const make = (action,version,data={}) => ({action,version,data,jobId:pendingVessel,operationId:randomUUID()})
  const claim = make('claim',0)
  assert.equal((await call('/api/v1/commands',outside,claim)).status,404)
  const accepted = await Promise.all([claim,claim].map(data=>call('/api/v1/commands',instructor,data)))
  assert.deepEqual(await Promise.all(accepted.map(async result=>(await result.json()).replayed)).then(xs=>xs.sort()),[false,true])
  assert.equal((await call('/api/v1/commands',instructor,make('claim',0))).status,409)
  assert.equal((await call('/api/v1/commands',instructor,make('start',1))).status,200)
  const recorded = {...plan('A','record_crew_a_dates',1,{startsOn:'2027-01-13',endsOn:'2027-01-17'}),vesselId:'vessel-2'}
  assert.equal((await call('/api/v1/scheduling/crew-a-dates',outside,recorded)).status,404)
  assert.equal((await call('/api/v1/scheduling/crew-a-dates',instructor,recorded)).status,200)
  const lazyJob = await (await call('/api/v1/jobs/'+pendingVessel+'/details',instructor)).json()
  assert.equal(lazyJob.status,'in_progress')
  assert.equal(lazyJob.instructorId,'demo-instructor')
  assert.equal(lazyJob.startsOn,'2027-01-13')
  const submitOffline = (cookie,data) => call('/api/v1/commands',cookie,data)
  const pending = make('training_update',lazyJob.version,{entries:[],outcome:'pending'})
  assert.equal((await submitOffline(instructor,pending)).status,200)
  now = new Date('2027-01-15T06:00:00Z')
  const row = {className:'CPR',sessionDate:'2027-01-13',attendees:7}
  const finish = {outcome:'complete',confirmed:true,completedOn:'2027-01-13',entries:[row]}
  const complete = make('training_update',lazyJob.version+1,finish)
  assert.equal((await submitOffline(outside,complete)).status,404)
  assert.equal((await submitOffline(instructor,make('training_update',lazyJob.version,finish))).status,409)
  for (const invalid of [{...finish,entries:[row,row]}, {...finish,completedOn:'2027-01-16'}, {...finish,completedOn:'2026-12-31'}]) {
    assert.equal((await submitOffline(instructor,make('training_update',lazyJob.version+1,invalid))).ok,false)
  }
  const unchanged = await (await call('/api/v1/jobs/'+pendingVessel+'/details',instructor)).json()
  assert.equal(unchanged.status,'in_progress')
  assert.equal(unchanged.markedPending,true)
  assert.deepEqual(unchanged.attendance,[])
  const replies = await Promise.all([complete,complete].map(async data=>(await submitOffline(instructor,data)).json()))
  assert.deepEqual(replies.map(reply=>reply.replayed).sort(),[false,true])
  const archive = await (await call(schedule+'?archive=json',owner)).json()
  const completion = archive.completions.filter(row=>row.jobId === pendingVessel)
  assert.equal(completion.length,1)
  assert.equal(completion[0].completedOn,'2027-01-13')
  assert.deepEqual(completion[0].attendance.map(row=>row.attendees),[7])

  assert.equal((await call('/api/v1/jobs/annual-vessel-1-2027-B/details',outside)).status,404)
  console.log('External HTTP verification passed: 2027 date entry, strict permission checks, proposals and training status.')
} finally {
  season.close()
  await once(season,'close')
}
