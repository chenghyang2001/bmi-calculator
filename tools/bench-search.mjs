// Measures how long the search in "Saved measurements" takes per typed
// character, with 50,000 synthetic records (seeded, no real measurements).
//
//   node tools/bench-search.mjs                 this checkout
//   node tools/bench-search.mjs --root ../old   another checkout, same workload
//   node tools/bench-search.mjs --slowdown 4    with the CPU slowed down 4 times
//   node tools/bench-search.mjs --json out.json also write every sample
//
// Needs Playwright with Chromium, which is not part of this project; without it
// the command stops with exit code 2. Timings depend on the machine, so this is
// not part of tools/run-checks.mjs and never fails because of a slow result.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createRandom } from '../tests/helpers/random.mjs';

const RECORD_COUNT = 50_000;
const SEED = 20261224;
const PASSES = 4;
const TARGET_MS = 16;

// Each is typed one character at a time and then deleted one at a time. They
// cover notes, dates and categories, and matches in many, few and no records.
const TYPED = ['after lunch', '2026-12', 'obese', 'overweight', 'normal', 'no such text', '早餐後', 'Gym'];
const KEYSTROKES = TYPED.flatMap((text) => {
  const prefixes = Array.from(text, (_, index) => text.slice(0, index + 1));
  return [...prefixes, ...prefixes.slice(0, -1).reverse()];
});

const { values: options } = parseArgs({
  options: {
    root: { type: 'string', default: fileURLToPath(new URL('..', import.meta.url)) },
    slowdown: { type: 'string', default: '1' },
    json: { type: 'string' },
  },
});
const root = resolve(options.root);
const slowdown = Number(options.slowdown);
if (!(slowdown >= 1)) throw new Error('--slowdown must be a number of at least 1');

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
  console.error('Playwright is not installed, so nothing was measured.');
  process.exit(2);
}

function syntheticRecords() {
  const { int, pick } = createRandom(SEED);
  const pad = (number) => String(number).padStart(2, '0');
  const phrases = [
    'after lunch', 'Before breakfast', 'evening', 'Gym day', 'felt tired', 'new scale', 'on holiday',
    'with shoes', 'slept badly', 'long run', '早餐前', '晚餐後', '運動後', '換了新的體重計', '感冒中', 'Café, 2 cups',
  ];
  return Array.from({ length: RECORD_COUNT }, () => ({
    date: `${int(2022, 2026)}-${pad(int(1, 12))}-${pad(int(1, 28))} ${pad(int(0, 23))}:${pad(int(0, 59))}`,
    heightCm: int(1500, 1950) / 10,
    weightKg: int(450, 1200) / 10,
    note: Array.from({ length: int(0, 4) }, () => pick(phrases)).join(', '),
  }));
}

function percentile(samples, fraction) {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1];
}

// --- Runs in the page ---

function measureInPage({ keystrokes, passes }) {
  const records = Records.deserialize(localStorage.getItem('bmi-calculator.records'));
  // Versions before createSearch() had searchRecords(records, query).
  const search = Records.createSearch?.(records) ?? ((query) => Records.searchRecords(records, query));
  const input = document.getElementById('records-search');
  const samples = { search: [], update: [] };
  for (let pass = 0; pass < passes; pass += 1) {
    for (const query of keystrokes) {
      const start = performance.now();
      search(query);
      samples.search.push(performance.now() - start);
    }
    for (const query of keystrokes) {
      input.value = query;
      const start = performance.now();
      input.dispatchEvent(new Event('input'));
      document.body.getBoundingClientRect(); // Forces style and layout.
      samples.update.push(performance.now() - start);
    }
  }
  return samples;
}

// The Event Timing API: from the key press until the next frame is painted,
// waiting for the screen included. Rounded to 8 ms by the browser, and events
// under 16 ms are not reported at all.
function observeKeys() {
  window.keyDurations = [];
  new PerformanceObserver((list) => {
    for (const { name, duration } of list.getEntries()) {
      if (name === 'keydown') window.keyDurations.push(duration);
    }
  }).observe({ type: 'event', durationThreshold: 16 });
}

// --- Main ---

