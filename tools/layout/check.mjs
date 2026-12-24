// Opens index.html in Chromium, uses every feature once per screen size, and
// checks the layout after each step:
//   npm ci --prefix tools/layout --ignore-scripts
//   tools/layout/node_modules/.bin/playwright install --only-shell chromium
//   node tools/layout/check.mjs [--screenshots <folder>]
//
// Playwright is a development tool: the page and tools/run-checks.mjs work
// without it. Exits 0 when everything passed, 1 when something failed, and 2
// when nothing was checked because Playwright or its browser is missing.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { measureLayout } from './measure.mjs';

const PAGE_URL = new URL('../../index.html', import.meta.url).href;
const { values: options } = parseArgs({ options: { screenshots: { type: 'string' } } });

const SCREENS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844, phone: true },
  // The narrowest width WCAG 2.2 (1.4.10) asks pages to support.
  { name: 'small-mobile', width: 320, height: 568, phone: true },
  // Text enlarged to 200% has to stay usable: WCAG 2.2, 1.4.4.
  { name: 'mobile-large-text', width: 390, height: 844, phone: true, textSize: '200%' },
];

function notRun(reason) {
  console.error(`NOT RUN: the layout was not checked. ${reason}\nThe commands to install it are at the top of tools/layout/check.mjs.`);
  process.exit(2);
}

function loadPlaywright() {
  try {
    return createRequire(import.meta.url)('playwright');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    return notRun('Playwright is not installed.');
  }
}

async function launch({ chromium }) {
  try {
    // Scrollbars take up room on a real desktop, so they have to here too.
    return await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  } catch (error) {
    if (!error.message.includes("Executable doesn't exist")) throw error;
    return notRun('The browser for Playwright is not installed.');
  }
}

// All measurements here are made up.
const LONGEST_NOTE = 'W'.repeat(200);
const CSV_WITH_ERRORS = [
  'date,height_cm,weight_kg,note',
  '2026-12-01 08:00,170,65.2,晨跑後',
  '2026-12-08,170,64.8,',
  '2026-02-30,1.7,,日期、身高、體重都有錯',
  '2026-12-15,170,abc,體重不是數字',
].join('\n');
const CSV_WITH_MANY_ROWS = ['date,height_cm,weight_kg,note',
  ...Array.from({ length: 120 }, (_, index) => `2025-01-01 ${String(index % 24).padStart(2, '0')}:00,170,${60 + index / 10},`),
].join('\n');

