import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, report, toPlainText } from '../tools/ai-review-verdict.mjs';

const script = fileURLToPath(new URL('../tools/ai-review-verdict.mjs', import.meta.url));
const diffScript = fileURLToPath(new URL('../tools/ai-review-diff.mjs', import.meta.url));
const workflowsDir = new URL('../.github/workflows/', import.meta.url);
const workflows = readdirSync(workflowsDir)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => {
    const text = readFileSync(new URL(name, workflowsDir), 'utf8');
    // Whole-line comments are prose, not configuration.
    return { name, text: text.replace(/^\s*#.*$/gm, '') };
  });

const finding = (severity) => ({ severity, file: 'src/a.js', problem: 'x' });
const log = (structured_output, fields) =>
  JSON.stringify([{ type: 'system' }, { type: 'result', subtype: 'success', is_error: false, structured_output, ...fields }]);
const review = (fields) => log({ verdict: 'pass', summary: 'ok', findings: [], ...fields });

function temporaryFolder(t) {
  const folder = mkdtempSync(join(tmpdir(), 'ai-review-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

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
  'the output has no messages': ['success', '[]'],
  'the output has no result message': ['success', '[{"type":"system"}, null]'],
  'the session ended with an error': ['success', log({ verdict: 'pass', summary: 'ok', findings: [] }, { is_error: true })],
  'the session ran out of turns': ['success', log({ verdict: 'pass', summary: 'ok', findings: [] }, { subtype: 'error_max_turns' })],
  'the review is missing': ['success', log(undefined)],
  'the review is null': ['success', log(null)],
  'the review is a string': ['success', log('pass')],
  'the review is an empty object': ['success', log({})],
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

test('the command exits 0 on a pass and 1 otherwise', (t) => {
  const file = join(temporaryFolder(t), 'log.json');
  const run = (env, content) => {
    if (content !== undefined) writeFileSync(file, content);
    return spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: '', REVIEW_FILE: file, ...env },
    });
  };
  const pass = run({ REVIEW_CONCLUSION: 'success', REVIEW_TOPIC: '安全審查' }, review());
  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /安全審查：通過/);
  const fail = run({ REVIEW_CONCLUSION: 'success' }, review({ verdict: 'fail' }));
  assert.equal(fail.status, 1);
  const nothing = run({ REVIEW_CONCLUSION: 'success', REVIEW_FILE: '' });
  assert.equal(nothing.status, 1);
  assert.match(nothing.stdout, /沒有有效結論/);
});

