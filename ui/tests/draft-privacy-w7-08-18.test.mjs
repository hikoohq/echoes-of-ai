import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { build as esbuild } from "esbuild";
import { DEFAULT_UI_PREFERENCES } from "@hikoo-core/ai-law-contracts";

let cachedBundlePromise;
function loadBundle() {
  if (cachedBundlePromise) return cachedBundlePromise;
  cachedBundlePromise = (async () => {
    const resolveDir = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
    const plugin = {
      name: "echoes-test-stubs",
      setup(b) {
        b.onResolve({ filter: /^(react|react\/jsx-runtime|react-dom|react-dom\/client|react-dom\/server)$/ }, (args) => ({
          path: import.meta.resolve(args.path),
          external: true,
        }));
        b.onResolve({ filter: /^@hikoo-core\/ai-weaver-ui\/terminal$/ }, () => ({
          path: "terminal-stub",
          namespace: "terminal-stub",
        }));
        b.onLoad({ filter: /.*/, namespace: "terminal-stub" }, () => ({
          contents: "export function CliWorkbench() { return null; }",
          loader: "js",
        }));
      },
    };
    const built = await esbuild({
      stdin: {
        contents: [
          'export { PaperToastProvider, UiBridgeProvider } from "@hikoo-core/ai-weaver-ui/react";',
          'export { EchoesApp } from "./EchoesApp.tsx";',
        ].join("\n"),
        resolveDir,
        loader: "ts",
      },
      bundle: true,
      write: false,
      format: "esm",
      platform: "node",
      jsx: "automatic",
      plugins: [plugin],
    });
    return import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);
  })();
  return cachedBundlePromise;
}

