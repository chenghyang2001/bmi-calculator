// Loads index.html without a browser: parses the markup with regular
// expressions and runs the page's scripts against a tiny fake DOM.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../../', import.meta.url);

export function readPage() {
  const html = readFileSync(new URL('index.html', root), 'utf8')
    // Comments end where a browser ends them: <!--> is a whole comment, and a
    // "<!--" inside a script is not a comment.
    .replace(/(<script\b[^>]*>[\s\S]*?<\/script\s*>)|<!--(?:-?>|[\s\S]*?(?:--!?>|$))/gi, (_, script) => script ?? '');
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
// storage:        the localStorage itself; give two pages the same one to act
//                 out a reload or a second tab
// systemDark:     whether the operating system uses a dark theme
// storageBlocked: makes localStorage throw, as some browser settings do
// confirm:        answers the browser's confirm dialog
export function loadPage({
  saved = {},
  storage = fakeStorage(saved),
  systemDark = false,
  storageBlocked = false,
  confirm = () => true,
} = {}) {
  const { ids, scripts } = readPage();
  const elements = new Map(ids.map((id) => [id, fakeElement()]));
  const documentElement = fakeElement();
  const colorScheme = Object.assign(fakeElement(), { matches: systemDark });
  const windowEvents = fakeElement();
  const blobs = new Map();
  const downloads = [];

  const context = vm.createContext({
    document: {
      documentElement,
      getElementById: (id) => elements.get(id) ?? null,
      createElement() {
        const element = fakeElement();
        element.click = () => downloads.push({ name: element.download, blob: blobs.get(element.href) });
        return element;
      },
    },
    matchMedia(query) {
      if (query !== '(prefers-color-scheme: dark)') throw new Error(`unsupported media query: ${query}`);
      return colorScheme;
    },
    get localStorage() {
      if (storageBlocked) throw new Error('localStorage is blocked');
      return storage;
    },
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
    addEventListener: windowEvents.addEventListener,
    confirm,
    setTimeout: () => {},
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
    downloads, // the { name, blob } of every file the page saved
    // Another tab changed localStorage; key is null when it was emptied.
    storageChanged: (key) => windowEvents.dispatch('storage', { key }),
    setSystemDark(matches) {
      colorScheme.matches = matches;
      colorScheme.dispatch('change');
    },
  };
}

export function fakeStorage(saved = {}) {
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
    children: [],
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    focus() {},
    click() { this.dispatch('click'); },
    setAttribute: (name, value) => attributes.set(name, String(value)),
    getAttribute: (name) => attributes.get(name) ?? null,
    dataset: {},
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
