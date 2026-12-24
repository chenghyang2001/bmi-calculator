// Imperial units: fixed answers, switching on the page, and seeded properties.
// Expected values come from exact arithmetic on the definitions
// (1 in = 2.54 cm, 1 lb = 0.45359237 kg), not from src/units.js.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import Units from '../src/units.js';
import { loadPage, readPage } from './helpers/page.mjs';
import { createRandom } from './helpers/random.mjs';

const SEED = 20261224;
const ROUNDS = 1000; // per property; never go below 200

const HEIGHT_RANGE = 'Height must be between 1 ft 7.7 in and 9 ft 10.1 in.';
const WEIGHT_RANGE = 'Weight must be between 22.1 and 1433 lb.';
const HUGE = '9'.repeat(400); // Number() reads it as Infinity

function openPage(unit = 'metric') {
  const page = loadPage();
  const type = (values) => {
    for (const [id, value] of Object.entries(values)) {
      page.element(id).value = value;
      page.element(id).dispatch('input');
    }
  };
  const switchTo = (name) => page.element(`unit-${name}`).dispatch('click');
  const calculate = () => {
    page.element('bmi-form').dispatch('submit');
    return shown();
  };
  // What the user sees: a hidden element counts as showing nothing.
  const shown = () => {
    if (!page.element('error').hidden) {
      assert.equal(page.element('result').hidden, true, 'error and result are both visible');
      return { error: page.element('error').textContent };
    }
    if (page.element('result').hidden) return {};
    return { bmi: page.element('bmi-value').textContent, category: page.element('bmi-category').textContent };
  };
  const values = (...ids) => ids.map((id) => page.element(id).value);
  switchTo(unit);
  return { page, type, switchTo, calculate, shown, values };
}

const imperial = (feet, inches, pounds) => ({ 'height-ft': feet, 'height-in': inches, 'weight-lb': pounds });

describe('imperial input', () => {
  const cases = [
    ['5', '7', '143', { bmi: '22.4', category: 'Normal' }],
    ['5', '9', '125', { bmi: '18.5', category: 'Underweight' }], // 18.459
    ['5', '4', '146', { bmi: '25.1', category: 'Overweight' }],
    ['6', '0', '221.2', { bmi: '30.0', category: 'Overweight' }], // 29.9998
    ['6', '0', '221.3', { bmi: '30.0', category: 'Obese' }], // 30.013
    ['6', '', '180', { bmi: '24.4', category: 'Normal' }],
    ['', '70', '180', { bmi: '25.8', category: 'Overweight' }],
    ['0', '70', '180', { bmi: '25.8', category: 'Overweight' }],
    [' ５ ', '7,5', '+143.0', { bmi: '22.1', category: 'Normal' }],
    ['1', '7.7', '22.1', { bmi: '40.0', category: 'Obese' }],
    ['9', '10.1', '1433', { bmi: '72.2', category: 'Obese' }],
    ['', '', '', { error: 'Height is required. Weight is required.' }],
    ['5', '7', ' ', { error: 'Weight is required.' }],
    ['five', '7', '143', { error: 'Height (ft) must be a number.' }],
    ['5', '1e1', '143', { error: 'Height (in) must be a number.' }],
    ['5', '-7', '143', { error: 'Height (in) cannot be negative.' }],
    ['-5', 'x', '143', { error: 'Height (ft) cannot be negative. Height (in) must be a number.' }],
    ['5.11', '', '143', { error: 'Height (ft) must be a whole number. Enter the rest in inches.' }],
    ['5', '12', '143', { error: 'Height (in) must be less than 12.' }],
    ['0', '0', '0', { error: 'Height must be greater than 0. Weight must be greater than 0.' }],
    ['1', '7.6', '143', { error: HEIGHT_RANGE }],
    ['9', '10.2', '143', { error: HEIGHT_RANGE }],
    ['170', '', '143', { error: HEIGHT_RANGE }],
    [HUGE, '', '143', { error: HEIGHT_RANGE }],
    [HUGE, '7', '143', { error: HEIGHT_RANGE }],
    ['5', '7', '22', { error: WEIGHT_RANGE }],
    ['5', '7', '1433.1', { error: WEIGHT_RANGE }],
    ['5', '7', '1,200', { error: WEIGHT_RANGE }],
    ['5', '7', HUGE, { error: WEIGHT_RANGE }],
  ];
  for (const [feet, inches, pounds, answer] of cases) {
    const name = JSON.stringify([feet, inches, pounds]).replace(HUGE, '400 digits');
    test(`${name} shows ${JSON.stringify(answer)}`, () => {
      const { type, calculate } = openPage('imperial');
      type(imperial(feet, inches, pounds));
      assert.deepEqual(calculate(), answer);
    });
  }
});

