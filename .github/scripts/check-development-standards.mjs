import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ledgers = {
  'command-center': ['development/register.json'],
  VerityFab: ['docs/CHANGE-CONTROL-AND-FUNCTIONALITY-PRESERVATION.md', 'docs/REQUIREMENT-RECONCILIATION.md'],
  'ert-operations': ['docs/requirements.ndjson', 'docs/REQUIREMENT-LEDGER.md', 'docs/status.md'],
};
const [repo, base] = process.argv.slice(2);
assert.ok(Object.hasOwn(ledgers, repo), 'Use a tracked repository name.');
const git = (...args) => execFileSync('git', args, { encoding:'utf8' });
const read = path => readFileSync(path, 'utf8');
const agents = read('AGENTS.md');
assert.ok(agents.includes('](DEVELOPMENT-STANDARDS.md)'), 'Point AGENTS.md to the local protected standard.');
const standard = read('DEVELOPMENT-STANDARDS.md');
for (const section of ['Source of authority', 'Emergency recovery', 'Change size and maintainability', 'Delivery evidence']) {
  assert.ok(standard.includes('## ' + section), 'Missing shared standard section: ' + section);
}
for (const path of ledgers[repo]) assert.ok(read(path).trim(), 'Missing authoritative content: ' + path);
for (const path of repo === 'VerityFab' ? ['AGENTS.md','DEVELOPMENT.md','PRODUCT-REQUIREMENTS.md'] : ['AGENTS.md']) {
  assert.doesNotMatch(read(path), /github\.com\/effnZACK\/[^/]+\/blob\/docs\//i, 'Move mandatory instructions off documentation branches.');
}

function physicalLines(source) {
  return source.length ? source.split(/\r?\n/).length - Number(source.endsWith('\n')) : 0;
}
if (base) {
  assert.match(base, /^[a-f0-9]{40}$/, 'Use the exact protected base revision.');
  const changed = git('diff', '--numstat', '--no-renames', base, 'HEAD').trim();
  const rows = changed ? changed.split('\n').map(row => row.split('\t')) : [];
  const total = column => rows.reduce((count,row) => count + (Number(row[column]) || 0), 0);
  console.log('PR size (signal only): %d files, %d added lines, %d deleted lines.', rows.length, total(0), total(1));
  if (repo === 'VerityFab') {
    const previous = physicalLines(git('show', base + ':server.py'));
    const candidate = physicalLines(read('server.py'));
    console.log('server.py physical lines: %d -> %d.', previous, candidate);
    assert.ok(candidate <= previous, 'server.py cannot grow against protected main. Move related behavior to a tested module.');
  }
}
console.log('Protected-tree development standards verified for ' + repo + '.');
