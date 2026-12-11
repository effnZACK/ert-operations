import {createHash} from 'node:crypto'

export function groupedIntake({actorId,operationId,vesselId,fleetId,lines}) {
  const groupKey = 'ert-portal-v1-' + createHash('sha256')
    .update(JSON.stringify([actorId,operationId])).digest('hex')
  const items = lines.map((line,index)=>({
    lineId:groupKey + ':' + (index + 1),
    item:line.title,
    quantity:line.quantity,
    unit:line.unit,
    kind:line.kind,
    sourceId:line.sourceId,
    replacement:line.asset,
    charge:line.charge,
    reason:line.kind === 'replacement' ? line.note : undefined,
    notes:line.kind === 'replacement' ? undefined : line.note
  }))
  const fields = {RecordKey:groupKey,Fleet:fleetId,VesselID:vesselId,ItemsJSON:JSON.stringify(items)}
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({vesselId,fleetId,items})).digest('hex')
  return {schemaVersion:1,groupKey,fingerprint,fields}
}
