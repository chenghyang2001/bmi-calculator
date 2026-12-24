// Checks index.html: required elements, local-only scripts, and that the page
// is wired to src/bmi.js.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { loadPage, readPage } from './helpers/page.mjs';

const srcDir = new URL('../src/', import.meta.url);

const REQUIRED_IDS = [
  'bmi-form', 'height', 'weight', 'calculate',
  'error', 'result', 'bmi-value', 'bmi-category',
];

describe('markup', () => {
  const { html, markup, ids, scripts, scriptTagCount } = readPage();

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

  // Until the scripts have loaded, Calculate submits the form natively. A named
  // field would then put the user's height or weight in the URL.
  test('no form field has a name, so a native submit sends no values', () => {
    const fields = markup.match(/<(input|select|textarea|button)\b[^>]*>/gi) ?? [];
    assert.ok(fields.length > 0, 'found no form fields');
    assert.deepEqual(fields.filter((tag) => /\sname\s*=/i.test(tag)), []);

    // Also looks at the whole page, not only at single tags, so that no odd way to
    // write a tag gets past it. Only the viewport <meta>, exactly as is, has a name.
    const rest = markup.replace('<meta name="viewport" content="width=device-width, initial-scale=1">', '');
    assert.doesNotMatch(rest, /(?<![\w-])name\s*=/i);
  });

  // The checks read index.html with regular expressions. A browser ignores these in
  // some places and not in others, so they could hide something from the checks.
  test('index.html has no comments, and no tags inside a script', () => {
    assert.doesNotMatch(html, /<!--/);
    for (const { code } of scripts) assert.doesNotMatch(code, /<[a-z/!]/i);
  });

  test('scripts are local classic scripts, so the page works from file://', () => {
    // Allow exact forms only: patterns that look for bad URLs miss odd spellings
    // such as <script/src=...> or a space before https://.
    for (const { attributes } of scripts) {
      assert.match(attributes, /^( src="src\/[\w-]+\.js")?$/);
    }
    // Every opening tag was parsed above, including any without a closing tag.
    assert.equal(scripts.length, scriptTagCount);
  });

  // Notes, imported files and localStorage are untrusted. The scripts show them
  // with textContent only, so nothing may turn text into HTML or code.
  test('no script turns text into HTML or code', () => {
    const files = readdirSync(srcDir).filter((name) => name.endsWith('.js'));
    const code = [...scripts.map((script) => script.code), ...files.map((name) => readFileSync(new URL(name, srcDir), 'utf8'))];
    for (const text of code) {
      assert.doesNotMatch(text, /innerHTML|outerHTML|insertAdjacentHTML|setHTML|document\.write|createContextualFragment|DOMParser|srcdoc|\beval\b|\bFunction\s*\(/);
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

  for (const id of ['height', 'weight']) {
    test(`editing ${id} hides the old result until the next Calculate`, () => {
      const page = loadPage();
      submit(page, '170', '65');
      page.element(id).value += '0';
      page.element(id).dispatch('input');
      assert.equal(page.element('result').hidden, true);
      submit(page, '170', '65');
      assert.equal(page.element('result').hidden, false);
    });
  }

  test('editing one field keeps the error, which may be about the other', () => {
    const page = loadPage();
    submit(page, '', '');
    page.element('height').value = '1';
    page.element('height').dispatch('input');
    assert.equal(page.element('error').hidden, false);
    assert.equal(page.element('error').textContent, 'Height is required. Weight is required.');
  });

  describe('swap hint', () => {
    const hintShown = (page) => !page.element('swap-hint').hidden;

    // A screen reader announces changes inside a live region that is already
    // there, so the hint starts hidden inside one that is not hidden itself.
    test('the swap hint starts hidden, in a live region between the error and the result', () => {
      const { markup } = readPage();
      const hint = markup.match(/<div role="status">\s*<p id="swap-hint" hidden>([^<]*)<\/p>\s*<\/div>/);
      assert.ok(hint, 'no swap hint in a visible live region');
      assert.equal(hint[1], 'Height and weight look swapped. Please check both fields.');
      assert.ok(markup.indexOf('id="error"') < hint.index && hint.index < markup.indexOf('id="result"'));
    });

    test('swapped values show the hint, and the result can still be saved', () => {
      const page = loadPage();
      submit(page, '65', '170');
      assert.equal(hintShown(page), true);
      assert.equal(page.element('bmi-value').textContent, '402.4');
      assert.equal(page.element('bmi-category').textContent, 'Obese');
      assert.equal(page.element('result').hidden, false);
      assert.equal(page.element('error').hidden, true);
      page.element('record-form').dispatch('submit');
      assert.equal(page.element('records-list').children.length, 1);
    });

    test('swapped values that are out of range show the hint and the usual error', () => {
      const page = loadPage();
      submit(page, '45', '170');
      assert.equal(hintShown(page), true);
      assert.equal(page.element('error').textContent, 'Height must be between 50 and 300 cm.');
      assert.equal(page.element('error').hidden, false);
      assert.equal(page.element('result').hidden, true);
    });

    for (const [height, weight] of [['170', '65'], ['', '']]) {
      test(`calculating ${JSON.stringify([height, weight])} hides an earlier swap hint`, () => {
        const page = loadPage();
        submit(page, '65', '170');
        assert.equal(hintShown(page), true);
        submit(page, height, weight);
        assert.equal(hintShown(page), false);
      });
    }

    for (const id of ['height', 'weight']) {
      test(`editing ${id} hides the swap hint`, () => {
        const page = loadPage();
        submit(page, '65', '170');
        assert.equal(hintShown(page), true);
        page.element(id).dispatch('input');
        assert.equal(hintShown(page), false);
      });
    }

    test('Reset hides the swap hint', () => {
      const page = loadPage();
      submit(page, '65', '170');
      assert.equal(hintShown(page), true);
      page.element('bmi-form').dispatch('reset');
      assert.equal(hintShown(page), false);
    });

    test('switching units hides the swap hint and keeps the result', () => {
      const page = loadPage();
      submit(page, '65', '170');
      assert.equal(hintShown(page), true);
      page.element('unit-imperial').click();
      assert.equal(hintShown(page), false);
      assert.equal(page.element('result').hidden, false);
    });

    test('imperial never shows the swap hint, even for the same measurements', () => {
      const page = loadPage();
      page.element('unit-imperial').click();
      // About 65 cm and 170 kg, which does show the hint in metric.
      for (const [id, value] of [['height-ft', '2'], ['height-in', '1.6'], ['weight-lb', '374.8']]) {
        page.element(id).value = value;
        page.element(id).dispatch('input');
      }
      page.element('bmi-form').dispatch('submit');
      assert.equal(page.element('result').hidden, false);
      assert.equal(hintShown(page), false);
      page.element('unit-metric').click();
      page.element('bmi-form').dispatch('submit');
      assert.equal(hintShown(page), true);
    });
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
