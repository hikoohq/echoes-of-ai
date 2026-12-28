import { strict as assert } from "node:assert";
import { EventEmitter, once } from "node:events";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  forbidden, HISTORIAN_COMING_SOON_CODE, notFound, unavailable, type HarnessMessage, type HistorianJobSnapshot, type HistorianSource, type KnowledgeEntryDetail,
  type PluginHostBridge, type RpcCallContext, type SessionRecordSummary,
} from "@hikoo-core/ai-law-contracts";
import { createWorkspace, globalKnowledgeDir, normalizeUserTags, patchGlobalHistorianConfig, readUserTagsFile, userTagKey, userTagsPath, writeGroup, writeResource, writeWorkspaceFile } from "@hikoo-core/ai-scroll-spec";
import { PLUGIN_ID } from "./contract.js";
import type { EchoesAutoIndexOptions } from "./auto-indexer.js";
import { createEchoesOfAiPlugin, echoesOfAiPlugin } from "./plugin.js";
import { groupSessionGenerations } from "./session-generations.js";
import { extractPlainText, rankSearchHits } from "./search.js";
import { EchoesStore, MAX_INDEX_TEXT_CHARS } from "./store.js";
import type { EchoCatalogResponse, EchoContinueResponse, EchoHandoffToRelayResponse, EchoHistorianConfigResponse, EchoHistoryResponse, EchoIndexState, EchoListResponse,
  EchoSearchResponse, EchoTurnOutcome, EchoSourcesStatusResponse, HandoffPreviewResponse } from "./types.js";

const UI: RpcCallContext = { callerKind: "ui", callerId: PLUGIN_ID };
const GROUPS: RpcCallContext = { callerKind: "plugin", callerId: "hikoo.as-ai-has-written" };
const WORKSPACE: SessionRecordSummary = { sourceKind: "workspace", recordId: "r-a", workspaceId: "ws-a", memberId: "dev",
  targetId: "codex-cli", nativeSessionId: "native-a" };
const SOLO: SessionRecordSummary = { sourceKind: "standalone", recordId: "r-solo", targetId: "codex-cli", nativeSessionId: "native-solo" };
const NATIVE: SessionRecordSummary = { sourceKind: "native", targetId: "codex-cli", nativeSessionId: "native-ext", harnessId: "codex", cwd: "relative" };
const message = (id: string, text: string): HarnessMessage => ({ id, role: "assistant", parts: [{ type: "text", text }] });

type Handler = (method: string, params: Record<string, unknown>) => unknown;
const enabledPlugin = createEchoesOfAiPlugin({ historianMode: "enabled", autoIndex: false });

async function fixture(t: TestContext, records: SessionRecordSummary[], handle?: Handler, relay = false, module = enabledPlugin) {
  const home = await mkdtemp(join(tmpdir(), "hikoo-echoes-")), dataDir = join(home, "echoes");
  const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
  const events = new EventEmitter();
  const hostEvents = new EventEmitter();
  const host = {
    emitEvent: events.emit.bind(events),
    onEvent(topic: string, listener: (payload: unknown) => void) {
      hostEvents.on(topic, listener);
      return () => hostEvents.off(topic, listener);
    },
    listCapabilities: () => [],
    listCapabilityProviders: () => [{ pluginId: relay ? GROUPS.callerId : "fixture.decoy",
      capability: { name: "groups", version: 1, methods: ["relay.importHandoff", "historian.jobs.enqueueEchoes"] } }],
    async callCapability(capability: string, method: string, params: Record<string, unknown> = {}, options?: { pluginId: string }) {
      if (method === "identities.list") {
        assert.deepEqual([capability, params, options], ["hikoo.core", { includeDefault: true }, { pluginId: "vortex.core" }]);
        return { identities: [], issues: [] };
      }
      requests.push({ method, params });
      if (method === "relay.importHandoff" || method === "historian.jobs.enqueueEchoes") {
        assert.deepEqual([capability, options], ["groups", { pluginId: GROUPS.callerId }]);
        return method === "relay.importHandoff" ? { threadId: "thread-a" } : { started: true, jobId: "echo-job" };
      }
      if (method === "tags.set") {
        assert.deepEqual([capability, options, params.kind], ["hikoo.core", { pluginId: "vortex.core" }, "session"]);
        const store = await readUserTagsFile(home), tags = normalizeUserTags(params.tags);
        store.items[userTagKey("session", params.id)] = tags;
        await writeFile(userTagsPath(home), JSON.stringify(store));
        return tags;
      }
      assert.equal(capability, "harness.runtime");
      if (method === "sessions.listRecords") {
        const items = records.filter((row) =>
          (!params.workspaceId || row.workspaceId === params.workspaceId) &&
          (!params.targetId || row.targetId === params.targetId) &&
          (params.includeNative !== false || row.sourceKind !== "native"),
        );
        const limit = typeof params.limit === "number" ? params.limit : undefined;
        if (!params.includeNative) return { items: items.slice(0, limit ?? items.length), warnings: [] };
        const perTarget = new Map<string, number>();
        return { items: items.filter(({ sourceKind, targetId }) => {
          if (sourceKind !== "native") return true;
          const seen = (perTarget.get(targetId) ?? 0) + 1;
          perTarget.set(targetId, seen);
          return seen <= (limit ?? 50);
        }), warnings: [] };
      }
      if (method === "harness.listAdapters" && !handle) return [];
      if (handle) return handle(method, params);
      assert.equal(method, "sessions.history");
      const row = message("m", "fixture passage " + String(params.recordId ?? params.nativeSessionId));
      row.parts.push({ type: "tool", name: "Read", input: "fixture-tool-input" });
      return { messages: [row], truncated: false, source: "offline", nodeId: "local" };
    },
  } as unknown as PluginHostBridge;
  const plugin = await module.activate({
    pluginId: PLUGIN_ID, homeDir: home, dataDir, configDir: dataDir, cacheDir: dataDir,
    logger: { debug() {}, info() {}, warn() {}, error() {} }, host,
  });
  t.after(async () => { await plugin.dispose?.(); await rm(home, { recursive: true, force: true }); });
  const call = async <T>(method: string, params: Record<string, unknown> = {}, caller = UI) =>
    await plugin.methods!["echoes." + method](params, caller) as T;
  return { home, dataDir, requests, call, events, hostEvents, dispose: () => plugin.dispose?.() };
}

test("independent source filters cover standalone and relay without clearing workspace entries", async t => {
  const relay = { ...SOLO, sourceKind: "relay" as const, recordId: "r-relay", nativeSessionId: "native-relay" };
  const f = await fixture(t, [WORKSPACE, SOLO, relay, NATIVE]);
  const sourceKinds = ["standalone", "relay"];
  const filtered = await f.call<EchoListResponse>("list", { sourceKinds });
  assert.deepEqual(filtered.items.map(item => item.echoKey).sort(), ["rec:r-relay", "rec:r-solo"]);
  assert.deepEqual((await f.call<EchoListResponse>("list", { sourceKind: "standalone" })).items.map(item => item.echoKey), ["rec:r-solo"]);
  assert.equal((await f.call<{ synced: number }>("index.sync", { sourceKinds })).synced, 2);
  await f.call("index.sync", { sourceKind: "workspace" });
  const result = await f.call<EchoSearchResponse>("search", { sourceKinds, query: "fixture passage" });
  assert.deepEqual(result.hits.map(hit => hit.echoKey).sort(), ["rec:r-relay", "rec:r-solo"]);
  assert.deepEqual(await f.call("index.clear", { sourceKinds: [] }), { cleared: 0, remaining: 3 });
  assert.deepEqual(await f.call("index.clear", { sourceKinds }), { cleared: 2, remaining: 1 });
});

test("handoff fetches the original user turn before a page of tool calls", async t => {
  const user: HarnessMessage = { ...message("question", "Keep the original question."), role: "user" };
  const tool: HarnessMessage = { id: "tool", role: "assistant", parts: [{ type: "tool", name: "Read", output: "fixture result" }] };
  const reply = message("reply", "Keep the final reply.");
  const f = await fixture(t, [SOLO], (method, params) => {
    assert.equal(method, "sessions.history");
    if (params.beforeId === tool.id) return { messages: [user], truncated: false, oldestId: user.id };
    return { messages: [tool, reply], truncated: true, oldestId: tool.id };
  });
  const preview = await f.call<HandoffPreviewResponse>("handoff.preview", { echoKey: "rec:r-solo", maxTurns: 1, includeTools: true });
  assert.match(preview.prompt, /Keep the original question\.[\s\S]*\[工具\] Read[\s\S]*Keep the final reply\./);
  assert.equal(preview.messageCount, 3);
});

test("attaching native history notifies listeners while the first turn is still pending", async t => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const f = await fixture(t, [NATIVE], async method => {
    if (method === "harness.listAdapters") return [];
    if (method === "sessions.open") return { id: "attached", recordId: "new-record", nativeSessionId: NATIVE.nativeSessionId, targetId: NATIVE.targetId };
    if (method === "harness.closeSession") return {};
    assert.equal(method, "harness.send");
    await pending;
    return { accepted: true, complete: true, text: "reply" };
  });
  await writeResource(f.home, "harness", "codex", { specVersion: "1", id: "codex", name: "Codex", targetId: NATIVE.targetId,
    entryPath: join(f.home, "codex") });
  const events: unknown[] = [];
  f.events.on(PLUGIN_ID + ".changed", payload => events.push(payload));
  try {
    const outcome = await f.call<EchoContinueResponse>("continue", {
      echoKey: `nat:${NATIVE.targetId}:${NATIVE.nativeSessionId}`, cwd: f.home, prompt: "Resume",
    });
    assert.deepEqual([outcome.mode, outcome.started], ["attached", true]);
    assert.ok(events.some(payload => JSON.stringify(payload) === JSON.stringify({ sessionChanged: true, recordId: "new-record" })));
  } finally {
    finish();
  }
});

