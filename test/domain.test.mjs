import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID, generateKeyPairSync, sign} from 'node:crypto'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {actors, syntheticStore} from '../src/synthetic.mjs'
import {visible, inWindow} from '../src/domain.mjs'
import {verifyIdToken} from '../src/entra.mjs'
import {createSharePointReader} from '../src/sharepoint.mjs'

const date = '2026-12-10'
const instructor = actors['demo-instructor']
const owner = actors['demo-owner']
const command = (action, data = {}, version = 1, jobId = 'job-101') =>
  ({jobId, action, data, version, operationId: randomUUID()})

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

test('Graph only reads configured lists, joins IDs and rejects foreign pagination', async () => {
  const cfg = {site:'fixture.sharepoint.com,11111111-1111-1111-1111-111111111111,22222222-2222-2222-2222-222222222222',
    boats:'33333333-3333-3333-3333-333333333333', schedule:'44444444-4444-4444-4444-444444444444',
    tracker:'55555555-5555-5555-5555-555555555555', fleets:{'8':'fleet-fixture'}}
  const rows = {
    [cfg.boats]: [{id:'8',fields:{Title:'Test boat',PilotHouse:'omitted'}}],
    [cfg.schedule]: [{id:'24',fields:{BoatLookupLookupId:'8',Crew:'A',StartDate:'2026-12-10T00:00:00Z'}}],
    [cfg.tracker]: [{id:'7',fields:{ScheduleID:24,TrainingStatus:'In Progress'}}]
  }
  const read = createSharePointReader(cfg, async () => 'fixture-token', async (url, params) => {
    assert.equal(url.origin,'https://graph.microsoft.com')
    assert.equal(params.method, undefined)
    assert.equal(params.headers.Authorization,'Bearer fixture-token')
    assert.equal(params.redirect,'error')
    assert.ok(url.searchParams.get('$expand').startsWith('fields($select='))
    return Response.json({value:rows[url.pathname.split('/').at(-2)]})
  })
  assert.deepEqual((await read())[0], {id:'24',vessel:'Test boat',vesselId:'8',fleetId:'fleet-fixture',crew:'A',
    startsOn:date,endsOn:null,status:'in_progress',released:false,claimable:false,instructorId:null,version:null})
  const foreign = createSharePointReader(cfg, async () => 'fixture-token', async url => {
    assert.equal(url.origin,'https://graph.microsoft.com')
    return Response.json({value:[], '@odata.nextLink':'https://example.com/metadata'})
  })
  await assert.rejects(foreign(), {status:502})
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
