import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from '../src/server.mjs'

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
  const cookie = await login('demo-instructor')
  const owner = await login('demo-owner')
  const summaryPath = '/api/v1/integrations/command-center/summary'
  assert.equal((await call(summaryPath,{cookie:owner})).status,401)
  assert.equal((await call(summaryPath,{bearer:'incorrect'})).status,401)
  const shared = await (await call(summaryPath,{bearer:bridgeKey})).json()
  assert.deepEqual(Object.keys(shared).sort(),['assigned','available','completed','dataQuality','inProgress','schemaVersion','source'])
  assert.equal(shared.inProgress,1)
  assert.equal((await call('/api/v1/jobs',{bearer:bridgeKey})).status,401)
  assert.equal((await call(summaryPath,{bearer:bridgeKey,data:{}})).status,404)
  const schedule = '/api/v1/owner/scheduling'
  assert.equal((await call(schedule,{bearer:bridgeKey})).status,401)
  assert.equal((await call(schedule,{cookie})).status,403)
  assert.equal((await call(schedule+'?archive=pdf',{cookie})).status,403)
  const annual = (action,data,version) => ({action,data,version,operationId:randomUUID(),
    year:2026,vesselId:'vessel-2',cohort:'B'})
  const followUps = (await (await call(schedule,{cookie:owner})).json()).followUps
  assert.ok(followUps.some(row => row.vesselId === 'vessel-2' && row.cohort === 'B' && row.reason === 'unconfirmed'))
  assert.deepEqual((await (await call(schedule+'?year=2025',{cookie:owner})).json()).followUps,[])
  assert.equal((await call(schedule+'/archive-delivery',{cookie,data:{year:2026}})).status,403)
  assert.equal((await call(schedule+'/archive-delivery',{cookie:owner,data:{year:2026}})).status,404)
  assert.match(await (await call('/?view=annual-scheduling')).text(),/Annual scheduling/)
  const approved = annual('confirm_dates',{startsOn:'2026-12-10',endsOn:'2026-12-22',source:'Fixture fleet'},0)
  assert.equal((await call(schedule,{cookie:owner,data:approved})).status,200)
  const assigned = annual('assign',{instructorId:'demo-instructor'},1)
  assert.equal((await call(schedule,{cookie:owner,data:assigned})).status,200)
  assert.equal((await (await call(schedule,{cookie:owner})).json()).cycles[0].status,'confirmed')
  assert.equal((await (await call('/api/v1/scheduling/notices',{cookie})).json()).length,1)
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
  assert.equal((await call('/api/v1/commands',{cookie,data:event('equipment',{description:'Training radio issue'},3)})).status,200)
  assert.equal((await call('/api/v1/commands',{cookie,data:event('expense',{cents:2499,date:'2026-12-10',description:'Mileage review'},4)})).status,200)
  assert.equal((await call('/api/v1/commands',{cookie,data:event('document',{title:'Instructor notes'},5)})).status,200)
  assert.equal((await call('/api/v1/commands',{cookie,data:event('complete',{confirmed:true},6)})).status,200)
  const queue = await (await call('/api/v1/owner/queue',{cookie:owner})).json()
  assert.deepEqual({equipment:queue.equipment, expenses:queue.expenses},{equipment:1,expenses:1})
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
  finish:async code => code === 'owner' ? {id:'owner',role:'owner',scopes:[]} :
    {id:'instructor',role:'instructor',scopes:[{vesselId:'1',fleetId:'fleet-fixture'}]}
}
const readOnly = createServer({mode:'sharepoint_readonly',origin:readOnlyOrigin,entra,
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
  assert.equal(result.headers.get('location'),view === 'annual-scheduling' ? '/?view=annual-scheduling' : '/')
  return result.headers.get('set-cookie').split(';')[0]
}

try {
  const owner = await microsoftSession('owner','annual-scheduling')
  const info = await (await fetch(readOnlyAddress+scheduling,{headers:{cookie:owner}})).json()
  assert.equal(info.writable,false)
  assert.equal(info.followUps.length,4)
  assert.ok(info.followUps.every(row=>row.reason==='missing_cycle'))
  const denied = await fetch(readOnlyAddress+scheduling,{method:'POST',
    headers:{cookie:owner,origin:readOnlyOrigin,'Content-Type':'application/json'},body:'{}'})
  assert.equal(denied.status,403)
  const instructor = await microsoftSession('instructor','https://example.com')
  assert.equal((await fetch(readOnlyAddress+scheduling,{headers:{cookie:instructor}})).status,403)
  const history = await (await fetch(readOnlyAddress+'/api/v1/jobs',{headers:{cookie:instructor}})).json()
  assert.equal(history[0].historical,true)
  console.log('External HTTP verification passed: Microsoft return path, read-only follow-up and instructor denial.')
} finally {
  readOnly.close()
  await once(readOnly,'close')
}