test("history pages use verified locators and rediscover only stale locations", async t => {
  const native = { ...NATIVE, cwd: join(tmpdir(), "echo-native") };
  const key = `nat:${native.targetId}:${native.nativeSessionId}`;
  const f = await fixture(t, [native, WORKSPACE], (method, params) => {
    if (method === "harness.listAdapters") return [];
    assert.equal(method, "sessions.history");
    if (params.harnessId === "old-harness" || params.workspaceId === "old-workspace") throw notFound("Stale locator");
    if (params.cwd === "/forbidden") throw forbidden("Original location is inaccessible");
    return { messages: [message("visible", "Archive data")], source: "offline" };
  });
  const listCount = () => f.requests.filter(({ method, params }) => method === "sessions.listRecords" && params.includeNative).length;
  await f.call("meta.update", { echoKey: key, note: "Keep this note" });
  for (const beforeId of ["p1", "p2", "p3"]) await f.call("history", { echoKey: key, limit: 40, beforeId });
  const cold = listCount();
  assert.equal(cold, 3);
  f.requests.length = 0;
  const hint = { echoKey: key, targetId: native.targetId, nativeSessionId: native.nativeSessionId, harnessId: native.harnessId, cwd: native.cwd };
  for (const beforeId of ["p1", "p2", "p3"]) {
    const page = await f.call<EchoHistoryResponse>("history", { ...hint, limit: 40, beforeId });
    assert.equal(page.meta?.note, "Keep this note");
  }
  assert.equal(listCount(), 0);
  t.diagnostic(`native discovery RPCs for 3 pages, echoKey only vs with locator: ${cold}/${listCount()}`);
  assert.equal(f.requests.length, 3);
  await assert.rejects(f.call("history", { ...hint, nativeSessionId: "some-other-session" }), { code: "INVALID_ARGUMENT" });
  await assert.rejects(f.call("history", { echoKey: "rec:other", recordId: "r-a" }), { code: "INVALID_ARGUMENT" });
  assert.equal(f.requests.length, 3);
  await assert.rejects(f.call("history", { ...hint, cwd: "/forbidden" }), { code: "FORBIDDEN" });
  assert.equal(listCount(), 0);
  await f.call("history", { ...hint, harnessId: "old-harness", limit: 40 });
  assert.equal(listCount(), 1);
  assert.deepEqual(f.requests.filter(({ method }) => method === "sessions.history").at(-1)?.params, {
    targetId: native.targetId, nativeSessionId: native.nativeSessionId, harnessId: native.harnessId, cwd: native.cwd, limit: 40,
  });
  await f.call("history", { echoKey: "rec:r-a", workspaceId: "old-workspace", memberId: "dev", recordId: "r-a" });
  assert.deepEqual(f.requests.at(-1), { method: "sessions.history", params: { recordId: "r-a" } });
});

test("an unchanged legacy history is indexed once with searchable communication text", async (t) => {
  const messages: HarnessMessage[] = [{ id: "reply", role: "assistant", parts: [
    { type: "tool", name: "mcp__hikoo-group-chat__send_message", input: JSON.stringify({ text: "活动结束请归还救生衣。", token: "unrelated-token" }) },
    { type: "tool", name: "bash", input: "ignore-command-output" },
  ] }];
  assert.match(extractPlainText(messages).text, /归还救生衣/);
  assert.doesNotMatch(extractPlainText(messages).text, /unrelated-token|ignore-command-output/);
  const record = { ...WORKSPACE, updatedAt: "2026-10-04T12:00:00Z" };
  const f = await indexingFixture(t, [record], {}, method => {
    if (method === "harness.listAdapters") return [];
    assert.equal(method, "sessions.history");
    return { messages, source: "offline", truncated: false, nodeId: "local" };
  });
  await mkdir(f.dataDir, { recursive: true });
  await writeFile(join(f.dataDir, "index.json"), JSON.stringify({ specVersion: "1", entries: {
    "rec:r-a": { ...record, echoKey: "rec:r-a", indexedAt: record.updatedAt, text: "send_message", snippet: "send_message" },
  } }));
  assert.equal((await f.call<EchoSearchResponse>("search", { query: "归还救生衣" })).hits.length, 0);
  const changes = observeIndex(f);
  scan(f);
  await waitFor(() => changes.some(({ indexState }) => !indexState.running && indexState.synced === 1), "legacy index rebuilt automatically");
  const result = await f.call<EchoSearchResponse>("search", { query: "归还救生衣" });
  assert.deepEqual(result.hits.map(hit => [hit.echoKey, hit.matchField]), [["rec:r-a", "content"]]);
  assert.equal((await f.call<{ skipped: number }>("index.sync")).skipped, 1);
  assert.equal(f.requests.filter(request => request.method === "sessions.history").length, 1);
});

test("M-33 upgrades a v2 index and finds the first turn across history pages", async t => {
  const record = { ...WORKSPACE, updatedAt: "2026-10-04T12:00:00Z" };
  const query = "unique opening question";
  const texts = Array.from({ length: 120 }, (_, n) => n === 0 ? query : `answer ${n}`);
  const messages = texts.map((text, n) => message(`m-${n}`, text));
  const f = await fixture(t, [record], (method, { limit, beforeId }) => {
    assert.equal(method, "sessions.history");
    const end = beforeId ? messages.findIndex(({ id }) => id === beforeId) : messages.length;
    const start = Math.max(0, end - Number(limit));
    return { messages: messages.slice(start, end), oldestId: messages[start].id, truncated: start > 0 };
  });
  const indexFile = join(f.dataDir, "index.json");
  await mkdir(f.dataDir, { recursive: true });
  await writeFile(indexFile, JSON.stringify({ specVersion: "1", entries: {
    "rec:r-a": { ...record, echoKey: "rec:r-a", textVersion: 2, indexedAt: record.updatedAt, text: "answer 119", snippet: "answer 119" },
  } }));
  const before = await f.call<EchoSearchResponse>("search", { query: "answer 119" });
  assert.deepEqual(before.hits.map(({ echoKey }) => echoKey), ["rec:r-a"]);
  assert.deepEqual(before.warnings ?? [], []);

  assert.deepEqual(await f.call("index.sync"), { synced: 1, skipped: 0, failed: 0, warnings: [] });
  assert.deepEqual(f.requests.filter(({ method }) => method === "sessions.history").map(({ params }) => params), [
    { recordId: "r-a", limit: 100, preferOffline: true },
    { recordId: "r-a", limit: 100, beforeId: "m-20", preferOffline: true },
  ]);
  const entry = JSON.parse(await readFile(indexFile, "utf8")).entries["rec:r-a"];
  assert.deepEqual([entry.textVersion, entry.truncated, entry.snippet], [3, false, query]);
  assert.equal(entry.text, texts.join("\n"));
  for (const result of [
    await f.call<EchoSearchResponse>("search", { query }),
    await f.call<EchoSearchResponse>("searchWorkspace", { workspaceId: record.workspaceId, query }, GROUPS),
  ]) {
    assert.deepEqual(result.hits.map(hit => [hit.echoKey, hit.matchField, Object.hasOwn(hit, "indexTruncated")]),
      [["rec:r-a", "content", false]]);
  }
});

test("M-33 keeps the latest text under the character budget and exposes truncation", async t => {
  const records = [WORKSPACE];
  const f = await fixture(t, records, method => {
    assert.equal(method, "sessions.history");
    return {
      messages: [message("oldest", "discarded opening"), message("boundary", "a".repeat(MAX_INDEX_TEXT_CHARS)), message("last", "latest retained")],
      truncated: false,
    };
  });
  await f.call("index.sync");
  const entry = JSON.parse(await readFile(join(f.dataDir, "index.json"), "utf8")).entries["rec:r-a"];
  assert.equal(entry.truncated, true);
  assert.equal(entry.text.length, MAX_INDEX_TEXT_CHARS);
  assert.match(entry.text, /^a+\nlatest retained$/);
  assert.equal(Reflect.get((await f.call<EchoListResponse>("list")).items[0], "indexTruncated"), true);
  assert.equal((await f.call<EchoSearchResponse>("search", { query: "discarded opening" })).hits.length, 0);
  const query = { query: "latest retained" };
  assert.equal(Reflect.get((await f.call<EchoSearchResponse>("search", query)).hits[0], "indexTruncated"), true);
  records.length = 0;
  const [cached] = (await f.call<EchoSearchResponse>("search", query)).hits;
  assert.deepEqual([cached.echoKey, Reflect.get(cached, "indexTruncated")], ["rec:r-a", true]);
});

test("M-33 history indexing stops on missing, stalled, looping or duplicate pages and at the page budget", async t => {
  const row = (id: string) => message(id, `content ${id}`);
  for (const [name, cursors, ids] of [
    ["missing", [undefined], ["a"]],
    ["stalled", ["a", "a"], ["a", "b"]],
    ["looping", ["a", "b", "a"], ["a", "b", "c"]],
    ["duplicate", ["a", "b"], ["a", "a"]],
    ["page budget", Array.from({ length: 20 }, (_, n) => `cursor-${n}`), Array.from({ length: 20 }, (_, n) => `m-${n}`)],
  ] as const) {
    await t.test(name, async sub => {
      let pages = 0;
      const f = await fixture(sub, [WORKSPACE], (method, { beforeId }) => {
        assert.equal(method, "sessions.history");
        assert.ok(pages < cursors.length, "pagination must stop");
        assert.equal(beforeId, cursors[pages - 1]);
        const messages = [row(ids[pages])];
        return { messages, oldestId: cursors[pages++], truncated: true };
      });
      assert.deepEqual(await f.call("index.sync"), { synced: 1, skipped: 0, failed: 0, warnings: [] });
      assert.equal(pages, cursors.length);
      const entry = JSON.parse(await readFile(join(f.dataDir, "index.json"), "utf8")).entries["rec:r-a"];
      assert.equal(entry.truncated, true);
      assert.equal(entry.text, [...new Set(ids)].reverse().map(id => `content ${id}`).join("\n"));
      assert.equal(Reflect.get((await f.call<EchoSearchResponse>("search", { query: "content" })).hits[0], "indexTruncated"), true);
    });
  }
});

test("I-5 scoped context and search enforce workspace and caller authority", async (t) => {
  const other = { ...WORKSPACE, recordId: "r-b", workspaceId: "ws-b", nativeSessionId: "native-b" };
  const f = await fixture(t, [WORKSPACE, other]);
  const selector = { workspaceId: "ws-a", memberId: "dev", recordId: "r-a" };
  const query = { workspaceId: "ws-a", query: "fixture passage" };
  for (const caller of [{ callerKind: "member", callerId: "member:dev" }, { callerKind: "plugin", callerId: "example.other" }] as const) {
    await assert.rejects(f.call("readMemberContext", selector, caller), { code: "FORBIDDEN" });
    await assert.rejects(f.call("searchWorkspace", query, caller), { code: "FORBIDDEN" });
  }
  assert.equal(f.requests.length, 0);
  const records = { method: "sessions.listRecords", params: { workspaceId: "ws-a", includeNative: false } };
  const history = (params: Record<string, unknown>) => ({ method: "sessions.history", params });
  assert.equal((await f.call<EchoHistoryResponse>("readMemberContext", selector, GROUPS)).echoKey, "rec:r-a");
  assert.deepEqual(f.requests.slice(-2), [records, history(selector)]);
  await assert.rejects(f.call("readMemberContext", { ...selector, recordId: "r-b" }, GROUPS), { code: "NOT_FOUND" });
  const byNative = { workspaceId: "ws-a", nativeSessionId: WORKSPACE.nativeSessionId, preferOffline: true };
  assert.equal((await f.call<EchoHistoryResponse>("readMemberContext", byNative, GROUPS)).echoKey, "rec:r-a");
  assert.deepEqual(f.requests.slice(-2), [records, history({ ...selector, preferOffline: true })]);
  await assert.rejects(f.call("readMemberContext", { ...byNative, nativeSessionId: other.nativeSessionId }, GROUPS),
    { code: "NOT_FOUND", details: { code: "RECORD_NOT_FOUND", workspaceId: "ws-a", nativeSessionId: "native-b" } });
  await f.call("readMemberContext", { workspaceId: "ws-a", memberId: "dev", preferOffline: true }, GROUPS);
  assert.deepEqual(f.requests.at(-1), history({ workspaceId: "ws-a", memberId: "dev", preferOffline: true }));
  await f.call("history", { recordId: "r-a", preferOffline: true });
  assert.deepEqual(f.requests.at(-1), history({ recordId: "r-a", preferOffline: true }));
  await f.call("index.sync");
  const { hits } = await f.call<EchoSearchResponse>("searchWorkspace", query, GROUPS);
  assert.deepEqual(hits.map(({ echoKey }) => echoKey), ["rec:r-a"]);
});

