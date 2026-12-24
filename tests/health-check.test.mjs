import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEALTHY, NOT_RUN, WORSE, judgeChecks, judgeLayout, percentile, slowerInEveryRound, summarize } from '../tools/health-check.mjs';

const script = fileURLToPath(new URL('../tools/health-check.mjs', import.meta.url));
const baseline = { tests: 100, layoutSteps: 34 };

test('fewer tests than the baseline is worse, even when all pass', () => {
  assert.equal(judgeChecks({ code: 0, output: 'ℹ tests 100\n' }, baseline).status, HEALTHY);
  assert.equal(judgeChecks({ code: 0, output: 'ℹ tests 99\n' }, baseline).status, WORSE);
  assert.equal(judgeChecks({ code: 1, output: 'ℹ tests 100\n' }, baseline).status, WORSE);
  assert.equal(judgeChecks({ code: 0, output: '' }, baseline).status, NOT_RUN);
});

test('a layout check that did not finish is not healthy and not worse', () => {
  const passed = 'PASS  a (1×1): 17 steps checked\nPASS  b (1×1): 17 steps checked\n';
  assert.equal(judgeLayout({ code: 0, output: passed }, baseline).status, HEALTHY);
  assert.equal(judgeLayout({ code: 0, output: passed.split('\n')[0] }, baseline).status, WORSE);
  assert.equal(judgeLayout({ code: 1, output: 'Layout checks FAILED.' }, baseline).status, WORSE);
  assert.equal(judgeLayout({ code: 1, output: 'Error: the browser crashed' }, baseline).status, NOT_RUN);
  assert.equal(judgeLayout({ code: 2, output: 'NOT RUN' }, baseline).status, NOT_RUN);
});

test('slower means over the same limit in every round', () => {
  const round = (p50, p95) => ({ baseline: [...Array(90).fill(8), ...Array(10).fill(10)], current: [...Array(90).fill(p50), ...Array(10).fill(p95)] });
  assert.equal(percentile(round(1, 2).current, 0.5), 1);
  assert.equal(percentile(round(1, 2).current, 0.95), 2);
  assert.deepEqual(slowerInEveryRound([round(10, 15)]), []); // Exactly at both limits.
  assert.deepEqual(slowerInEveryRound([round(10.1, 15)]), ['p50']);
  assert.deepEqual(slowerInEveryRound([round(8, 15.1), round(8, 15.1)]), ['p95']);
  assert.deepEqual(slowerInEveryRound([round(10.1, 15.1), round(8, 10)]), []);
  assert.deepEqual(slowerInEveryRound([round(10.1, 10), round(8, 15.1)]), []);
});

test('healthy only when everything ran', () => {
  const codes = (...statuses) => summarize(statuses.map((status) => ({ status }))).code;
  assert.equal(codes(HEALTHY, HEALTHY), 0);
  assert.equal(codes(HEALTHY, NOT_RUN), 2);
  assert.equal(codes(NOT_RUN, WORSE), 1);
  assert.equal(codes(), 2);
});

// The real command, with stand-ins for the three slow tools it starts.
const TOOLS = {
  'run-checks.mjs': "console.log('ℹ tests 100');",
  'layout/check.mjs': "console.log('PASS  a (1×1): 34 steps checked');",
  // Reports the speed written in the version that it measures.
  'bench-search.mjs': `import { readFileSync, writeFileSync } from 'node:fs';
    const [, , , root, , json] = process.argv;
    writeFileSync(json, JSON.stringify({ updateMs: [Number(readFileSync(root + '/speed', 'utf8'))] }));`,
};

function runCommand(t, { tools = {}, speed = '8', performanceCommit } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'health-check-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: folder, encoding: 'utf8' }).trim();
  mkdirSync(join(folder, 'tools/layout'), { recursive: true });
  cpSync(script, join(folder, 'tools/health-check.mjs'));
  for (const [name, code] of Object.entries({ ...TOOLS, ...tools })) writeFileSync(join(folder, 'tools', name), code);
  writeFileSync(join(folder, 'speed'), '8');
  git('init', '--quiet');
  git('add', '--all');
  git('commit', '--quiet', '--message', 'baseline');
  writeFileSync(join(folder, 'tools/health-baseline.json'), JSON.stringify({ ...baseline, performanceCommit: performanceCommit ?? git('rev-parse', 'HEAD') }));
  writeFileSync(join(folder, 'speed'), speed);

  const { status, stdout, stderr } = spawnSync(process.execPath, [join(folder, 'tools/health-check.mjs')], { encoding: 'utf8' });
  assert.equal(git('worktree', 'list').split('\n').length, 1, 'the baseline checkout was left behind');
  return { code: status, output: stdout + stderr, lastLine: stdout.trim().split('\n').at(-1) };
}

test('the command says 今日健康 only when all three checks are healthy', (t) => {
  const { code, output, lastLine } = runCommand(t);
  assert.equal(code, 0, output);
  assert.equal(lastLine, '今日健康');
  assert.equal(output.match(/^健康 {2}/gm).length, 3);
});

const unhealthy = {
  'a failing check': [1, /退步 {2}統一檢查/, { tools: { 'run-checks.mjs': 'process.exit(1);' } }],
  'a slower search, after three rounds': [1, /退步 {2}搜尋效能：.*第 3 輪/, { speed: '12.1' }],
  'no browser for the layout check': [2, /沒跑 {2}版面檢查/, { tools: { 'layout/check.mjs': 'process.exit(2);' } }],
  'no browser for the benchmark': [2, /沒跑 {2}搜尋效能/, { tools: { 'bench-search.mjs': 'process.exit(2);' } }],
  'a missing baseline commit': [2, /沒跑 {2}搜尋效能：取不出基準版本/, { performanceCommit: '1'.repeat(40) }],
};
for (const [what, [expected, line, setup]] of Object.entries(unhealthy)) {
  test(`the command exits ${expected} for ${what}`, (t) => {
    const { code, output } = runCommand(t, setup);
    assert.equal(code, expected, output);
    assert.match(output, line);
    assert.doesNotMatch(output, /今日健康/);
  });
}
