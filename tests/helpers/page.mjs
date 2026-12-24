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
// Pass the same `storage` to two pages to act out a reload or a second tab.
// `confirm` answers the browser's confirm dialog. `downloads` collects the
// { name, blob } of every file the page saves.
export function loadPage({ storage = fakeStorage(), confirm = () => true } = {}) {
  const { ids, scripts } = readPage();
  const elements = new Map(ids.map((id) => [id, fakeElement()]));
  const blobs = new Map();
  const downloads = [];
  const window = Object.assign(fakeElement(), { confirm });

  const context = vm.createContext({
    window,
    document: {
      getElementById: (id) => elements.get(id) ?? null,
      createElement() {
        const element = fakeElement();
        element.click = () => downloads.push({ name: element.download, blob: blobs.get(element.href) });
        return element;
      },
    },
    localStorage: storage,
    URL: {
      createObjectURL(blob) {
        const url = `blob:${blobs.size}`;
        blobs.set(url, blob);
        return url;
      },
      revokeObjectURL: () => {},
    },
    Blob,
    TextDecoder,
    setTimeout: () => {},
    console,
  });

  for (const { src, code } of scripts) {
    const source = src === null ? code : readFileSync(new URL(src, root), 'utf8');
    vm.runInContext(source, context, { filename: src ?? 'index.html', timeout: 1000 });
  }

  return { element: (id) => elements.get(id), window, downloads };
}

export function fakeStorage(entries = {}) {
  const items = new Map(Object.entries(entries));
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: (key) => { items.delete(key); },
  };
}

function fakeElement() {
  const listeners = [];
  return {
    value: '',
    textContent: '',
    hidden: false,
    children: [],
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    focus() {},
    click() { this.dispatch('click'); },
    addEventListener: (type, listener) => listeners.push([type, listener]),
    dispatch(type, properties = {}) {
      const event = { ...properties, type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      for (const [listenedType, listener] of listeners) {
        if (listenedType === type) listener(event);
      }
      return event;
    },
  };
}
