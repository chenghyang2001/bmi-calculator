// The single check command, used locally and in CI:
//   node tools/run-checks.mjs
//
// Runs every *.test.mjs file under tests/ with Node's built-in test runner. To
// add a check, add a file there; nothing here needs to change.
// Exits 1 on any failure, and also when a test is skipped or marked todo, or
// when a file contains no tests, so a green run means everything really ran.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';

const root = fileURLToPath(new URL('..', import.meta.url));
const testsDir = join(root, 'tests');
const files = readdirSync(testsDir, { recursive: true })
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => join(testsDir, name));

const problems = [];
const testsPerFile = new Map(files.map((file) => [file, 0]));

console.log(`Node ${process.version}, ${files.length} test file(s)\n`);
if (files.length === 0) problems.push('no test files found in tests/');

const stream = run({ files, concurrency: true });

stream.on('test:fail', (data) => {
  // Parents of a failed test fail too; report only the root cause.
  if (data.details?.error?.failureType !== 'subtestsFailed') {
    problems.push(`failed: ${data.name}`);
  }
  process.exitCode = 1;
});

stream.on('test:pass', (data) => {
  if (data.skip !== undefined) problems.push(`skipped: ${data.name}`);
  if (data.todo !== undefined) problems.push(`todo: ${data.name}`);
  // A file without tests is reported as one passing test named after itself.
  const isFileItself = files.some((file) => data.name === file || data.name === relative(process.cwd(), file));
  if (data.details?.type !== 'suite' && !isFileItself && testsPerFile.has(data.file)) {
    testsPerFile.set(data.file, testsPerFile.get(data.file) + 1);
  }
});

stream.on('end', () => {
  for (const [file, count] of testsPerFile) {
    if (count === 0) problems.push(`no passing tests in ${relative(root, file)}`);
  }
  // Let the reporter flush its summary first.
  setImmediate(() => {
    if (problems.length === 0) {
      console.log('\nAll checks passed.');
      return;
    }
    process.exitCode = 1;
    console.log(`\nChecks FAILED:\n${problems.map((line) => `  - ${line}`).join('\n')}`);
  });
});

stream.compose(new spec()).pipe(process.stdout);
