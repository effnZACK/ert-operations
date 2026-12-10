import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'

const port = 17000 + process.pid % 10000
const origin = 'http://localhost:' + port
const address = 'http://127.0.0.1:' + port
const bridgeKey = 'fixture-command-center-key-for-test-only'
const processEnv = {...process.env, PORT:String(port), ERT_ORIGIN:origin,
  ERT_COMMAND_CENTER_DIGEST:createHash('sha256').update(bridgeKey).digest('hex')}
for (const name of ['RENDER', 'ERT_MODE', 'ERT_SYNTHETIC_DATABASE']) delete processEnv[name]
const child = spawn(process.execPath, ['src/server.mjs'], {env:processEnv, stdio:['ignore','pipe','inherit']})
try {
  await Promise.race([once(child.stdout,'data'), once(child,'exit').then(() => {throw new Error('Server stopped')})])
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
  console.log('External HTTP verification passed: actor scope, command-center isolation, retries and protected CSV.')
} finally {
  child.kill()
  await once(child,'exit')
}
