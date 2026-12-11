import assert from 'node:assert/strict'
import {test} from 'node:test'
import {reconcilePortalInventory,scopedPortalInventory} from '../src/portal-inventory.mjs'
import {groupedIntake} from '../src/grouped-intake.mjs'
import {applyPortalRequestReview} from '../src/portal-request-review.mjs'
import {checkPortalSampleAssignment} from '../src/portal-preview.mjs'

test('inventory preserves individual SharePoint rows, flags gaps, and scopes projections', ()=>{
  const record = (id,fields)=>({id,fields})
  const source = {
    categories:[record('1',{Title:'Gas Meters'})],
    locations:[record('10',{Title:'North'}),record('20',{Title:'South'}),record('30',{Title:'Warehouse'})],
    vessels:[{id:'north',name:'North',fleetId:'GRN',locationId:'10'},{id:'south',name:'South',fleetId:'ASC',locationId:'20'}],
    equipment:[
      record('11',{Title:'Same Model',Barcode:'N1',CategoryLookupId:'1',CurrentLocationLookupId:'10','@odata.etag':'v1'}),
      record('12',{Title:'Same Model',Barcode:'N2',CategoryLookupId:'1',CurrentLocationLookupId:'10','@odata.etag':'v2'}),
      record('13',{Title:'Same Model',CategoryLookupId:'1',CurrentLocationLookupId:'10'}),
      record('14',{Title:'Kit',Barcode:'S1',CurrentLocationLookupId:'20'}),
      record('15',{Title:'Meter',Barcode:'W1',CurrentLocationLookupId:'30'}),
      record('16',{Title:'Meter',Barcode:'X1',CurrentLocationLookupId:'99'})
    ]
  }
  const inventory = reconcilePortalInventory(source)
  const north = {role:'vessel',fleetId:'GRN',vesselId:'north'}
  assert.deepEqual(inventory.totals,{records:6,mapped:4,nonVessel:1,unknownLocation:1,missingCategory:3,
    missingIdentifier:1,missingName:0})
  const [projected] = scopedPortalInventory(north,inventory)
  assert.deepEqual(projected.items.map(item=>[item.sourceId,item.identifier,item.status,item.replacementEligible]),
    [['11','N1',null,true],['12','N2',null,true],['13',null,null,false]])
  assert.throws(()=>scopedPortalInventory(north,inventory,'south'),{status:404})
  assert.throws(()=>scopedPortalInventory({role:'fleet_manager',fleetId:'ASC'},inventory,'north'),{status:404})
  assert.throws(()=>scopedPortalInventory({role:'vessel',fleetId:'GRN'},inventory),{status:403})
  assert.throws(()=>reconcilePortalInventory({...source,vessels:[...source.vessels,{id:'different',fleetId:'ASC',locationId:'10'}]}),
    {status:502})
})

test('grouped request retains one legacy-compatible index row and exact replacement identity', ()=>{
  const input = {actorId:'demo-manager',operationId:'11111111-1111-4111-8111-111111111111',vesselId:'northstar',fleetId:'GRN',lines:[
    {title:'Adhesive Bandages',kind:'consumable',sourceId:'bandages',charge:'no_charge',quantity:2,unit:'sample pack',note:''},
    {title:'Portable Gas Monitor',kind:'replacement',sourceId:'north-meter-2',quantity:1,unit:'each',note:'Display fault',
      asset:{identifier:'DEMO-GM-002',equipmentType:'Gas Detection',assignmentRevision:1,vesselId:'northstar'}}
  ]}
  const group = groupedIntake(input)
  assert.deepEqual(groupedIntake(structuredClone(input)),group)
  assert.equal(group.fields.RecordKey,group.groupKey)
  assert.equal(group.fields.VesselID,'northstar')
  const items = JSON.parse(group.fields.ItemsJSON)
  assert.deepEqual(items.map(item=>[item.item,item.quantity]),
    [['Adhesive Bandages',2],['Portable Gas Monitor',1]])
  assert.equal(items[0].charge,'no_charge')
  assert.equal(items[1].sourceId,'north-meter-2')
  assert.equal(items[1].replacement.identifier,'DEMO-GM-002')
  assert.equal(items[1].reason,'Display fault')
  assert.notEqual(items[0].lineId,items[1].lineId)
  const changed = groupedIntake({...input,lines:[input.lines[0],{...input.lines[1],note:'Other reason'}]})
  assert.equal(changed.groupKey,group.groupKey)
  assert.notEqual(changed.fingerprint,group.fingerprint)
})

test('owner review rechecks assignment before dispatch and records each original return once', ()=>{
  const asset = (number,revision)=>({kind:'replacement',sourceId:'north-meter-'+number,quantity:1,
    asset:{identifier:'DEMO-GM-00'+number,equipmentType:'Gas Detection',assignmentRevision:revision,vesselId:'northstar'}})
  const record = {groupKey:'fixture',result:{reference:'SAMPLE',destination:'Northstar',vesselId:'northstar',
    fleetId:'GRN',lines:[asset(2,1),asset(3,1)]}}
  const at = '2026-12-11T12:00:00Z'
  const command = (action,version,serial,fields={})=>({id:'fixture',version,action,
    operationId:'11111111-1111-4111-8111-11111111111'+serial,...fields})
  const approve = applyPortalRequestReview([record],command('approve',0,0),at,checkPortalSampleAssignment)
  const stale = [{...approve.records[0],result:{...record.result,lines:[asset(2,0),asset(3,1)]}}]
  const dispatch = command('dispatch',1,1)
  assert.throws(()=>applyPortalRequestReview(stale,dispatch,at,checkPortalSampleAssignment),{status:412})
  const dispatched = applyPortalRequestReview(approve.records,dispatch,at,checkPortalSampleAssignment)
  const single = applyPortalRequestReview(dispatched.records,command('return',2,2,
    {sourceId:'north-meter-2',lineId:'fixture:1'}),at,checkPortalSampleAssignment)
  assert.equal(single.result.status,'partially_returned')
  const all = applyPortalRequestReview(single.records,command('return',3,3,
    {sourceId:'north-meter-3',lineId:'fixture:2'}),at,checkPortalSampleAssignment)
  assert.equal(all.result.status,'returned')
  assert.deepEqual(all.result.events.filter(event=>event.action === 'return').map(event=>event.sourceId),
    ['north-meter-2','north-meter-3'])
})
