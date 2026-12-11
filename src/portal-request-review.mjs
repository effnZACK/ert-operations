import {Fault} from './domain.mjs'

const next = Object.freeze({approve:['received','approved'],dispatch:['approved','dispatched']})
const wellFormedOperation = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function present(row) {
  const review = row.groupKey ? row.review ?? {status:'received',version:0,events:[]} : null
  return {id:row.groupKey,reference:row.result.reference,destination:row.result.destination,
    fleetId:row.result.fleetId,status:review?.status ?? 'legacy',version:review?.version,
    lines:row.result.lines.map((line,index)=>({...line,lineId:row.groupKey ? row.groupKey + ':' + (index+1) : undefined})),
    events:review?.events.map(({action,lineId,sourceId,at})=>({action,lineId,sourceId,at})) ?? []}
}

export function portalRequestQueue(records) {
  return {sample:true,requests:records.slice().reverse().map(present)}
}

export function applyPortalRequestReview(records,input,at,checkAssignment) {
  const {id,version,operationId,action,lineId,sourceId} = input
  if (!wellFormedOperation.test(operationId ?? '') || !Number.isSafeInteger(version) || version < 0 ||
      !['approve','dispatch','return'].includes(action) ||
      (action !== 'return' && (lineId !== undefined || sourceId !== undefined))) {
    throw new Fault(422,'Invalid practice request action')
  }
  const row = records.find(record=>record.groupKey && record.groupKey === id)
  if (!row) throw new Fault(404,'Practice request unavailable')
  const current = present(row)
  const events = row.review?.events ?? []
  const previous = events.find(event=>event.operationId === operationId)
  if (previous) {
    if (previous.action !== action || previous.lineId !== lineId || previous.sourceId !== sourceId ||
        previous.version !== version) throw new Fault(409,'This operation was used for a different action')
    return {records,result:{...current,replayed:true}}
  }
  if (current.version !== version) throw new Fault(409,'Practice request changed. Reload before acting.')
  const replacements = current.lines.filter(line=>line.kind === 'replacement')
  let status
  if (action === 'return') {
    if (!['dispatched','partially_returned'].includes(current.status)) throw new Fault(409,'Mark dispatch before recording a return')
    const original = replacements.find(line=>line.lineId === lineId && line.sourceId === sourceId)
    if (!original) throw new Fault(422,'Return must match the original replacement asset')
    if (events.some(event=>event.action === 'return' && event.lineId === lineId)) {
      throw new Fault(409,'This original asset return is already recorded')
    }
    const returned = events.filter(event=>event.action === 'return').length + 1
    status = returned === replacements.length ? 'returned' : 'partially_returned'
  } else {
    const [required,advanced] = next[action]
    if (current.status !== required) throw new Fault(409,'This action is unavailable at the current request status')
    if (action === 'dispatch') checkAssignment(row)
    status = action === 'dispatch' && !replacements.length ? 'completed' : advanced
  }
  const updated = {...row,review:{status,version:version+1,events:[...events,{operationId,action,lineId,sourceId,version,at}]}}
  return {records:records.map(record=>record===row ? updated : record),result:{...present(updated),replayed:false}}
}
