import * as assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { i18n } from "@hikoo-core/ai-weaver-ui";
import {
  buildOutcomeNotice,
  echoesErrorOverrides,
  errorText,
  formatIndexCorruptWarning,
  itemFromSearchHit,
  mergeHistoryPage,
  shouldRefreshSelectedSessionHistory,
  sourceKindsForCard,
  type EchoHistoryResponse,
  type EchoSearchHit,
  type EchoSessionItem,
} from "./echoes-types.js";
import {
  isHandoffDraftPreviewStale,
  mergeCarriedHandoffPrompt,
  requiresOwnerHandoff,
  resolveCarriedHandoffInstruction,
  shouldKeepCarriedHandoffInstruction,
} from "./handoff-draft.js";
import { buildHandoffPreviewParamsSig, reconcileHandoffPreviewResponse } from "../../src/session-display.js";
import { t } from "./i18n.js";
import {
  buildEchoHistoryRequest,
  findKnownEchoSessionItem,
} from "./echoes-history-request.js";
import {
  buildEchoSearchDepsKey,
  buildEchoSearchRequest,
} from "./echoes-search-request.js";
import {
  BACKGROUND_INDEX_REFRESH_MS,
  REFRESH_COALESCE_MS,
  createEchoesRefreshScheduler,
  type EchoesPendingRefresh,
} from "./echoes-refresh-scheduler.js";
import {
  applyLocalEchoMetaUpdate,
  buildEchoSearchCriteriaKey,
  IDLE_ECHO_SEARCH_STATE,
  resolveAttachedContinueEchoKey,
  resolveEchoSearchView,
  resolveEffectiveMetaSaveKey,
} from "./echoes-search-state.js";

function makeHistory(count: number, startId = 1): EchoHistoryResponse {
  const messages = Array.from({ length: count }, (_, idx) => ({
    id: `m-${startId + idx}`,
    role: idx % 2 === 0 ? ("user" as const) : ("assistant" as const),
    parts: [{ type: "text" as const, text: `message ${startId + idx}` }],
    timestamp: `2026-12-22T06:${String(idx).padStart(2, "0")}:00Z`,
  }));
  return {
    echoKey: "rec:sec-1",
    source: "live",
    nodeId: "local",
    messages,
    oldestId: messages[0]?.id,
    truncated: false,
  };
}

describe("F4: echoes selected session detail refresh on metadata change", () => {
  it("skips initial selection reload, triggers reload when updatedAt/summary/snippet changes, and merges 30 -> 40 messages cleanly", () => {
    const first = shouldRefreshSelectedSessionHistory(null, {
      echoKey: "rec:sec-1",
      updatedAt: "2026-12-22T06:30:00Z",
      summary: "old tail",
      active: false,
    });
    assert.equal(first.shouldReload, false);

    // Same metadata -> no spurious refetch
    const unchanged = shouldRefreshSelectedSessionHistory(first.next, {
      echoKey: "rec:sec-1",
      updatedAt: "2026-12-22T06:30:00Z",
      summary: "old tail",
      active: false,
    });
    assert.equal(unchanged.shouldReload, false);

    // After refresh / search hit returns updated metadata for the same selectedKey -> reload
    const updated = shouldRefreshSelectedSessionHistory(unchanged.next, {
      echoKey: "rec:sec-1",
      updatedAt: "2026-12-22T06:40:00Z",
      summary: "old tail",
      snippet: "new keyword hit",
      active: false,
    });
    assert.equal(updated.shouldReload, true);

    // Switching to another session only records baseline without duplicate reload
    const switched = shouldRefreshSelectedSessionHistory(updated.next, {
      echoKey: "rec:sec-2",
      updatedAt: "2026-12-22T06:41:00Z",
      summary: "other",
      active: false,
    });
    assert.equal(switched.shouldReload, false);

    // mergeHistoryPage seamlessly merges 30 -> 40 without losing earlier loaded prefix
    const prev30 = makeHistory(30, 1);
    const tail20 = makeHistory(20, 21); // overlaps m-21..m-30 and adds m-31..m-40
    const merged = mergeHistoryPage(prev30, tail20);
    assert.equal(merged.messages.length, 40);
    assert.equal(merged.messages[0]?.id, "m-1");
    assert.equal(merged.messages[39]?.id, "m-40");
  });

  it("refreshes the open session detail directly when user clicks the manual list refresh button", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const uiSrcDir = existsSync(join(here, "EchoesApp.tsx")) ? here : resolve(here, "../../../ui/src");
    const src = readFileSync(resolve(uiSrcDir, "EchoesApp.tsx"), "utf8");
    const match = /const handleRefreshList = useCallback\(\(\) => \{[\s\S]*?\}, \[[^\]]+\]\);/.exec(src);
    assert.ok(match, "handleRefreshList callback must exist in EchoesApp.tsx");
    assert.match(match[0], /void loadList\(\)/);
    assert.match(match[0], /selectedKeyRef\.current/);
    assert.match(match[0], /loadHistory\(selectedKeyRef\.current\)/);
  });
});

