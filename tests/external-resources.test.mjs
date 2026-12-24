// Nothing on the page may load from another server: a request would tell that
// server who opened the page, and could carry a height or weight. Scripts have
// their own, stricter rule in page.test.mjs.
//
// These rules allow known-good forms instead of looking for bad ones, and look at
// the whole text instead of single tags, so odd spellings do not get past them.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readPage } from './helpers/page.mjs';

const { markup } = readPage();
const srcDir = new URL('../src/', import.meta.url);

// A relative path without a scheme, or a place on this page.
const LOCAL = /^(#[\w-]*|[\w-][\w./-]*)$/;

// `text` is CSS, or HTML with CSS in it.
function assertLocalCss(text) {
  // CSS allows any letter to be written as an escape: \75rl( is url(.
  const css = text.replace(/\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi, (_, hex, char) =>
    (hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10FFFF)) : char));
  assert.doesNotMatch(css, /@import/i, 'link the style sheet from index.html instead');
  assert.doesNotMatch(css, /(image-set|(?<![\w-])src)\(/i, 'use url() instead');
  for (const [, address] of css.matchAll(/url\(([^)]*)/gi)) {
    assert.match(address.trim().replace(/^(["'])(.*)\1$/, '$2'), LOCAL, 'url() is not a local file');
  }
}

test('attributes in index.html load only local files', () => {
  const loading = /(?<![\w-])(src|srcset|imagesrcset|href|poster|data|background|action|formaction|ping|manifest)\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/gi;
  const values = [...markup.matchAll(loading)].map((match) => match[2].replace(/^(["'])(.*)\1$/, '$2'));
  assert.ok(values.length > 0, 'found no attributes');
  for (const value of values) assert.match(value, LOCAL);
});

test('index.html has no element that embeds or redirects to another page', () => {
  assert.doesNotMatch(markup, /<(iframe|frame|object|embed|base|portal)\b|http-equiv/i);
});

// In an attribute, &#117;rl( is url(. The references allowed here can't spell an address.
test('index.html has only harmless character references', () => {
  assert.doesNotMatch(markup, /&(?!(amp|lt|gt|quot|nbsp);)[#a-z]/i);
});

test('the CSS in index.html loads only local files', () => assertLocalCss(markup));

for (const name of readdirSync(srcDir).filter((file) => file.endsWith('.css'))) {
  test(`src/${name} loads only local files`, () => assertLocalCss(readFileSync(new URL(name, srcDir), 'utf8')));
}