async function useEveryFeature(page, step) {
  const at = (id) => page.locator(`#${id}`);
  const see = async (id, expected) => assert.equal(await at(id).innerText(), expected, `#${id}`);
  const seeHidden = async (id) => assert.equal(await at(id).isVisible(), false, `#${id} should be hidden`);
  const importCsv = async (text, message) => {
    await at('records-file').setInputFiles({ name: 'records.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
    await page.getByText(message, { exact: true }).waitFor();
  };

  await see('records-count', 'No saved measurements yet.');
  await step('first visit');

  await at('calculate').click();
  await see('error', 'Height is required. Weight is required.');
  await step('metric error');

  await at('height').fill('50');
  await at('weight').fill('650');
  await at('calculate').click();
  await see('bmi-value', '2600.0');
  await step('largest possible result');

  await at('height').fill('65');
  await at('weight').fill('170');
  await at('calculate').click();
  await see('bmi-value', '402.4');
  await see('swap-hint', 'Height and weight look swapped. Please check both fields.');
  await step('swap hint');

  await at('height').fill('170');
  await seeHidden('result');
  await seeHidden('swap-hint');
  await at('weight').fill('65');
  await at('calculate').click();
  await see('bmi-value', '22.5');
  await see('bmi-category', 'Normal');
  await step('metric result');

  await at('unit-imperial').click();
  assert.equal(await at('height-ft').inputValue(), '5');
  assert.equal(await at('height-in').inputValue(), '6.9');
  assert.equal(await at('weight-lb').inputValue(), '143.3');
  await see('bmi-value', '22.5');
  await step('imperial result');

  await at('record-note').fill('早餐前');
  await at('record-save').click();
  await see('records-message', 'Measurement saved.');
  await step('first saved measurement', { screenshot: 'light' });

  await at('height-ft').fill('5.5');
  await at('weight-lb').fill('1');
  await at('calculate').click();
  await see('error', 'Height (ft) must be a whole number. Enter the rest in inches. Weight must be between 22.1 and 1433 lb.');
  await step('imperial error');

  await at('reset-btn').click();
  await seeHidden('error');
  assert.equal(await at('height-ft').inputValue(), '');
  await at('unit-metric').click();
  await step('after Reset');

  await at('theme-toggle').click();
  await see('theme-toggle', 'Use light mode');
  await page.reload();
  await see('theme-toggle', 'Use light mode');
  await see('records-count', '1 measurement.');
  await step('dark mode and the measurement after reloading');

  await importCsv(CSV_WITH_ERRORS, 'Imported 2 measurements.');
  await see('records-error', '2 rows could not be imported:');
  await at('height').fill('170');
  await at('weight').fill('65');
  await at('calculate').click();
  await step('import with rejected rows', { screenshot: 'dark' });

  await at('record-note').fill(LONGEST_NOTE);
  await at('record-save').click();
  await see('records-count', '4 measurements.');
  await step('longest note without spaces');

  await at('records-search').fill('晨跑');
  await see('records-count', '1 of 4 measurements match.');
  await step('search');
  await at('records-search').fill('no such note');
  await see('records-count', '0 of 4 measurements match.');
  await step('search without matches');
  await at('records-search').fill('');

  await importCsv(CSV_WITH_MANY_ROWS, 'Imported 120 measurements.');
  await see('records-count', '124 measurements, newest 100 shown.');
  await step('more measurements than the list shows');
  await at('records-list').evaluate((list) => list.scrollTo(0, list.scrollHeight));
  await step('list scrolled to the end');

  const [download] = await Promise.all([page.waitForEvent('download'), at('records-export').click()]);
  assert.equal(download.suggestedFilename(), 'bmi-measurements.csv');
  const exported = readFileSync(await download.path(), 'utf8');
  assert.equal(exported.trimEnd().split('\r\n').length, 125, 'a header and 124 exported rows');

  // After the export, so that its count and the lists above stay the same.
  page.once('dialog', (dialog) => dialog.accept());
  await at('records-list').getByRole('button', { name: /^Delete measurement 2026-12-24 09:35, / }).first().click();
  await see('records-message', 'Measurement deleted.');
  await see('records-count', '123 measurements, newest 100 shown.');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'records-heading');
  await step('one measurement deleted');

  page.once('dialog', (dialog) => dialog.accept());
  await at('records-delete').click();
  await see('records-count', 'No saved measurements yet.');
  await step('after Delete all');

  await page.evaluate(() => localStorage.setItem('bmi-calculator.records', 'damaged'));
  await page.reload();
  await page.getByText('could not be read').waitFor();
  await step('damaged storage');
}

async function checkScreen(browser, { name, width, height, phone = false, textSize }) {
  const failures = [];
  const seen = new Set();
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: phone,
    hasTouch: phone,
    deviceScaleFactor: 2,
    colorScheme: 'light',
    locale: 'en-US',
    timezoneId: 'Asia/Taipei',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  if (textSize) {
    await page.addInitScript((size) => {
      document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.style.fontSize = size;
      });
    }, textSize);
  }
  await page.clock.setFixedTime('2026-12-24T09:35:00+08:00');
  page.on('pageerror', (error) => failures.push(`script error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(`console error: ${message.text()}`);
  });
  page.on('request', (request) => {
    if (!/^(file|blob|data):/.test(request.url())) failures.push(`request to the network: ${request.url()}`);
  });
  // A WebSocket does not raise a request event.
  page.on('websocket', (socket) => failures.push(`WebSocket to the network: ${socket.url()}`));

  let steps = 0;
  let current = 'opening the page';
  async function step(description, { screenshot } = {}) {
    current = description;
    const { problems, measured } = await page.evaluate(measureLayout);
    // The page always has more than this; fewer means that nothing was measured.
    if (measured < 10) problems.push(`only ${measured} boxes were found on the page`);
    for (const problem of problems) {
      if (seen.has(problem)) continue; // Reported at the step where it began.
      seen.add(problem);
      failures.push(`from “${description}”: ${problem}`);
    }
    if (screenshot && options.screenshots) {
      await page.screenshot({ path: join(options.screenshots, `${name}-${screenshot}.png`), fullPage: true });
    }
    steps += 1;
  }

  try {
    await page.goto(PAGE_URL);
    await useEveryFeature(page, step);
  } catch (error) {
    failures.push(`stopped after “${current}”: ${error.message.split('\nCall log:')[0]}`);
  }
  await context.close();

  console.log(`${failures.length === 0 ? 'PASS' : 'FAIL'}  ${name} (${width}×${height}): ${steps} steps checked`);
  for (const failure of failures) console.log(`  - ${failure}`);
  return failures.length === 0;
}

if (options.screenshots) mkdirSync(options.screenshots, { recursive: true });
const browser = await launch(loadPlaywright());
console.log(`Chromium ${browser.version()}\n`);
const results = await Promise.all(SCREENS.map((screen) => checkScreen(browser, screen)));
await browser.close();
const passed = results.every(Boolean);
console.log(passed ? '\nLayout checks passed.' : '\nLayout checks FAILED.');
process.exitCode = passed ? 0 : 1;