describe("P6c: echoes background auto-index throttling and hidden-view deferred flush", () => {
  function createFakeClock() {
    let now = 0;
    let nextId = 1;
    const timers = new Map<number, { due: number; fn: () => void }>();
    return {
      setTimer(fn: () => void, ms: number) {
        const id = nextId++;
        timers.set(id, { due: now + ms, fn });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer(id: ReturnType<typeof setTimeout>) {
        timers.delete(id as unknown as number);
      },
      tick(ms: number) {
        now += ms;
        for (;;) {
          const ready = [...timers.entries()]
            .filter(([, entry]) => entry.due <= now)
            .sort((a, b) => a[1].due - b[1].due)[0];
          if (!ready) break;
          timers.delete(ready[0]);
          ready[1].fn();
        }
      },
      activeCount: () => timers.size,
    };
  }

  it("throttles continuous running auto-index updates to 1500ms trailing and flushes immediately when auto-index finishes", () => {
    const clock = createFakeClock();
    const flushes: EchoesPendingRefresh[] = [];
    const scheduler = createEchoesRefreshScheduler({
      isVisible: () => true,
      onFlush: (pending) => flushes.push(pending),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    // 5 consecutive batches arriving every 250ms while auto-index is running coalesce into 1 trailing flush at 1500ms.
    for (let i = 0; i < 5; i += 1) {
      scheduler.schedule({
        list: true,
        sources: true,
        search: true,
        quiet: true,
        throttleMs: BACKGROUND_INDEX_REFRESH_MS,
      });
      clock.tick(250);
    }
    assert.equal(flushes.length, 0, "must not flush every 250ms batch");
    clock.tick(250);
    assert.equal(flushes.length, 1);
    assert.deepEqual(flushes[0], { catalog: false, list: true, sources: true, knowledge: false, historian: false, search: true, quiet: true });

    // Next batch starts another 1500ms window, then indexState.running=false completion flushes immediately.
    scheduler.schedule({
      list: true,
      sources: true,
      search: true,
      quiet: true,
      throttleMs: BACKGROUND_INDEX_REFRESH_MS,
    });
    clock.tick(100);
    assert.equal(flushes.length, 1);
    assert.equal(scheduler.flushIfPending(), true);
    assert.equal(flushes.length, 2);
    assert.equal(clock.activeCount(), 0);

    // Urgent non-background refresh preempts a pending 1500ms background window to 80ms and upgrades quiet=false.
    scheduler.schedule({
      list: true,
      sources: true,
      search: true,
      quiet: true,
      throttleMs: BACKGROUND_INDEX_REFRESH_MS,
    });
    scheduler.schedule({ catalog: true, list: true, quiet: false });
    clock.tick(REFRESH_COALESCE_MS - 1);
    assert.equal(flushes.length, 2);
    clock.tick(1);
    assert.equal(flushes.length, 3);
    assert.equal(flushes[2]?.catalog, true);
    assert.equal(flushes[2]?.quiet, false);
  });

  it("defers all refreshes while hidden and coalesces them into one flush on returning visible, with 0 flushes when clean", () => {
    const clock = createFakeClock();
    const flushes: EchoesPendingRefresh[] = [];
    let visible = false;
    const scheduler = createEchoesRefreshScheduler({
      isVisible: () => visible,
      onFlush: (pending) => flushes.push(pending),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    // Returning visible with no dirty events fires 0 refreshes.
    visible = true;
    scheduler.onVisibilityChange(true);
    assert.equal(flushes.length, 0);

    // Hide page; background opendata + echoes.changed events accumulate with 0 timers / 0 flushes.
    visible = false;
    scheduler.onVisibilityChange(false);
    scheduler.schedule({ catalog: true, list: true, sources: true, search: true, quiet: false });
    scheduler.schedule({
      list: true,
      sources: true,
      search: true,
      quiet: true,
      throttleMs: BACKGROUND_INDEX_REFRESH_MS,
    });
    assert.equal(scheduler.flushIfPending(), false);
    clock.tick(5000);
    assert.equal(flushes.length, 0);
    assert.equal(clock.activeCount(), 0);
    assert.equal(scheduler.hasPending(), true);

    // Return visible -> single coalesced flush carrying merged flags.
    visible = true;
    scheduler.onVisibilityChange(true);
    assert.equal(flushes.length, 1);
    assert.deepEqual(flushes[0], { catalog: true, list: true, sources: true, knowledge: false, historian: false, search: true, quiet: false });
    assert.equal(scheduler.hasPending(), false);

    // T3-5: Under occluded window (isVisible() stays false), shell.visibility=true force-flushes pending dirty once.
    visible = false;
    scheduler.schedule({ catalog: true, list: true, historian: true, quiet: false });
    assert.equal(scheduler.hasPending(), true);
    scheduler.onVisibilityChange(true, true);
    assert.equal(flushes.length, 2);
    assert.deepEqual(flushes[1], { catalog: true, list: true, sources: false, knowledge: false, historian: true, search: false, quiet: false });
    assert.equal(scheduler.hasPending(), false);

    // Hiding while a visible timer is already pending cancels the timer and preserves pending flags until visible again.
    visible = true;
    scheduler.schedule({ list: true, sources: true, search: true, quiet: true, throttleMs: BACKGROUND_INDEX_REFRESH_MS });
    assert.equal(clock.activeCount(), 1);
    visible = false;
    scheduler.onVisibilityChange(false);
    assert.equal(clock.activeCount(), 0);
    clock.tick(5000);
    assert.equal(flushes.length, 2);
    visible = true;
    scheduler.onVisibilityChange(true);
    assert.equal(flushes.length, 3);
  });

  it("wires shell.visibility, document visibilitychange, T3-7 hidden guards, S-2 search guard, and auto-index completion flush in EchoesApp.tsx", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const uiSrcDir = existsSync(join(here, "EchoesApp.tsx")) ? here : resolve(here, "../../../ui/src");
    const src = readFileSync(resolve(uiSrcDir, "EchoesApp.tsx"), "utf8");
    assert.ok(src.includes('useUiEvent<{ visible?: boolean }>("shell.visibility"'));
    assert.ok(src.includes('document.addEventListener("visibilitychange"'));
    assert.ok(src.includes("BACKGROUND_INDEX_REFRESH_MS"));
    assert.ok(src.includes("payload.indexState.running === false"));
    assert.ok(src.includes("refreshSchedulerRef.current?.flushIfPending()"));
    assert.ok(src.includes("onVisibilityChange(nextShellVisible, nextShellVisible)"));
    assert.ok(src.includes("scheduleRefresh({ historian: true })"));
    assert.ok(src.includes("scheduleRefresh({ search: true, quiet })"));
    assert.ok(src.includes("if (historianEnabled && distillOpenRef.current && surfaceRef.current === \"standalone\")"));
    const reconnectIdx = src.indexOf('useUiEvent("throne.reconnected"');
    assert.ok(reconnectIdx >= 0);
    assert.ok(src.slice(reconnectIdx, reconnectIdx + 240).includes("if (!isPageVisible())"));
  });

  it("v0.1.6: routes embedded CLI launch/resume to written-chat cli-groups with cwd while preserving standalone cli-workbench fallback", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const uiSrcDir = existsSync(join(here, "EchoesApp.tsx")) ? here : resolve(here, "../../../ui/src");
    const src = readFileSync(resolve(uiSrcDir, "EchoesApp.tsx"), "utf8");
    const launchIdx = src.indexOf("const handleIdentityLaunched = useCallback");
    assert.ok(launchIdx >= 0);
    const launchBlock = src.slice(launchIdx, launchIdx + 1200);
    assert.match(launchBlock, /pageId:\s*"written-chat"/);
    assert.match(launchBlock, /tab:\s*"cli-groups"/);
    assert.match(launchBlock, /result\.cwd/);
    assert.doesNotMatch(launchBlock, /pageId:\s*"cli-workbench"/);
    // Standalone fallback must stay intact
    assert.match(launchBlock, /surface === "standalone"/);
    assert.match(launchBlock, /setActiveTab\("cli-workbench"\)/);
    assert.match(src, /<CliWorkbench[\s\S]*surface="standalone"/);
  });
});

describe("Item 4: echoes-of-ai direct location params for echoes.history", () => {
  const nativeItem: EchoSessionItem = {
    echoKey: "nat:codex-cli:sess-42",
    sourceKind: "native",
    targetId: "codex-cli",
    harnessId: "codex-main",
    nativeSessionId: "sess-42",
    cwd: "/Users/demo/project",
    title: "Codex Refactor",
    active: false,
    nodeId: "local",
    indexed: true,
    updatedAt: "2026-12-23T01:00:00.000Z",
    tags: [],
  };

  const workspaceMemberItem: EchoSessionItem = {
    echoKey: "rec:rec-ws-1",
    sourceKind: "workspace",
    recordId: "rec-ws-1",
    workspaceId: "ws-alpha",
    memberId: "backend",
    targetId: "claude-code",
    nativeSessionId: "claude-sess-1",
    title: "Backend Session",
    active: true,
    nodeId: "local",
    indexed: true,
    updatedAt: "2026-12-23T01:05:00.000Z",
    tags: [],
  };

  const standaloneItem: EchoSessionItem = {
    echoKey: "rec:rec-solo-9",
    sourceKind: "standalone",
    recordId: "rec-solo-9",
    targetId: "codex-cli",
    nativeSessionId: "solo-sess-9",
    title: "Standalone Chat",
    active: false,
    nodeId: "local",
    indexed: true,
    updatedAt: "2026-12-23T01:10:00.000Z",
    tags: [],
  };

  it("sends direct native location fields (targetId, nativeSessionId, harnessId, cwd) and beforeId", () => {
    const req = buildEchoHistoryRequest(nativeItem.echoKey, nativeItem, "msg-120");
    assert.deepEqual(req, {
      echoKey: "nat:codex-cli:sess-42",
      targetId: "codex-cli",
      nativeSessionId: "sess-42",
      harnessId: "codex-main",
      cwd: "/Users/demo/project",
      limit: 40,
      beforeId: "msg-120",
    });
  });

  it("sends workspaceId, memberId, and recordId for workspace member sessions and recordId for standalone sessions", () => {
    assert.deepEqual(buildEchoHistoryRequest(workspaceMemberItem.echoKey, workspaceMemberItem), {
      echoKey: "rec:rec-ws-1",
      workspaceId: "ws-alpha",
      memberId: "backend",
      recordId: "rec-ws-1",
      limit: 40,
    });
    assert.deepEqual(buildEchoHistoryRequest(standaloneItem.echoKey, standaloneItem), {
      echoKey: "rec:rec-solo-9",
      recordId: "rec-solo-9",
      limit: 40,
    });
  });

  it("falls back to { echoKey, limit } on cold deep link and resolves known items across items, retainedSelected, and searchHits", () => {
    assert.equal(
      findKnownEchoSessionItem("nat:codex-cli:unknown", {
        items: [nativeItem],
        retainedSelected: null,
        searchHits: [],
      }),
      null,
    );
    assert.deepEqual(buildEchoHistoryRequest("nat:codex-cli:unknown", null), {
      echoKey: "nat:codex-cli:unknown",
      limit: 40,
    });
    const searchHit: EchoSearchHit = {
      echoKey: standaloneItem.echoKey,
      sourceKind: "standalone",
      recordId: standaloneItem.recordId,
      targetId: standaloneItem.targetId,
      nativeSessionId: standaloneItem.nativeSessionId,
      title: standaloneItem.title,
      tags: [],
      snippet: "match",
      matchField: "content",
    };
    const sources = {
      items: [nativeItem],
      retainedSelected: workspaceMemberItem,
      searchHits: [searchHit],
    };
    assert.equal(findKnownEchoSessionItem(nativeItem.echoKey, sources), nativeItem);
    assert.equal(findKnownEchoSessionItem(workspaceMemberItem.echoKey, sources), workspaceMemberItem);
    const fromSearch = findKnownEchoSessionItem(standaloneItem.echoKey, sources);
    assert.equal(fromSearch?.echoKey, standaloneItem.echoKey);
    assert.equal(fromSearch?.recordId, standaloneItem.recordId);
  });
});

describe("V18-27 / V18-28 / V18-56 / B10: echoes standalone+relay bucket and English i18n", () => {
  it("V18-27: sourceKindsForCard maps standalone source card to [standalone, relay] and preserves other source kinds", () => {
    assert.deepEqual(sourceKindsForCard("standalone"), ["standalone", "relay"]);
    assert.deepEqual(sourceKindsForCard("workspace"), ["workspace"]);
    assert.deepEqual(sourceKindsForCard("native"), ["native"]);
    assert.deepEqual(sourceKindsForCard("relay"), ["relay"]);
  });

  it("V18-56 & B10: error overrides, outcome notices, INDEX_CORRUPT title+body, and Echoes toasts localize cleanly in English with zero CJK leaks", () => {
    const prev = i18n.get();
    try {
      const backendCorruptWarning = {
        code: "INDEX_CORRUPT" as const,
        message: "全文索引缓存已损坏，已按空索引降级；点击「同步索引」可重建。",
      };
      i18n.set("en");
      const corruptEn = formatIndexCorruptWarning(backendCorruptWarning);
      assert.doesNotMatch(corruptEn.title, /[\u4e00-\u9fff「」（）：。]/);
      assert.doesNotMatch(corruptEn.text, /[\u4e00-\u9fff「」（）：。]/);
      assert.match(corruptEn.text, /corrupted/i);

      i18n.set("zh-CN");
      const corruptZh = formatIndexCorruptWarning(backendCorruptWarning);
      assert.match(corruptZh.title, /本地全文索引异常/);
      assert.match(corruptZh.text, /全文索引缓存已损坏/);

      i18n.set("en");
      const overrides = echoesErrorOverrides();
      assert.equal(typeof overrides.RECORD_NOT_FOUND, "string");
      assert.equal(typeof overrides.PERMISSION_DENIED, "string");
      assert.doesNotMatch(String(overrides.RECORD_NOT_FOUND), /[\u4e00-\u9fff「」（）。]/);
      assert.doesNotMatch(String(overrides.PERMISSION_DENIED), /[\u4e00-\u9fff「」（）。]/);
      assert.doesNotMatch(errorText(new Error("session has no readable log")), /[\u4e00-\u9fff「」（）。]/);
      assert.doesNotMatch(errorText(new Error("EACCES permission denied")), /[\u4e00-\u9fff「」（）。]/);

      const started = buildOutcomeNotice(t("echoes.outcome.attachedNative", "接管外部原生会话"), {
        targetId: "codex-cli",
        sessionId: "sess-1",
        nativeSessionId: "nat-1",
        recordId: "rec-1",
        accepted: true,
        complete: false,
        started: true,
        closed: false,
      });
      assert.doesNotMatch(`${started.title ?? ""} ${started.text}`, /[\u4e00-\u9fff「」（）：。]/);

      const doneWarn = buildOutcomeNotice(t("echoes.outcome.handoff", "交接会话"), {
        targetId: "codex-cli",
        sessionId: "sess-2",
        nativeSessionId: "nat-2",
        recordId: "rec-2",
        accepted: true,
        complete: true,
        replyText: "Done",
        closed: false,
      });
      assert.doesNotMatch(`${doneWarn.title ?? ""} ${doneWarn.text}`, /[\u4e00-\u9fff「」（）：。]/);

      const samples = [
        t("echoes.sources.corruptTitle", "本地全文索引异常"),
        t("echoes.continue.deliveryUncertain", "这次续接没有收到确认，暂时无法判断是否已送达。请先打开原会话查看，确认没收到再重试。"),
        t("echoes.continue.bgFailed", "后台续接未能完成：{error}", { error: "timeout" }),
        t("echoes.continue.bgDone", "后台会话回合已完成，已刷新历史记录。"),
        t("echoes.meta.saved", "已保存会话标签/备注。"),
        t("echoes.distill.limitWarn", "单次知识提炼最多勾选 {max} 条会话，已按上限截取。", { max: 8 }),
        t("echoes.distill.identityRequired", "请先选择用于执行知识提炼的身份。"),
        t("echoes.distill.dispatched", "已派发知识提炼任务（后台生成草稿中）…"),
        t("echoes.distill.cancelled", "已取消本次知识提炼。"),
        t("echoes.knowledge.savedTitle", "已沉淀开放知识"),
        t("echoes.relay.jumpTitle", "已转入多身份工作台续聊"),
        t("echoes.relay.standaloneTitle", "接力线程已创建，请在主窗打开"),
      ];
      for (const s of samples) {
        assert.doesNotMatch(s, /[\u4e00-\u9fff「」（）：。]/, `English echoes string leaked CJK: ${s}`);
      }
    } finally {
      i18n.set(prev);
    }
  });

  it("W7-08: search view binds hits and errors strictly to the active query criteria", () => {
    const keyAlpha = buildEchoSearchCriteriaKey({ query: "alpha", sourceKindKey: "", workspaceId: "", targetId: "", tagsKey: "" });
    const keyBeta = buildEchoSearchCriteriaKey({ query: "beta", sourceKindKey: "", workspaceId: "", targetId: "", tagsKey: "" });
    const alphaHit: EchoSearchHit = {
      echoKey: "rec:1", title: "Alpha", sourceKind: "workspace", targetId: "codex-cli",
      updatedAt: "2026-12-27T00:00:00Z", tags: [], snippet: "alpha", matchField: "content",
    };
    const alphaState = { criteriaKey: keyAlpha, hits: [alphaHit], error: null, loading: false };
    assert.equal(resolveEchoSearchView(alphaState, keyBeta).hits, null);
    assert.equal(resolveEchoSearchView(alphaState, keyBeta).loading, true);

    const errView = resolveEchoSearchView({ criteriaKey: keyBeta, hits: null, error: "index busy", loading: false }, keyBeta);
    assert.equal(errView.hits, null);
    assert.equal(errView.error, "index busy");
    assert.deepEqual(resolveEchoSearchView(IDLE_ECHO_SEARCH_STATE, ""), { hits: null, error: null, loading: false });
  });

  it("W7-18: local meta patch preserves updates/explicit clears and EchoesApp invalidates in-flight loads then catches up", () => {
    const mk = (echoKey: string, note: string | undefined, tags: string[]): EchoSessionItem => ({
      echoKey, sourceKind: "workspace", targetId: "codex-cli", nodeId: "local", indexed: true, nativeSessionId: "nat-1",
      title: echoKey, updatedAt: "2026-12-27T00:00:00Z", active: false, ...(note !== undefined ? { note } : {}), tags,
    });
    const list = [mk("rec:1", "old", []), mk("rec:2", "stale note", ["old-tag"]), mk("rec:3", "other", ["ok"])];
    const updated = applyLocalEchoMetaUpdate(list, "rec:1", { updatesNote: true, note: "confirmed note", tags: ["important"] });
    const cleared = applyLocalEchoMetaUpdate(updated, "rec:2", { updatesNote: true, note: undefined, tags: [] });
    assert.equal(cleared[0]?.note, "confirmed note");
    assert.deepEqual(cleared[0]?.tags, ["important"]);
    assert.equal(cleared[1]?.note, undefined);
    assert.deepEqual(cleared[1]?.tags, []);
    assert.equal(cleared[2]?.note, "other");

    const here = dirname(fileURLToPath(import.meta.url));
    const uiSrcDir = existsSync(join(here, "EchoesApp.tsx")) ? here : resolve(here, "../../../ui/src");
    const src = readFileSync(resolve(uiSrcDir, "EchoesApp.tsx"), "utf8");
    const saveIdx = src.indexOf("const handleSaveMeta = useCallback");
    const saveBlock = src.slice(saveIdx, saveIdx + 2600);
    assert.match(saveBlock, /listSeqRef\.current \+= 1/);
    assert.match(saveBlock, /pickerSeqRef\.current \+= 1/);
    assert.match(saveBlock, /searchSeqRef\.current \+= 1/);
    assert.match(saveBlock, /void loadList\(\{ quiet: true \}\)/);
  });
});

describe("W9-10: echoes.search forwards timeRange and sort and re-queries on filter/sort changes", () => {
  it("forwards timeRange and sort (default updated), changes deps key when only timeRange or sort changes, and skips empty queries", () => {
    const emptyReq = buildEchoSearchRequest({ query: "   ", values: { timeRange: ["24h"] }, sort: "title" });
    assert.equal(emptyReq, null);
    assert.equal(buildEchoSearchDepsKey(emptyReq), "");

    const baseReq = buildEchoSearchRequest({ query: "  alpha ", values: {}, sort: "" });
    assert.deepEqual(baseReq, { query: "alpha", sort: "updated", limit: 100 });

    const onlyTimeChangedReq = buildEchoSearchRequest({ query: "alpha", values: { timeRange: ["24h"] }, sort: "" });
    assert.deepEqual(onlyTimeChangedReq, { query: "alpha", timeRange: "24h", sort: "updated", limit: 100 });
    assert.notEqual(buildEchoSearchDepsKey(baseReq), buildEchoSearchDepsKey(onlyTimeChangedReq));

    const onlySortChangedReq = buildEchoSearchRequest({ query: "alpha", values: {}, sort: "title" });
    assert.deepEqual(onlySortChangedReq, { query: "alpha", sort: "title", limit: 100 });
    assert.notEqual(buildEchoSearchDepsKey(baseReq), buildEchoSearchDepsKey(onlySortChangedReq));

    assert.equal(
      buildEchoSearchDepsKey(baseReq),
      buildEchoSearchDepsKey(buildEchoSearchRequest({ query: "alpha", values: { timeRange: ["invalid"] }, sort: "updated" })),
    );
    assert.deepEqual(
      buildEchoSearchRequest({
        query: "alpha",
        values: { sourceKind: ["standalone", "relay"], workspaceId: ["ws-1"], targetId: ["codex-cli"], tags: ["urgent"], timeRange: ["7d"] },
        sort: "title",
      }),
      {
        query: "alpha",
        sourceKinds: ["standalone", "relay"],
        workspaceId: "ws-1",
        targetId: "codex-cli",
        tags: ["urgent"],
        timeRange: "7d",
        sort: "title",
        limit: 100,
      },
    );
  });
});

describe("W19 F6: attached native continue rebinds subsequent meta saves to new rec: key", () => {
  it("resolves migrated rec: key for started/complete attached continues and leaves resumed/failed unchanged", () => {
    assert.equal(
      resolveAttachedContinueEchoKey("nat:codex:1", { started: true, complete: false, mode: "attached", recordId: "r-42" }),
      "rec:r-42",
    );
    assert.equal(
      resolveAttachedContinueEchoKey("nat:codex:1", { started: false, complete: true, mode: "attached", recordId: "r-42" }),
      "rec:r-42",
    );
    assert.equal(
      resolveAttachedContinueEchoKey("nat:codex:1", { started: true, complete: true, mode: "resumed", recordId: "r-42" }),
      null,
    );
    assert.equal(
      resolveAttachedContinueEchoKey("nat:codex:1", { started: false, complete: false, mode: "attached", recordId: "r-42" }),
      null,
    );
    assert.equal(
      resolveAttachedContinueEchoKey("nat:codex:1", { started: true, complete: false, mode: "attached" }),
      null,
    );

    const migrated = new Map<string, string>([["nat:codex:1", "rec:r-42"]]);
    assert.equal(resolveEffectiveMetaSaveKey("nat:codex:1", migrated), "rec:r-42");
    assert.equal(resolveEffectiveMetaSaveKey("nat:codex:2", migrated), "nat:codex:2");
  });
});

describe("F21-05: relay & foreign-owner records require handoff and preserve user instruction on switch", () => {
  it("routes relay (even offline without hint) and ownerHandoffRequired hits to handoff while allowing own records", () => {
    assert.equal(requiresOwnerHandoff({ sourceKind: "relay" }), true);
    assert.equal(requiresOwnerHandoff({ sourceKind: "workspace" }), true);
    const foreignHit: EchoSearchHit = {
      echoKey: "rec:sec-1",
      sourceKind: "standalone",
      ownerHandoffRequired: true,
      targetId: "codex-cli",
      tags: [],
      snippet: "secretary turn",
      matchField: "content",
    };
    assert.equal(requiresOwnerHandoff(itemFromSearchHit(foreignHit)), true);
    assert.equal(requiresOwnerHandoff({ sourceKind: "standalone" }), false);
    assert.equal(requiresOwnerHandoff({ sourceKind: "native" }), false);
  });

  it("preserves multi-line carried instruction when merging preview and blocks late preview after manual edit", () => {
    const instruction = "请继续修复边界用例\n并确认日志输出";
    const merged = mergeCarriedHandoffPrompt("## 历史摘要\n上一轮已完成排查。", instruction);
    assert.ok(merged.includes("## 历史摘要"));
    assert.ok(merged.endsWith(instruction));
    assert.equal(mergeCarriedHandoffPrompt("", instruction), instruction);

    const lateAfterEdit = reconcileHandoffPreviewResponse(
      { seq: 1, promptEditRev: 0, cwdEditRev: 0, paramsSig: "12|0|" },
      { seq: 1, promptEditRev: 1, cwdEditRev: 0, currentCwd: "/ws", paramsSig: "12|0|" },
      "/ws",
    );
    assert.equal(lateAfterEdit.stale, false);
    assert.equal(lateAfterEdit.applyPrompt, false);
  });

  it("M-08: preserves carried reply when history repeats it and respects manual deletion on regenerate", () => {
    const prev = i18n.get();
    try {
      const historyPreview = "以下是来自已有会话的历史上下文摘录：\n\n[助手] 你想只读审查还是直接修复？";
      i18n.set("zh-CN");
      const mergedZh = mergeCarriedHandoffPrompt(historyPreview, "只读审查");
      assert.ok(mergedZh.includes("本轮答复：\n只读审查"));
      assert.equal(shouldKeepCarriedHandoffInstruction({ carriedInstruction: "只读审查", currentPrompt: mergedZh, promptCustomized: false }), true);
      assert.equal(shouldKeepCarriedHandoffInstruction({ carriedInstruction: "只读审查", currentPrompt: historyPreview, promptCustomized: true }), false);

      i18n.set("en");
      assert.ok(mergeCarriedHandoffPrompt(historyPreview, "read-only review").includes("Current reply:\nread-only review"));
    } finally {
      i18n.set(prev);
    }
  });

  it("M-07: flags stale preview after Continue->Handoff auto-merge when params change while keeping real manual edits", () => {
    const initialSig = buildHandoffPreviewParamsSig({ maxTurns: "12", includeTools: false, note: "" });
    const nextSig = buildHandoffPreviewParamsSig({ maxTurns: "1", includeTools: false, note: "只读，不改文件" });

    assert.equal(isHandoffDraftPreviewStale({ generatedParamsSig: initialSig, currentParamsSig: nextSig, promptCustomized: false, hasCarriedInstruction: true }), true);
    assert.equal(isHandoffDraftPreviewStale({ generatedParamsSig: null, currentParamsSig: nextSig, promptCustomized: false, hasCarriedInstruction: true }), true);
    assert.equal(isHandoffDraftPreviewStale({ generatedParamsSig: nextSig, currentParamsSig: nextSig, promptCustomized: false, hasCarriedInstruction: true }), false);
    assert.equal(isHandoffDraftPreviewStale({ generatedParamsSig: initialSig, currentParamsSig: nextSig, promptCustomized: true, hasCarriedInstruction: true }), false);
  });

  it("F-12: does not revert edited carried reply ('同意' -> '不同意') on regenerate and handles prefix/deletion boundaries", () => {
    const prev = i18n.get();
    try {
      i18n.set("zh-CN");
      const preview1 = "以下是来自已有会话的历史上下文摘录：\n\n[助手] 确认执行吗？\n本轮答复：\n历史里的旧文本";
      const editedReject = `${preview1}\n\n本轮答复：\n不同意`;
      const editedExtend = `${preview1}\n\n本轮答复：\n同意，但先别改代码`;

      assert.equal(
        shouldKeepCarriedHandoffInstruction({ carriedInstruction: "同意", currentPrompt: editedReject, promptCustomized: true }),
        false,
      );
      assert.equal(
        shouldKeepCarriedHandoffInstruction({ carriedInstruction: "同意", currentPrompt: editedExtend, promptCustomized: true }),
        false,
      );
      assert.equal(
        resolveCarriedHandoffInstruction({
          carriedInstruction: "同意",
          currentPrompt: editedReject,
          promptCustomized: true,
          lastPreviewPrompt: preview1,
        }),
        "不同意",
      );
      // Deleting the appended reply must not pick up a matching heading from history text.
      assert.equal(
        resolveCarriedHandoffInstruction({
          carriedInstruction: "同意",
          currentPrompt: preview1,
          promptCustomized: true,
          lastPreviewPrompt: preview1,
        }),
        "",
      );
    } finally {
      i18n.set(prev);
    }
  });
});