describe('switching units', () => {
  test('the page starts in metric, in the markup itself', () => {
    const { markup } = readPage();
    assert.match(markup, /<div id="metric-fields">/);
    assert.match(markup, /<div id="imperial-fields" hidden>/);
    assert.match(markup, /<button id="unit-metric" type="button" aria-pressed="true">/);
    assert.match(markup, /<button id="unit-imperial" type="button" aria-pressed="false">/);
  });

  test('the chosen unit decides the visible fields and the pressed button', () => {
    const { page, switchTo } = openPage();
    for (const [chosen, other] of [['imperial', 'metric'], ['metric', 'imperial']]) {
      switchTo(chosen);
      assert.equal(page.element(`${chosen}-fields`).hidden, false);
      assert.equal(page.element(`${other}-fields`).hidden, true);
      assert.equal(page.element(`unit-${chosen}`).getAttribute('aria-pressed'), 'true');
      assert.equal(page.element(`unit-${other}`).getAttribute('aria-pressed'), 'false');
    }
  });

  test('typed values are converted for display', () => {
    const metric = openPage();
    metric.type({ height: '170', weight: '65' });
    metric.switchTo('imperial');
    assert.deepEqual(metric.values('height-ft', 'height-in', 'weight-lb'), ['5', '6.9', '143.3']);

    const pounds = openPage('imperial');
    pounds.type(imperial('5', '7', '143'));
    pounds.switchTo('metric');
    assert.deepEqual(pounds.values('height', 'weight'), ['170.2', '64.9']);
  });

  test('a height that rounds up to 12 inches moves to the next foot', () => {
    assert.deepEqual(Units.heightFromMetric('182.8'), { feet: '6', inches: '0' });
  });

  test('160 cm and 64 kg stays exactly 25 after switching, and switching back restores the text', () => {
    const { type, calculate, switchTo, shown, values } = openPage();
    const answer = { bmi: '25.0', category: 'Overweight' };
    type({ height: '160,0', weight: '64' });
    assert.deepEqual(calculate(), answer);
    switchTo('imperial');
    assert.deepEqual(shown(), answer);
    assert.deepEqual(calculate(), answer);
    switchTo('metric');
    assert.deepEqual(values('height', 'weight'), ['160,0', '64']);
    assert.deepEqual(calculate(), answer);
  });

  test('editing one value after a switch uses it, and keeps the other as typed', () => {
    const { page, type, calculate, switchTo, values } = openPage();
    type({ height: '160', weight: '64' });
    calculate();
    switchTo('imperial');
    type({ 'weight-lb': '200' });
    assert.equal(page.element('result').hidden, true);
    assert.deepEqual(calculate(), { bmi: '35.4', category: 'Obese' });
    switchTo('metric');
    assert.deepEqual(values('height', 'weight'), ['160', '90.7']);
  });

  test('an invalid value is not carried over, and its error is cleared', () => {
    const { type, calculate, switchTo, shown, values } = openPage();
    type({ height: '5.7', weight: '65' });
    assert.deepEqual(calculate(), { error: 'Height must be between 50 and 300 cm.' });
    switchTo('imperial');
    assert.deepEqual(shown(), {});
    assert.deepEqual(values('height-ft', 'height-in', 'weight-lb'), ['', '', '143.3']);
    assert.deepEqual(calculate(), { error: 'Height is required.' });
  });

  test('Reset keeps the unit and forgets the values typed in the other one', () => {
    const { page, type, calculate, switchTo } = openPage();
    type({ height: '170', weight: '65' });
    switchTo('imperial');
    page.element('bmi-form').dispatch('reset');
    // The browser empties the fields itself; the fake DOM does not.
    for (const id of ['height', 'weight', 'height-ft', 'height-in', 'weight-lb']) page.element(id).value = '';
    assert.equal(page.element('imperial-fields').hidden, false);
    assert.deepEqual(calculate(), { error: 'Height is required. Weight is required.' });
  });
});

