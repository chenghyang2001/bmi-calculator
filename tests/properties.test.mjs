// Property tests: rules that must hold for every input, checked with seeded
// random inputs. A failure message contains the round and the inputs.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import Bmi from '../src/bmi.js';
import { loadPage } from './helpers/page.mjs';
import { createRandom } from './helpers/random.mjs';

const { evaluateInputs } = Bmi;

const SEED = 20261224;
const ROUNDS = 1000; // per property; never go below 200

// The expected values are written out here, not read from src/bmi.js, so a
// wrong limit or cut-off there cannot also change what these tests expect.
const CATEGORIES = ['Underweight', 'Normal', 'Overweight', 'Obese'];
const CUT_OFFS_TENTHS = [185, 250, 300]; // 18.5, 25, 30

// Inputs are whole numbers of small units, which keeps the expected category
// exact: heights in tenths of a cm, weights in hundredths of a kg.
const HEIGHT = { label: 'Height', min: 500, max: 3000, decimals: 1 };
const WEIGHT = { label: 'Weight', min: 1000, max: 65000, decimals: 2 };

const toText = (units, { decimals }) => (units / 10 ** decimals).toFixed(decimals);
const heightText = (units) => toText(units, HEIGHT);
const weightText = (units) => toText(units, WEIGHT);

// Any allowed value, with extra weight on the two limits.
function validUnits(random, { min, max }) {
  return random.int(1, 20) === 1 ? random.pick([min, max]) : random.int(min, max);
}

// BMI = (w / 100) / (h / 1000)^2 = 10000 w / h^2. Multiplying out leaves only
// integers below 2^53, so there is no rounding, even exactly on a cut-off.
function exactCategory(h, w) {
  return CATEGORIES[CUT_OFFS_TENTHS.filter((cut) => 100_000 * w >= cut * h * h).length];
}

