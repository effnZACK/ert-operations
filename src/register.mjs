import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const baseline = readFileSync(new URL('../docs/requirements.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(baseline).digest('hex'), 'c357eddb947746375e425479fc71f57a35c174a93b98e99f51461dc84498d9de')
const rows = baseline.toString().trim().split('\n').map(row => JSON.parse(row))
assert.equal(rows.length, 10)
assert.equal(new Set(rows.map(row => row.id)).size, rows.length)
const scheduling = readFileSync(new URL('../docs/scheduling-requirements.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(scheduling).digest('hex'), '3131abc371b165dfee87f1673151ebd7c57ed12f7c15d17d7b9f928f13157ddd')
const scheduleRows = scheduling.toString().trim().split('\n').map(row => JSON.parse(row))
assert.equal(scheduleRows.length, 7)
assert.equal(new Set([...rows, ...scheduleRows].map(row => row.id)).size, rows.length + scheduleRows.length)
console.log('Scheduling requirement extension verified for ' + scheduleRows.length + ' items.')
console.log('Requirement register baseline verified for ' + rows.length + ' items.')

const planning = readFileSync(new URL('../docs/2027-scheduling-requirements.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(planning).digest('hex'), '998cee874ea433650a9b4adc4cb10d743d9549254a12d9d7bf30237d1c497f84')
const planningRows = planning.toString().trim().split('\n').map(row => JSON.parse(row))
const previous = new Set([...rows, ...scheduleRows].map(row => row.id))
assert.equal(planningRows.length, 4)
assert.ok(planningRows.every(row => previous.has(row.extends) && !previous.has(row.id)))
assert.equal(new Set(planningRows.map(row => row.id)).size, planningRows.length)
console.log('2027 scheduling requirement extension verified for ' + planningRows.length + ' items.')

const draftRequirement = readFileSync(new URL('../docs/2027-drafts-requirement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(draftRequirement).digest('hex'), '17c33ec548c01ff1e92ba10f13a7183246812e25f010fa7091277695023ea886')
const draftRow = JSON.parse(draftRequirement.toString())
assert.ok(planningRows.some(row => row.id === draftRow.extends))
assert.ok(![...previous,...planningRows.map(row => row.id)].includes(draftRow.id))
console.log('2027 owner planning draft requirement verified.')

const sharedDraftRequirement = readFileSync(new URL('../docs/2027-shared-drafts-requirement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(sharedDraftRequirement).digest('hex'), '9f99e3554697d90e5cd061569cdcf720387ed54b6d64c237beb9fc1d4a5fb792')
const sharedDraftRow = JSON.parse(sharedDraftRequirement.toString())
assert.equal(sharedDraftRow.extends,draftRow.id)
assert.ok(![...previous,...planningRows.map(row=>row.id),draftRow.id].includes(sharedDraftRow.id))
console.log('2027 shared rotation drafts requirement verified.')

const issue3Requirements = readFileSync(new URL('../docs/issue-3-requirements.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(issue3Requirements).digest('hex'), '4c0e14e0e7af552a28da3e67810e12d393ef9122e551a37796416fbc04677d57')
const known = new Set([...previous,...planningRows.map(row=>row.id),draftRow.id,sharedDraftRow.id])
const issue3Rows = issue3Requirements.toString().trim().split('\n').map(row=>JSON.parse(row))
assert.equal(issue3Rows.length,3)
for (const row of issue3Rows) {
  assert.ok(known.has(row.extends) && !known.has(row.id))
  known.add(row.id)
}
console.log('Issue 3 scheduling and visual requirements verified.')

const publicationRequirement = readFileSync(new URL('../docs/2027-publication-review-requirement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(publicationRequirement).digest('hex'), '359d50671b06464cdadba40629dc4355a345e9d808f9f4336a8379670ab4ef02')
const publicationRow = JSON.parse(publicationRequirement.toString())
assert.ok(known.has(publicationRow.extends) && !known.has(publicationRow.id))
console.log('2027 SharePoint publication review requirement verified.')

known.add(publicationRow.id)
const sequenceRequirements = readFileSync(new URL('../docs/2027-crew-sequence-requirement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(sequenceRequirements).digest('hex'), 'ee959c21db5edd5aa8a8527538f2d6a58fba0626c635f2abdcef04106cffcc3f')
const sequenceRows = sequenceRequirements.toString().trim().split('\n').map(row=>JSON.parse(row))
assert.equal(sequenceRows.length,2)
for (const row of sequenceRows) {
  assert.ok(known.has(row.extends) && !known.has(row.id))
  known.add(row.id)
}
console.log('2027 crew sequence requirements verified.')

const offlineRequirement = readFileSync(new URL('../docs/2027-offline-training-requirement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(offlineRequirement).digest('hex'), 'aa114c473a7e3ad614cfa8d6a1dd20eb16e95f8aff068a4a83ece7441781a49b')
const offlineRow = JSON.parse(offlineRequirement.toString())
assert.ok(known.has(offlineRow.extends) && !known.has(offlineRow.id))
console.log('2027 offline training outcome requirement verified.')

known.add(offlineRow.id)
const serviceRequirement = readFileSync(new URL('../docs/equipment-service-requirement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(serviceRequirement).digest('hex'), '2b71e36ce6ee5ea8aa41add86efe22dd2594d15104cc3f52cc807f2fb837e33b')
const serviceRow = JSON.parse(serviceRequirement.toString())
assert.ok(known.has(serviceRow.extends) && !known.has(serviceRow.id))
console.log('Equipment service report requirement verified.')

known.add(serviceRow.id)
const expenseRequirement = readFileSync(new URL('../docs/expense-review-requirement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(expenseRequirement).digest('hex'), '4a976aa226bd480b0d96828a8b22016b2b4a532477aabe1aa99f1d6c96c97622')
const expenseRow = JSON.parse(expenseRequirement.toString())
assert.ok(known.has(expenseRow.extends) && !known.has(expenseRow.id))
known.add(expenseRow.id)

const scopeCorrection = readFileSync(new URL('../docs/scope-correction-requirement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(scopeCorrection).digest('hex'), '1dd2936be2f8b864ed9bec1f60f91511456f63870d6f7dda0c3bfe8c1d63968c')
const scopeRow = JSON.parse(scopeCorrection.toString())
assert.ok(known.has(scopeRow.extends) && !known.has(scopeRow.id))
assert.deepEqual(scopeRow.supersedes,[expenseRow.id])
console.log('Owner scope correction and retired requirement history verified.')

const portalRequirements = readFileSync(new URL('../docs/portal-owner-requirements.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(portalRequirements).digest('hex'), 'a93ccd629beaf0a1589d2fce6d3896f1c7aba00a547c9d3aedc82710272cbdfe')
const portalRows = portalRequirements.toString().trim().split('\n').map(row=>JSON.parse(row))
assert.equal(portalRows.length,2)
for (const row of portalRows) {
  assert.ok(known.has(row.extends) && !known.has(row.id))
  known.add(row.id)
}
console.log('Owner portal scheduling requirements verified.')

const previewRequirement = readFileSync(new URL('../docs/portal-role-preview-requirement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(previewRequirement).digest('hex'), 'bca9e7a85baf86a7412594cc4c08a41457ae20521572ced5a6d50e9897f15d22')
const previewRow = JSON.parse(previewRequirement.toString())
assert.ok(known.has(previewRow.extends) && !known.has(previewRow.id))
console.log('Owner-approved portal preview requirement verified.')

known.add(previewRow.id)
const reviewRequirement = readFileSync(new URL('../docs/portal-review-refinement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(reviewRequirement).digest('hex'), '3959ec13099c1380afa2b0bd160f2d030fa7cb26a5b4caed34abb91ac508359a')
const reviewRow = JSON.parse(reviewRequirement.toString())
assert.ok(known.has(reviewRow.extends) && !known.has(reviewRow.id))
console.log('Owner portal review refinements verified.')

known.add(reviewRow.id)
const retryRequirement = readFileSync(new URL('../docs/portal-retry-requirement.ndjson', import.meta.url))
assert.equal(createHash('sha256').update(retryRequirement).digest('hex'), 'a6fd3a7cf2de3a306cc93127f526bd4621a081b617b4e69bc4a700b07ed01f0f')
const retryRow = JSON.parse(retryRequirement.toString())
assert.ok(known.has(retryRow.extends) && !known.has(retryRow.id))
console.log('Owner-approved portal retry requirement verified.')