class FakeNode {
  constructor(nodeType, nodeName, ownerDocument, text = "") {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this._text = text;
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i >= 0 ? this.parentNode.childNodes[i + 1] ?? null : null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i > 0 ? this.parentNode.childNodes[i - 1] ?? null : null;
  }
  get isConnected() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur === this.ownerDocument || cur === this.ownerDocument?.documentElement;
  }
  get nodeValue() { return this._text; }
  set nodeValue(v) { this._text = String(v ?? ""); }
  get textContent() {
    return this.nodeType === 3 ? this._text : this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    if (this.nodeType === 3) {
      this._text = String(v ?? "");
    } else {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      if (v) this.appendChild(new FakeNode(3, "#text", this.ownerDocument, String(v)));
    }
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child, before) {
    if (!before) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(before);
    child.parentNode = this;
    if (idx < 0) this.childNodes.push(child);
    else this.childNodes.splice(idx, 0, child);
    return child;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n === "string") this.appendChild(new FakeNode(3, "#text", this.ownerDocument, n));
      else if (n) this.appendChild(n);
    }
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class FakeElement extends FakeNode {
  constructor(tag, ownerDocument) {
    super(1, tag.toUpperCase(), ownerDocument);
    this.tagName = tag.toUpperCase();
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
    this.attrs = new Map();
    this.dataset = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this.disabled = false;
    this.value = "";
    this.checked = false;
    this.inert = false;
    this.scrollTop = 0;
    this.clientWidth = 1024;
    this.offsetWidth = 1024;
  }
  get id() { return this.attrs.get("id") ?? ""; }
  set id(v) { this.attrs.set("id", String(v)); }
  get name() { return this.attrs.get("name") ?? ""; }
  set name(v) { this.attrs.set("name", String(v)); }
  get className() { return this.attrs.get("class") ?? ""; }
  set className(v) { this.attrs.set("class", String(v)); }
  get type() { return this.attrs.get("type") ?? ""; }
  set type(v) { this.attrs.set("type", String(v)); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.get(k) ?? null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  addEventListener() {}
  removeEventListener() {}
  focus() {}
  blur() {}
  select() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { left: 0, top: 0, right: 320, bottom: 40, width: 320, height: 40 }; }
  closest() { return null; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  querySelectorAll(sel) {
    if (sel.startsWith("#")) return this.findAll((el) => el.id === sel.slice(1));
    return [];
  }
  findAll(pred) {
    const out = [];
    const walk = (n) => {
      if (n instanceof FakeElement && pred(n)) out.push(n);
      for (const c of n.childNodes) walk(c);
    };
    walk(this);
    return out;
  }
}

class FakeDocument extends FakeNode {
  constructor() {
    super(9, "#document", null);
    this.activeElement = null;
    this.hidden = false;
    this.documentElement = new FakeElement("html", this);
    this.body = new FakeElement("body", this);
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
    this.defaultView = null;
  }
  createElement(tag) { return new FakeElement(tag, this); }
  createElementNS(_ns, tag) { return new FakeElement(tag, this); }
  createTextNode(text) { return new FakeNode(3, "#text", this, text); }
  createDocumentFragment() { return new FakeNode(11, "#document-fragment", this); }
  getElementById(id) { return this.body.findAll((el) => el.id === id)[0] ?? null; }
  querySelector(sel) { return this.body.querySelector(sel); }
  querySelectorAll(sel) { return this.body.querySelectorAll(sel); }
  addEventListener() {}
  removeEventListener() {}
}

async function withFakeDom(fn) {
  const doc = new FakeDocument();
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const raf = (cb) => setTimeout(() => cb(Date.now()), 0);
  const cancelRaf = (id) => clearTimeout(id);
  class FakeIFrame extends FakeElement {}
  const store = new Map();
  const localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); },
  };
  const win = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 800,
    location: { hash: "", search: "", href: "http://localhost/" },
    localStorage,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLIFrameElement: FakeIFrame,
    HTMLInputElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    HTMLSelectElement: FakeElement,
    SVGElement: FakeElement,
    requestAnimationFrame: raf,
    cancelAnimationFrame: cancelRaf,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  doc.defaultView = win;
  const keys = [
    "window", "document", "localStorage", "Node", "Element", "HTMLElement", "HTMLIFrameElement",
    "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "SVGElement",
    "requestAnimationFrame", "cancelAnimationFrame", "IS_REACT_ACT_ENVIRONMENT",
  ];
  const saved = new Map();
  for (const k of keys) if (k in globalThis) saved.set(k, globalThis[k]);
  Object.assign(globalThis, {
    window: win,
    document: doc,
    localStorage,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLIFrameElement: FakeIFrame,
    HTMLInputElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    HTMLSelectElement: FakeElement,
    SVGElement: FakeElement,
    requestAnimationFrame: raf,
    cancelAnimationFrame: cancelRaf,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  try {
    return await fn({ container, doc });
  } finally {
    for (const k of keys) {
      if (saved.has(k)) globalThis[k] = saved.get(k);
      else delete globalThis[k];
    }
  }
}

const reactProps = (el) => {
  const k = Object.keys(el).find((key) => key.startsWith("__reactProps$"));
  return k ? el[k] : {};
};

const flush = async (ms = 20) => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, ms));
};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSession(overrides = {}) {
  return {
    echoKey: "rec:s1",
    sourceKind: "standalone",
    recordId: "s1",
    targetId: "codex-cli",
    nativeSessionId: "nat-1",
    title: "Alpha Session",
    active: false,
    nodeId: "local",
    indexed: true,
    updatedAt: "2026-12-27T08:00:00.000Z",
    tags: ["old-tag"],
    note: "old note",
    ...overrides,
  };
}

