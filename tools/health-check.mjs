// The daily health check: has anything become worse than the baseline?
//
//   node tools/health-check.mjs           this checkout
//   node tools/health-check.mjs --main    only if this is the latest main, unchanged
//
// Runs the check command, the layout check and the search benchmark, one after
// another. Rules, limits and what to do with the result: docs/health-check.md.
//
// Exits 0 when everything ran and nothing got worse, 1 when something got worse,
// and 2 when nothing got worse but something did not run. Something that did not
// run is never reported as healthy.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { toPlainText } from './ai-review-verdict.mjs';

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

// The report may be pasted into a public pull request, and the output of a
// failed tool names local folders, which can contain the name of a person.
export function toPublicText(text) {
  let result = text;
  for (const [folder, name] of [[root.replace(/[\\/]$/, ''), '<repo>'], [tmpdir(), '<tmp>'], [homedir(), '<home>']]) {
    if (folder.length > 1) result = result.replaceAll(folder, name);
  }
  return result
    .replace(/\/(home|Users)\/[^/\s:"']+|[a-z]:[\\/]Users[\\/][^\\/\s:"']+/gi, '<home>')
    .split('\n').map(toPlainText).join('\n');
}

// --- Judging: pure functions. Each returns { status, detail, output? } ---

// A missing or mistyped number would make every comparison below pass.
export function judgeBaseline(baseline) {
  const isCount = (value) => Number.isInteger(value) && value > 0;
  const valid = isCount(baseline?.tests) && isCount(baseline.layoutSteps)
    && typeof baseline.performanceCommit === 'string' && /^[0-9a-f]{40}$/.test(baseline.performanceCommit);
  return valid ? { status: HEALTHY, detail: '格式正確' } : { status: NOT_RUN, detail: 'tools/health-baseline.json 的格式不正確，無法比較' };
}

export function judgeChecks({ code, output }, baseline) {
  if (code === 1) return { status: WORSE, detail: '統一檢查失敗（exit 1）', output: lastLines(output) };
  if (code !== 0) return { status: NOT_RUN, detail: `統一檢查沒有跑完（exit ${code}）`, output: lastLines(output) };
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

export const areSamples = (samples) =>
  Array.isArray(samples) && samples.length > 0 && samples.every(Number.isFinite) && percentile(samples, 0.5) > 0;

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

// An old or edited checkout says nothing about the health of main.
function checkIsLatestMain() {
  const remote = execute('git', ['ls-remote', '--exit-code', 'origin', 'refs/heads/main']);
  if (remote.code !== 0) return { status: NOT_RUN, detail: '查不到 GitHub 上最新的 main', output: lastLines(remote.output) };
  const latest = remote.output.match(/^([0-9a-f]{40})\trefs\/heads\/main$/m)?.[1];
  const head = execute('git', ['rev-parse', 'HEAD']).output.trim();
  if (head !== latest) return { status: NOT_RUN, detail: `目前是 ${head}，不是最新的 main ${latest}` };
  const changes = execute('git', ['status', '--porcelain']);
  if (changes.code !== 0 || changes.output !== '') {
    return { status: NOT_RUN, detail: '工作目錄有未提交的修改', output: lastLines(changes.output) };
  }
  return { status: HEALTHY, detail: '是最新的 main，沒有修改' };
}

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
        if (!areSamples(samples[version])) return { status: NOT_RUN, detail: '搜尋效能的樣本是空的、是 0 或不是數字' };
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
  const { values: options } = parseArgs({ options: { main: { type: 'boolean', default: false } } });
  const version = execute('git', ['describe', '--always', '--dirty', '--abbrev=40']).output.trim();
  console.log(`版本 ${toPublicText(version)}\n`);

  const results = [];
  function report(name, check) {
    let result;
    try {
      result = check();
    } catch (error) {
      result = { status: NOT_RUN, detail: '執行時發生錯誤', output: error.stack };
    }
    results.push(result);
    console.log(`${result.status}  ${name}：${toPublicText(result.detail)}`);
    if (result.output) console.log(toPublicText(result.output).replace(/^/gm, '    '));
    return result.status === HEALTHY;
  }

  let baseline;
  const canCompare = (!options.main || report('版本', checkIsLatestMain)) && report('基準檔', () => {
    baseline = JSON.parse(readFileSync(join(root, 'tools/health-baseline.json'), 'utf8'));
    return judgeBaseline(baseline);
  });
  if (canCompare) {
    report('統一檢查', () => judgeChecks(runTool('run-checks.mjs'), baseline));
    report('版面檢查', () => judgeLayout(runTool('layout/check.mjs'), baseline));
    report('搜尋效能', () => checkSearchSpeed(baseline));
  }

  const { code, conclusion } = summarize(results);
  console.log(`\n${conclusion}`);
  process.exitCode = code;
}
