// Loads index.html without a browser: parses the markup with regular
// expressions and runs the page's scripts against a tiny fake DOM.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../../', import.meta.url);

export function readPage() {
  const html = readFileSync(new URL('index.html', root), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .map(([, attributes, code]) => ({
      attributes,
      src: attributes.match(/\ssrc\s*=\s*["']?([^"'\s>]+)/i)?.[1] ?? null,
      code,
    }));
  const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
  const ids = [...markup.matchAll(/<[a-z][^>]*?\sid\s*=\s*["']?([^"'\s>]+)/gi)]
    .map((match) => match[1]);
  const scriptTagCount = (html.match(/<script\b/gi) ?? []).length;
  return { markup, ids, scripts, scriptTagCount };
}

// Runs the page scripts in order. Only ids present in the markup resolve, so
// a script that looks up a missing element fails as it would in a browser.
export function loadPage() {
  const { ids, scripts } = readPage();
  const elements = new Map(ids.map((id) => [id, fakeElement()]));
  const context = vm.createContext({
    document: { getElementById: (id) => elements.get(id) ?? null },
    console,
  });

  for (const { src, code } of scripts) {
    const source = src === null ? code : readFileSync(new URL(src, root), 'utf8');
    vm.runInContext(source, context, { filename: src ?? 'index.html', timeout: 1000 });
  }

  return { element: (id) => elements.get(id) };
}

function fakeElement() {
  const listeners = [];
  const attributes = new Map();
  return {
    value: '',
    textContent: '',
    hidden: false,
    setAttribute: (name, value) => attributes.set(name, String(value)),
    getAttribute: (name) => attributes.get(name) ?? null,
    addEventListener: (type, listener) => listeners.push([type, listener]),
    dispatch(type) {
      const event = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      for (const [listenedType, listener] of listeners) {
        if (listenedType === type) listener(event);
      }
      return event;
    },
  };
}
