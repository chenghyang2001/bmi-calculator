import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { judge, report, toPlainText } from '../tools/ai-review-verdict.mjs';

const script = fileURLToPath(new URL('../tools/ai-review-verdict.mjs', import.meta.url));
const workflowsDir = new URL('../.github/workflows/', import.meta.url);
const workflows = readdirSync(workflowsDir)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => {
    const text = readFileSync(new URL(name, workflowsDir), 'utf8');
    // Whole-line comments are prose, not configuration.
    return { name, text: text.replace(/^\s*#.*$/gm, '') };
  });

const finding = (severity) => ({ severity, file: 'src/a.js', problem: 'x' });
const review = (fields) => JSON.stringify({ verdict: 'pass', summary: 'ok', findings: [], ...fields });

test('a review passes only with an explicit and consistent pass', () => {
  assert.equal(judge('success', review()).passed, true);
  assert.equal(judge('success', review({ findings: [finding('low')] })).passed, true);
});

const rejected = {
  'the action failed': ['failure', review()],
  'the action reported no conclusion': ['', review()],
  'there is no output': ['success', ''],
  'the output is missing': ['success', undefined],
  'the output is not JSON': ['success', 'verdict: pass'],
  'the output is null': ['success', 'null'],
  'the output is a string': ['success', '"pass"'],
  'the output is an empty object': ['success', '{}'],
  'the verdict is unknown': ['success', review({ verdict: 'PASS' })],
  'the summary is empty': ['success', review({ summary: ' ' })],
  'findings are missing': ['success', review({ findings: undefined })],
  'a finding has an unknown severity': ['success', review({ findings: [finding('critical')] })],
  'a finding is null': ['success', review({ findings: [null] })],
  'the verdict is fail': ['success', review({ verdict: 'fail' })],
  'a pass has a high finding': ['success', review({ findings: [finding('high')] })],
  'a pass has a medium finding': ['success', review({ findings: [finding('low'), finding('medium')] })],
};
for (const [name, [conclusion, output]] of Object.entries(rejected)) {
  test(`a review fails when ${name}`, () => {
    assert.equal(judge(conclusion, output).passed, false);
  });
}

test('the command exits 0 on a pass and 1 otherwise', () => {
  const run = (env) =>
    spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '', ...env } });
  const pass = run({ REVIEW_CONCLUSION: 'success', REVIEW_OUTPUT: review(), REVIEW_TOPIC: '安全審查' });
  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /安全審查：通過/);
  const fail = run({ REVIEW_CONCLUSION: 'success', REVIEW_OUTPUT: review({ verdict: 'fail' }) });
  assert.equal(fail.status, 1);
  const nothing = run({ REVIEW_CONCLUSION: '', REVIEW_OUTPUT: '' });
  assert.equal(nothing.status, 1);
  assert.match(nothing.stdout, /沒有有效結論/);
});

test('review text cannot act as a workflow command, Markdown or a second line', () => {
  const hostile = 'a\n::error::x\r\n##[group]y\u2028```\n<img src=x> @someone sk-ant-oat01-abc_DEF';
  const plain = toPlainText(hostile);
  assert.doesNotMatch(plain, /[\n\r\u2028`]|::|##\[|sk-ant-/);
  const result = judge('success', review({ summary: hostile, findings: [{ ...finding('low'), file: hostile }] }));
  const { lines, markdown } = report('安全審查', result);
  assert.ok(lines.every((line) => !/[\n\r]|::|##\[/.test(line)));
  assert.equal(markdown.match(/```/g).length, 2);
});

test('security and privacy reviews are separate workflows that share the same steps', () => {
  for (const name of ['security-review.yml', 'privacy-review.yml']) {
    const { text } = workflows.find((workflow) => workflow.name === name);
    assert.match(text, /^on:\n {2}pull_request:\n/m);
    assert.match(text, /uses: \.\/\.github\/workflows\/ai-review\.yml/);
  }
});

for (const { name, text } of workflows) {
  test(`${name} keeps the workflow security rules`, () => {
    for (const [, action] of text.matchAll(/uses:\s*(\S+)/g)) {
      assert.match(action, /^\.\/|@[0-9a-f]{40}$/, `${action} is not pinned to a commit SHA`);
    }
    // These events hand secrets to runs started by outside contributors.
    assert.doesNotMatch(text, /pull_request_target|workflow_run/);
    assert.doesNotMatch(text, /ANTHROPIC_API_KEY|anthropic_api_key/);
    assert.match(text, /^permissions:\n {2}contents: read\n(?! )/m, 'top-level permissions must be contents: read only');
    assert.equal(text.match(/permissions:/g).length, 1, 'jobs must not widen permissions');
    assert.equal(
      (text.match(/uses: actions\/checkout@/g) ?? []).length,
      (text.match(/persist-credentials: false/g) ?? []).length,
      'every checkout needs persist-credentials: false',
    );
  });
}

test('without a secret, the review job is skipped rather than passed', () => {
  const { text } = workflows.find(({ name }) => name === 'ai-review.yml');
  const job = text.slice(text.indexOf('\n  review:'));
  assert.match(job, /^ {4}if: needs\.setup\.outputs\.has_secret == 'true'$/m);
  // A skipped job shows its name as written, so it must say so without expressions.
  assert.match(job, /^ {4}name: 審查結論（Skipped＝略過，未審查）$/m);
  assert.doesNotMatch(text, /continue-on-error/);
});

test('the reviewer can only read files', () => {
  const { text } = workflows.find(({ name }) => name === 'ai-review.yml');
  assert.match(text, /^\s+--restricted$/m);
  assert.match(text, /^\s+--tools "Read,Grep,Glob"$/m);
  assert.match(text, /^\s+--permission-mode default$/m);
  assert.doesNotMatch(text, /--allowed-?tools|--dangerously|allow_fork_prs|allowed_non_write_users|allowed_bots/i);
});
