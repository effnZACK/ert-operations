import {createHash} from 'node:crypto'
import {Fault,applicableCrews} from './domain.mjs'
import {trainingProgress} from './annual.mjs'

export const portalActors = Object.freeze({
  'demo-fleet-grn': {id:'demo-fleet-grn',name:'GRN Fleet Manager',role:'fleet_manager',fleetId:'GRN'},
  'demo-fleet-asc': {id:'demo-fleet-asc',name:'ASC Fleet Manager',role:'fleet_manager',fleetId:'ASC'},
  'demo-vessel-northstar': {id:'demo-vessel-northstar',name:'Northstar',role:'vessel',fleetId:'GRN',vesselId:'northstar'},
  'demo-vessel-lake': {id:'demo-vessel-lake',name:'Lake Meridian',role:'vessel',fleetId:'ASC',vesselId:'lake-meridian'}
})

const roster = [
  {vesselId:'northstar',vessel:'Northstar',fleetId:'GRN',items:[
    {id:'north-meter',type:'Gas Detection',title:'Portable Gas Monitor',count:4,ready:3,kind:'replacement',unit:'each'},
    {id:'north-kit',type:'First Aid',title:'First Aid Kit',count:2,ready:2,kind:'replacement',unit:'each',contents:[
      {id:'north-bandage',title:'Adhesive Bandages',kind:'consumable',unit:'sample pack',charge:'no_charge'},
      {id:'north-eyewash',title:'Eye Wash',kind:'consumable',unit:'sample bottle',charge:'billable'}
    ]},
    {id:'north-rescue',type:'Rescue Equipment',title:'Rescue Harness',count:3,ready:3}
  ],completed:['A'],collectors:[{label:'Sample Collector 01',expires:'2027-09-30'},{label:'Sample Collector 02'}]},
  {vesselId:'harbor-light',vessel:'Harbor Light',fleetId:'GRN',items:[
    {id:'harbor-meter',type:'Gas Detection',title:'Portable Gas Monitor',count:3,ready:3},
    {id:'harbor-kit',type:'First Aid',title:'First Aid Kit',count:2,ready:1}
  ],completed:['A','B'],collectors:[]},
  {vesselId:'lake-meridian',vessel:'Lake Meridian',fleetId:'ASC',items:[
    {id:'lake-meter',type:'Gas Detection',title:'Portable Gas Monitor',count:3,ready:3},
    {id:'lake-kit',type:'First Aid',title:'First Aid Kit',count:1,ready:1}
  ],completed:['A'],collectors:[{label:'Sample Collector 03',expires:'2027-10-31'}]}
]

export function portalPreview(actor,{vesselId,itemId,year,today}) {
  const identity = Object.hasOwn(portalActors,actor.id) && portalActors[actor.id]
  if (!identity || identity !== actor) throw new Fault(403,'Portal preview access required')
  const manager = identity.role === 'fleet_manager'
  const allowed = roster.filter(row=>row.fleetId === identity.fleetId && (manager || row.vesselId === identity.vesselId))
  const vessels = vesselId ? allowed.filter(row=>row.vesselId === vesselId) : allowed
  if (!vessels.length || (itemId && (!vesselId || !vessels[0].items.some(item=>item.id === itemId)))) {
    throw new Fault(404,'Vessel or item unavailable')
  }
  const jobs = vessels.flatMap(row=>row.completed.map(crew=>({
    vesselId:row.vesselId,fleetId:row.fleetId,year,crew,status:'completed',completedOn:year+'-01-08'
  })))
  return {sample:true,year,role:identity.role,fleetId:identity.fleetId,
    progress:manager ? trainingProgress(vessels,jobs,year) : undefined,
    vessels:vessels.map(row=>({id:row.vesselId,name:row.vessel,items:itemId ? row.items.filter(item=>item.id === itemId) : row.items,
      training:manager ? applicableCrews(row.fleetId).map(crew=>({crew,
        status:row.completed.includes(crew) ? 'Complete' : 'Pending',
        completedOn:row.completed.includes(crew) ? year+'-01-08' : undefined})) : undefined,
      collectors:manager ? row.collectors.map(entry=>({...entry,status:entry.expires ?
        (entry.expires >= today ? 'Current' : 'Expired') : 'Unknown'})) : undefined}))}
}

export function submitPortalSample(actor,input,previous,year,today) {
  const {vesselId,operationId} = input
  const preview = portalPreview(actor,{vesselId,year,today})
  if (!vesselId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(operationId ?? '') || !Array.isArray(input.lines) ||
      input.lines.length < 1 || input.lines.length > 12) throw new Fault(422,'Choose a destination and up to 12 items')
  const vessel = preview.vessels[0]
  const catalog = new Map(vessel.items.flatMap(item=>[item,...(item.contents ?? [])]).map(item=>[item.id,item]))
  const seen = new Set()
  const lines = input.lines.map(line=>{
    if (!line || typeof line !== 'object') throw new Fault(422,'Invalid request line')
    const {sourceId,quantity} = line
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new Fault(422,'Enter a positive whole quantity')
    const note = typeof line.note === 'string' ? line.note.trim() : ''
    if (note.length > 400) throw new Fault(422,'Keep line notes to 400 characters')
    if (sourceId == null) {
      const title = typeof line.title === 'string' ? line.title.trim() : ''
      if (!title || title.length > 100) throw new Fault(422,'Enter an item name')
      return {kind:'general',title,quantity,unit:'each',note}
    }
    const source = catalog.get(sourceId)
    if (!source) throw new Fault(404,'Item unavailable at this destination')
    if (seen.has(sourceId)) throw new Fault(422,'Combine matching items in one line')
    seen.add(sourceId)
    const kind = source.kind ?? 'replacement'
    if (kind === 'replacement' && !note) throw new Fault(422,'Enter the replacement reason')
    if (kind === 'replacement' && quantity !== 1) throw new Fault(422,'Request one replacement per equipment line')
    return {sourceId,kind,title:source.title,quantity,unit:source.unit ?? 'each',charge:source.charge,note}
  })
  const fingerprint = createHash('sha256').update(JSON.stringify({vesselId,lines})).digest('hex')
  const prior = previous.find(row=>row.actorId === actor.id && row.operationId === operationId)
  if (prior && prior.fingerprint !== fingerprint) throw new Fault(409,'This request was already submitted with different lines')
  if (prior) return {records:previous,result:{...prior.result,replayed:true}}
  if (previous.length >= 40) throw new Fault(409,'The practice request register is full')
  const result = {reference:'SAMPLE-' + operationId.slice(0,8).toUpperCase(),destination:vessel.name,lines,sample:true,replayed:false}
  return {records:[...previous,{actorId:actor.id,operationId,fingerprint,result}],result}
}
