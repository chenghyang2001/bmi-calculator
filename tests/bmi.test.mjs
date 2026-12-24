// Unit tests for src/bmi.js.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import Bmi from '../src/bmi.js';

const { calculateBmi, formatBmi, getCategory, validateInputs, evaluateInputs, looksSwapped } = Bmi;

describe('calculateBmi', () => {
  // [heightCm, weightKg, expected unrounded BMI]
  const cases = [
    [200, 100, 25],
    [100, 18.5, 18.5],
    [170, 65, 65 / 1.7 ** 2], // 22.4913..., catches early rounding
  ];
  for (const [height, weight, expected] of cases) {
    test(`calculateBmi(${height}, ${weight})`, () => {
      const actual = calculateBmi(height, weight);
      assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`);
    });
  }
});

describe('formatBmi', () => {
  const cases = [
    [22.45, '22.5'], // the nearest double is just below 22.45
    [22.449, '22.4'],
    [24.95, '25.0'],
    [24.949, '24.9'],
    [25, '25.0'],
    [2600, '2600.0'],
  ];
  for (const [bmi, expected] of cases) {
    test(`formatBmi(${bmi}) is ${expected}`, () => {
      assert.equal(formatBmi(bmi), expected);
    });
  }
});

describe('getCategory', () => {
  const cases = [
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
  for (const [bmi, expected] of cases) {
    test(`getCategory(${bmi}) is ${expected}`, () => {
      assert.equal(getCategory(bmi), expected);
    });
  }

  // Exactly 25, but floating point gives 24.999999999999996.
  test('160 cm / 64 kg is Overweight', () => {
    assert.equal(getCategory(calculateBmi(160, 64)), 'Overweight');
  });
});

describe('validateInputs', () => {
  const valid = [
    ['50', '10'], // both lower limits
    ['300', '650'], // both upper limits
    [' 170.5 ', '65.'],
    ['+170', '65'],
    ['170,5', '65,'],
    ['１７０．５', '６５'],
  ];
  for (const [height, weight] of valid) {
    test(`accepts ${JSON.stringify([height, weight])}`, () => {
      assert.equal(validateInputs(height, weight), null);
    });
  }

  const invalid = [
    ['', '65', 'Height is required.'],
    ['170', '   ', 'Weight is required.'],
    ['', '', 'Height is required. Weight is required.'],
    ['abc', '65', 'Height must be a number.'],
    ['0x10', '65', 'Height must be a number.'],
    ['1e2', '65', 'Height must be a number.'],
    ['Infinity', '65', 'Height must be a number.'],
    ['1,234.5', '65', 'Height must be a number.'],
    ['1.7,0', '65', 'Height must be a number.'],
    ['１ｅ２', '65', 'Height must be a number.'],
    ['1,700', '65', 'Height must be between 50 and 300 cm.'],
    ['-170', '65', 'Height cannot be negative.'],
    ['170', '0', 'Weight must be greater than 0.'],
    ['49.9', '65', 'Height must be between 50 and 300 cm.'],
    ['300.1', '65', 'Height must be between 50 and 300 cm.'],
    ['170', '9.9', 'Weight must be between 10 and 650 kg.'],
    ['170', '650.1', 'Weight must be between 10 and 650 kg.'],
  ];
  for (const [height, weight, message] of invalid) {
    test(`rejects ${JSON.stringify([height, weight])}`, () => {
      assert.equal(validateInputs(height, weight), message);
      assert.deepEqual(evaluateInputs(height, weight), { ok: false, error: message });
    });
  }
});

describe('very long input', () => {
  // Number() turns this into Infinity, but it is still a number to the user.
  test('400 digits are out of range, not "not a number"', () => {
    assert.equal(validateInputs('9'.repeat(400), '65'), 'Height must be between 50 and 300 cm.');
  });

  // An ambiguous number pattern backtracks quadratically: this took over 10 s.
  test('100,000 digits followed by a letter is rejected quickly', () => {
    const start = performance.now();
    assert.equal(validateInputs(`${'1'.repeat(100_000)}x`, '65'), 'Height must be a number.');
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 1000, `took ${Math.round(elapsed)} ms`);
  });
});

describe('evaluateInputs', () => {
  test('returns the BMI, its one-decimal text and its category', () => {
    assert.deepEqual(evaluateInputs(' 170 ', '65'), {
      ok: true,
      bmi: calculateBmi(170, 65),
      bmiText: '22.5',
      category: 'Normal',
    });
  });

  test('classifies the unrounded BMI, not the displayed one', () => {
    const { bmiText, category } = evaluateInputs('200', '99.84'); // 24.96
    assert.deepEqual([bmiText, category], ['25.0', 'Normal']);
  });
});

describe('looksSwapped', () => {
  // [height, weight, expected, why]
  const cases = [
    ['65', '170', true, 'BMI 402.4, swapped 22.5'],
    ['45', '170', true, 'height out of range, swapped 15.6'],
    ['310', '240', true, 'height out of range, BMI 25'],
    ['６５，５', ' 172,5 ', true, 'full-width digits and decimal commas'],
    ['170', '65', false, 'an ordinary measurement'],
    ['150', '180', false, 'BMI 80 is high but possible'],
    ['20', '700', false, 'out of range either way'],
    ['50', '650', false, 'swapped height out of range'],
    ['1.7', '65', false, 'height in meters, not swapped'],

    // The BMI has to be above 100.
    ['120', '144', false, 'BMI exactly 100'],
    ['119', '141.61', false, 'BMI exactly 100, computed as 100.00000000000001'],
    ['120', '144.1', true, 'BMI just above 100'],

    // The swapped BMI has to be from 10 to 60.
    ['40', '200', true, 'swapped exactly 10'],
    ['16.9', '130', true, 'swapped exactly 10, computed as 9.999999999999998'],
    ['39.9', '200', false, 'swapped just below 10'],
    ['60', '100', true, 'swapped exactly 60'],
    ['29.4', '70', true, 'swapped exactly 60, computed as 60.00000000000001'],
    ['60.1', '100', false, 'swapped just above 60'],

    ['', '170', false, 'no height'],
    ['65', '   ', false, 'no weight'],
    ['', '', false, 'both empty'],
    ['abc', '170', false, 'height is not a number'],
    ['65', '170kg', false, 'weight is not a number'],
    ['-65', '170', false, 'negative height'],
    ['0', '170', false, 'height is zero'],
    ['65', '9'.repeat(400), false, 'a very long number'],
  ];
  for (const [height, weight, expected, why] of cases) {
    test(`looksSwapped is ${expected}: ${why}`, () => {
      assert.equal(looksSwapped(height, weight), expected);
    });
  }
});