// The BMI rounded half up to one decimal, also in integers only:
// floor(10 BMI + 1/2) = floor((200000 w + h^2) / (2 h^2)).
function exactText(h, w) {
  const tenths = Math.floor((200_000 * w + h * h) / (2 * h * h));
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

const INVALID_KINDS = {
  blank: (random) => random.string([' ', '\t'], 4),
  letters: (random) => `${random.string('0123456789.', 4)}${random.pick('abcxyz?!')}${random.string('0123456789.', 4)}`,
  exponent: (random) => `${random.int(1, 9)}e${random.int(1, 2)}`,
  hex: (random) => `0x${random.int(10, 99)}`,
  'two dots': (random) => `${random.int(1, 99)}.${random.int(0, 9)}.${random.int(0, 9)}`,
  'not finite': (random) => random.pick(['Infinity', '-Infinity', 'NaN', '9'.repeat(400)]),
  zero: (random) => random.pick(['0', '0.0', '-0', '+0', '000']),
  negative: (random, field) => `-${toText(validUnits(random, field), field)}`,
  'too small': (random, field) => toText(random.int(1, field.min - 1), field),
  'too large': (random, field) => toText(random.int(field.max + 1, field.max * 10), field),
};

// Runs one property for ROUNDS rounds. `check` returns a label for the round;
// every label in `mustCover` has to occur, so a property cannot pass because
// the generator never produced the interesting inputs.
function property(name, mustCover, check) {
  test(name, (t) => {
    const random = createRandom(SEED);
    const seen = new Map();
    let rounds = 0;
    for (; rounds < ROUNDS; rounds += 1) {
      const inputs = [];
      try {
        const label = check(random, (...values) => inputs.push(...values));
        seen.set(label, (seen.get(label) ?? 0) + 1);
      } catch (error) {
        throw new Error(
          `seed ${SEED}, round ${rounds}, inputs ${JSON.stringify(inputs)}: ${error.message}`,
          { cause: error },
        );
      }
    }
    for (const label of mustCover) assert.ok(seen.has(label), `never generated: ${label}`);
    const counts = [...seen].map(([label, count]) => `${label} ${count}`).join(', ');
    t.diagnostic(`${name}: ${rounds} rounds, seed ${SEED} (${counts})`);
  });
}

function evaluateValid(height, weight) {
  const outcome = evaluateInputs(height, weight);
  assert.equal(outcome.ok, true, `rejected: ${outcome.error}`);
  return outcome;
}

// Two different values from the field's range, smaller first.
function orderedPair(random, field) {
  const low = random.int(field.min, field.max - 1);
  const high = random.pick([low + 1, random.int(low + 1, field.max)]);
  return [low, high];
}

describe('properties of valid input', () => {
  property('BMI and its text match weight / height^2', ['valid'], (random, log) => {
    const h = validUnits(random, HEIGHT);
    const w = validUnits(random, WEIGHT);
    log(heightText(h), weightText(w));
    const { bmi, bmiText } = evaluateValid(heightText(h), weightText(w));
    const expected = (10_000 * w) / (h * h);
    assert.ok(Math.abs(bmi - expected) <= expected * 1e-12, `BMI ${bmi}, expected ${expected}`);
    assert.match(bmiText, /^\d+\.\d$/);
    assert.ok(Math.abs(Number(bmiText) - expected) <= 0.05 + 1e-9, `text ${bmiText} for ${expected}`);
    return 'valid';
  });

  property('the text is the exact BMI rounded half up, at and next to a half', ['below', 'exactly', 'above', 'anywhere'], (random, log) => {
    let h = validUnits(random, HEIGHT);
    let w = validUnits(random, WEIGHT);
    let label = 'anywhere';
    if (random.int(1, 4) > 1) {
      // At these heights every BMI ending in 5 hundredths has a two-decimal weight.
      h = random.pick([1000, 2000, 3000]);
      const hundredths = 10 * random.int(100, 700) + 5; // BMI 10.05 to 70.05
      const offset = random.int(-1, 1);
      w = (hundredths * h * h) / 1_000_000 + offset;
      label = ['below', 'exactly', 'above'][offset + 1];
    }
    log(heightText(h), weightText(w));
    assert.equal(evaluateValid(heightText(h), weightText(w)).bmiText, exactText(h, w));
    return label;
  });

  property('more weight never lowers the BMI, its text or its category', ['same category', 'higher category'], (random, log) => {
    const height = heightText(validUnits(random, HEIGHT));
    const [light, heavy] = orderedPair(random, WEIGHT).map(weightText);
    log(height, light, heavy);
    return assertNotLower(evaluateValid(height, light), evaluateValid(height, heavy));
  });

  property('more height never raises the BMI, its text or its category', ['same category', 'higher category'], (random, log) => {
    const [short, tall] = orderedPair(random, HEIGHT).map(heightText);
    const weight = weightText(validUnits(random, WEIGHT));
    log(short, tall, weight);
    return assertNotLower(evaluateValid(tall, weight), evaluateValid(short, weight));
  });

  function assertNotLower(lower, higher) {
    const rank = ({ category }) => CATEGORIES.indexOf(category);
    assert.ok(lower.bmi < higher.bmi, `BMI ${lower.bmi} is not below ${higher.bmi}`);
    assert.ok(Number(lower.bmiText) <= Number(higher.bmiText), `text ${lower.bmiText}, ${higher.bmiText}`);
    assert.ok(rank(lower) >= 0 && rank(lower) <= rank(higher), `${lower.category}, ${higher.category}`);
    return rank(lower) === rank(higher) ? 'same category' : 'higher category';
  }

  property('the category matches the exact BMI anywhere in the range', CATEGORIES, (random, log) => {
    const h = validUnits(random, HEIGHT);
    // Up to BMI 45 or so; uniform weights would nearly all be Obese.
    const highest = Math.min(WEIGHT.max, Math.max(WEIGHT.min, Math.floor((45 * h * h) / 10_000)));
    const w = random.int(WEIGHT.min, highest);
    log(heightText(h), weightText(w));
    const { category } = evaluateValid(heightText(h), weightText(w));
    assert.equal(category, exactCategory(h, w));
    return category;
  });

  const nearLabels = CUT_OFFS_TENTHS.flatMap((cut) => ['below', 'exactly', 'above'].map((side) => `${side} ${cut / 10}`));
  property('the category matches the exact BMI at and next to a cut-off', nearLabels, (random, log) => {
    const cut = random.pick(CUT_OFFS_TENTHS);
    // Multiples of 20 cm reach every cut-off exactly with a two-decimal weight.
    const h = random.pick([200 * random.int(5, 15), random.int(1000, HEIGHT.max)]);
    const w = Math.round((cut * h * h) / 100_000) + random.int(-1, 1);
    log(heightText(h), weightText(w));
    const { category } = evaluateValid(heightText(h), weightText(w));
    assert.equal(category, exactCategory(h, w));
    const side = ['below', 'exactly', 'above'][Math.sign(100_000 * w - cut * h * h) + 1];
    return `${side} ${cut / 10}`;
  });

  property('spaces, a plus sign and extra zeros do not change the result', ['valid'], (random, log) => {
    const plain = [heightText(validUnits(random, HEIGHT)), weightText(validUnits(random, WEIGHT))];
    const decorated = plain.map((text) => [
      random.string(' \t', 2), random.pick(['', '+']), random.pick(['', '0', '00']),
      text, random.pick(['', '0', '00']), random.string(' \t', 2),
    ].join(''));
    log(...plain, ...decorated);
    assert.deepEqual(evaluateInputs(...decorated), evaluateValid(...plain));
    return 'valid';
  });
});

describe('properties of keyboard variants', () => {
  const toFullWidth = (text) => text.replace(/[!-~]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 0xFEE0));

  property('a decimal comma and full-width characters do not change the result', ['comma', 'full-width', 'both'], (random, log) => {
    const plain = [heightText(validUnits(random, HEIGHT)), weightText(validUnits(random, WEIGHT))];
    const kind = random.pick(['comma', 'full-width', 'both']);
    const typed = plain.map((text) => {
      const separated = kind === 'full-width' ? text : text.replace('.', ',');
      return kind === 'comma' ? separated : toFullWidth(separated);
    });
    log(...plain, ...typed);
    assert.deepEqual(evaluateInputs(...typed), evaluateValid(...plain));
    return kind;
  });
});