test("catalog exposes current desktop and TUI capabilities, including launch without resume", async (t) => {
  let adaptersAvailable = true;
  const f = await fixture(t, [], (method) => {
    assert.equal(method, "harness.listAdapters");
    if (!adaptersAvailable) throw unavailable("Adapter list unavailable.");
    return [{ targetId: "interactive-cli", capabilities: { openTui: true, tuiResume: false } },
      { targetId: "desktop", capabilities: { openDesktop: true, openDesktopDirectory: false } }];
  });
  const catalog = () => f.call<EchoCatalogResponse>("catalog");
  const { adapterCapabilities } = await catalog();
  assert.equal(adapterCapabilities?.["interactive-cli"].openTui, true);
  assert.equal(adapterCapabilities?.["interactive-cli"].tuiResume, false);
  assert.equal(adapterCapabilities?.desktop.openDesktop, true);
  assert.equal(adapterCapabilities?.desktop.openDesktopDirectory, false);
  adaptersAvailable = false;
  assert.deepEqual((await catalog()).adapterCapabilities, {});
});

test("I-1/I-2 persist compatible sources, index content and open history outside the current list", async (t) => {
  const f = await fixture(t, [WORKSPACE, SOLO, NATIVE]);
  assert.equal((await f.call<EchoCatalogResponse>("catalog")).relayAvailable, false);
  await assert.rejects(f.call("historian.enqueue", { echoKeys: ["rec:r-a"] }), { code: "FAILED_PRECONDITION", details: { code: "HISTORIAN_CENTER_UNAVAILABLE" } });
  assert.match((await f.call<HandoffPreviewResponse>("handoff.preview", { echoKey: "rec:r-a", includeTools: true })).prompt, /\[工具\] Read/);
  await assert.rejects(f.call("handoff.toRelay", { echoKey: "rec:r-a", workspaceId: "ws-a" }), { code: "NOT_SUPPORTED", details: { code: "RELAY_NOT_AVAILABLE" } });
  await mkdir(f.dataDir, { recursive: true });
  const file = join(f.dataDir, "sources.json");
  await writeFile(file, JSON.stringify({
    specVersion: "1.4", includeNative: false, includeStandalone: true, disabledWorkspaces: [], disabledTargets: [], future: true,
  }));
  const list = () => f.call<EchoListResponse>("list");
  assert.deepEqual((await list()).items.map(({ sourceKind }) => sourceKind).sort(), ["standalone", "workspace"]);
  const sources = await f.call<Record<string, unknown>>("sources.set", { includeNative: true });
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual([saved.specVersion, saved.future, sources.future], ["1.4", true, undefined]);
  assert.deepEqual((await list()).items.map(({ sourceKind }) => sourceKind).sort(), ["native", "standalone", "workspace"]);
  assert.equal((await f.call<{ synced: number }>("index.sync")).synced, 3);
  assert.doesNotMatch(await readFile(join(f.dataDir, "index.json"), "utf8"), /fixture-tool-input/);
  const { hits: [hit] } = await f.call<EchoSearchResponse>("search", { query: "fixture passage native-ext" });
  assert.equal(hit?.echoKey, "nat:codex-cli:native-ext");
  await f.call("history", { echoKey: hit.echoKey });
  assert.deepEqual(f.requests.at(-1)?.params, { targetId: "codex-cli", nativeSessionId: "native-ext", harnessId: "codex" });
  await f.call("history", { targetId: "codex-cli", nativeSessionId: "native-ext", cwd: "relative" });
  assert.deepEqual(f.requests.at(-1)?.params, { targetId: "codex-cli", nativeSessionId: "native-ext" });

  await f.call("history", { echoKey: "rec:r-off-page", beforeId: "cursor" });
  assert.deepEqual(f.requests.at(-1), { method: "sessions.history", params: { recordId: "r-off-page", beforeId: "cursor" } });
  const direct = await f.call<EchoHistoryResponse>("history", { echoKey: "nat:codex-cli:external-off-page" });
  assert.equal(direct.echoKey, "nat:codex-cli:external-off-page");
  assert.deepEqual(f.requests.slice(-2), [
    { method: "sessions.listRecords", params: { targetId: "codex-cli", includeNative: true, limit: 200 } },
    { method: "sessions.history", params: { targetId: "codex-cli", nativeSessionId: "external-off-page" } },
  ]);
  await assert.rejects(f.call("history", { echoKey: "nat:codex-cli:../secret" }), /Invalid nativeSessionId/);
  await f.call("sources.set", { disabledTargets: ["codex-cli"] });
  assert.deepEqual((await list()).items.map(({ sourceKind }) => sourceKind).sort(), ["standalone", "workspace"]);
});

test("I-3/I-4 report continuity boundaries, bound the preview and drain opened handles", async (t) => {
  let resumeError: Error | undefined;
  let closeFails = false;
  let releaseTurn!: () => void;
  const pendingTurn = new Promise<void>(resolve => { releaseTurn = resolve; });
  const live = new Set<string>();
  const messages = Array.from({ length: 14 }, (_, i) => message("m" + i, "part-" + i + " " + "x".repeat(2200)));
  const f = await fixture(t, [WORKSPACE, SOLO], async (method, params) => {
    switch (method) {
      case "sessions.history": return { messages, truncated: false, source: "offline", nodeId: "local" };
      case "sessions.resume":
      case "sessions.open": {
        if (method === "sessions.resume" && resumeError) throw resumeError;
        const id = method === "sessions.resume" ? "resumed" : "handoff";
        live.add(id);
        return { id, recordId: "r-solo", nativeSessionId: "native-solo", targetId: "codex-cli" };
      }
      case "harness.send":
        assert.ok(live.has(String(params.sessionId)));
        await pendingTurn;
        return { accepted: true, complete: true, text: "reply" };
      case "harness.closeSession":
        if (closeFails) throw unavailable("fixture close failure");
        assert.ok(live.delete(String(params.sessionId)));
        return {};
      default: assert.fail(method);
    }
  }, true);
  await assert.rejects(f.call("continue", { echoKey: "rec:r-a" }), {
    code: "FAILED_PRECONDITION", details: { code: "MEMBER_SESSION_HANDOFF_REQUIRED", workspaceId: "ws-a", memberId: "dev" },
  });
  for (const error of [forbidden("different owner"), notFound("hidden by scope")]) {
    resumeError = error;
    await assert.rejects(f.call("continue", { echoKey: "rec:r-solo" }), {
      code: "FAILED_PRECONDITION", details: { code: "SESSION_OWNER_HANDOFF_REQUIRED", recordId: "r-solo" },
    });
  }
  resumeError = undefined;
  const completion = () => once(f.events, PLUGIN_ID + ".changed");
  const continued = completion();
  const resumed = await f.call<EchoContinueResponse>("continue", { echoKey: "rec:r-solo", prompt: "resume" });
  assert.deepEqual([resumed.mode, resumed.started, resumed.accepted, resumed.complete, resumed.closed], ["resumed", true, true, false, false]);
  releaseTurn();
  assert.deepEqual((await continued)[0], { sessionChanged: true, sessionId: "resumed", recordId: SOLO.recordId, completed: true });
  assert.equal(live.size, 0);
  const preview = await f.call<HandoffPreviewResponse>("handoff.preview", { echoKey: "rec:r-solo" });
  assert.equal(preview.truncated, true);
  assert.ok(preview.prompt.includes("part-13 ") && !preview.prompt.includes("part-0 "));
  assert.ok(preview.messageCount > 0 && preview.messageCount < messages.length);
  assert.equal((await f.call<EchoCatalogResponse>("catalog")).relayAvailable, true);
  const imported = await f.call<EchoHandoffToRelayResponse>("handoff.toRelay", { echoKey: preview.echoKey, workspaceId: "ws-a", harness: "codex" });
  assert.deepEqual(imported, { workspaceId: "ws-a", threadId: "thread-a", messageCount: preview.messageCount, truncated: true });
  assert.deepEqual(f.requests.at(-1)?.params, { workspaceId: "ws-a", title: undefined, identityRef: { harness: "codex" },
    seedText: preview.prompt, sourceEchoKey: preview.echoKey });
  closeFails = true;
  const handedOff = completion();
  const dispatched = await f.call<EchoTurnOutcome>("handoff.execute", { cwd: f.home, harness: "codex", prompt: preview.prompt });
  assert.deepEqual([dispatched.started, dispatched.accepted, dispatched.complete, dispatched.closed], [true, true, false, false]);
  const completedEvent = (await handedOff)[0];
  assert.equal(completedEvent.error, undefined);
  assert.equal(completedEvent.sendError, undefined);
  assert.ok(typeof completedEvent.closeWarning === "string" && completedEvent.closeWarning.includes("无需重发"));
  closeFails = false;
  await f.dispose();
  assert.equal(live.size, 0);
});

test("source status, scoped indexing, tag filters and cache clearing", async (t) => {
  const records = [WORKSPACE, { ...SOLO, sourceKind: "relay" as const, relayThreadId: "thread-a", targetId: "opencode-cli" }, NATIVE];
  const f = await fixture(t, records);
  const status = () => f.call<EchoSourcesStatusResponse>("sources.status");
  await writeResource(f.home, "workspace", "ws-a", { specVersion: "1", name: "Lab", rootPath: f.home });
  await writeResource(f.home, "harness", "codex", {
    specVersion: "1", id: "codex", name: "Codex", targetId: "codex-cli", entryPath: join(f.home, "codex"),
  });
  await f.call("index.sync");
  const requestCount = f.requests.length;
  const state = await status();
  assert.equal(f.requests.length, requestCount);
  assert.equal(state.workspaces[0]?.indexedCount, 1);
  assert.deepEqual(state.targets.map(({ harnessNames, indexedCount }) => ({ harnessNames, indexedCount })), [
    { harnessNames: ["Codex"], indexedCount: 1 },
  ]);
  assert.equal(state.standalone.indexedCount, 1);
  assert.equal((await f.call<{ synced: number }>("index.sync", { targetId: "codex-cli", sourceKind: "native", force: true })).synced, 1);
  assert.equal((await status()).index.totalEntries, 3);
  await writeFile(userTagsPath(f.home), JSON.stringify({ specVersion: "1", migratedLegacy: true, items: { "session:rec:r-a": ["private"] } }));
  assert.deepEqual((await f.call<EchoHistoryResponse>("history", { recordId: "r-a" })).meta?.tags, ["private"]);
  const note = "Research decisions\n" + "Keep the full note on cache hits. ".repeat(8).trimEnd();
  await f.call("meta.update", { echoKey: "rec:r-a", tags: ["research"], note });
  await f.call("meta.update", { echoKey: "rec:r-solo", tags: ["release"] });
  const list = await f.call<EchoListResponse>("list", { tags: ["research"] });
  assert.deepEqual(list.items.map(({ snippet }) => snippet), ["fixture passage r-a"]);
  assert.deepEqual(list.tags, ["release", "research"]);
  records.length = 0;
  const search = (tag?: string, sourceKind?: "relay") =>
    f.call<EchoSearchResponse>("search", { query: "fixture passage", tags: ["research", "release"], tag, sourceKind });
  const { hits } = await search();
  assert.deepEqual(hits.map(({ echoKey }) => echoKey).sort(), ["rec:r-a", "rec:r-solo"]);
  assert.equal(hits.find(hit => hit.echoKey === "rec:r-a")?.note, note);
  assert.equal(hits.find(hit => hit.echoKey === "rec:r-solo")?.note, undefined);
  assert.deepEqual((await search("release", "relay")).hits.map(({ echoKey, sourceKind }) => [echoKey, sourceKind]), [["rec:r-solo", "relay"]]);
  await f.call("meta.update", { echoKey: "rec:r-a", tags: [] });
  const { meta } = await f.call<EchoHistoryResponse>("history", { recordId: "r-a" });
  assert.deepEqual([meta?.tags, meta?.note], [[], note]);
  await assert.rejects(f.call("index.clear", { targetID: "codex-cli" }), { code: "INVALID_ARGUMENT" });
  assert.deepEqual(await f.call("index.clear", { targetId: "codex-cli", sourceKind: "native" }), { cleared: 1, remaining: 2 });
  assert.deepEqual(await f.call("index.clear"), { cleared: 2, remaining: 0 });
});

