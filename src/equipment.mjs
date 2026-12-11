import {Fault} from './domain.mjs'

export const categories = ['Gas monitor', 'Respirator', 'Fall protection', 'First aid']
export const locations = ['Toledo Warehouse', 'Allouez Marine Supply', 'Duluth Warehouse', 'Training storage']

const required = (value, max = 120) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new Fault(422, 'Enter valid equipment information')
  return value.trim()
}
function dateOnly(value) {
  if (value === null || value === '') return null
  const date = new Date(value)
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    throw new Fault(422, 'Use a valid inspection or expiration date')
  }
  return value
}

function editable(data) {
  const barcode = required(data.barcode, 50).toUpperCase()
  if (!/^[A-Z0-9-]{1,50}$/.test(barcode) || !categories.includes(data.category)) {
    throw new Fault(422, 'Enter a supported barcode and category')
  }
  return {
    barcode, title: required(data.title), category: data.category,
    inspectionDate: dateOnly(data.inspectionDate ?? null), expirationDate: dateOnly(data.expirationDate ?? null),
    notes: data.notes ? required(data.notes, 700) : ''
  }
}

function nextInspectionYear(today) {
  const [year, month, day] = today.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate()
  return new Date(Date.UTC(year + 1, month - 1, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

export function equipmentChange(asset, action, data, today, actor, id) {
  if (actor.role !== 'owner') throw new Fault(403, 'Owner access required')
  if (action === 'create') {
    if (asset) throw new Fault(409, 'Equipment record already exists')
    if (!locations.includes(data.location)) throw new Fault(422, 'Choose a location')
    return {...editable(data), id, version: 1, location: data.location, history: []}
  }
  if (!asset) throw new Fault(404, 'Equipment record unavailable')
  if (action === 'edit') Object.assign(asset, editable(data))
  else if (action === 'inspect' || action === 'inspect_extend') {
    asset.inspectionDate = today
    if (action === 'inspect_extend') asset.expirationDate = nextInspectionYear(today)
  } else if (action === 'move') {
    if (!locations.includes(data.destination) || data.destination === asset.location) throw new Fault(422, 'Choose a different location')
    asset.history.unshift({from: asset.location, to: data.destination, date: today, by: actor.id,
      notes: data.notes ? required(data.notes, 700) : ''})
    asset.location = data.destination
  } else throw new Fault(403, 'Equipment action unavailable')
  asset.version++
  return asset
}

export function equipmentReportChange(report, action, note, today, actor) {
  if (actor.role !== 'owner') throw new Fault(403,'Owner access required')
  const next = {begin:'in_service',resolve:'resolved'}
  if (!Object.hasOwn(next,action)) throw new Fault(422,'Choose an equipment review action')
  if (report.status === 'resolved' || (action === 'begin' && report.status !== 'owner_review')) {
    throw new Fault(409,'The equipment report already moved to a different status')
  }
  const status = next[action]
  const version = (report.version ?? 0) + 1
  const decision = {status, note:required(note,700), on:today, by:actor.id}
  return {...report,status,version,decisions:[...(report.decisions ?? []),decision]}
}

export function equipmentStore(db, transact, hash) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS equipment (id TEXT PRIMARY KEY, barcode TEXT NOT NULL UNIQUE, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS equipment_receipts (
      actor TEXT NOT NULL, operation TEXT NOT NULL, fingerprint TEXT NOT NULL,
      asset TEXT NOT NULL, version INTEGER NOT NULL, PRIMARY KEY(actor, operation)
    );
  `)
  const fixture = {
    id: 'asset-101', barcode: '000101', title: 'Training gas monitor', category: 'Gas monitor',
    location: 'Training storage', inspectionDate:null, expirationDate:null, version:1, notes:'', history:[]
  }
  db.prepare('INSERT OR IGNORE INTO equipment VALUES (?, ?, ?)').run(fixture.id, fixture.barcode, JSON.stringify(fixture))
  const get = db.prepare('SELECT record FROM equipment WHERE id = ?')
  const receipt = db.prepare('SELECT * FROM equipment_receipts WHERE actor = ? AND operation = ?')
  return {
    findByBarcode(barcode) {
      const row = db.prepare('SELECT record FROM equipment WHERE barcode = ?').get(barcode.toUpperCase())
      return row ? JSON.parse(row.record) : null
    },
    list() {
      return db.prepare('SELECT record FROM equipment ORDER BY barcode').all().map(row => JSON.parse(row.record))
    },
    command(actor, command, date) {
      if (actor.role !== 'owner') throw new Fault(403, 'Owner access required')
      const {assetId, operationId, action, data, version} = command
      return transact(() => {
        const fingerprint = hash({assetId, action, data, version})
        const existing = receipt.get(actor.id, operationId)
        if (existing) {
          if (existing.fingerprint !== fingerprint) throw new Fault(409, 'Operation ID already used')
          return {assetId:existing.asset, version:existing.version, replayed:true}
        }
        const id = action === 'create' ? 'asset-' + operationId : assetId
        const row = get.get(id)
        const asset = row ? JSON.parse(row.record) : null
        if ((asset?.version ?? 0) !== version) throw new Fault(409, 'Equipment changed. Reload before retrying.')
        const updated = equipmentChange(asset, action, data, date, actor, id)
        const conflict = db.prepare('SELECT id FROM equipment WHERE barcode = ? AND id <> ?').get(updated.barcode, id)
        if (conflict) throw new Fault(409, 'Barcode already exists')
        db.prepare('INSERT INTO equipment VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET barcode = excluded.barcode, record = excluded.record')
          .run(id, updated.barcode, JSON.stringify(updated))
        db.prepare('INSERT INTO equipment_receipts VALUES (?, ?, ?, ?, ?)').run(actor.id, operationId, fingerprint, id, updated.version)
        return {assetId:id, version:updated.version, replayed:false}
      })
    }
  }
}
