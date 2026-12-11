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
    {id:'north-meter',type:'Gas Detection',title:'Portable gas monitor',count:4,ready:3},
    {id:'north-kit',type:'First Aid',title:'First aid kit',count:2,ready:2},
    {id:'north-rescue',type:'Rescue Equipment',title:'Rescue harness',count:3,ready:3}
  ],completed:['A'],collectors:[{label:'Sample Collector 01',expires:'2027-09-30'},{label:'Sample Collector 02'}]},
  {vesselId:'harbor-light',vessel:'Harbor Light',fleetId:'GRN',items:[
    {id:'harbor-meter',type:'Gas Detection',title:'Portable gas monitor',count:3,ready:3},
    {id:'harbor-kit',type:'First Aid',title:'First aid kit',count:2,ready:1}
  ],completed:['A','B'],collectors:[]},
  {vesselId:'lake-meridian',vessel:'Lake Meridian',fleetId:'ASC',items:[
    {id:'lake-meter',type:'Gas Detection',title:'Portable gas monitor',count:3,ready:3},
    {id:'lake-kit',type:'First Aid',title:'First aid kit',count:1,ready:1}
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
