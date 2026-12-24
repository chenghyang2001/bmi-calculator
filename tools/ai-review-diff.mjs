// Writes the changes that the AI review (.github/workflows/ai-review.yml) reads:
//   node tools/ai-review-diff.mjs <base> <head> <output file>
//
// A pull request must not be able to hide a change from the reviewer. Git takes
// attributes such as `*.js -diff` from the pull request itself, so they are read
// from an empty tree instead. A binary change that isn't an image or a font
// can't be reviewed, so it is an error.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { toPlainText } from './ai-review-verdict.mjs';

const VIEWABLE_AS_BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?)$/i;

const [base, head, output] = process.argv.slice(2);
const git = (args, input) => execFileSync('git', args, { encoding: 'utf8', input, maxBuffer: 1 << 30 });

const emptyTree = git(['hash-object', '-w', '-t', 'tree', '--stdin'], '').trim();
const diff = (...options) =>
  git([`--attr-source=${emptyTree}`, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', ...options, base, head]);

// The checkout can hold a file or link of this name, so start from nothing.
rmSync(dirname(output), { recursive: true, force: true });
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, diff());
// The pull request chooses the file names, so they are printed as plain text.
console.log(diff('--stat').split('\n').map(toPlainText).join('\n'));

// "-<tab>-<tab>name" marks a binary file.
const hidden = diff('--numstat', '-z')
  .split('\0')
  .filter((line) => line.startsWith('-\t-\t'))
  .map((line) => line.slice(4))
  .filter((name) => !VIEWABLE_AS_BINARY.test(name));
if (hidden.length > 0) {
  console.error(`無法審查，這些二進位變更看不到內容：${toPlainText(JSON.stringify(hidden))}`);
  process.exitCode = 1;
}