test("notes and native migration preserve open document extensions", async (t) => {
  const f = await fixture(t, [WORKSPACE]);
  const metaFile = join(f.dataDir, "meta.json"), tagsFile = userTagsPath(f.home);
  const from = "nat:codex-cli:native-a", to = "rec:r-a", other = "rec:other";
  const sourceTagKey = userTagKey("session", from), targetTagKey = userTagKey("session", to);
  const sourceTag = "external-tag-".repeat(4), extension = { createdBy: "third-party" };
  await mkdir(f.dataDir, { recursive: true });
  await writeFile(metaFile, JSON.stringify({ specVersion: "1.2", future: extension, entries: {
    [from]: { "x-source": extension, shared: "source" },
    [to]: { "x-target": true, shared: "target" },
    [other]: { note: "Untouched", "x-other": true },
  } }));
  await writeFile(tagsFile, JSON.stringify({ specVersion: "1", future: extension, items: { [sourceTagKey]: [sourceTag] } }));
  await f.call("meta.update", { echoKey: to, note: " New note " });
  assert.equal((await f.call<EchoHistoryResponse>("history", { recordId: "r-a" })).meta?.note, "New note");
  const store = new EchoesStore(f.home, async () => assert.fail("Oversize tags cannot use tags.set"));
  await store.migrateNativeEntry(from, to);
  const migrated = JSON.parse(await readFile(metaFile, "utf8"));
  const tags = JSON.parse(await readFile(tagsFile, "utf8"));
  assert.deepEqual([migrated.entries[to].note, migrated.entries[to]["x-source"], migrated.entries[to].shared,
    tags.items[targetTagKey], tags.items[sourceTagKey], tags.future], ["New note", extension, "target", [sourceTag], undefined, extension]);
  await f.call("meta.update", { echoKey: to, note: " " });
  await f.call("meta.update", { echoKey: "rec:plain", note: "Temporary" });
  await f.call("meta.update", { echoKey: "rec:plain", note: "" });
  const { entries, future } = JSON.parse(await readFile(metaFile, "utf8"));
  assert.deepEqual([entries[to].note, entries[to]["x-source"], entries[to]["x-target"], entries[from], entries["rec:plain"], entries[other], future],
    [undefined, extension, true, undefined, undefined, { note: "Untouched", "x-other": true }, extension]);
});

test("combined Echoes saves persist all supplied fields and keep prior metadata on failure", async t => {
  const f = await fixture(t, [WORKSPACE]), echoKey = "rec:r-a";
  const history = () => f.call<EchoHistoryResponse>("history", { recordId: "r-a" });
  await f.call("meta.update", { echoKey, note: " Retained note ", tags: [" review ", "review"] });
  const { meta } = await history();
  assert.deepEqual([meta?.note, meta?.tags], ["Retained note", ["review"]]);
  await assert.rejects(f.call("meta.update", { echoKey, note: "Invalid draft", tags: ["x".repeat(41)] }), { code: "INVALID_ARGUMENT" });
  assert.deepEqual((await history()).meta, meta);

  const tagsFile = userTagsPath(f.home), backup = join(f.home, "saved-user-tags.json");
  await rename(tagsFile, backup);
  await mkdir(tagsFile);
  await assert.rejects(f.call("meta.update", { echoKey, note: "Failed draft", tags: ["failed"] }), { code: "EISDIR" });
  await rm(tagsFile, { recursive: true });
  await rename(backup, tagsFile);
  assert.deepEqual((await history()).meta, meta);

  const sources = { includeStandalone: false, includeNative: false, disabledWorkspaces: ["ws-a"], disabledTargets: ["codex-cli"] };
  const saved = await f.call("sources.set", sources);
  assert.deepEqual(saved, { specVersion: "1", ...sources });
  await assert.rejects(f.call("sources.set", { includeNative: true, disabledTargets: ["invalid id"] }), { code: "INVALID_ARGUMENT" });
  assert.deepEqual(await f.call("sources.get"), saved);

  const tagError = unavailable("Session tags are unavailable."), warnings: string[] = [];
  const metaFile = join(f.dataDir, "meta.json");
  const store = new EchoesStore(f.home, async () => {
    await rm(metaFile);
    await mkdir(metaFile);
    throw tagError;
  }, { warn: message => warnings.push(message) });
  await assert.rejects(store.updateMeta(echoKey, { note: "Failed draft", tags: ["failed"] }), error => error === tagError);
  assert.equal(warnings.length, 1);
});

test("historian previews selected offline sessions and only explicit knowledge saves write Markdown", async (t) => {
  const f = await fixture(t, [WORKSPACE, SOLO], (method, params) => {
    if (method === "sessions.history") return { messages: [message("m", "Body " + params.recordId)], source: "offline" };
    if (method === "sessions.open") { assert.deepEqual([params.omitTools, params.harness], [true, "codex"]); return { id: "scribe-session" }; }
    if (method === "harness.send") return { accepted: true, complete: true, text: "# Session draft" };
    assert.equal(method, "harness.closeSession");
    return {};
  }, true);
  await writeResource(f.home, "harness", "codex", { specVersion: "1", id: "codex", targetId: "codex-cli", entryPath: process.execPath });
  for (const method of ["historian.distill", "historian.jobGet", "historian.jobCancel", "knowledge.list", "knowledge.read", "knowledge.save",
    "historian.configGet", "historian.setDefaultIdentity", "historian.enqueue"])
    await assert.rejects(f.call(method, {}, GROUPS), { code: "FORBIDDEN" });
  const defaults = { enabled: true, promptOnClose: false, autoIntervalMinutes: 77, defaultInstruction: "Keep decisions", repoDocsRelPath: "docs/decisions" };
  await patchGlobalHistorianConfig(f.home, defaults);
  await f.call("historian.setDefaultIdentity", { harnessId: "codex" });
  const state = await f.call<EchoHistorianConfigResponse>("historian.configGet");
  assert.deepEqual([state.historianCenterAvailable, state.global], [true, { specVersion: "1", ...defaults, harnessId: "codex" }]);
  const ready = new Promise<HistorianJobSnapshot>(resolve => f.events.on(PLUGIN_ID + ".changed", ({ distillJob }) => {
    if (distillJob?.state === "ready") resolve(distillJob);
  }));
  const input = { echoKeys: ["rec:r-a", "rec:r-solo"], harnessId: "codex", instruction: "User's instructions" };
  await assert.rejects(f.call("historian.distill", { ...input, identityId: "scribe" }), { code: "INVALID_ARGUMENT" });
  const start = await f.call<{ started: boolean; jobId: string }>("historian.distill", input);
  assert.ok(start.started && (await f.call<HistorianJobSnapshot>("historian.jobGet", { jobId: start.jobId })).state === "running");
  const histories = f.requests.filter(request => request.method === "sessions.history").map(request => request.params);
  assert.deepEqual(histories.map(p => [p.recordId, p.preferOffline]).sort(), [["r-a", true], ["r-solo", true]]);
  const [status, unsaved] = await Promise.all([ready, f.call("knowledge.list")]);
  assert.deepEqual([status.jobId, status.draft, unsaved], [start.jobId, undefined, { entries: [] }]);
  const { draft } = await f.call<HistorianJobSnapshot>("historian.jobGet", { jobId: status.jobId });
  const note = { tier: "global", relativePath: "draft.md" };
  await f.call("knowledge.save", { ...note, content: draft!.markdown, mode: "create" });
  await f.call("knowledge.save", { ...note, content: "Appendix", mode: "append" });
  const stored = await f.call<KnowledgeEntryDetail>("knowledge.read", note);
  assert.equal(stored.frontmatter?.source, "echoes");
  assert.match(stored.content, /Appendix/);
  const cancelled = await f.call<{ jobId: string }>("historian.distill", input);
  assert.equal((await f.call<HistorianJobSnapshot>("historian.jobCancel", { jobId: cancelled.jobId })).state, "cancelled");
  const started = await f.call("historian.enqueue", { echoKeys: ["rec:r-solo"] });
  const params = f.requests.at(-1)!.params as { targetTier: string; sources: HistorianSource[] };
  assert.deepEqual([started, params.targetTier, params.sources[0]?.content], [{ started: true, jobId: "echo-job" }, "global", "assistant：\nBody r-solo"]);
});

test("default historian mode blocks Echoes distillation, enqueue and writes before source collection", async t => {
  const f = await fixture(t, [SOLO], undefined, true, echoesOfAiPlugin);
  const dir = globalKnowledgeDir(f.home), file = join(dir, "existing.md"), note = Buffer.from("# Keep this note\n");
  await mkdir(dir, { recursive: true });
  await writeFile(file, note);
  await writeResource(f.home, "harness", "codex", { specVersion: "1", id: "codex", targetId: "codex-cli", entryPath: process.execPath });
  await patchGlobalHistorianConfig(f.home, { harnessId: "codex", enabled: true, autoIntervalMinutes: 7 });
  const selection = { echoKeys: ["rec:r-solo"], harnessId: "codex" };
  const input = { ...selection, instruction: "Keep decisions" };
  const unavailable = { code: "FAILED_PRECONDITION", details: { code: HISTORIAN_COMING_SOON_CODE } };
  await assert.rejects(f.call("historian.distill", input, GROUPS), { code: "FORBIDDEN" });
  for (const [method, params] of [
    ["historian.distill", input],
    ["historian.enqueue", selection],
    ["historian.jobCancel", { jobId: "old-job" }],
    ["historian.setDefaultIdentity", {}],
    ["knowledge.save", { tier: "global", relativePath: "existing.md", content: "# Overwrite", mode: "overwrite" }],
  ] as const) await assert.rejects(f.call(method, params), unavailable);
  assert.deepEqual(f.requests, []);
  assert.deepEqual(await readFile(file), note);
  assert.equal((await f.call<EchoHistoryResponse>("history", { recordId: "r-solo" })).echoKey, "rec:r-solo");
});

