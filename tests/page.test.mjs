// Checks index.html: required elements, local-only scripts, and that the page
// is wired to src/bmi.js.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { loadPage, readPage } from './helpers/page.mjs';

const REQUIRED_IDS = [
  'bmi-form', 'height', 'weight', 'calculate',
  'error', 'result', 'bmi-value', 'bmi-category',
];

describe('markup', () => {
  const { markup, ids, scripts } = readPage();

  for (const id of REQUIRED_IDS) {
    test(`exactly one element #${id}`, () => {
      assert.equal(ids.filter((found) => found === id).length, 1);
    });
  }

  test('exactly one button #reset-btn', () => {
    const buttons = markup.match(/<button\b[^>]*>/gi) ?? [];
    const matches = buttons
      .filter((tag) => /\sid\s*=\s*(["']?)reset-btn\1(?=[\s>])/i.test(tag));
    assert.equal(matches.length, 1);
  });

  test('scripts are local classic scripts, so the page works from file://', () => {
    for (const { attributes, src } of scripts) {
      assert.doesNotMatch(attributes, /\stype\s*=\s*["']?module/i);
      if (src !== null) assert.doesNotMatch(src, /^([a-z][a-z0-9+.-]*:|\/)/i);
    }
  });
});

describe('behavior', () => {
  function submit(page, height, weight) {
    page.element('height').value = height;
    page.element('weight').value = weight;
    return page.element('bmi-form').dispatch('submit');
  }

  test('Calculate shows the BMI and category without leaving the page', () => {
    const page = loadPage();
    const event = submit(page, '170', '65');
    assert.equal(event.defaultPrevented, true);
    assert.equal(page.element('bmi-value').textContent, '22.5');
    assert.equal(page.element('bmi-category').textContent, 'Normal');
    assert.equal(page.element('result').hidden, false);
    assert.equal(page.element('error').hidden, true);
  });

  test('invalid input shows the error and hides an earlier result', () => {
    const page = loadPage();
    submit(page, '170', '65');
    submit(page, '1.7', '65');
    assert.equal(page.element('error').textContent, 'Height must be between 50 and 300 cm.');
    assert.equal(page.element('error').hidden, false);
    assert.equal(page.element('result').hidden, true);
  });

  test('Reset clears and hides the result and the error', () => {
    const page = loadPage();
    submit(page, '170', '65');
    page.element('bmi-form').dispatch('reset');
    for (const id of ['error', 'bmi-value', 'bmi-category']) {
      assert.equal(page.element(id).textContent, '');
    }
    assert.equal(page.element('result').hidden, true);
    assert.equal(page.element('error').hidden, true);
  });
});
