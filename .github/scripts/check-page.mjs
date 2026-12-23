// Minimal check for the BMI page. Uses only Node built-ins.
// Usage: node .github/scripts/check-page.mjs [path/to/index.html]
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';

const file = process.argv[2] ?? 'index.html';

const REQUIRED_IDS = [
  'bmi-form', 'height', 'weight', 'calculate',
  'error', 'result', 'bmi-value', 'bmi-category',
];

// [heightCm, weightKg, expected unrounded BMI]
const BMI_CASES = [
  [200, 100, 25],
  [100, 18.5, 18.5],
  [170, 65, 65 / 1.7 ** 2], // 22.4913..., catches early rounding
];

const CATEGORY_CASES = [
  [18.4, 'Underweight'],
  [18.49, 'Underweight'],
  [18.5, 'Normal'],
  [24.9, 'Normal'],
  [24.96, 'Normal'], // displays as 25.0 but is still below 25
  [25.0, 'Overweight'],
  [29.9, 'Overweight'],
  [29.96, 'Overweight'],
  [30.0, 'Obese'],
];

let failures = 0;

function check(name, test) {
  try {
    test();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL ${name}: ${error?.message ?? error}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function finish() {
  if (failures > 0) {
    console.log(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll checks passed.');
  process.exit(0);
}

// Stands in for any DOM object, so the page script can attach its event
// listeners at load time without a browser.
function domStub() {
  const stub = new Proxy(function () {}, {
    get(_target, key) {
      if (key === Symbol.toPrimitive) return () => '';
      if (key === Symbol.iterator) return () => [][Symbol.iterator]();
      return stub;
    },
    set: () => true,
    apply: () => stub,
    construct: () => stub,
  });
  return stub;
}

check(`${file} exists`, () => assert(existsSync(file), 'file not found'));
if (failures > 0) finish();

const html = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)];
const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
const ids = [...markup.matchAll(/<[a-z][^>]*?\sid\s*=\s*["']?([^"'\s>]+)/gi)]
  .map((match) => match[1]);

for (const id of REQUIRED_IDS) {
  check(`element #${id}`, () => {
    const count = ids.filter((found) => found === id).length;
    assert(count === 1, `expected exactly 1, found ${count}`);
  });
}

check('button #reset-btn', () => {
  const buttons = markup.match(/<button\b[^>]*>/gi) ?? [];
  const count = buttons
    .filter((tag) => /\sid\s*=\s*(["']?)reset-btn\1(?=[\s>])/i.test(tag)).length;
  assert(count === 1, `expected exactly 1 <button id="reset-btn">, found ${count}`);
});

const stub = domStub();
const page = vm.createContext({
  document: stub,
  window: stub,
  addEventListener: stub,
  console,
});

check('inline script loads', () => {
  assert(scripts.length === 1, `expected exactly 1 <script>, found ${scripts.length}`);
  vm.runInContext(scripts[0][1], page, { filename: file, timeout: 1000 });
});

for (const [height, weight, expected] of BMI_CASES) {
  check(`calculateBmi(${height}, ${weight})`, () => {
    assert(typeof page.calculateBmi === 'function', 'not a top-level function');
    const actual = page.calculateBmi(height, weight);
    assert(
      typeof actual === 'number' && Math.abs(actual - expected) < 1e-9,
      `expected ${expected}, got ${actual}`,
    );
  });
}

for (const [bmi, expected] of CATEGORY_CASES) {
  check(`getCategory(${bmi})`, () => {
    assert(typeof page.getCategory === 'function', 'not a top-level function');
    const actual = page.getCategory(bmi);
    assert(actual === expected, `expected ${expected}, got ${actual}`);
  });
}

// Exactly 25, but floating point gives 24.999999999999996.
check('160 cm / 64 kg is Overweight', () => {
  const actual = page.getCategory(page.calculateBmi(160, 64));
  assert(actual === 'Overweight', `expected Overweight, got ${actual}`);
});

finish();
