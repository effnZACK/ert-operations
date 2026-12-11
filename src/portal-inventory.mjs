import {Fault} from './domain.mjs'

const sourceId = value => /^[1-9][0-9]*$/.test(String(value ?? '')) ? String(value) : null
const label = value => typeof value === 'string' && value.trim() ? value.trim() : null

function index(rows) {
  const records = new Map()
  for (const {id,fields} of rows) {
    const key = sourceId(id)
    if (!key || records.has(key)) throw new Fault(502,'Inventory source identifiers require review')
    records.set(key,fields ?? {})
  }
  return records
}

export function reconcilePortalInventory({equipment, categories, locations, vessels}) {
  const categoryNames = index(categories)
  const knownLocations = index(locations)
  const byLocation = new Map()
  const vesselIds = new Set()
  for (const vessel of vessels) {
    const locationId = sourceId(vessel.locationId)
    if (!vessel.id || vesselIds.has(vessel.id) || byLocation.has(locationId) ||
        !knownLocations.has(locationId) || !vessel.fleetId) {
      throw new Fault(502,'Vessel inventory assignments require review')
    }
    vesselIds.add(vessel.id)
    byLocation.set(locationId,{...vessel,locationId,items:[],quality:{missingIdentifier:0,missingCategory:0,
      missingName:0,unknownStatus:0}})
  }
  const totals = {records:equipment.length,mapped:0,nonVessel:0,unknownLocation:0,missingCategory:0,
    missingIdentifier:0,missingName:0}
  for (const [id,fields] of index(equipment)) {
    const locationId = sourceId(fields.CurrentLocationLookupId)
    const vessel = byLocation.get(locationId)
    const type = label(categoryNames.get(sourceId(fields.CategoryLookupId))?.Title)
    const title = label(fields.Title)
    const identifier = label(fields.Barcode)
    if (!type) totals.missingCategory++
    if (!identifier) totals.missingIdentifier++
    if (!title) totals.missingName++
    if (!vessel) {
      if (knownLocations.has(locationId)) totals.nonVessel++
      else totals.unknownLocation++
      continue
    }
    totals.mapped++
    if (!type) vessel.quality.missingCategory++
    if (!identifier) vessel.quality.missingIdentifier++
    if (!title) vessel.quality.missingName++
    vessel.quality.unknownStatus++
    const revision = label(fields['@odata.etag'])
    const assetId = 'equipment:' + id
    vessel.items.push({id:assetId,sourceId:id,title,type,identifier,status:null,
      kind:'replacement',unit:'each',revision,replacementEligible:Boolean(identifier && revision)})
  }
  return {totals,vessels:[...byLocation.values()]}
}

export function scopedPortalInventory(actor,{vessels},vesselId) {
  if (!['fleet_manager','vessel'].includes(actor?.role) || !actor.fleetId ||
      actor.role === 'vessel' && !actor.vesselId) throw new Fault(403,'Vessel inventory access required')
  const allowed = vessels.filter(vessel=>vessel.fleetId === actor.fleetId &&
    (actor.role === 'fleet_manager' || vessel.id === actor.vesselId) && (!vesselId || vessel.id === vesselId))
  if (!allowed.length && vesselId) throw new Fault(404,'Vessel inventory unavailable')
  return allowed.map(({id,name,items,quality})=>({id,name,items,quality}))
}