test("W7-08: search failure clears previous keyword hits, shows retryable error state, and Refresh recovers active query", async () => {
  const { PaperToastProvider, UiBridgeProvider, EchoesApp } = await loadBundle();
  const s1 = makeSession({ echoKey: "rec:alpha", recordId: "alpha", title: "Alpha Session" });
  const s2 = makeSession({ echoKey: "rec:beta", recordId: "beta", title: "Beta Session" });
  let failBeta = true;
  const searchCalls = [];

  const bridge = {
    platform: "darwin",
    nodeId: "local",
    invoke: async (method, params) => {
      if (method === "echoes.catalog") return { workspaces: [], harnesses: [], identities: [] };
      if (method === "echoes.list") return { items: [s1, s2], tags: ["old-tag"], warnings: [] };
      if (method === "echoes.search") {
        searchCalls.push(params.query);
        if (params.query === "alpha") {
          return {
            hits: [{
              echoKey: s1.echoKey,
              sourceKind: "standalone",
              recordId: "alpha",
              targetId: "codex-cli",
              title: "Alpha Session",
              tags: [],
              snippet: "alpha hit snippet",
              matchField: "content",
              live: true,
            }],
            warnings: [],
          };
        }
        if (params.query === "beta") {
          if (failBeta) throw new Error("search index busy");
          return {
            hits: [{
              echoKey: s2.echoKey,
              sourceKind: "standalone",
              recordId: "beta",
              targetId: "codex-cli",
              title: "Beta Session",
              tags: [],
              snippet: "beta hit snippet",
              matchField: "content",
              live: true,
            }],
            warnings: [],
          };
        }
        return { hits: [], warnings: [] };
      }
      return {};
    },
    onEvent: () => () => {},
    getPreferences: async () => DEFAULT_UI_PREFERENCES,
    setPreferences: async (patch) => ({ ...DEFAULT_UI_PREFERENCES, ...patch }),
    onPreferencesChange: () => () => {},
  };

  await withFakeDom(async ({ container }) => {
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          createElement(UiBridgeProvider, { bridge }, createElement(PaperToastProvider, null, createElement(EchoesApp))),
        );
        await flush();
      });

      const findSearchInput = () =>
        container.findAll((el) => el.tagName === "INPUT").find((el) => el.getAttribute("type") === "search" || el.getAttribute("placeholder")?.includes("检索"));
      const searchInput = findSearchInput();
      assert.ok(searchInput, "search input should exist");

      await act(async () => {
        reactProps(searchInput).onChange?.({ target: { value: "alpha" }, currentTarget: { value: "alpha" } });
      });
      await act(async () => {
        await flush(260);
      });
      assert.deepEqual(searchCalls, ["alpha"]);
      assert.equal(container.textContent.includes("alpha hit snippet"), true, "alpha search should display alpha hit");

      await act(async () => {
        reactProps(findSearchInput()).onChange?.({ target: { value: "beta" }, currentTarget: { value: "beta" } });
      });
      await act(async () => {
        await flush(260);
      });

      assert.equal(container.textContent.includes("alpha hit snippet"), false, "failed beta search must NOT keep showing previous alpha hits");
      assert.equal(container.textContent.includes("Alpha Session"), false, "failed beta search must NOT fall back to unfiltered list");
      assert.equal(container.textContent.includes("搜索会话失败"), true, "failed search must show actionable error state");

      failBeta = false;
      const refreshBtn = container.findAll((el) => el.tagName === "BUTTON").find((btn) => btn.textContent.trim() === "刷新");
      assert.ok(refreshBtn, "Refresh button should exist");

      await act(async () => {
        reactProps(refreshBtn).onClick?.();
      });
      await act(async () => {
        await flush(260);
      });

      assert.equal(searchCalls.filter((q) => q === "beta").length >= 2, true, "Refresh must re-run active non-empty query");
      assert.equal(container.textContent.includes("beta hit snippet"), true, "Refresh should recover beta hits");
    } finally {
      await act(async () => { root.unmount(); });
    }
  });
});