test("Written can filter historian candidates and collect offline text for distinct session locators", async t => {
  const f = await fixture(t, [{ ...WORKSPACE, title: "Release decisions" }, NATIVE], (method, params) => {
    assert.equal(method, "sessions.history");
    if (params.nativeSessionId) return { messages: [message("native", "Native context")], truncated: false };
    if (params.beforeId) return { messages: [message("earlier", "Earlier context")], truncated: false };
    return { messages: [message("later", "Later context")], truncated: true, oldestId: "later" };
  });
  const filters = { query: "decisions", sourceKind: "workspace", workspaceId: "ws-a", targetId: "codex-cli" };
  const record = { echoKey: "rec:r-a", recordId: WORKSPACE.recordId, workspaceId: WORKSPACE.workspaceId, memberId: WORKSPACE.memberId };
  const native = { echoKey: "nat:codex-cli:native-ext", nativeSessionId: NATIVE.nativeSessionId, targetId: NATIVE.targetId };
  const selection = { sources: [record, native, record] };
  for (const caller of [{ callerKind: "member", callerId: "member:dev" }, { callerKind: "plugin", callerId: "example.other" }] as const) {
    await assert.rejects(f.call("list", filters, caller), { code: "FORBIDDEN" });
    await assert.rejects(f.call("historian.collectSources", selection, caller), { code: "FORBIDDEN" });
  }
  await assert.rejects(f.call("historian.collectSources", selection), { code: "FORBIDDEN" });
  assert.equal(f.requests.length, 0);

  const { items } = await f.call<EchoListResponse>("list", filters, GROUPS);
  assert.deepEqual(items.map(item => item.echoKey), [record.echoKey]);
  assert.ok(f.requests.every(request => request.method !== "sessions.history"));
  await assert.rejects(f.call("historian.collectSources", { sources: [] }, GROUPS), { code: "INVALID_ARGUMENT" });
  const sources = await f.call<HistorianSource[]>("historian.collectSources", selection, GROUPS);
  assert.deepEqual(sources.map(source => source.id), [record.echoKey, native.echoKey]);
  assert.match(sources[0].content, /Earlier context[\s\S]*Later context/u);
  assert.match(sources[1].content, /Native context/u);
  const reads = f.requests.filter(request => request.method === "sessions.history");
  assert.equal(reads.length, 3);
  assert.ok(reads.every(request => request.params.preferOffline === true));
});

test("catalog exposes workspace userTags, archived state, and group metadata", async (t) => {
  const f = await fixture(t, []);
  const activeRoot = join(f.home, "ws-active");
  const legacyRoot = join(f.home, "ws-legacy");
  await mkdir(activeRoot, { recursive: true });
  await mkdir(legacyRoot, { recursive: true });
  await createWorkspace(f.home, { id: "ws-active", name: "Active Studio", rootPath: activeRoot, repos: [] });
  await createWorkspace(f.home, { id: "ws-legacy", name: "Legacy Group", rootPath: legacyRoot, repos: [] });
  await writeGroup(legacyRoot, {
    specVersion: "1",
    name: "Legacy Team",
    leadMemberId: "lead",
    rules: "",
    lifecycle: "completed",
    members: [{ id: "lead", name: "Lead", role: "", harness: "codex" }],
  });
  const tagStore = await readUserTagsFile(f.home);
  tagStore.items[userTagKey("workspace", "ws-active")] = ["核心", "前端"];
  await writeFile(userTagsPath(f.home), JSON.stringify(tagStore));

  const cat1 = await f.call<EchoCatalogResponse>("catalog");
  const activeWs = cat1.workspaces.find((w) => w.id === "ws-active");
  const legacyWs = cat1.workspaces.find((w) => w.id === "ws-legacy");
  assert.deepEqual(activeWs?.userTags, ["核心", "前端"]);
  assert.equal(activeWs?.archived, false);
  assert.equal(activeWs?.hasGroup, false);
  assert.equal(legacyWs?.archived, true);
  assert.equal(legacyWs?.hasGroup, true);
  assert.equal(legacyWs?.groupName, "Legacy Team");
  assert.equal(legacyWs?.groupLifecycle, "completed");

  // Explicit workspace.archived = false overrides legacy completed inference
  await writeWorkspaceFile(legacyRoot, { specVersion: "1", id: "ws-legacy", name: "Legacy Group", repos: [], archived: false });
  const cat2 = await f.call<EchoCatalogResponse>("catalog");
  assert.equal(cat2.workspaces.find((w) => w.id === "ws-legacy")?.archived, false);
});

test("R2 list keeps full generation chains when filtering by tag or older targetId, and search ranks by relevance and retains recordId evidence", async (t) => {
  const gen1: SessionRecordSummary & { predecessorRecordId?: string } = {
    sourceKind: "workspace",
    recordId: "chain-g1",
    workspaceId: "ws-rot",
    memberId: "lead",
    targetId: "codex-cli",
    nativeSessionId: "nat-g1",
    title: "KeywordMatch Early Title",
    createdAt: "2026-12-11T01:00:00.000Z",
    updatedAt: "2026-12-11T01:30:00.000Z",
  };
  const gen2: SessionRecordSummary & { predecessorRecordId?: string } = {
    sourceKind: "workspace",
    recordId: "chain-g2",
    predecessorRecordId: "chain-g1",
    workspaceId: "ws-rot",
    memberId: "lead",
    targetId: "claude-code",
    nativeSessionId: "nat-g2",
    title: "Middle Generation",
    createdAt: "2026-12-11T02:00:00.000Z",
    updatedAt: "2026-12-11T02:30:00.000Z",
  };
  const gen3: SessionRecordSummary & { predecessorRecordId?: string } = {
    sourceKind: "workspace",
    recordId: "chain-g3",
    predecessorRecordId: "chain-g2",
    workspaceId: "ws-rot",
    memberId: "lead",
    targetId: "antigravity-desktop",
    nativeSessionId: "nat-g3",
    title: "Latest Generation",
    createdAt: "2026-12-11T03:00:00.000Z",
    updatedAt: "2026-12-11T03:30:00.000Z",
  };
  const soloGen1: SessionRecordSummary & { predecessorRecordId?: string } = {
    sourceKind: "standalone",
    recordId: "solo-prev",
    targetId: "codex-cli",
    nativeSessionId: "nat-solo-prev",
    title: "Solo Cached Predecessor",
    createdAt: "2026-12-11T01:00:00.000Z",
    updatedAt: "2026-12-11T01:10:00.000Z",
  };
  const soloGen2: SessionRecordSummary & { predecessorRecordId?: string } = {
    sourceKind: "standalone",
    recordId: "solo-curr",
    predecessorRecordId: "solo-prev",
    targetId: "claude-code",
    nativeSessionId: "nat-solo-curr",
    title: "Solo Live Current",
    createdAt: "2026-12-11T04:00:00.000Z",
    updatedAt: "2026-12-11T04:10:00.000Z",
  };

  const liveRecords: Array<SessionRecordSummary & { predecessorRecordId?: string }> = [
    gen1, gen2, gen3, soloGen1, soloGen2,
  ];
  const f = await fixture(t, liveRecords, (method, params) => {
    if (method === "sessions.history") {
      const rid = String(params.recordId ?? "");
      if (rid === "chain-g3") {
        return { messages: [message("m3", "body mentions KeywordMatch later")], truncated: false, source: "offline", nodeId: "local" };
      }
      return { messages: [message("m", "regular content " + rid)], truncated: false, source: "offline", nodeId: "local" };
    }
    if (method === "harness.listAdapters") return [];
    assert.fail(method);
  });

  await f.call("meta.update", { echoKey: "rec:chain-g1", tags: ["only-on-gen1"] });
  await f.call("meta.update", { echoKey: "rec:chain-g3", tags: ["only-on-gen3"] });

  // Filtering by tag that exists only on Gen 1 keeps ALL 3 generations intact
  const byTag = await f.call<EchoListResponse>("list", { tags: ["only-on-gen1"] });
  assert.deepEqual(byTag.items.map((i) => i.echoKey).sort(), ["rec:chain-g1", "rec:chain-g2", "rec:chain-g3"]);

  // Filtering by older targetId (codex-cli on Gen 1) keeps ALL 3 generations (and both solo gens) intact
  const byTarget = await f.call<EchoListResponse>("list", { targetId: "codex-cli" });
  assert.deepEqual(
    byTarget.items.map((i) => i.echoKey).sort(),
    ["rec:chain-g1", "rec:chain-g2", "rec:chain-g3", "rec:solo-curr", "rec:solo-prev"],
  );

  // Sync index then search: Gen 1 title hit MUST beat newer Gen 3 content hit and dedupe to 1 best hit per chain
  await f.call("index.sync");
  const ranked = await f.call<EchoSearchResponse>("search", { query: "KeywordMatch" });
  assert.equal(ranked.hits.length, 1);
  assert.equal(ranked.hits[0]?.echoKey, "rec:chain-g1");
  assert.equal(ranked.hits[0]?.matchField, "title");

  // Search with tag that exists only on Gen 1 still finds keyword in Gen 3 of the same chain
  const crossGenTagSearch = await f.call<EchoSearchResponse>("search", {
    query: "Latest Generation",
    tags: ["only-on-gen1"],
  });
  assert.deepEqual(crossGenTagSearch.hits.map((h) => h.echoKey), ["rec:chain-g3"]);

  // Drop soloGen1 from live list so it is cache-only; search hit still exposes recordId for chain linking
  liveRecords.splice(liveRecords.indexOf(soloGen1), 1);
  const cachedSearch = await f.call<EchoSearchResponse>("search", { query: "Solo Cached Predecessor" });
  assert.equal(cachedSearch.hits.length, 1);
  assert.equal(cachedSearch.hits[0]?.echoKey, "rec:solo-prev");
  assert.equal(cachedSearch.hits[0]?.recordId, "solo-prev");
  assert.equal(cachedSearch.hits[0]?.createdAt, "2026-12-11T01:00:00.000Z");
});

