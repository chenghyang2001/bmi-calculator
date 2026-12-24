// Fixed eval: every question in eval-cases.json is typed into the page, and
// what the page shows must match the answer. The eval passes only at 100%.
//
// The answers were worked out with exact fractions, not copied from the app.
// When a question fails, fix the app, not the answer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { loadPage } from './helpers/page.mjs';

const MIN_QUESTIONS = 42; // raise it when adding questions; never lower it

const cases = JSON.parse(readFileSync(new URL('eval-cases.json', import.meta.url), 'utf8'));

// What the user sees: a hidden element counts as showing nothing.
function askPage({ height, weight }) {
  const page = loadPage();
  page.element('height').value = height;
  page.element('weight').value = weight;
  page.element('bmi-form').dispatch('submit');

  const shown = {};
  if (!page.element('error').hidden) shown.error = page.element('error').textContent;
  if (!page.element('result').hidden) {
    shown.bmi = page.element('bmi-value').textContent;
    shown.category = page.element('bmi-category').textContent;
  }
  return shown;
}

describe('fixed eval', () => {
  for (const { id, height, weight, ...answer } of cases) {
    test(`eval ${id}: ${JSON.stringify([height, weight])}`, () => {
      assert.deepEqual(askPage({ height, weight }), answer);
    });
  }

  test(`there are at least ${MIN_QUESTIONS} questions`, () => {
    assert.ok(cases.length >= MIN_QUESTIONS, `only ${cases.length} questions`);
  });

  test('eval ids are unique, and there are questions with a result and with an error', () => {
    assert.equal(new Set(cases.map(({ id }) => id)).size, cases.length);
    assert.ok(cases.some(({ category }) => category) && cases.some(({ error }) => error));
  });
});