describe('properties of units', () => {
  // One page per unit is reused for every round, because loading is slow.
  const imperialPage = openPage('imperial');
  const metricPage = openPage('metric');

  function property(name, check) {
    test(name, (t) => {
      const random = createRandom(SEED);
      for (let round = 0; round < ROUNDS; round += 1) {
        const inputs = [];
        try {
          check(random, (...values) => inputs.push(...values));
        } catch (error) {
          throw new Error(`seed ${SEED}, round ${round}, inputs ${JSON.stringify(inputs)}: ${error.message}`, { cause: error });
        }
      }
      t.diagnostic(`${name}: ${ROUNDS} rounds, seed ${SEED}`);
    });
  }

  // Tenths of an inch and of a pound, over the whole accepted range.
  const randomHeight = (random) => random.int(197, 1181);
  const heightTexts = (tenths) => [String(Math.floor(tenths / 120)), String((tenths % 120) / 10)];

  property('the imperial BMI and category match exact arithmetic', (random, log) => {
    const h = randomHeight(random);
    // Up to BMI 45 or so; uniform weights would nearly all be Obese.
    const w = random.int(221, Math.max(221, Math.min(14330, Math.floor((45 * h * h) / 7031))));
    const [feet, inches] = heightTexts(h);
    log(feet, inches, String(w / 10));
    const { type, calculate } = imperialPage;
    type(imperial(feet, inches, String(w / 10)));
    const { bmi, category } = calculate();

    // BMI = (w/10 * 0.45359237) / (h/10 * 0.0254)^2 = 453592370 w / (64516 h^2).
    // Multiplied out, both sides are integers below 2^53.
    const cutsPassed = [185, 250, 300].filter((cut) => 4_535_923_700 * w >= cut * 64_516 * h * h).length;
    assert.equal(category, ['Underweight', 'Normal', 'Overweight', 'Obese'][cutsPassed]);
    const expected = (453_592_370 * w) / (64_516 * h * h);
    assert.ok(Math.abs(Number(bmi) - expected) <= 0.05 + 1e-9, `text ${bmi} for ${expected}`);
  });

  property('switching units any number of times never changes the result', (random, log) => {
    const { type, calculate, switchTo } = metricPage;
    switchTo('metric');
    const height = (random.int(500, 3000) / 10).toFixed(1);
    const weight = (random.int(1000, 65000) / 100).toFixed(2);
    log(height, weight);
    type({ height, weight });
    const before = calculate();
    assert.ok(before.bmi);
    for (let switches = random.int(1, 4), i = 0; i < switches; i += 1) {
      switchTo(i % 2 === 0 ? 'imperial' : 'metric');
      assert.deepEqual(calculate(), before);
    }
  });

  property('invalid imperial input shows only an error that names the bad field', (random, log) => {
    const { type, calculate } = imperialPage;
    const badHeight = random.pick([['', ''], ['x', '7'], ['5', '-1'], ['5.5', ''], ['5', '12'], ['1', '7.6'], ['9', '10.2'], ['0x5', '1']]);
    const badWeight = random.pick(['', 'x', '-143', '0', '22', '1433.1', '1e2', 'Infinity']);
    const bad = random.pick(['Height', 'Weight', 'both']);
    const height = bad === 'Weight' ? heightTexts(randomHeight(random)) : badHeight;
    const weight = bad === 'Height' ? String(random.int(221, 14330) / 10) : badWeight;
    log(...height, weight);
    type(imperial(...height, weight));
    const { error } = calculate();
    assert.ok(error, 'no error shown');
    assert.equal(error.includes('Height'), bad !== 'Weight', error);
    assert.equal(error.includes('Weight'), bad !== 'Height', error);
  });
});
