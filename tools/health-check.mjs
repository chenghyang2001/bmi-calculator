// The daily health check: has anything become worse than the baseline?
//
//   node tools/health-check.mjs
//
// Runs the check command, the layout check and the search benchmark, one after
// another. Rules, limits and what to do with the result: docs/health-check.md.
//
// Exits 0 when everything ran and nothing got worse, 1 when something got worse,
// and 2 when nothing got worse but something did not run. Something that did not
// run is never reported as healthy.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

export const HEALTHY = '健康';
export const WORSE = '退步';
export const NOT_RUN = '沒跑';

// How much slower than the baseline commit counts as worse. Both versions are
// measured on the same machine, right after each other, so a slow machine slows
// both down. docs/health-check.md explains the numbers.
const LIMITS = { p50: 1.25, p95: 1.5 };
// One slow measurement can be bad luck; worse means slower in every round.
const ROUNDS = 3;

const lastLines = (output, count = 40) => output.trim().split('\n').slice(-count).join('\n');

// --- Judging: pure functions. Each returns { status, detail, output? } ---

export function judgeChecks({ code, output }, baseline) {
  if (code !== 0) return { status: WORSE, detail: `統一檢查失敗（exit ${code}）`, output: lastLines(output) };
  const tests = Number(output.match(/^\S+ tests (\d+)$/m)?.[1]);
  if (!Number.isInteger(tests)) {
    return { status: NOT_RUN, detail: '讀不到測試數，無法確認有沒有變少', output: lastLines(output) };
  }
  const detail = `${tests} 項測試通過，基準 ${baseline.tests} 項`;
  return { status: tests < baseline.tests ? WORSE : HEALTHY, detail };
}

export function judgeLayout({ code, output }, baseline) {
  if (code === 1 && output.includes('Layout checks FAILED.')) {
    return { status: WORSE, detail: '版面檢查失敗', output: lastLines(output) };
  }
  if (code !== 0) return { status: NOT_RUN, detail: `版面檢查沒有跑完（exit ${code}）`, output: lastLines(output) };
  const steps = [...output.matchAll(/^PASS .*: (\d+) steps checked$/gm)].reduce((sum, match) => sum + Number(match[1]), 0);
  const detail = `${steps} 個步驟通過，基準 ${baseline.layoutSteps} 個`;
  return { status: steps < baseline.layoutSteps ? WORSE : HEALTHY, detail };
}

export function percentile(samples, fraction) {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1];
}

// `rounds` holds { baseline, current } sample lists in ms. Returns the names of
// the limits that every round so far has exceeded.
export function slowerInEveryRound(rounds) {
  return Object.entries(LIMITS)
    .filter(([name, limit]) => rounds.every(({ baseline, current }) =>
      percentile(current, Number(name.slice(1)) / 100) > percentile(baseline, Number(name.slice(1)) / 100) * limit))
    .map(([name]) => name);
}

export function summarize(results) {
  const statuses = results.map(({ status }) => status);
  if (statuses.includes(WORSE)) return { code: 1, conclusion: '發現退步' };
  if (results.length === 0 || statuses.some((status) => status !== HEALTHY)) {
    return { code: 2, conclusion: '未完成：有項目沒跑，不能算健康' };
  }
  return { code: 0, conclusion: '今日健康' };
}

// --- Running ---

function execute(command, args) {
  // Playwright is installed in tools/layout, where tools/bench-search.mjs cannot see it.
  const NODE_PATH = [join(root, 'tools/layout/node_modules'), process.env.NODE_PATH].filter(Boolean).join(delimiter);
  const { status, signal, error, stdout, stderr } = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NODE_PATH },
    maxBuffer: 1 << 26,
    timeout: 10 * 60_000,
  });
  return { code: status ?? signal ?? error?.code, output: `${stdout ?? ''}${stderr ?? ''}${error ? `\n${error.message}` : ''}` };
}

const runTool = (name, ...args) => execute(process.execPath, [join(root, 'tools', name), ...args]);

function checkSearchSpeed({ performanceCommit }) {
  const folder = mkdtempSync(join(tmpdir(), 'health-check-'));
  const oldVersion = join(folder, 'baseline');
  try {
    const checkout = execute('git', ['worktree', 'add', '--detach', oldVersion, performanceCommit]);
    if (checkout.code !== 0) {
      return { status: NOT_RUN, detail: `取不出基準版本 ${performanceCommit}`, output: lastLines(checkout.output) };
    }
    const rounds = [];
    let slower;
    do {
      const samples = {};
      for (const [version, folderToMeasure] of [['baseline', oldVersion], ['current', root]]) {
        const json = join(folder, `${version}.json`);
        const { code, output } = runTool('bench-search.mjs', '--root', folderToMeasure, '--json', json);
        if (code !== 0) return { status: NOT_RUN, detail: `搜尋效能沒有量完（exit ${code}）`, output: lastLines(output) };
        samples[version] = JSON.parse(readFileSync(json, 'utf8')).updateMs;
      }
      rounds.push(samples);
      slower = slowerInEveryRound(rounds);
    } while (slower.length > 0 && rounds.length < ROUNDS);

    const numbers = rounds.map(({ baseline, current }) => Object.keys(LIMITS).map((name) => {
      const [before, now] = [baseline, current].map((samples) => percentile(samples, Number(name.slice(1)) / 100));
      return `${name} ${now.toFixed(1)} ms（基準 ${before.toFixed(1)}，${(now / before).toFixed(2)} 倍）`;
    }).join('、'));
    return {
      status: slower.length > 0 ? WORSE : HEALTHY,
      detail: numbers.map((text, index) => `第 ${index + 1} 輪 ${text}`).join('；'),
    };
  } finally {
    execute('git', ['worktree', 'remove', '--force', oldVersion]);
    rmSync(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const baseline = JSON.parse(readFileSync(join(root, 'tools/health-baseline.json'), 'utf8'));
  const version = execute('git', ['describe', '--always', '--dirty', '--abbrev=40']).output.trim();
  console.log(`版本 ${version}\n`);

  const results = [];
  for (const [name, check] of [
    ['統一檢查', () => judgeChecks(runTool('run-checks.mjs'), baseline)],
    ['版面檢查', () => judgeLayout(runTool('layout/check.mjs'), baseline)],
    ['搜尋效能', () => checkSearchSpeed(baseline)],
  ]) {
    const result = check();
    results.push(result);
    console.log(`${result.status}  ${name}：${result.detail}`);
    if (result.output) console.log(result.output.replace(/^/gm, '    '));
  }

  const { code, conclusion } = summarize(results);
  console.log(`\n${conclusion}`);
  process.exitCode = code;
}
