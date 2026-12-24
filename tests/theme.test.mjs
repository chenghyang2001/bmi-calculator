// Dark mode: the toggle's behavior, and the rules that keep every color in
// src/theme.css readable in both themes.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { loadPage, readPage } from './helpers/page.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

describe('theme toggle', () => {
  const KEY = 'bmi-theme';
  const label = (page) => page.element('theme-toggle').textContent;
  const click = (page) => page.element('theme-toggle').dispatch('click');

  for (const [systemDark, expected] of [[false, 'Use dark mode'], [true, 'Use light mode']]) {
    test(`first visit follows a ${systemDark ? 'dark' : 'light'} system and saves nothing`, () => {
      const page = loadPage({ systemDark });
      assert.equal(page.documentElement.dataset.theme, undefined);
      assert.equal(label(page), expected);
      assert.equal(page.element('theme-toggle').hidden, false);
      assert.deepEqual(page.storage.entries(), {});
    });
  }

  test('a choice is applied, saved, and still there on the next visit', () => {
    const page = loadPage();
    click(page);
    assert.equal(page.documentElement.dataset.theme, 'dark');
    assert.equal(label(page), 'Use light mode');
    assert.deepEqual(page.storage.entries(), { [KEY]: 'dark' });

    const next = loadPage({ saved: page.storage.entries() });
    assert.equal(next.documentElement.dataset.theme, 'dark');
    assert.equal(label(next), 'Use light mode');
  });

  test('switching back to the system theme follows the system again', () => {
    const page = loadPage({ systemDark: true, saved: { [KEY]: 'light' } });
    assert.equal(page.documentElement.dataset.theme, 'light');
    click(page);
    assert.equal(page.documentElement.dataset.theme, undefined);
    assert.deepEqual(page.storage.entries(), {});
    page.setSystemDark(false);
    assert.equal(label(page), 'Use dark mode');
  });

  test('a system change does not override the choice', () => {
    const page = loadPage({ saved: { [KEY]: 'light' } });
    page.setSystemDark(true);
    assert.equal(page.documentElement.dataset.theme, 'light');
    assert.equal(label(page), 'Use dark mode');
  });

  test('an unknown saved value is ignored', () => {
    const page = loadPage({ saved: { [KEY]: 'purple' } });
    assert.equal(page.documentElement.dataset.theme, undefined);
    assert.equal(label(page), 'Use dark mode');
  });

  test('works without storage, and so does the calculator', () => {
    const page = loadPage({ storageBlocked: true });
    click(page);
    assert.equal(page.documentElement.dataset.theme, 'dark');
    click(page);
    assert.equal(page.documentElement.dataset.theme, undefined);

    page.element('height').value = '170';
    page.element('weight').value = '65';
    page.element('bmi-form').dispatch('submit');
    assert.equal(page.element('bmi-value').textContent, '22.5');
  });

  test('switching keeps the inputs and the result', () => {
    const page = loadPage();
    page.element('height').value = '170';
    page.element('weight').value = '65';
    page.element('bmi-form').dispatch('submit');
    click(page);
    assert.equal(page.element('height').value, '170');
    assert.equal(page.element('result').hidden, false);
    assert.equal(page.storage.entries()[KEY], 'dark');
  });

  test('theme.js is in <head>, so the saved theme applies before the first paint', () => {
    const [head] = read('index.html').split('</head>');
    assert.ok(head.includes('<script src="src/theme.js"></script>'));
  });

  test('without JavaScript the button stays hidden', () => {
    const tag = readPage().markup.match(/<button id="theme-toggle"[^>]*>/)?.[0];
    assert.match(tag, /\shidden>/);
  });
});

describe('theme colors', () => {
  const themeCss = read('src/theme.css');
  const colors = new Map(
    [...themeCss.matchAll(/(--[\w-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\);/g)]
      .map(([, name, light, dark]) => [name, { light, dark }]),
  );

  test('every variable has a light and a dark color', () => {
    const defined = [...themeCss.matchAll(/^\s*(--[\w-]+):/gm)].map((match) => match[1]);
    assert.ok(defined.length > 0);
    assert.deepEqual([...colors.keys()], defined);
  });

  // [text or border, background, WCAG 2 AA minimum]
  const pairs = [
    ['--ink', '--page', 4.5],
    ['--ink', '--surface', 4.5],
    ['--ink', '--hover', 4.5],
    ['--muted', '--surface', 4.5],
    ['--accent', '--surface', 4.5],
    ['--accent', '--hover', 4.5],
    ['--on-accent', '--accent', 4.5],
    ['--on-accent', '--accent-hover', 4.5],
    ['--error', '--surface', 4.5],
    ['--error', '--hover', 4.5],
    ['--line', '--surface', 3],
  ];
  for (const theme of ['light', 'dark']) {
    for (const [front, back, minimum] of pairs) {
      test(`${theme}: ${front} on ${back} has contrast of at least ${minimum}`, () => {
        const ratio = contrast(colors.get(front)[theme], colors.get(back)[theme]);
        assert.ok(ratio >= minimum, `contrast is ${ratio.toFixed(2)}`);
      });
    }
  }

  // Everything that can style the page, except theme.css's own definitions.
  const styles = new Map([
    ['index.html', [...read('index.html').matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n')],
    ...readdirSync(new URL('src/', root))
      .filter((name) => name.endsWith('.css'))
      .map((name) => [`src/${name}`, read(`src/${name}`)]),
  ]);

  for (const [file, css] of styles) {
    test(`${file} uses only colors and variables defined in src/theme.css`, () => {
      const used = [...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1]);
      assert.deepEqual(used.filter((name) => !colors.has(name)), [], 'undefined variables');

      // theme.css's own light-dark() definitions are the one place for colors.
      const definitions = file === 'src/theme.css' ? /^\s*--[\w-]+:\s*light-dark\([^;]*;/gm : /(?!)/g;
      const declarations = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(definitions, '');
      const fixed = declarations.match(/:[^;{}]*(#[0-9a-f]{3,8}\b|\b(rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\(|\b(white|black)\b)[^;{}]*;/gi) ?? [];
      assert.deepEqual(fixed, [], 'fixed colors do not adapt to dark mode');
    });
  }

  test('stylesheets are local files', () => {
    const links = readPage().markup.match(/<link\b[^>]*>/gi) ?? [];
    assert.ok(links.length > 0);
    for (const link of links) {
      assert.match(link, /^<link rel="stylesheet" href="src\/[\w-]+\.css">$/);
    }
  });
});

// WCAG 2 contrast ratio of two #rrggbb colors.
function contrast(a, b) {
  const [darker, lighter] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (lighter + 0.05) / (darker + 0.05);
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
