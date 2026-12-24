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
//
// saved:          what localStorage holds before the page loads
// systemDark:     whether the operating system uses a dark theme
// storageBlocked: makes localStorage throw, as some browser settings do
export function loadPage({ saved = {}, systemDark = false, storageBlocked = false } = {}) {
  const { ids, scripts } = readPage();
  const elements = new Map(ids.map((id) => [id, fakeElement()]));
  const documentElement = fakeElement();
  const colorScheme = Object.assign(fakeElement(), { matches: systemDark });
  const storage = fakeStorage(saved);
  const context = vm.createContext({
    document: { documentElement, getElementById: (id) => elements.get(id) ?? null },
    matchMedia(query) {
      if (query !== '(prefers-color-scheme: dark)') throw new Error(`unsupported media query: ${query}`);
      return colorScheme;
    },
    get localStorage() {
      if (storageBlocked) throw new Error('localStorage is blocked');
      return storage;
    },
    console,
  });
  context.window = context;

  for (const { src, code } of scripts) {
    const source = src === null ? code : readFileSync(new URL(src, root), 'utf8');
    vm.runInContext(source, context, { filename: src ?? 'index.html', timeout: 1000 });
  }

  return {
    element: (id) => elements.get(id),
    documentElement,
    storage,
    setSystemDark(matches) {
      colorScheme.matches = matches;
      colorScheme.dispatch('change');
    },
  };
}

function fakeStorage(saved) {
  const items = new Map(Object.entries(saved));
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: (key) => { items.delete(key); },
    entries: () => Object.fromEntries(items), // for assertions only
  };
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
    dataset: {},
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
