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
