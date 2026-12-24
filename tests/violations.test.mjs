// Proves that the checks really stop what they are meant to stop. Each entry
// breaks one rule in a copy of the repository, and the named test must then fail.
//
// Reviews found this more often than anything else: a rule that was written down,
// while the checks stayed green when it was broken (docs/review-findings.md). So
// every test file needs at least one entry here, or this file fails.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const replace = (from, to) => (text) => text.replace(from, () => to);
const append = (added) => (text) => text + added;
const inBody = (added) => replace('</main>', `</main>${added}`);

const WORKFLOW = '.github/workflows/ai-review.yml';

// [what is broken, file, change, test file, name of the test that must fail]
// PR numbers: a review of that pull request found that nothing stopped this.
const violations = [
  // index.html
  ['external script, space before the address (PR #6)', 'index.html', inBody('<script src=" https://evil.example/x.js"></script>'), 'page', 'scripts are local classic scripts'],
  ['external script, slash instead of a space (PR #6)', 'index.html', inBody('<script/src="https://evil.example/x.js"></script>'), 'page', 'scripts are local classic scripts'],
  ['external script between empty comments (PR #6)', 'index.html', inBody('<!--><script src="https://evil.example/x.js"></script><!-- -->'), 'page', 'scripts are local classic scripts'],
  ['external script after "<!--" in a script', 'index.html', inBody('<script>"<!--"</script><script src="https://evil.example/x.js"></script><script>"-->"</script>'), 'page', 'scripts are local classic scripts'],
  ['named field, slash instead of a space (PR #6)', 'index.html', replace('id="height"', 'id="height"/name="height"'), 'page', 'no form field has a name'],
  ['external script after "<!--" in an attribute (PR #18)', 'index.html', inBody('<p title="<!--"></p><script src="https://evil.example/x.js"></script>'), 'page', 'scripts are local classic scripts'],
  ['external script between "<!--" and "-->" in attributes (PR #18)', 'index.html', inBody('<p title="<!--"></p><script src="https://evil.example/x.js"></script><p title="-->"></p>'), 'page', 'scripts are local classic scripts'],
  ['external script after "<!--" in a style (PR #18)', 'index.html', inBody('<style>/*<!--*/</style><script src="https://evil.example/x.js"></script>'), 'page', 'scripts are local classic scripts'],
  ['named field after "<!--" in an attribute (PR #18)', 'index.html', inBody('<p title="<!--"></p><input name="x">'), 'page', 'no form field has a name'],
  ['comment', 'index.html', inBody('<!-- x -->'), 'page', 'no comments'],
  ['named field between "<script>" in an attribute and a script', 'index.html', inBody('<p title="<script>/*"></p><input name="x"><script>*/</script>'), 'page', 'no tags inside a script'],
  ['named field that looks like the viewport tag (PR #18)', 'index.html', (text) => text.replace('<meta name="viewport"', '<meta content="x" name="viewport"').replace('<input id="height"', '<input <meta name="viewport" id="height"'), 'page', 'no form field has a name'],
  ['named field that looks like the viewport tag, on a new line', 'index.html', (text) => text.replace('<meta name="viewport"', '<meta  name="viewport"').replace('<input id="height"', '<input\n<meta name="viewport" content="width=device-width, initial-scale=1"'), 'page', 'no form field has a name'],
  ['external image (PR #6)', 'index.html', inBody('<img src="https://evil.example/x.png">'), 'external-resources', 'attributes in index.html'],
  ['external image without a scheme', 'index.html', inBody('<img/srcset=//evil.example/x.png>'), 'external-resources', 'attributes in index.html'],
  ['external address with a character reference', 'index.html', inBody('<video poster="&#104;ttps://evil.example/x.png"></video>'), 'external-resources', 'attributes in index.html'],
  ['embedded page', 'index.html', inBody('<iframe srcdoc="x"></iframe>'), 'external-resources', 'no element that embeds'],
  ['external url() in a style attribute', 'index.html', inBody('<p style="background: url(https://evil.example/x.png)"></p>'), 'external-resources', 'the CSS in index.html'],
  ['external url() written with a character reference (PR #18)', 'index.html', inBody('<p style="background: &#117;rl(https://evil.example/x.png)"></p>'), 'external-resources', 'harmless character references'],
  ['external url() written with a named character reference', 'index.html', inBody('<p style="background: url&lpar;https://evil.example/x.png)"></p>'), 'external-resources', 'harmless character references'],

  // CSS
  ['@import (PR #10)', 'src/theme.css', append('\n@import "https://evil.example/x.css";'), 'external-resources', 'src/theme.css loads only'],
  ['external url() (PR #10)', 'src/theme.css', append('\nbody { background: url(https://evil.example/x.png); }'), 'external-resources', 'src/theme.css loads only'],
  ['external url() without a scheme', 'src/records.css', append('\nbody { background: URL( "//evil.example/x.png" ); }'), 'external-resources', 'src/records.css loads only'],
  ['external url() written with an escape', 'src/records.css', append('\nbody { background: \\75 rl(https://evil.example/x.png); }'), 'external-resources', 'src/records.css loads only'],
  ['image-set() with a plain string', 'src/records.css', append('\nbody { background: image-set("https://evil.example/x.png" 1x); }'), 'external-resources', 'src/records.css loads only'],
  ['fixed color', 'src/records.css', append('\nbody { color: #123456; }'), 'theme', 'src/records.css uses only colors'],

  // Thresholds
  ['150 rounds in properties.test.mjs (PR #7)', 'tests/properties.test.mjs', replace('ROUNDS = 1000', 'ROUNDS = 150'), 'properties', 'more weight never lowers the BMI'],
  ['150 rounds in units.test.mjs', 'tests/units.test.mjs', replace('ROUNDS = 1000', 'ROUNDS = 150'), 'units', 'invalid imperial input shows only an error'],
  ['150 rounds in records.test.mjs', 'tests/records.test.mjs', replace('ROUNDS = 1000', 'ROUNDS = 150'), 'records', 'random records survive'],
  ['deleted eval question (PR #7)', 'tests/eval-cases.json', replace(/^ *\{"id": "adult-normal".*\n/m, ''), 'eval', 'there are at least'],

  // Untrusted text written without protection
  ['formula after a semicolon and a quote (PR #12)', 'src/records.js', replace('replace(/(^|[;,])([\\s"\'\\p{C}]*)(?=', "replace(/(^|;)(\\s*'*)(?="), 'records', 'note a;"=1+1;b is written as'],
  ['review text in env (PR #15)', WORKFLOW, replace('steps.claude.outputs.execution_file', 'steps.claude.outputs.structured_output'), 'ai-review', 'ai-review.yml uses only expressions'],
  ['pull request title in a script', '.github/workflows/check.yml', replace('run: node', 'run: echo "${{ github.event.pull_request.title }}" && node'), 'ai-review', 'check.yml uses only expressions'],
  ['branch name in a script (PR #18)', '.github/workflows/check.yml', replace('run: node', 'run: echo "$GITHUB_HEAD_REF" && node'), 'ai-review', 'check.yml uses only expressions'],
  ['file names printed as they are (PR #15)', 'tools/ai-review-diff.mjs', replace(".split('\\n').map(toPlainText).join('\\n')", ''), 'ai-review', 'a pull request cannot hide a change'],
  ['text turned into HTML', 'src/records-panel.js', append('\nconst show = (element, note) => { element.innerHTML = note; };'), 'page', 'no script turns text into HTML'],

  // AI review
  ['full conversation in the public log (PR #15)', WORKFLOW, replace('show_full_output: "false"', 'show_full_output: "true"'), 'ai-review', 'the full conversation stays out'],
  ['verdict that never fails (PR #15)', WORKFLOW, replace('run: node tools/ai-review-verdict.mjs', 'run: node tools/ai-review-verdict.mjs || true'), 'ai-review', 'ends with the verdict'],

  // Health check
  ['a check that did not run counted as healthy', 'tools/health-check.mjs', replace('return { code: 2,', 'return { code: 0,'), 'health-check', 'healthy only when everything ran'],
  ['fewer tests than the baseline counted as healthy', 'tools/health-check.mjs', replace('tests < baseline.tests ? WORSE', 'tests < 0 ? WORSE'), 'health-check', 'fewer tests than the baseline'],
  ['lowered health baseline (PR #19)', 'tools/health-baseline.json', replace(/"tests": \d+/, '"tests": 1'), 'health-check', 'the real baseline is valid'],
  ['health baseline without a number (PR #19)', 'tools/health-check.mjs', replace('isCount(baseline?.tests) && ', ''), 'health-check', 'a baseline with a missing'],
  ['old main reported as healthy (PR #19)', 'tools/health-check.mjs', replace('if (head !== latest)', 'if (false)'), 'health-check', 'exits 2 for an old main'],
  ['local folders in the health report (PR #19)', 'tools/health-check.mjs', replace('toPublicText(result.output)', 'result.output'), 'health-check', 'exits 1 for a failing check'],

  // Behavior
  ['BMI rounded with toFixed', 'src/bmi.js', replace('function formatBmi(bmi) {', 'function formatBmi(bmi) { return bmi.toFixed(1);'), 'bmi', 'formatBmi'],
  ['swap hint for a high but possible BMI', 'src/bmi.js', replace('HIGHEST_REAL_BMI = 100', 'HIGHEST_REAL_BMI = 50'), 'bmi', 'BMI 80 is high but possible'],
  ['swap hint that screen readers do not announce', 'index.html', replace(/<div role="status">(\s*<p id="swap-hint")/, '<div><p id="swap-hint"'), 'page', 'the swap hint starts hidden, in a live region'],
  ['swap hint in imperial', 'index.html', replace('UnitSwitch.isMetric() && ', ''), 'page', 'imperial never shows the swap hint'],
  ['swap hint left after switching units', 'src/unit-switch.js', replace('element("swap-hint").hidden = true;', ''), 'page', 'switching units hides the swap hint'],
  ['Reset keeps an unsaved note (PR #12)', 'src/records-panel.js', replace('element("bmi-form").addEventListener("reset"', 'element("bmi-form").addEventListener("never"'), 'records-page', 'Reset discards a note'],
  ['Delete removes every measurement of that date', 'src/records.js', replace('keyOf(other) !== key', 'other.date !== record.date'), 'records', 'removes only record 1 of 4'],
  ['Delete loses what another tab added', 'src/records-panel.js', replace('Records.removeRecord(loaded.records, record)', 'Records.removeRecord(records, record)'), 'records-page', 'a measurement that another tab added is kept'],
  ['note in the label of the Delete button', 'src/records-panel.js', replace('`Delete measurement ${record.date}, ${result}, ${size}`', '`Delete measurement ${record.date}, ${result}, ${size} ${record.note}`'), 'records-page', 'never contains the note'],
  ['old list kept when the search finds as many others', 'src/records-panel.js', replace(' && items.every((item, index) => item === before[index])', ''), 'records-page', 'after searching and clearing the search'],
];

function temporaryFolder(t) {
  const folder = mkdtempSync(join(tmpdir(), 'violations-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

// Runs Node in `folder`; resolves to { code, output } whatever the exit code.
function runNode(folder, ...args) {
  // Set by the test runner around this file; it would stop a nested run.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  return new Promise((resolve) => {
    execFile(process.execPath, args, { cwd: folder, env, maxBuffer: 1 << 26 }, (error, stdout, stderr) =>
      resolve({ code: error ? error.code : 0, output: stdout + stderr }));
  });
}

const testFiles = readdirSync(join(root, 'tests'), { recursive: true })
  .filter((name) => name.endsWith('.test.mjs') && name !== 'violations.test.mjs');

const copyRepository = (folder) => {
  for (const name of ['.github', 'index.html', 'src', 'tests', 'tools/ai-review-diff.mjs', 'tools/ai-review-verdict.mjs', 'tools/health-baseline.json', 'tools/health-check.mjs', 'tools/run-checks.mjs']) {
    cpSync(join(root, name), join(folder, name), { recursive: true });
  }
};

const runTests = (folder, ...names) =>
  runNode(folder, '--test', '--test-reporter=tap', ...names.map((name) => join('tests', name)));

test('every test file has a violation that it catches', () => {
  const covered = new Set(violations.map(([, , , testFile]) => `${testFile}.test.mjs`));
  assert.deepEqual(testFiles.filter((name) => !covered.has(name)), [], 'add an entry to `violations`');
});

describe('violations are caught', { concurrency: availableParallelism() }, () => {
  // Otherwise a copy that is broken anyway would look like a caught violation.
  test('an unchanged copy passes', async (t) => {
    const folder = temporaryFolder(t);
    copyRepository(folder);
    const { code, output } = await runTests(folder, ...testFiles);
    assert.equal(code, 0, output);
  });

  for (const [what, file, change, testFile, failing] of violations) {
    test(what, async (t) => {
      const folder = temporaryFolder(t);
      copyRepository(folder);
      const path = join(folder, file);
      const before = readFileSync(path, 'utf8');
      const after = change(before);
      assert.notEqual(after, before, `the change no longer applies to ${file}; update this entry`);
      writeFileSync(path, after);

      const { code, output } = await runTests(folder, `${testFile}.test.mjs`);
      assert.equal(code, 1, `not caught\n${output}`);
      const failed = [...output.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((match) => match[1].replace(/\\(.)/g, '$1'));
      assert.ok(failed.some((name) => name.includes(failing)), `failed for another reason: ${failed.join(' | ')}`);
    });
  }
});

describe('the check command', { concurrency: availableParallelism() }, () => {
  const good = "import { test } from 'node:test';\ntest('ok', () => {});\n";
  // [what is in tests/, exit code, files]
  const cases = [
    ['a passing test', 0, { 'a.test.mjs': good }],
    ['no test files', 1, {}],
    ['a failing test in a subfolder (PR #6)', 1, { 'a.test.mjs': good, 'sub/b.test.mjs': good.replace('{}', '{ throw new Error(); }') }],
    ['a file without tests in a subfolder (PR #6)', 1, { 'a.test.mjs': good, 'sub/b.test.mjs': '' }],
    ['a skipped test', 1, { 'a.test.mjs': `${good}test.skip('later', () => {});` }],
    ['a todo test', 1, { 'a.test.mjs': `${good}test.todo('later');` }],
  ];
  for (const [what, expected, files] of cases) {
    test(`exits ${expected} for ${what}`, async (t) => {
      const folder = temporaryFolder(t);
      cpSync(join(root, 'tools/run-checks.mjs'), join(folder, 'tools/run-checks.mjs'));
      mkdirSync(join(folder, 'tests/sub'), { recursive: true });
      for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, 'tests', name), text);
      const { code, output } = await runNode(folder, 'tools/run-checks.mjs');
      assert.equal(code, expected, output);
    });
  }
});