test('review text cannot act as a workflow command, Markdown or a second line', () => {
  const hostile = 'a\n::error::x\r\n##[group]y\u2028```\n<img src=x> @someone sk-ant-oat01-abc_DEF ghs_abc123 a.b@example.com';
  const plain = toPlainText(hostile);
  assert.doesNotMatch(plain, /[\n\r\u2028`]|::|##\[|sk-ant-|ghs_|example\.com/);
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

// GitHub prints env values and scripts in the public log, and runs what an
// expression puts into a script. So text written by a pull request or a model must
// not be used here: pass it as a file. Add an expression only when its value can't
// be chosen by a pull request author.
const TRUSTED_EXPRESSIONS = [
  '!cancelled()',
  'github.event.pull_request.number',
  'github.token',
  'inputs.focus',
  'inputs.topic',
  'secrets.CLAUDE_CODE_OAUTH_TOKEN',
  "secrets.CLAUDE_CODE_OAUTH_TOKEN != ''",
  'steps.claude.outputs.conclusion',
  'steps.claude.outputs.execution_file', // a path, not the text itself
  'steps.secret.outputs.present',
];
for (const { name, text } of workflows) {
  test(`${name} uses only expressions with trusted values`, () => {
    const used = [...text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((match) => match[1].trim());
    assert.deepEqual(used.filter((expression) => !TRUSTED_EXPRESSIONS.includes(expression)), []);
    // The same text, as variables that every script already has.
    assert.doesNotMatch(text, /GITHUB_HEAD_REF|GITHUB_EVENT_PATH/);
  });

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

test('the review job writes the diff first and ends with the verdict', () => {
  const { text } = workflows.find(({ name }) => name === 'ai-review.yml');
  const job = text.slice(text.indexOf('\n  review:'));
  const [checkout, diff, claude, verdict, ...rest] = job.split(/^ {6}- /m).slice(1);
  assert.match(checkout, /^uses: actions\/checkout@/);
  assert.match(diff, /^ {8}run: node tools\/ai-review-diff\.mjs HEAD\^1 HEAD \.ai-review\/changes\.diff\s*$/m);
  assert.match(claude, /uses: anthropics\/claude-code-action@/);
  assert.match(verdict, /^ {8}if: \$\{\{ !cancelled\(\) \}\}$/m);
  assert.match(verdict, /^ {8}run: node tools\/ai-review-verdict\.mjs\s*$(?![\s\S]*\S)/m);
  assert.deepEqual(rest, []);
  // GitHub prints env values in the public log, so the review text can't go there.
  assert.doesNotMatch(text, /structured_output/);
});

test('a pull request cannot hide a change from the reviewer', (t) => {
  const repo = temporaryFolder(t);
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8' });
  const commit = (files) => {
    for (const [name, content] of Object.entries(files)) writeFileSync(join(repo, name), content);
    git('add', '-A');
    git('commit', '-qm', 'x');
  };
  const run = () => {
    const result = spawnSync(process.execPath, [diffScript, 'HEAD^1', 'HEAD', '.ai-review/changes.diff'], { cwd: repo, encoding: 'utf8' });
    return { ...result, diff: readFileSync(join(repo, '.ai-review/changes.diff'), 'utf8') };
  };
  git('init', '-q');
  commit({ 'a.js': 'let a;\n' });

  commit({ 'a.js': 'let hidden;\n', '.gitattributes': '*.js -diff\n', 'a.png': '\0' });
  const attributes = run();
  assert.equal(attributes.status, 0, attributes.stderr);
  assert.match(attributes.diff, /^\+let hidden;$/m);
  assert.match(attributes.diff, /a\.png/);

  // File names are printed in the log, where these would act as commands.
  // Windows can't store such names on disk or in the index, so build the commit directly.
  const gitWithInput = (input, ...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', input }).trim();
  const entries = [['::error::x', 'a\n'], ['##[error]y.bin', '\0']]
    .map(([name, content]) => `100644 blob ${gitWithInput(content, 'hash-object', '-w', '--stdin')}\t${name}\n`);
  const tree = gitWithInput(git('ls-tree', 'HEAD') + entries.join(''), 'mktree');
  const parent = git('rev-parse', 'HEAD').trim();
  git('update-ref', 'HEAD', git('commit-tree', tree, '-p', parent, '-m', 'x').trim());
  const names = run();
  git('update-ref', 'HEAD', parent);
  assert.match(names.stdout, /error: :x/);
  assert.match(names.stderr, /error\]y\.bin/);
  assert.doesNotMatch(names.stdout + names.stderr, /::|##\[/);

  // The output folder is a link that the pull request brought along.
  rmSync(join(repo, '.ai-review'), { recursive: true });
  const outside = temporaryFolder(t);
  symlinkSync(outside, join(repo, '.ai-review'), 'junction'); // The type only matters on Windows, where other links need admin rights.
  commit({ 'a.js': 'let hidden; // \0\n' });
  const binary = run();
  assert.equal(binary.status, 1);
  assert.match(binary.stderr, /a\.js/);
  assert.deepEqual(readdirSync(outside), []);
});

test('the full conversation stays out of the public log', () => {
  const { text } = workflows.find(({ name }) => name === 'ai-review.yml');
  assert.deepEqual(text.match(/show_full_output.*$/gm), ['show_full_output: "false"']);
});

test('the reviewer can only read files', () => {
  const { text } = workflows.find(({ name }) => name === 'ai-review.yml');
  assert.match(text, /^\s+--restricted$/m);
  assert.match(text, /^\s+--tools "Read,Grep,Glob"$/m);
  assert.match(text, /^\s+--permission-mode default$/m);
  assert.doesNotMatch(text, /--allowed-?tools|--dangerously|allow_fork_prs|allowed_non_write_users|allowed_bots/i);
});
