// Loads index.html without a browser: parses the markup with regular
// expressions and runs the page's scripts against a tiny fake DOM.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../../', import.meta.url);

export function readPage() {
  // Comments are not removed: telling them from a "<!--" in an attribute or a
  // style takes a real parser. page.test.mjs allows none in index.html.
  const html = readFileSync(new URL('index.html', root), 'utf8');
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
  return { html, markup, ids, scripts, scriptTagCount };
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
  let focusedId = null;
  for (const [id, element] of elements) element.focus = () => { focusedId = id; };
  const documentElement = fakeElement();
  const colorScheme = Object.assign(fakeElement(), { matches: systemDark });
  const windowEvents = fakeElement();
  const blobs = new Map();
  const downloads = [];

  const context = vm.createContext({
    document: {
      documentElement,
      getElementById: (id) => elements.get(id) ?? null,
      createElement(tag) {
        const element = Object.assign(fakeElement(), { tagName: tag.toUpperCase() });
        if (tag === 'a') {
          element.click = () => downloads.push({ name: element.download, blob: blobs.get(element.href) });
        }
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
    focusedId: () => focusedId, // the id last given focus() by a script, or null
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
    className: '',
    hidden: false,
    children: [],
    parentElement: null, // only known for elements that a script has added
    append(...nodes) {
      for (const node of nodes) node.parentElement = this;
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      for (const node of this.children) node.parentElement = null;
      this.children = [];
      this.append(...nodes);
    },
    closest(selector) {
      if (!/^\.[\w-]+$/.test(selector)) throw new Error(`unsupported selector: ${selector}`);
      if (this.className.split(' ').includes(selector.slice(1))) return this;
      return this.parentElement?.closest(selector) ?? null;
    },
    focus() {},
    click() { this.dispatch('click'); },
    setAttribute: (name, value) => attributes.set(name, String(value)),
    getAttribute: (name) => attributes.get(name) ?? null,
    dataset: {},
    addEventListener: (type, listener) => listeners.push([type, listener]),
    dispatch(type, properties = {}) {
      const event = { target: this, ...properties, type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      // Bubbles. The path is fixed first: a listener may remove the target.
      const path = [];
      for (let element = this; element !== null; element = element.parentElement) path.push(element);
      for (const element of path) element.notify(event);
      return event;
    },
    notify(event) {
      for (const [type, listener] of listeners) {
        if (type === event.type) listener(event);
      }
    },
  };
}