test("R2 search filters complete groups and dedupes before limit; syncIndex enforces strict single-record targetId scope", async (t) => {
  const manyRecords: Array<SessionRecordSummary & { predecessorRecordId?: string }> = [];
  for (let i = 0; i < 105; i += 1) {
    manyRecords.push({
      sourceKind: "workspace",
      recordId: `other-${i}`,
      workspaceId: "ws-many",
      memberId: `seat-other-${i}`,
      targetId: "engine-other",
      nativeSessionId: `nat-other-${i}`,
      title: `Needle Recent Other #${i}`,
      createdAt: "2026-12-11T05:00:00.000Z",
      updatedAt: `2026-12-11T06:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
    });
  }
  const olderTarget: SessionRecordSummary = {
    sourceKind: "workspace",
    recordId: "target-old",
    workspaceId: "ws-many",
    memberId: "seat-shared",
    targetId: "engine-target",
    nativeSessionId: "nat-target-old",
    title: "Needle Older Target",
    createdAt: "2026-12-11T01:00:00.000Z",
    updatedAt: "2026-12-11T01:00:00.000Z",
  };
  const newerSiblingOtherEngine: SessionRecordSummary & { predecessorRecordId?: string } = {
    sourceKind: "workspace",
    recordId: "sibling-new",
    predecessorRecordId: "target-old",
    workspaceId: "ws-many",
    memberId: "seat-shared",
    targetId: "engine-b",
    nativeSessionId: "nat-sibling-new",
    title: "Unrelated Latest Title",
    createdAt: "2026-12-11T09:00:00.000Z",
    updatedAt: "2026-12-11T09:00:00.000Z",
  };
  manyRecords.push(olderTarget, newerSiblingOtherEngine);

  const historyCalls: string[] = [];
  const f = await fixture(t, manyRecords, (method, params) => {
    if (method === "sessions.history") {
      const rid = String(params.recordId ?? "");
      historyCalls.push(rid);
      return { messages: [message("m", "indexed " + rid)], truncated: false, source: "offline", nodeId: "local" };
    }
    if (method === "harness.listAdapters") return [];
    assert.fail(method);
  });

  // Search with targetId="engine-target" MUST NOT be crowded out by 105 newer engine-other hits before limit
  const scopedSearch = await f.call<EchoSearchResponse>("search", {
    query: "Needle",
    workspaceId: "ws-many",
    targetId: "engine-target",
    limit: 50,
  });
  assert.deepEqual(scopedSearch.hits.map((h) => h.echoKey), ["rec:target-old"]);

  // syncIndex with targetId="engine-target" & limit=1 MUST ONLY read/index target-old, NEVER sibling-new (engine-b)
  const syncRes = await f.call<{ synced: number }>("index.sync", {
    targetId: "engine-target",
    limit: 1,
  });
  assert.equal(syncRes.synced, 1);
  assert.deepEqual(historyCalls, ["target-old"]);

  // Move olderTarget (engine-target) to cache-only while sibling-new (engine-b) stays live with matching title:
  // search with targetId="engine-target" returns best hit sibling-new AND includes cachedGenerations=[olderTarget]
  // so UI rebuilds the complete 2-gen group and passes engine-target filter while keeping sibling-new as open target!
  newerSiblingOtherEngine.title = "Needle Latest Sibling";
  manyRecords.splice(manyRecords.indexOf(olderTarget), 1);
  const mixedSearch = await f.call<EchoSearchResponse>("search", {
    query: "Needle",
    workspaceId: "ws-many",
    targetId: "engine-target",
    limit: 50,
  });
  assert.equal(mixedSearch.hits.length, 1);
  const best = mixedSearch.hits[0]!;
  assert.equal(best.echoKey, "rec:sibling-new");
  assert.equal(best.cachedGenerations?.length, 1);
  assert.equal(best.cachedGenerations?.[0]?.echoKey, "rec:target-old");
  assert.equal(best.cachedGenerations?.[0]?.targetId, "engine-target");
  assert.equal("text" in (best.cachedGenerations?.[0] as unknown as Record<string, unknown>), false);

  // Verify UI group reconstruction with live items + hit.cachedGenerations retains the 2-gen group & targetId match
  const liveList = await f.call<EchoListResponse>("list");
  const rebuiltPool = [...liveList.items, ...(best.cachedGenerations ?? [])];
  const rebuiltGroups = groupSessionGenerations(rebuiltPool, (item) => item.echoKey);
  const seatGroup = rebuiltGroups.find((g) => g.generations.some((gen) => gen.echoKey === "rec:sibling-new"));
  assert.equal(seatGroup?.generations.length, 2);
  assert.equal(seatGroup?.generations.some((gen) => gen.targetId === "engine-target"), true);
});

type EchoFixture = Awaited<ReturnType<typeof fixture>>;

function indexingFixture(t: TestContext, records: SessionRecordSummary[], options: EchoesAutoIndexOptions = {}, handle?: Handler) {
  return fixture(t, records, handle, false, createEchoesOfAiPlugin({
    autoIndex: { initialDelayMs: 60_000, debounceMs: 5, batchDelayMs: 0, ...options },
  }));
}

function observeIndex(f: EchoFixture) {
  const changes: Array<{ indexState: EchoIndexState; indexChanged?: boolean; sourcesChanged?: boolean }> = [];
  f.events.on(PLUGIN_ID + ".changed", (change) => { if (change.indexState) changes.push(change); });
  return changes;
}

function scan(f: EchoFixture) {
  f.hostEvents.emit("opendata.changed", { kind: "workspace" });
}

function notifySources(f: EchoFixture) {
  f.hostEvents.emit("opendata.changed", { kind: "echoes", id: "sources" });
}

function requestCount(f: EchoFixture, method: string) {
  return f.requests.filter((request) => request.method === method).length;
}

async function waitFor(condition: () => boolean, description: string) {
  const deadline = Date.now() + 5_000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, description);
    await delay(5);
  }
}

function pauseRead(t: TestContext) {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  t.after(() => release());
  return { pending, release };
}

function indexRows(count: number, sourceKind: "native" | "standalone" = "standalone"): SessionRecordSummary[] {
  return Array.from({ length: count }, (_, i) => ({
    sourceKind,
    ...(sourceKind === "standalone" && { recordId: `row-${i}` }),
    targetId: "codex-cli",
    nativeSessionId: `row-${i}`,
    title: `Session ${i}`,
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, -i)).toISOString(),
  }));
}

test("default archive listing includes native sessions 51 through 200 and honors an explicit cap", async t => {
  const f = await fixture(t, indexRows(201, "native"));
  const listed = await f.call<EchoListResponse>("list");
  const ids = new Set(listed.items.map(item => item.nativeSessionId));
  assert.equal(ids.size, 200);
  for (let index = 50; index < 200; index++) assert.ok(ids.has("row-" + index));
  assert.equal(ids.has("row-200"), false);
  assert.equal((await f.call<EchoListResponse>("list", { includeNative: true, limit: 7 })).items.length, 7);
});

test("startup indexes past the native list limit and search distinguishes live and deleted sessions", async (t) => {
  const records = [...indexRows(66, "native"), WORKSPACE, SOLO];
  const f = await indexingFixture(t, records, { initialDelayMs: 0 });
  Object.assign(records[65], { harnessId: "codex", cwd: f.home });
  const changes = observeIndex(f);
  const list = await f.call<EchoListResponse>("list", { includeNative: false, limit: 1 });
  assert.deepEqual(list.items.map(({ echoKey }) => echoKey), ["rec:r-a"]);
  assert.ok(f.requests.some(({ method, params }) => method === "sessions.listRecords" && params.includeNative === false && params.limit === 1));
  await waitFor(() => changes.some(({ indexState }) => !indexState.running && indexState.synced === records.length), "startup indexing completed");
  assert.ok(f.requests.some(({ method, params }) => method === "sessions.listRecords" && params.includeNative === true && params.limit === 200));
  assert.equal(changes[0]?.indexChanged, undefined);
  assert.ok(changes.filter(({ indexChanged }) => indexChanged).length > 1);
  assert.equal(changes.at(-1)?.indexChanged, undefined);
  const defaultList = await f.call<EchoListResponse>("list");
  assert.equal(defaultList.indexState?.running, false);
  assert.equal(defaultList.items.filter(({ sourceKind }) => sourceKind === "native").length, 66);
  assert.ok(defaultList.items.some(({ nativeSessionId }) => nativeSessionId === "row-65"));
  const reads = requestCount(f, "sessions.listRecords");
  assert.equal((await f.call<EchoSourcesStatusResponse>("sources.status")).indexState?.synced, records.length);
  assert.equal(requestCount(f, "sessions.listRecords"), reads);
  const indexed = records.length;
  records.splice(records.indexOf(SOLO), 1);
  const { hits } = await f.call<EchoSearchResponse>("search", { query: "fixture passage", limit: 100 });
  assert.equal(hits.length, indexed);
  const live = hits.find(({ echoKey }) => echoKey === "nat:codex-cli:row-65");
  assert.ok(live);
  assert.deepEqual([live.live, live.matchField, live.nativeSessionId, live.harnessId, live.cwd], [true, "content", "row-65", "codex", f.home]);
  const deleted = hits.find(({ echoKey }) => echoKey === "rec:r-solo");
  assert.ok(deleted);
  assert.notEqual(deleted.live, true);
});

test("stable archives above capacity do no history work or refresh on periodic scans", async (t) => {
  const upsert = t.mock.method(EchoesStore.prototype, "upsertIndexEntries");
  const f = await indexingFixture(t, indexRows(520), { initialDelayMs: 0, intervalMs: 40 });
  const changes = observeIndex(f);
  await waitFor(() => changes.some(({ indexState }) => !indexState.running && indexState.synced === 500), "first retention window indexed");
  assert.deepEqual(upsert.mock.calls.map(({ arguments: [entries] }) => entries.length), Array(10).fill(50));
  assert.equal(changes.filter(({ indexChanged }) => indexChanged).length, 10);
  assert.ok(changes.some(({ indexState, indexChanged }) => indexState.processed === 10 && indexState.synced === 0 && !indexChanged));
  const eventCount = changes.length;
  await waitFor(() => requestCount(f, "sessions.listRecords") >= 3, "a second scan settled and the next poll started");
  assert.equal(requestCount(f, "sessions.history"), 500);
  assert.equal(upsert.mock.callCount(), 10);
  assert.equal(changes.length, eventCount);
  assert.equal((await f.call<EchoSourcesStatusResponse>("sources.status")).index.totalEntries, 500);
});

function rowsWithCreatedAt(count: number) {
  return indexRows(count).map(({ updatedAt, ...row }) => ({ ...row, createdAt: updatedAt }));
}

async function assertQuietScans(f: EchoFixture, changes: ReturnType<typeof observeIndex>, rounds: number) {
  const indexFile = join(f.dataDir, "index.json");
  const saved = await stat(indexFile);
  const reads = requestCount(f, "sessions.history");
  const events = changes.length;
  const firstScan = requestCount(f, "sessions.listRecords");
  // Starting the next single-flight scan proves the preceding one has drained.
  for (let i = 1; i <= rounds + 1; i++) {
    scan(f);
    await waitFor(() => requestCount(f, "sessions.listRecords") >= firstScan + i, "quiet scan reached enumeration");
  }
  const after = await stat(indexFile);
  assert.equal(requestCount(f, "sessions.history"), reads);
  assert.equal(changes.length, events);
  assert.deepEqual([after.ino, after.mtimeMs], [saved.ino, saved.mtimeMs]);
}

test("W4-34 untimestamped native history is refreshed manually and once per automatic interval", { timeout: 10_000 }, async t => {
  const start = Date.now(), intervalMs = 60_000;
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const dated = { ...NATIVE, nativeSessionId: "dated", updatedAt: "2026-01-01T00:00:00Z" };
  let text = "first native passage";
  const f = await indexingFixture(t, [NATIVE, dated], { intervalMs }, (method, params) => {
    assert.equal(method, "sessions.history");
    return { messages: [message("m", params.nativeSessionId === NATIVE.nativeSessionId ? text : "dated passage")],
      truncated: false, source: "offline", nodeId: "local" };
  });
  const changes = observeIndex(f);
  const search = (query: string) => f.call<EchoSearchResponse>("search", { query });
  assert.deepEqual(await f.call("index.sync"), { synced: 2, skipped: 0, failed: 0, warnings: [] });
  text = "manual continuation";
  assert.deepEqual(await f.call("index.sync"), { synced: 1, skipped: 1, failed: 0, warnings: [] });
  assert.equal((await search(text)).hits[0]?.nativeSessionId, NATIVE.nativeSessionId);
  text = "periodic continuation";
  await assertQuietScans(f, changes, 1);
  const reads = requestCount(f, "sessions.history");
  t.mock.timers.setTime(start + intervalMs);
  scan(f);
  await waitFor(() => changes.some(({ indexState, indexChanged }) => indexChanged && indexState.mode === "auto"), "untimestamped native history refreshed");
  assert.equal(requestCount(f, "sessions.history"), reads + 1);
  assert.equal((await search(text)).hits[0]?.nativeSessionId, NATIVE.nativeSessionId);
});

test("W4-35 pure attachments are indexed by filename and media type with a readable excerpt", async t => {
  const record = { ...SOLO, updatedAt: "2026-01-01T00:00:00Z" };
  const f = await fixture(t, [record], () => ({
    messages: [{ id: "attachment", role: "user", parts: [{ type: "file", filename: "meeting.pdf", mimeType: "application/pdf" }] }],
    truncated: false, source: "offline", nodeId: "local",
  }));
  await mkdir(f.dataDir, { recursive: true });
  await writeFile(join(f.dataDir, "index.json"), JSON.stringify({ specVersion: "1", entries: {
    "rec:r-solo": { ...record, echoKey: "rec:r-solo", indexedAt: record.updatedAt, textVersion: 2, text: "", snippet: "" },
  } }));
  assert.deepEqual(await f.call("index.sync"), { synced: 1, skipped: 0, failed: 0, warnings: [] });
  for (const query of ["meeting.pdf", "application/pdf"]) {
    const { hits } = await f.call<EchoSearchResponse>("search", { query });
    assert.equal(hits.length, 1);
    assert.match(hits[0].snippet ?? "", /meeting\.pdf application\/pdf/);
  }
  assert.deepEqual(await f.call("index.sync"), { synced: 0, skipped: 1, failed: 0, warnings: [] });
});

test("a new session without updatedAt replaces the oldest entry in a full index", async (t) => {
  const records = rowsWithCreatedAt(500);
  const f = await indexingFixture(t, records);
  await f.call("index.sync");
  records.push({ ...SOLO, createdAt: "2026-02-01T00:00:00.000Z" });
  const changes = observeIndex(f);
  scan(f);
  await waitFor(() => changes.some(({ indexState }) => !indexState.running && indexState.synced === 1), "newest session indexed");
  const store = new EchoesStore(f.home, async (_key, tags) => tags);
  const entries = await store.readIndex();
  assert.equal(Object.keys(entries).length, 500);
  assert.ok(entries["rec:r-solo"] && entries["rec:row-0"]);
  assert.equal(entries["rec:row-499"], undefined);
  const { hits } = await f.call<EchoSearchResponse>("search", { query: "fixture passage r-solo" });
  assert.deepEqual(hits.map(({ echoKey }) => echoKey), ["rec:r-solo"]);
  await assertQuietScans(f, changes, 1);
});

test("a full index of tied creation times stays stable across three scans and reordered records", async (t) => {
  const [firstByKey, ...records] = rowsWithCreatedAt(501).map((row, i) => ({
    ...row, recordId: `tie-${String(i).padStart(3, "0")}`, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  records.reverse();
  const f = await indexingFixture(t, records);
  await f.call("index.sync");
  const changes = observeIndex(f);
  records.push(firstByKey);
  scan(f);
  await waitFor(() => changes.some(({ indexState }) => !indexState.running && indexState.synced === 1), "tie-break replaced the last key");
  const entries = await new EchoesStore(f.home, async (_key, tags) => tags).readIndex();
  assert.ok(entries["rec:tie-000"] && entries["rec:tie-499"]);
  assert.equal(entries["rec:tie-500"], undefined);
  records.reverse();
  await assertQuietScans(f, changes, 3);
});

test("a full window of newer cache-only entries excludes older live entries on repeat scans", async (t) => {
  const records = rowsWithCreatedAt(500);
  const f = await indexingFixture(t, records);
  await f.call("index.sync");
  const cutoffTime = records[499].createdAt;
  records.splice(0, records.length,
    { ...SOLO, createdAt: "2025-01-01T00:00:00.000Z" },
    { ...SOLO, recordId: "z-equal-time", nativeSessionId: "z-equal-time", createdAt: cutoffTime },
  );
  await assertQuietScans(f, observeIndex(f), 2);
});

test("completion events debounce and refresh a record whose timestamps did not change", async (t) => {
  const pendingRead = pauseRead(t);
  let passage = "original";
  const bodyReads: string[] = [];
  const f = await indexingFixture(t, [SOLO], {}, async (method) => {
    switch (method) {
      case "sessions.resume": return { id: "resume", recordId: SOLO.recordId, nativeSessionId: SOLO.nativeSessionId, targetId: SOLO.targetId };
      case "harness.send": passage += " new"; return { accepted: true, complete: true };
      case "harness.closeSession": return {};
      case "sessions.history": {
        const captured = passage;
        bodyReads.push(captured);
        if (bodyReads.length === 2) await pendingRead.pending;
        return { messages: [message("m", captured)] };
      }
      default: assert.fail(method);
    }
  });
  await f.call("index.sync");
  const changes = observeIndex(f);
  const scans = () => f.requests.filter(({ method, params }) => method === "sessions.listRecords" && params.limit === 200).length;
  const originalScans = scans();
  f.hostEvents.emit(`${GROUPS.callerId}.changed`, { listPrefsChanged: true });
  f.hostEvents.emit("opendata.changed", { kind: "identity" });
  await delay(20);
  assert.equal(scans(), originalScans);

  let completions = 0;
  f.events.on(PLUGIN_ID + ".changed", (event) => {
    if (!event.completed) return;
    completions++;
    scan(f);
    f.hostEvents.emit("harness.session.event", { event: { type: "turn-completed" } });
    f.hostEvents.emit(`${GROUPS.callerId}.changed`, { groupChanged: true });
  });
  const continueTurn = () => f.call("continue", { echoKey: "rec:r-solo", prompt: "append" });
  await continueTurn();
  await waitFor(() => bodyReads.length === 2, "completion started a refresh of the existing record");
  assert.equal(scans(), originalScans + 1);
  await continueTurn();
  await waitFor(() => completions === 2, "new completion while its older history read was pending");
  pendingRead.release();
  await waitFor(() => changes.filter(({ indexState }) => !indexState.running).length >= 2, "both dirty versions were indexed");
  assert.deepEqual(bodyReads, ["original", "original new", "original new new"]);
  const { hits } = await f.call<EchoSearchResponse>("search", { query: "new new" });
  assert.deepEqual(hits.map(({ echoKey }) => echoKey), ["rec:r-solo"]);
});

test("clearing after a source save drops queued work and delayed file echoes", async (t) => {
  const records = [SOLO];
  const f = await indexingFixture(t, records);
  const assertStillClear = async (reads: number) => {
    await delay(25);
    assert.equal(requestCount(f, "sessions.history"), reads);
    assert.equal((await f.call<EchoSourcesStatusResponse>("sources.status")).index.totalEntries, 0);
  };

  await f.call("index.sync");
  const saved = f.call("sources.set", { includeNative: false });
  const cleared = f.call("index.clear");
  await saved;
  assert.deepEqual(await cleared, { cleared: 1, remaining: 0 });
  await assertStillClear(1);

  await f.call("index.sync");
  await f.call("sources.set", { includeNative: true });
  assert.deepEqual(await f.call("index.clear"), { cleared: 1, remaining: 0 });
  notifySources(f);
  await assertStillClear(2);

  const changes = observeIndex(f);
  records.push(WORKSPACE);
  scan(f);
  await waitFor(() => changes.some(({ indexState }) => !indexState.running && indexState.synced === 2), "new session triggered a fresh scan");
  const { hits } = await f.call<EchoSearchResponse>("search", { query: "fixture passage r-a" });
  assert.deepEqual(hits.map(({ echoKey }) => echoKey), ["rec:r-a"]);
});

test("an external sources save invalidates in-flight and queued requests before rescanning", async (t) => {
  const held = pauseRead(t);
  const f = await indexingFixture(t, [...indexRows(2), WORKSPACE], {}, async (_method, params) => {
    if (params.recordId === "row-0") await held.pending;
    return { messages: [message("m", String(params.recordId))] };
  });
  const changes = observeIndex(f);
  const inFlight = f.call("index.sync", { sourceKind: "standalone" });
  await waitFor(() => requestCount(f, "sessions.history") === 1, "old history read entered");
  const queued = f.call("index.sync", { sourceKind: "standalone", force: true });
  const store = new EchoesStore(f.home, async (_key, tags) => tags);
  await store.writeSources({ includeStandalone: false });
  notifySources(f);
  await waitFor(() => changes.some(({ sourcesChanged }) => sourcesChanged), "external change invalidated the old scan");
  assert.equal(changes.find(({ sourcesChanged }) => sourcesChanged)?.indexState.running, false);
  held.release();
  const empty = { synced: 0, skipped: 0, failed: 0, warnings: [] };
  assert.deepEqual(await Promise.all([inFlight, queued]), [empty, empty]);
  await waitFor(() => changes.some(({ indexState }) => !indexState.running && indexState.mode === "auto" && indexState.synced === 1), "new settings took effect");
  assert.deepEqual(f.requests.filter(({ method }) => method === "sessions.history").map(({ params }) => params.recordId), ["row-0", "r-a"]);
  assert.deepEqual(Object.keys(await store.readIndex()), ["rec:r-a"]);
});

test("archive changes fence stale batches and manual sync can preempt automatic work", async (t) => {
  await t.test("clear drops buffered entries, the old rerun and a queued manual request", async (sub) => {
    const held = pauseRead(sub);
    const f = await indexingFixture(sub, indexRows(2), { batchSize: 1 }, async (_method, params) => {
      if (params.recordId === "row-1") await held.pending;
      return { messages: [message("m", "cleared history")] };
    });
    const changes = observeIndex(f);
    scan(f);
    await waitFor(() => requestCount(f, "sessions.history") === 2, "first automatic batch buffered");
    scan(f);
    const queued = f.call("index.sync", { force: true });
    assert.deepEqual(await f.call("index.clear"), { cleared: 0, remaining: 0 });
    assert.equal(changes.find(({ indexChanged }) => indexChanged)?.indexState.running, false);
    held.release();
    assert.deepEqual(await queued, { synced: 0, skipped: 0, failed: 0, warnings: [] });
    await delay(25);
    assert.equal(requestCount(f, "sessions.listRecords"), 1);
    assert.equal((await f.call<EchoSourcesStatusResponse>("sources.status")).index.totalEntries, 0);
  });

  await t.test("an interrupted manual sync reports only the batch committed before clear", async (sub) => {
    const held = pauseRead(sub);
    const f = await indexingFixture(sub, indexRows(2), { manualBatchSize: 1 }, async (_method, params) => {
      if (params.recordId === "row-1") await held.pending;
      return { messages: [message("m", String(params.recordId))] };
    });
    const manual = f.call("index.sync");
    await waitFor(() => requestCount(f, "sessions.history") === 2, "first manual batch committed and second read stopped");
    assert.deepEqual(await f.call("index.clear"), { cleared: 1, remaining: 0 });
    held.release();
    assert.deepEqual(await manual, { synced: 1, skipped: 0, failed: 0, warnings: [] });
    assert.equal((await f.call<EchoSourcesStatusResponse>("sources.status")).index.totalEntries, 0);
  });

  await t.test("disabling a source fences old reads and scans with the new settings", async (sub) => {
    const held = pauseRead(sub);
    const f = await indexingFixture(sub, [SOLO], {}, async () => {
      await held.pending;
      return { messages: [message("m", "disabled history")] };
    });
    const changes = observeIndex(f);
    scan(f);
    await waitFor(() => requestCount(f, "sessions.history") === 1, "background history read entered");
    scan(f);
    await f.call("sources.set", { includeStandalone: false });
    assert.equal(changes.find(({ sourcesChanged }) => sourcesChanged)?.indexState.running, false);
    held.release();
    await waitFor(() => requestCount(f, "sessions.listRecords") === 2, "re-scan after changing sources");
    const status = await f.call<EchoSourcesStatusResponse>("sources.status");
    assert.deepEqual([status.standalone.enabled, status.index.totalEntries, requestCount(f, "sessions.history")], [false, 0, 1]);
  });

  await t.test("migration keeps the source key from being written back", async (sub) => {
    const held = pauseRead(sub);
    const native = { ...NATIVE };
    const registered = { ...native, sourceKind: "standalone" as const, recordId: "r-attached" };
    const records = [native];
    let pauseNative = false;
    const f = await indexingFixture(sub, records, {}, async (method, params) => {
      switch (method) {
        case "harness.listAdapters": return [];
        case "sessions.open":
          records.splice(0, 1, registered);
          return { ...registered, id: "attached" };
        case "harness.closeSession": return {};
        case "sessions.history":
          if (pauseNative && params.nativeSessionId) await held.pending;
          return { messages: [message("m", "attached history")] };
        default: assert.fail(method);
      }
    });
    await writeResource(f.home, "harness", "codex", {
      specVersion: "1", id: "codex", name: "Codex", targetId: native.targetId, entryPath: join(f.home, "codex"),
    });
    await f.call("index.sync");
    native.updatedAt = "2026-12-11T00:00:00.000Z";
    pauseNative = true;
    const changes = observeIndex(f);
    scan(f);
    await waitFor(() => requestCount(f, "sessions.history") === 2, "old native refresh entered");
    await f.call("continue", { echoKey: "nat:codex-cli:native-ext", cwd: f.home });
    assert.equal((await f.call<EchoSourcesStatusResponse>("sources.status")).index.totalEntries, 0);
    held.release();
    await waitFor(() => changes.some(({ indexState }) => !indexState.running && indexState.synced === 1), "registered key indexed");
    const store = new EchoesStore(f.home, async (_key, tags) => tags);
    assert.deepEqual(Object.keys(await store.readIndex()), ["rec:r-attached"]);
  });

  await t.test("manual requests interrupt the batch delay and apply limits after skipping", { timeout: 5_000 }, async (sub) => {
    const f = await indexingFixture(sub, indexRows(3), { batchSize: 1, batchDelayMs: 60_000 });
    const changes = observeIndex(f);
    scan(f);
    await waitFor(() => changes.some(({ indexChanged }) => indexChanged), "first batch committed");
    assert.deepEqual(await f.call("index.sync", { limit: 1 }), { synced: 1, skipped: 1, failed: 0, warnings: [] });
    assert.deepEqual(f.requests.filter(({ method }) => method === "sessions.history").map(({ params }) => params.recordId), ["row-0", "row-1"]);
  });

  await t.test("manual sync reuses buffered automatic entries", async (sub) => {
    const held = pauseRead(sub);
    const f = await indexingFixture(sub, indexRows(3), { batchSize: 1 }, async (_method, params) => {
      if (params.recordId === "row-1") await held.pending;
      return { messages: [message("m", String(params.recordId))] };
    });
    scan(f);
    await waitFor(() => requestCount(f, "sessions.history") === 2, "first automatic batch buffered");
    assert.equal((await f.call<EchoSourcesStatusResponse>("sources.status")).index.totalEntries, 0);

    const manual = f.call("index.sync", { limit: 1 });
    held.release();
    assert.deepEqual(await manual, { synced: 1, skipped: 1, failed: 0, warnings: [] });
    assert.deepEqual(f.requests.filter(({ method }) => method === "sessions.history").map(({ params }) => params.recordId).slice(0, 3),
      ["row-0", "row-1", "row-1"]);
  });
});

test("a limited manual sync resumes the preempted automatic scan after settling", async (t) => {
  const held = pauseRead(t);
  let first = true;
  const f = await indexingFixture(t, indexRows(66), {}, async (_method, params) => {
    if (first) {
      first = false;
      await held.pending;
    }
    return { messages: [message("m", String(params.recordId))] };
  });
  const changes = observeIndex(f);
  scan(f);
  await waitFor(() => requestCount(f, "sessions.history") === 1, "automatic history read entered");
  const manual = f.call("index.sync", { limit: 1 });
  held.release();
  assert.deepEqual(await manual, { synced: 1, skipped: 0, failed: 0, warnings: [] });
  await waitFor(() => changes.some(({ indexState }) => !indexState.running && indexState.mode === "auto" && indexState.synced === 65), "remaining automatic work completed");
  assert.equal(requestCount(f, "sessions.listRecords"), 3);
  assert.equal((await f.call<EchoSourcesStatusResponse>("sources.status")).index.totalEntries, 66);
});

test("dispose drains the current read and cancels pending work without writing a late index", async (t) => {
  const held = pauseRead(t);
  const f = await indexingFixture(t, [SOLO], { intervalMs: 30 }, async () => {
    await held.pending;
    return { messages: [message("m", "late history")] };
  });
  scan(f);
  await waitFor(() => requestCount(f, "sessions.history") === 1, "background history read entered");
  scan(f);
  const preempting = f.call("index.sync", { limit: 1 });
  let drained = false;
  const disposed = Promise.resolve(f.dispose()).then(() => { drained = true; });
  await delay(5);
  assert.equal(drained, false);
  held.release();
  await disposed;
  assert.deepEqual(await preempting, { synced: 0, skipped: 0, failed: 0, warnings: [] });
  scan(f);
  await delay(40);
  assert.equal(requestCount(f, "sessions.listRecords"), 1);
  await assert.rejects(readFile(join(f.dataDir, "index.json")), { code: "ENOENT" });
});

test("search applies the time range before truncating 101 matches to 100", async t => {
  const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
  const records = Array.from({ length: 100 }, (_, i) => ({
    ...SOLO, recordId: "old-" + i, nativeSessionId: "thread-" + i, updatedAt: old, title: "needle",
  }));
  const f = await fixture(t, [...records, { ...SOLO, createdAt: new Date().toISOString() }]);
  await f.call("meta.update", { echoKey: "rec:r-solo", note: "needle" });
  const search = (options: Record<string, unknown>) =>
    f.call<EchoSearchResponse>("search", { query: "needle", limit: 100, ...options });
  const previous = await search({});
  assert.equal(previous.hits.length, 100);
  assert.ok(previous.hits.every(hit => hit.matchField === "title"));
  assert.deepEqual((await search({ timeRange: "24h" })).hits.map(hit => [hit.echoKey, hit.matchField]),
    [["rec:r-solo", "note"]]);
  assert.equal((await search({ sort: "updated", limit: 1 })).hits[0]?.echoKey, "rec:r-solo");
});

test("search sorts complete chains before limit and retains the matching cached generation", async t => {
  const now = Date.now();
  const records: SessionRecordSummary[] = [
    { ...WORKSPACE, title: "Zulu needle", updatedAt: new Date(now - 40 * 86_400_000).toISOString() },
    { ...WORKSPACE, recordId: "r-b", nativeSessionId: "native-b", title: "Alpha", createdAt: new Date(now).toISOString() },
    { ...SOLO, title: "Middle needle", updatedAt: new Date(now - 3_600_000).toISOString() },
  ];
  const f = await fixture(t, records);
  await f.call("index.sync");
  records.shift();
  const search = (options: Record<string, unknown>) =>
    f.call<EchoSearchResponse>("search", { query: "needle", limit: 1, ...options });
  assert.equal((await search({})).hits[0]?.echoKey, "rec:r-solo");
  for (const sort of ["updated", "title"]) {
    const { hits } = await search({ sort, timeRange: "24h" });
    assert.deepEqual(hits.map(hit => [hit.echoKey, hit.matchField, hit.live]), [["rec:r-a", "title", undefined]], sort);
  }
});

test("title sort uses the displayed note excerpt for an untitled cache-only hit before limiting", () => {
  const indexedAt = "2026-01-01T00:00:00Z";
  const hits = rankSearchHits({
    query: "needle", sort: "title", limit: 1, items: [], records: [],
    sources: { specVersion: "1", includeStandalone: true, includeNative: true, disabledWorkspaces: [], disabledTargets: [] },
    index: {
      "rec:r-solo": { ...SOLO, echoKey: "rec:r-solo", indexedAt, text: "Zulu archive", snippet: "Zulu archive" },
      "rec:r-a": { ...WORKSPACE, echoKey: "rec:r-a", indexedAt, title: "Middle needle", text: "", snippet: "" },
    },
    meta: { "rec:r-solo": { note: "Alpha needle", tags: [], updatedAt: indexedAt } },
  });
  assert.deepEqual(hits.map(hit => hit.echoKey), ["rec:r-solo"]);
});

test("W17-D1-07 a session change indexes the resumed text and skips unchanged records", async t => {
  const records = indexRows(2);
  let text = "before";
  const f = await indexingFixture(t, records, {}, method => method === "harness.listAdapters" ? [] :
    { messages: [message("m", text)], source: "offline", truncated: false, nodeId: "local" });
  await f.call("index.sync");
  const changes = observeIndex(f);
  text = "resumed passage";
  records[0].updatedAt = "2026-02-01T00:00:00.000Z";
  f.hostEvents.emit("opendata.changed", { kind: "session" });
  await waitFor(() => changes.some(({ indexState: s }) => !s.running && s.synced === 1), "incremental session sync");
  const { hits } = await f.call<EchoSearchResponse>("search", { query: text });
  assert.deepEqual(hits.map(hit => hit.echoKey), ["rec:row-0"]);
  text = "member continuation";
  f.hostEvents.emit("opendata.changed", { kind: "session", recordId: "row-1" });
  await f.call("index.sync");
  const resumed = await f.call<EchoSearchResponse>("search", { query: text });
  assert.deepEqual(resumed.hits.map(hit => hit.echoKey), ["rec:row-1"]);
});