const { default: Records } = await import(pathToFileURL(join(root, 'src/records.js')));
const stored = Records.serialize(Records.addRecords([], syntheticRecords()).records);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto(pathToFileURL(join(root, 'index.html')).href);
await page.evaluate((text) => localStorage.setItem('bmi-calculator.records', text), stored);
await page.reload();
if (slowdown !== 1) {
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
}

// The very first character after loading, before the browser has optimized any code.
const [first] = (await page.evaluate(measureInPage, { keystrokes: ['a'], passes: 1 })).update;
const samples = await page.evaluate(measureInPage, { keystrokes: KEYSTROKES, passes: PASSES });

await page.fill('#records-search', ''); // Presses Delete, so do this before observing.
await page.focus('#records-search');
await page.waitForTimeout(200);
await page.evaluate(observeKeys);
let pressed = 0;
for (const text of TYPED.filter((typed) => /^[\x20-\x7E]+$/.test(typed))) {
  for (const key of [...text, ...Array.from(text, () => 'Backspace')]) {
    await page.keyboard.press(key === ' ' ? 'Space' : key);
    await page.waitForTimeout(100); // A fast typist; keeps key presses apart.
    pressed += 1;
  }
}
const reported = await page.evaluate(() => window.keyDurations);
if (reported.length > pressed) throw new Error('The browser reported more key presses than were made.');
const keyDurations = [...reported, ...Array(pressed - reported.length).fill(0)]; // 0: under 16 ms
const summary = await page.textContent('#records-count');
const chromiumVersion = browser.version();
await browser.close();

const environment = {
  // Ends in "-dirty" when the checkout has uncommitted changes.
  commit: execFileSync('git', ['describe', '--always', '--dirty', '--abbrev=40'], { cwd: root, encoding: 'utf8' }).trim(),
  chromium: chromiumVersion,
  node: process.version,
  cpu: `${cpus().length} x ${cpus()[0].model}`,
  slowdown,
  seed: SEED,
  records: RECORD_COUNT,
  page: summary,
  storedCharacters: stored.length,
};
console.log(environment);

const milliseconds = (value) => value.toFixed(1).padStart(8);
console.log(`\n${'per typed character, ms'.padEnd(38)}     p50     p95     max  samples`);
for (const [label, values] of [
  ['search only', samples.search],
  ['search + screen update (no paint)', samples.update],
]) {
  console.log(`${label.padEnd(38)}${milliseconds(percentile(values, 0.5))}${milliseconds(percentile(values, 0.95))}`
    + `${milliseconds(Math.max(...values))}${String(values.length).padStart(9)}`);
}

// Pooled numbers can hide one slow query, so name the slowest one too.
const medians = KEYSTROKES.map((query) =>
  [query, percentile(samples.update.filter((_, index) => KEYSTROKES[index % KEYSTROKES.length] === query), 0.5)]);
const [slowest, slowestMs] = medians.reduce((a, b) => (b[1] > a[1] ? b : a));
console.log(`\nslowest query (median, with update)   ${JSON.stringify(slowest)} ${slowestMs.toFixed(1)} ms`);
console.log(`first character after loading         ${first.toFixed(1)} ms`);
const keyTime = (fraction) => percentile(keyDurations, fraction) || 'under 16';
console.log(`real key press to painted frame       p50 ${keyTime(0.5)}, p95 ${keyTime(0.95)}, max ${keyTime(1)} ms`
  + ` (${pressed} keys, 8 ms steps, includes waiting for the screen)`);

const p95 = percentile(samples.update, 0.95);
console.log(`\nTarget: p95 of search + screen update under ${TARGET_MS} ms: ${p95 < TARGET_MS ? 'met' : 'NOT met'}`);

if (options.json !== undefined) {
  const round = (values) => values.map((value) => Number(value.toFixed(1)));
  writeFileSync(options.json, `${JSON.stringify({
    environment,
    keystrokes: KEYSTROKES,
    passes: PASSES,
    firstMs: round([first])[0],
    searchMs: round(samples.search),
    updateMs: round(samples.update),
    keyToPaintMs: keyDurations,
  })}\n`);
}
