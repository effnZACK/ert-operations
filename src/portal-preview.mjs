import {Fault,applicableCrews} from './domain.mjs'
import {trainingProgress} from './annual.mjs'
import {groupedIntake} from './grouped-intake.mjs'

export const portalActors = Object.freeze({
  'demo-fleet-grn': {id:'demo-fleet-grn',name:'GRN Fleet Manager',role:'fleet_manager',fleetId:'GRN'},
  'demo-fleet-asc': {id:'demo-fleet-asc',name:'ASC Fleet Manager',role:'fleet_manager',fleetId:'ASC'},
  'demo-vessel-northstar': {id:'demo-vessel-northstar',name:'Northstar',role:'vessel',fleetId:'GRN',vesselId:'northstar'},
  'demo-vessel-lake': {id:'demo-vessel-lake',name:'Lake Meridian',role:'vessel',fleetId:'ASC',vesselId:'lake-meridian'}
})

function sampleAsset(id,type,title,identifier,status = 'Ready') {
  return {id,type,title,identifier,status,revision:1,kind:'replacement',unit:'each'}
}

const roster = [
  {vesselId:'northstar',vessel:'Northstar',fleetId:'GRN',items:[
    sampleAsset('north-meter-1','Gas Detection','Portable Gas Monitor','DEMO-GM-001'),
    sampleAsset('north-meter-2','Gas Detection','Portable Gas Monitor','DEMO-GM-002','Needs Service'),
    sampleAsset('north-meter-3','Gas Detection','Portable Gas Monitor','DEMO-GM-003'),
    sampleAsset('north-scba','SCBA','SCBA Assembly','DEMO-SCBA-001'),
    sampleAsset('north-calibrator','Calibration Equipment','Calibration Dock','DEMO-CAL-001'),
    sampleAsset('north-kit','First Aid','First Aid Kit','DEMO-KIT-001'),
    sampleAsset('north-kit-2','First Aid','First Aid Kit','DEMO-KIT-002'),
    sampleAsset('north-rescue','Rescue Equipment','Rescue Harness',null,null)
  ],kitContents:[
    {id:'north-bandage',title:'Adhesive Bandages',kind:'consumable',unit:'sample pack',charge:'no_charge'},
    {id:'north-eyewash',title:'Eye Wash',kind:'consumable',unit:'sample bottle',charge:'billable'}
  ],completed:['A'],collectors:[{label:'Sample Collector 01',expires:'2027-09-30'},{label:'Sample Collector 02'}]},
  {vesselId:'harbor-light',vessel:'Harbor Light',fleetId:'GRN',items:[
    sampleAsset('harbor-meter','Gas Detection','Portable Gas Monitor','DEMO-GM-011'),
    sampleAsset('harbor-kit','First Aid','First Aid Kit','DEMO-KIT-011','Needs Service')
  ],completed:['A','B'],collectors:[]},
  {vesselId:'lake-meridian',vessel:'Lake Meridian',fleetId:'ASC',items:[
    sampleAsset('lake-meter','Gas Detection','Portable Gas Monitor','DEMO-GM-021'),
    sampleAsset('lake-kit','First Aid','First Aid Kit','DEMO-KIT-021')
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
      kitContents:itemId ? undefined : row.kitContents ?? [],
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
  const prior = previous.find(row=>row.actorId === actor.id && row.operationId === operationId)
  if (prior && !prior.groupKey) {
    const comparable = line=>({sourceId:line?.sourceId ?? null,quantity:line?.quantity,
      title:line?.sourceId == null && typeof line?.title === 'string' ? line.title.trim() : undefined,
      note:typeof line?.note === 'string' ? line.note.trim() : ''})
    if (vessel.name === prior.result.destination &&
        JSON.stringify(input.lines.map(comparable)) === JSON.stringify(prior.result.lines.map(comparable))) {
      return {records:previous,result:{...prior.result,replayed:true}}
    }
    throw new Fault(409,'This request was already submitted with different lines')
  }
  const catalog = new Map([...vessel.items,...vessel.kitContents].map(item=>[item.id,item]))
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
    const {kind} = source
    if (kind === 'replacement' && line.assignmentRevision !== source.revision) {
      throw new Fault(412,'Equipment assignment changed. Reload the vessel inventory.')
    }
    if (kind === 'replacement' && !note) throw new Fault(422,'Enter the replacement reason')
    if (kind === 'replacement' && quantity !== 1) throw new Fault(422,'Request one replacement per equipment line')
    return {sourceId,kind,title:source.title,quantity,unit:source.unit,charge:source.charge,note,
      asset:kind === 'replacement' ? {identifier:source.identifier,equipmentType:source.type,
        assignmentRevision:source.revision,vesselId} : undefined}
  })
  const group = groupedIntake({actorId:actor.id,operationId,vesselId,fleetId:preview.fleetId,lines})
  if (prior && prior.fingerprint !== group.fingerprint) throw new Fault(409,'This request was already submitted with different lines')
  if (prior) return {records:previous,result:{...prior.result,replayed:true}}
  const requestedAssets = new Set(lines.filter(line=>line.kind === 'replacement').map(line=>line.sourceId))
  if (previous.some(row=>row.result.lines.some(line=>requestedAssets.has(line.sourceId)))) {
    throw new Fault(422,'A practice replacement is already recorded for this asset')
  }
  if (previous.length >= 40) throw new Fault(409,'The practice request register is full')
  const result = {reference:'SAMPLE-' + operationId.slice(0,8).toUpperCase(),destination:vessel.name,vesselId,fleetId:preview.fleetId,lines,sample:true,replayed:false}
  return {records:[...previous,{actorId:actor.id,operationId,fingerprint:group.fingerprint,groupKey:group.groupKey,result}],result}
}

export function checkPortalSampleAssignment(request) {
  const {vesselId,fleetId,lines} = request.result
  const vessel = roster.find(row=>row.vesselId === vesselId && row.fleetId === fleetId)
  if (!vessel || lines.some(line=>line.kind === 'replacement' && !vessel.items.some(asset=>
    asset.id === line.sourceId && asset.revision === line.asset?.assignmentRevision &&
    asset.identifier === line.asset?.identifier && asset.type === line.asset?.equipmentType))) {
    throw new Fault(412,'Equipment assignment changed. Review the original vessel and asset before dispatch.')
  }
}
