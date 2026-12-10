import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { allow, Fault, transition } from './domain.mjs'
import { equipmentStore } from './equipment.mjs'

export const actors = Object.freeze({
  'demo-owner': {id: 'demo-owner', name: 'ERT Owner', role: 'owner', scopes: []},
  'demo-instructor': {id: 'demo-instructor', name: 'Morgan Reed', role: 'instructor',
    scopes: [{fleetId: 'demo-north', vesselId: 'vessel-1'}, {fleetId: 'demo-north', vesselId: 'vessel-2'}]},
  'demo-other': {id: 'demo-other', name: 'Alex Scott', role: 'instructor',
    scopes: [{fleetId: 'demo-south', vesselId: 'vessel-3'}]},
  'demo-customer': {id: 'demo-customer', name: 'North Fleet Customer', role: 'customer', customerId: 'north-customer',
    scopes: [{fleetId: 'demo-north', vesselId: 'vessel-1'}]}
})

function seed() {
  const defaults = {
    crew: 'A Crew', startsOn: null, endsOn: null, claimable: false, released: false,
    version: 1, attendance: [], equipment: [], expenses: [], documents: [],
    customerId: 'north-customer', fleetId: 'demo-north'
  }
  return [
    {...defaults, id: 'job-101', vesselId: 'vessel-1', vessel: 'Northstar', status: 'assigned',
      instructorId: 'demo-instructor'},
    {...defaults, id: 'job-102', vesselId: 'vessel-2', vessel: 'Harbor Light', crew: 'B Crew',
      status: 'available', instructorId: null, claimable: true},
    {...defaults, id: 'job-103', vesselId: 'vessel-3', vessel: 'Lake Meridian',
      fleetId: 'demo-south', customerId: 'south-customer', status: 'in_progress', instructorId: 'demo-other'},
    {...defaults, id: 'job-104', vesselId: 'vessel-1', vessel: 'Northstar', crew: 'B Crew', status: 'completed',
      instructorId: 'demo-instructor', released: true, completedOn: '2026-01-15'}
  ]
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
  }
  return value
}

export function syntheticStore(path) {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts (
      actor TEXT NOT NULL, operation TEXT NOT NULL, fingerprint TEXT NOT NULL,
      job TEXT NOT NULL, version INTEGER NOT NULL, PRIMARY KEY(actor, operation)
    );
  `)
  const put = db.prepare('INSERT OR IGNORE INTO jobs VALUES (?, ?)')
  for (const job of seed()) put.run(job.id, JSON.stringify(job))
  const read = db.prepare('SELECT record FROM jobs WHERE id = ?')
  const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
  function transact(run) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = run()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return {
    list: () => db.prepare('SELECT record FROM jobs ORDER BY id').all().map(row => JSON.parse(row.record)),
    close: () => db.close(),
    equipment: equipmentStore(db, transact, hash),
    command(actor, request, today) {
      const {jobId, action, data, version, operationId} = request
      const fingerprint = hash({jobId, action, data, version})
      return transact(() => {
        const row = read.get(jobId)
        if (!row) throw new Fault(404, 'Job unavailable')
        const job = JSON.parse(row.record)
        // Scope must still be valid, including when replaying an acknowledged operation.
        allow(actor, job, action, today)
        const receipt = db.prepare('SELECT * FROM receipts WHERE actor = ? AND operation = ?').get(actor.id, operationId)
        if (receipt) {
          if (receipt.fingerprint !== fingerprint) throw new Fault(409, 'Operation ID already used')
          return {jobId: receipt.job, version: receipt.version, replayed: true}
        }
        if (job.version !== version) throw new Fault(409, 'Job changed. Review the latest version before retrying.')
        transition(job, actor, action, data, today, id => actors[id])
        db.prepare('UPDATE jobs SET record = ? WHERE id = ?').run(JSON.stringify(job), jobId)
        db.prepare('INSERT INTO receipts VALUES (?, ?, ?, ?, ?)').run(actor.id, operationId, fingerprint, jobId, job.version)
        return {jobId, version: job.version, replayed: false}
      })
    }
  }
}