test("W7-18: slow echoes.list response from background auto-index does not revert newly saved note/tags while updating other sessions", async () => {
  const { PaperToastProvider, UiBridgeProvider, EchoesApp } = await loadBundle();
  const s1Initial = makeSession({ echoKey: "rec:s1", recordId: "s1", title: "Session One", note: "old note", tags: ["old-tag"] });
  const s2Initial = makeSession({ echoKey: "rec:s2", recordId: "s2", title: "Session Two", note: "", tags: [] });
  let listCount = 0;
  let metaUpdateCalls = 0;
  const slowListDeferred = deferred();
  const eventHandlers = new Map();
  const emitEvent = (topic, payload) => {
    for (const fn of eventHandlers.get(topic) ?? []) fn(payload);
  };
  let serverS1Meta = { tags: ["old-tag"], note: "old note" };

  const bridge = {
    platform: "darwin",
    nodeId: "local",
    invoke: async (method, params) => {
      if (method === "echoes.catalog") return { workspaces: [], harnesses: [], identities: [] };
      if (method === "echoes.list") {
        listCount += 1;
        if (listCount === 1) return { items: [s1Initial, s2Initial], tags: ["old-tag"], warnings: [] };
        if (listCount === 2) return await slowListDeferred.promise;
        return {
          items: [
            { ...s1Initial, tags: [...serverS1Meta.tags], ...(serverS1Meta.note ? { note: serverS1Meta.note } : { note: undefined }) },
            { ...s2Initial, title: "Session Two Updated" },
          ],
          tags: [...serverS1Meta.tags],
          warnings: [],
        };
      }
      if (method === "echoes.history") {
        return { echoKey: params.echoKey, source: "live", nodeId: "local", messages: [], truncated: false };
      }
      if (method === "echoes.meta.update") {
        metaUpdateCalls += 1;
        const nextTags = params.tags !== undefined ? params.tags : serverS1Meta.tags;
        const nextNote = params.note !== undefined ? (params.note.trim() ? params.note : undefined) : serverS1Meta.note;
        serverS1Meta = { tags: nextTags, ...(nextNote ? { note: nextNote } : {}) };
        emitEvent("hikoo.echoes-of-ai.changed", { echoKey: params.echoKey });
        return { echoKey: params.echoKey, meta: serverS1Meta };
      }
      return {};
    },
    onEvent: (topic, fn) => {
      let set = eventHandlers.get(topic);
      if (!set) {
        set = new Set();
        eventHandlers.set(topic, set);
      }
      set.add(fn);
      return () => set.delete(fn);
    },
    getPreferences: async () => DEFAULT_UI_PREFERENCES,
    setPreferences: async (patch) => ({ ...DEFAULT_UI_PREFERENCES, ...patch }),
    onPreferencesChange: () => () => {},
  };

  await withFakeDom(async ({ container }) => {
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          createElement(UiBridgeProvider, { bridge }, createElement(PaperToastProvider, null, createElement(EchoesApp))),
        );
        await flush();
      });

      const cardBtn = container.findAll((el) => el.tagName === "BUTTON").find((el) => el.textContent.includes("Session One"));
      assert.ok(cardBtn);
      await act(async () => {
        reactProps(cardBtn).onClick?.();
        await flush();
      });

      const metaTabBtn = container.findAll((el) => el.tagName === "BUTTON").find((el) => el.textContent.includes("信息与备注"));
      assert.ok(metaTabBtn);
      await act(async () => {
        reactProps(metaTabBtn).onClick?.();
        await flush();
      });

      const findNoteInput = () =>
        container.findAll((el) => el.tagName === "INPUT").find((el) => el.getAttribute("placeholder")?.includes("备注"));
      assert.equal(findNoteInput()?.value, "old note");

      await act(async () => {
        emitEvent("hikoo.echoes-of-ai.changed", {
          indexChanged: true,
          indexState: { running: false, mode: "auto", processed: 2, total: 2 },
        });
        await flush(150);
      });
      assert.equal(listCount, 2);

      await act(async () => {
        reactProps(findNoteInput()).onChange?.({ target: { value: "brand new note" } });
        await flush();
      });
      const saveBtn = container.findAll((el) => el.tagName === "BUTTON").find((btn) => btn.getAttribute("data-action") === "page-save");
      assert.ok(saveBtn);
      await act(async () => {
        reactProps(saveBtn).onClick?.();
        await flush();
      });
      assert.equal(metaUpdateCalls, 1);
      assert.equal(findNoteInput()?.value, "brand new note");

      await act(async () => {
        slowListDeferred.resolve({
          items: [
            { ...s1Initial, note: "old note", tags: ["old-tag"] },
            { ...s2Initial, title: "Session Two Updated" },
          ],
          tags: ["old-tag"],
          warnings: [],
        });
        await flush();
      });

      assert.equal(findNoteInput()?.value, "brand new note", "slow echoes.list response must NOT revert newly saved note");
      assert.equal(container.textContent.includes("Session Two Updated"), true, "other sessions must still update normally");
    } finally {
      await act(async () => { root.unmount(); });
    }
  });
});