describe('properties of invalid input', () => {
  // One or both fields are invalid; the other one is valid.
  const invalidLabels = [HEIGHT, WEIGHT].flatMap(({ label }) => Object.keys(INVALID_KINDS).map((kind) => `${label} ${kind}`));

  function invalidInput(random) {
    const kind = random.pick(Object.keys(INVALID_KINDS));
    const target = random.pick([HEIGHT, WEIGHT]);
    const bothInvalid = random.int(1, 4) === 1;
    const [height, weight] = [HEIGHT, WEIGHT].map((field) => {
      if (field === target) return INVALID_KINDS[kind](random, field);
      if (bothInvalid) return random.pick(Object.values(INVALID_KINDS))(random, field);
      return toText(validUnits(random, field), field);
    });
    const badLabels = bothInvalid ? ['Height', 'Weight'] : [target.label];
    return { height, weight, badLabels, label: `${target.label} ${kind}` };
  }

  property('invalid input never has a result, and the error names each bad field', invalidLabels, (random, log) => {
    const { height, weight, badLabels, label } = invalidInput(random);
    log(height, weight);
    const outcome = evaluateInputs(height, weight);
    assert.deepEqual(Object.keys(outcome).sort(), ['error', 'ok']);
    assert.equal(outcome.ok, false);
    for (const name of ['Height', 'Weight']) {
      assert.equal(outcome.error.includes(name), badLabels.includes(name), `error: ${outcome.error}`);
    }
    return label;
  });

  property('the page never shows a result for invalid input, even after a valid one', invalidLabels, (() => {
    const page = loadPage();
    const submit = (height, weight) => {
      page.element('height').value = height;
      page.element('weight').value = weight;
      page.element('bmi-form').dispatch('submit');
    };
    return (random, log) => {
      submit('170', '65');
      assert.equal(page.element('result').hidden, false);
      const { height, weight, label } = invalidInput(random);
      log(height, weight);
      submit(height, weight);
      assert.equal(page.element('result').hidden, true, 'result is visible');
      assert.equal(page.element('error').hidden, false, 'error is hidden');
      assert.notEqual(page.element('error').textContent, '');
      return label;
    };
  })());

  // Number-like noise, where a sloppy pattern would let something through.
  property('any text gives either a full result for in-range numbers or only an error', ['result', 'error'], (random, log) => {
    const noise = (field) => {
      const text = toText(validUnits(random, field), field);
      const at = random.int(0, text.length);
      return text.slice(0, at) + random.string('0123456789.+-ex ', 2) + text.slice(at);
    };
    const height = noise(HEIGHT);
    const weight = noise(WEIGHT);
    log(height, weight);
    const outcome = evaluateInputs(height, weight);
    if (!outcome.ok) {
      assert.deepEqual(Object.keys(outcome).sort(), ['error', 'ok']);
      assert.notEqual(outcome.error, '');
      return 'error';
    }
    assert.deepEqual(Object.keys(outcome).sort(), ['bmi', 'bmiText', 'category', 'ok']);
    assert.doesNotMatch(height + weight, /[ex]/);
    assert.ok(Number(height) >= 50 && Number(height) <= 300, 'height out of range');
    assert.ok(Number(weight) >= 10 && Number(weight) <= 650, 'weight out of range');
    assert.ok(CATEGORIES.includes(outcome.category));
    return 'result';
  });
});
