import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { allow, Fault, transition, expenseReviewChange } from './domain.mjs'
import { annualStore, seasonJobs } from './annual.mjs'
import { equipmentStore, equipmentReportChange } from './equipment.mjs'

export const actors = Object.freeze({
  'demo-owner': {id: 'demo-owner', name: 'ERT Owner', role: 'owner', scopes: []},
  'demo-instructor': {id: 'demo-instructor', name: 'Morgan Reed', role: 'instructor',
    scopes: [{fleetId: 'demo-north', vesselId: 'vessel-1'}, {fleetId: 'demo-north', vesselId: 'vessel-2'}]},
  'demo-other': {id: 'demo-other', name: 'Alex Scott', role: 'instructor',
    scopes: [{fleetId: 'demo-south', vesselId: 'vessel-3'}]},
  'demo-customer': {id: 'demo-customer', name: 'North Fleet Customer', role: 'customer', customerId: 'north-customer',
    scopes: [{fleetId: 'demo-north', vesselId: 'vessel-1'}]}
})

export function syntheticRoster(jobs) {
  return [...new Map(jobs.map(({vesselId,vessel,fleetId,customerId}) =>
    [vesselId,{vesselId,vessel,fleetId,customerId}])).values()]
}

function seed() {
  const defaults = {
    crew: 'A Crew', year: 2026, startsOn: null, endsOn: null, claimable: false, released: false,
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

export function syntheticStore(path, snapshot) {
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
  const list = () => db.prepare('SELECT record FROM jobs ORDER BY id').all().map(row => JSON.parse(row.record))
  const upsert = job => {
    db.prepare('INSERT INTO jobs VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET record=excluded.record')
      .run(job.id,JSON.stringify(job))
  }
  const annual = annualStore(db, transact, hash, list, id => id ? actors[id] : Object.values(actors), upsert)
  for (const job of list()) {
    if (job.status === 'completed' && job.completedOn && !annual.hasCompletion(job.id)) {
      annual.recordCompletion(job,job.instructorId,job.completedOn)
    }
  }
  const equipment = equipmentStore(db, transact, hash)
  const tables = ['jobs','receipts','annual_cycles','annual_events','annual_notices',
    'annual_receipts','completion_history','equipment','equipment_receipts']
  if (snapshot) {
    try {
      transact(() => {
        for (const table of tables) {
          const rows = snapshot[table]
          if (!Array.isArray(rows)) throw new Error('Invalid practice state')
          const columnCount = db.prepare('PRAGMA table_info(' + table + ')').all().length
          const insert = db.prepare('INSERT INTO ' + table + ' VALUES (' + Array(columnCount).fill('?').join(',') + ')')
          db.exec('DELETE FROM ' + table)
          for (const row of rows) insert.run(...row)
        }
      })
    } catch (error) {
      db.close()
      throw error
    }
  }
  const receipts = db.prepare('SELECT * FROM receipts WHERE actor = ? AND operation = ?')
  const acknowledge = db.prepare('INSERT INTO receipts VALUES (?, ?, ?, ?, ?)')
  function review(actor, request, today, {kind, collection, label, change}) {
    if (actor.role !== 'owner') throw new Fault(403,'Owner access required')
    const {jobId,reportNumber,version,action,note,operationId} = request
    const fingerprint = hash({kind,jobId,reportNumber,version,action,note})
    return transact(() => {
      const row = read.get(jobId)
      const job = row && JSON.parse(row.record)
      const report = job?.[collection]?.[reportNumber-1]
      if (!report) throw new Fault(404,label + ' unavailable')
      const receipt = receipts.get(actor.id,operationId)
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) throw new Fault(409,'Operation ID already used')
        return {jobId,reportNumber,version:receipt.version,replayed:true}
      }
      if ((report.version ?? 0) !== version) throw new Fault(409,label + ' changed. Review the current status before retrying.')
      const updated = change(report,action,note,today,actor)
      job[collection][reportNumber-1] = updated
      upsert(job)
      acknowledge.run(actor.id,operationId,fingerprint,jobId,updated.version)
      return {jobId,reportNumber,version:updated.version,replayed:false}
    })
  }
  return {
    list, annual,
    snapshot:() => Object.fromEntries(tables.map(table => [table,
      db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all().map(row => Object.values(row))])),
    close: () => db.close(),
    equipment,
    equipmentReports(actor) {
      if (actor.role !== 'owner') throw new Fault(403,'Owner access required')
      const assets = new Map(equipment.list().map(asset=>[asset.id,asset]))
      return list().flatMap(job=>(job.equipment ?? []).map((report, index)=>{
        const asset = assets.get(report.assetId)
        return {...report,jobId:job.id,vessel:job.vessel,crew:job.crew,year:job.year,
          reportNumber:index+1,version:report.version ?? 0,asset:asset ? {title:asset.title,location:asset.location} : null}
      })).sort((a,b)=>Number(a.status === 'resolved')-Number(b.status === 'resolved') ||
        (b.reportedOn ?? '').localeCompare(a.reportedOn ?? ''))
    },
    reviewEquipment(actor, request, today) {
      return review(actor,request,today,{kind:'equipment-review',collection:'equipment',
        label:'Equipment report',change:equipmentReportChange})
    },
    expenseReports(actor) {
      if (actor.role !== 'owner') throw new Fault(403,'Owner access required')
      return list().flatMap(job=>(job.expenses ?? []).map((expense,index)=>({
        ...expense,jobId:job.id,vessel:job.vessel,crew:job.crew,
        instructor:actors[expense.submittedBy]?.name,
        reportNumber:index+1,version:expense.version ?? 0
      }))).sort((a,b)=>Number(b.status === 'owner_review')-Number(a.status === 'owner_review') || b.date.localeCompare(a.date))
    },
    reviewExpense(actor, request, today) {
      return review(actor,request,today,{kind:'expense-review',collection:'expenses',
        label:'Expense',change:expenseReviewChange})
    },
    command(actor, request, today, planningYear = Number(today.slice(0,4))) {
      const {jobId, action, data, version, operationId} = request
      const fingerprint = hash({jobId, action, data, version})
      return transact(() => {
        const row = read.get(jobId)
        const jobs = list()
        const job = row ? JSON.parse(row.record) : action === 'claim'
          ? seasonJobs(syntheticRoster(jobs),jobs,planningYear,true).find(candidate=>candidate.id === jobId) : null
        if (!job) throw new Fault(404, 'Job unavailable')
        // Scope must still be valid, including when replaying an acknowledged operation.
        allow(actor, job, action, today, jobs)
        const receipt = receipts.get(actor.id,operationId)
        if (receipt) {
          if (receipt.fingerprint !== fingerprint) throw new Fault(409, 'Operation ID already used')
          return {jobId: receipt.job, version: receipt.version, replayed: true}
        }
        if (job.year !== planningYear || job.year !== Number(today.slice(0,4))) {
          throw new Fault(409,'Training updates are limited to the active season')
        }
        if (action === 'schedule' && [data.startsOn,data.endsOn].some(value => value && !String(value).startsWith(String(job.year) + '-'))) {
          throw new Fault(422,'Use rotation dates from this training year')
        }
        if (job.version !== version) throw new Fault(409, 'Job changed. Review the latest version before retrying.')
        if (job.annualCycle && ['assign','schedule','reopen'].includes(action)) {
          throw new Fault(409, 'Use the annual schedule or a reviewed history correction')
        }
        const priorStatus = job.status
        transition(job, actor, action, data, today, id => actors[id])
        if (action === 'equipment') {
          const report = job.equipment.at(-1)
          const asset = report.barcode && equipment.findByBarcode(report.barcode)
          if (asset) report.assetId = asset.id
        }
        if (priorStatus !== 'completed' && job.status === 'completed') annual.recordCompletion(job,actor.id,today)
        delete job.rosterOnly
        upsert(job)
        acknowledge.run(actor.id,operationId,fingerprint,jobId,job.version)
        return {jobId, version: job.version, replayed: false}
      })
    }
  }
}
