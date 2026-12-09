import "@testing-library/jest-dom/vitest";

// Node 26 defines `globalThis.localStorage` as an own property whose value is
// `undefined` unless --localstorage-file is passed. Vitest's jsdom environment
// does not override existing globals, so stores that read storage at module
// load see `undefined`. Install a plain in-memory Storage shim once here.
// Do not add per-test guards — this file is the single fix point.
if (typeof globalThis.localStorage === "undefined") {
  const store = new Map<string, string>();
  const shim: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k) => (store.has(k) ? store.get(k)! : null),
    key: (i) => [...store.keys()][i] ?? null,
    removeItem: (k) => {
      store.delete(k);
    },
    setItem: (k, v) => {
      store.set(k, String(v));
    },
  };
  Object.defineProperty(globalThis, "localStorage", { value: shim, configurable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: shim, configurable: true });
}
