import * as assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, register } from "node:module";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_UI_PREFERENCES, type UiBridge, type UiPreferences } from "@hikoo-core/ai-law-contracts";
import { i18n, motion } from "@hikoo-core/ai-weaver-ui";
import {
  buildOutcomeNotice,
  echoesErrorOverrides,
  errorText,
  formatIndexCorruptWarning,
  mergeHistoryPage,
  shouldRefreshSelectedSessionHistory,
  sourceKindsForCard,
  type EchoHistoryResponse,
  type EchoSearchHit,
  type EchoSessionItem,
} from "./echoes-types.js";
import { t } from "./i18n.js";
import {
  buildEchoHistoryRequest,
  findKnownEchoSessionItem,
} from "./echoes-history-request.js";
import {
  buildEchoSearchDepsKey,
  buildEchoSearchRequest,
  normalizeEchoSearchSort,
  normalizeEchoSearchTimeRange,
} from "./echoes-search-request.js";
import {
  BACKGROUND_INDEX_REFRESH_MS,
  REFRESH_COALESCE_MS,
  createEchoesRefreshScheduler,
  type EchoesPendingRefresh,
} from "./echoes-refresh-scheduler.js";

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
});

describe("W9-10: echoes.search forwards timeRange and sort and re-queries on filter/sort changes", () => {
  it("builds search payload with normalized sort (default updated) and timeRange, and returns null when keyword is empty", () => {
    assert.equal(normalizeEchoSearchSort(undefined), "updated");
    assert.equal(normalizeEchoSearchSort(""), "updated");
    assert.equal(normalizeEchoSearchSort("updated"), "updated");
    assert.equal(normalizeEchoSearchSort("title"), "title");
    assert.equal(normalizeEchoSearchTimeRange(undefined), undefined);
    assert.equal(normalizeEchoSearchTimeRange(""), undefined);
    assert.equal(normalizeEchoSearchTimeRange("24h"), "24h");
    assert.equal(normalizeEchoSearchTimeRange("7d"), "7d");
    assert.equal(normalizeEchoSearchTimeRange("30d"), "30d");
    assert.equal(normalizeEchoSearchTimeRange("invalid"), undefined);

    assert.equal(buildEchoSearchRequest({ query: "   ", values: { timeRange: ["24h"] }, sort: "title" }), null);

    assert.deepEqual(
      buildEchoSearchRequest({ query: "  alpha ", values: {}, sort: "" }),
      { query: "alpha", sort: "updated", limit: 100 },
    );
    assert.deepEqual(
      buildEchoSearchRequest({
        query: "alpha",
        values: {
          sourceKind: ["standalone", "relay"],
          workspaceId: ["ws-1"],
          targetId: ["codex-cli"],
          tags: ["urgent"],
          timeRange: ["24h"],
        },
        sort: "title",
      }),
      {
        query: "alpha",
        sourceKinds: ["standalone", "relay"],
        workspaceId: "ws-1",
        targetId: "codex-cli",
        tags: ["urgent"],
        timeRange: "24h",
        sort: "title",
        limit: 100,
      },
    );

    const base = { query: "alpha", values: {} as Record<string, string[]>, sort: "" };
    const with24h = { query: "alpha", values: { timeRange: ["24h"] }, sort: "" };
    const withTitle = { query: "alpha", values: {} as Record<string, string[]>, sort: "title" };
    assert.notEqual(buildEchoSearchDepsKey(base), buildEchoSearchDepsKey(with24h));
    assert.notEqual(buildEchoSearchDepsKey(base), buildEchoSearchDepsKey(withTitle));
    assert.equal(
      buildEchoSearchDepsKey({ query: "alpha", values: {}, sort: "" }),
      buildEchoSearchDepsKey({ query: " alpha ", values: {}, sort: "updated" }),
    );
  });

  it("EchoesApp sends timeRange and sort on echoes.search, re-queries when only timeRange or sort changes, and keeps keyword-free browsing untouched", async () => {
    const weaverReq = createRequire(import.meta.resolve("@hikoo-core/ai-weaver-ui/react"));
    const resolvedMap: Record<string, string> = {
      react: pathToFileURL(weaverReq.resolve("react")).href,
      "react/jsx-runtime": pathToFileURL(weaverReq.resolve("react/jsx-runtime")).href,
      "react/jsx-dev-runtime": pathToFileURL(weaverReq.resolve("react/jsx-dev-runtime")).href,
      "react-dom": pathToFileURL(weaverReq.resolve("react-dom")).href,
      "react-dom/client": pathToFileURL(weaverReq.resolve("react-dom/client")).href,
      "@hikoo-core/ai-weaver-ui/terminal": "data:text/javascript,export const CliWorkbench = () => null;",
    };
    const loaderSource = `
      const resolvedMap = ${JSON.stringify(resolvedMap)};
      export async function resolve(specifier, context, nextResolve) {
        if (Object.prototype.hasOwnProperty.call(resolvedMap, specifier)) {
          return { url: resolvedMap[specifier], shortCircuit: true };
        }
        return nextResolve(specifier, context);
      }
    `;
    register(`data:text/javascript;base64,${Buffer.from(loaderSource).toString("base64")}`);

    const [{ act, createElement }, { createRoot }, { PaperToastProvider, UiBridgeProvider }, { EchoesApp }] =
      await Promise.all([
        import("react"),
        import("react-dom/client"),
        import("@hikoo-core/ai-weaver-ui/react"),
        import("./EchoesApp.js"),
      ]);

    class MiniNode {
      parentNode: MiniNode | null = null;
      childNodes: MiniNode[] = [];
      nodeType: number;
      nodeName: string;
      ownerDocument: MiniDoc | null;
      _t: string;
      constructor(t: number, n: string, d: MiniDoc | null, text = "") {
        this.nodeType = t;
        this.nodeName = n;
        this.ownerDocument = d;
        this._t = text;
      }
      get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
      get lastChild(): MiniNode | null { return this.childNodes.at(-1) ?? null; }
      get nextSibling(): MiniNode | null {
        if (!this.parentNode) return null;
        const i = this.parentNode.childNodes.indexOf(this);
        return i >= 0 ? (this.parentNode.childNodes[i + 1] ?? null) : null;
      }
      get previousSibling(): MiniNode | null {
        if (!this.parentNode) return null;
        const i = this.parentNode.childNodes.indexOf(this);
        return i > 0 ? this.parentNode.childNodes[i - 1] : null;
      }
      get nodeValue() { return this._t; }
      set nodeValue(v: string) { this._t = String(v ?? ""); }
      get textContent(): string {
        return this.nodeType === 3 || this.nodeType === 8
          ? this._t
          : this.childNodes.map((c) => c.textContent).join("");
      }
      set textContent(v: string) {
        if (this.nodeType === 3 || this.nodeType === 8) { this._t = String(v ?? ""); return; }
        for (const c of this.childNodes) c.parentNode = null;
        this.childNodes = [];
        if (v) this.appendChild(new MiniNode(3, "#text", this.ownerDocument, String(v)));
      }
      appendChild<T extends MiniNode>(c: T): T {
        if (c.parentNode) c.parentNode.removeChild(c);
        c.parentNode = this;
        this.childNodes.push(c);
        return c;
      }
      insertBefore<T extends MiniNode>(c: T, ref: MiniNode | null): T {
        if (!ref) return this.appendChild(c);
        if (c.parentNode) c.parentNode.removeChild(c);
        const i = this.childNodes.indexOf(ref);
        c.parentNode = this;
        if (i < 0) this.childNodes.push(c);
        else this.childNodes.splice(i, 0, c);
        return c;
      }
      removeChild<T extends MiniNode>(c: T): T {
        const i = this.childNodes.indexOf(c);
        if (i >= 0) this.childNodes.splice(i, 1);
        c.parentNode = null;
        return c;
      }
      contains(other: MiniNode | null) {
        let cur = other;
        while (cur) { if (cur === this) return true; cur = cur.parentNode; }
        return false;
      }
    }
    class MiniEl extends MiniNode {
      tagName: string;
      namespaceURI: string;
      attrs = new Map<string, string>();
      dataset: Record<string, string> = {};
      style = { setProperty() {}, removeProperty() { return ""; } };
      disabled = false;
      value = "";
      constructor(tag: string, doc: MiniDoc, ns = "http://www.w3.org/1999/xhtml") {
        super(1, tag.toUpperCase(), doc);
        this.tagName = tag.toUpperCase();
        this.namespaceURI = ns;
      }
      get className() { return this.attrs.get("class") ?? ""; }
      set className(v: string) { this.attrs.set("class", String(v)); }
      get children(): MiniEl[] { return this.childNodes.filter((c): c is MiniEl => c instanceof MiniEl); }
      get parentElement(): MiniEl | null { return this.parentNode instanceof MiniEl ? this.parentNode : null; }
      setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); if (k === "disabled") this.disabled = true; }
      removeAttribute(k: string) { this.attrs.delete(k); if (k === "disabled") this.disabled = false; }
      getAttribute(k: string) { return this.attrs.get(k) ?? null; }
      hasAttribute(k: string) { return this.attrs.has(k); }
      addEventListener() {}
      removeEventListener() {}
      focus() {}
      blur() {}
      closest() { return null; }
      querySelector() { return null; }
      querySelectorAll() { return []; }
      getBoundingClientRect() { return { left: 0, top: 0, right: 200, bottom: 40, width: 200, height: 40 }; }
      findAll(pred: (el: MiniEl) => boolean): MiniEl[] {
        const out: MiniEl[] = [];
        const walk = (n: MiniNode) => {
          for (const c of n.childNodes) {
            if (c instanceof MiniEl) {
              if (pred(c)) out.push(c);
              walk(c);
            }
          }
        };
        walk(this);
        return out;
      }
    }
    class MiniDoc extends MiniNode {
      documentElement: MiniEl;
      body: MiniEl;
      activeElement: MiniEl;
      hidden = false;
      defaultView: unknown = null;
      constructor() {
        super(9, "#document", null);
        this.documentElement = new MiniEl("html", this);
        this.body = new MiniEl("body", this);
        this.documentElement.appendChild(this.body);
        this.appendChild(this.documentElement);
        this.activeElement = this.body;
      }
      createElement(t: string) { return new MiniEl(t, this); }
      createElementNS(ns: string, t: string) { return new MiniEl(t, this, ns); }
      createTextNode(t: string) { return new MiniNode(3, "#text", this, String(t)); }
      createComment(t: string) { return new MiniNode(8, "#comment", this, String(t)); }
      addEventListener() {}
      removeEventListener() {}
      querySelector() { return null; }
      querySelectorAll() { return []; }
    }

    const g = globalThis as Record<string, unknown>;
    const envKeys = [
      "window", "document", "Node", "Element", "HTMLElement", "HTMLIFrameElement",
      "SVGElement", "localStorage", "ResizeObserver", "IS_REACT_ACT_ENVIRONMENT",
    ] as const;
    const savedEnv = new Map<string, unknown>();
    for (const k of envKeys) if (k in g) savedEnv.set(k, g[k]);

    const doc = new MiniDoc();
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const storage = new Map<string, string>();
    class MiniIFrame extends MiniEl {}
    const win = {
      document: doc, Node: MiniNode, Element: MiniEl, HTMLElement: MiniEl,
      HTMLIFrameElement: MiniIFrame, SVGElement: MiniEl,
      setTimeout, clearTimeout,
      requestAnimationFrame: (cb: (ts: number) => void) => setTimeout(() => cb(Date.now()), 0),
      cancelAnimationFrame: clearTimeout,
      addEventListener() {}, removeEventListener() {},
      innerWidth: 1280, innerHeight: 800,
      matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, String(v)); },
        removeItem: (k: string) => { storage.delete(k); },
      },
      location: { href: "http://localhost/", pathname: "/", search: "", hash: "" },
    };
    doc.defaultView = win;
    Object.assign(g, {
      window: win, document: doc, Node: MiniNode, Element: MiniEl, HTMLElement: MiniEl,
      HTMLIFrameElement: MiniIFrame, SVGElement: MiniEl, localStorage: win.localStorage,
      ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
      IS_REACT_ACT_ENVIRONMENT: true,
    });

    const rProps = (el: MiniEl) => {
      const k = Object.keys(el).find((x) => x.startsWith("__reactProps$"));
      return k ? ((el as unknown as Record<string, Record<string, unknown>>)[k] ?? {}) : {};
    };
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const nowIso = new Date().toISOString();
    const oldIso = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();

    const searchCalls: Array<Record<string, unknown>> = [];
    const bridge: UiBridge = {
      platform: "darwin",
      nodeId: "local",
      invoke: (async (method: string, params?: Record<string, unknown>) => {
        if (method === "echoes.catalog") return { workspaces: [], harnesses: [], identities: [] };
        if (method === "echoes.list") {
          return {
            items: [
              {
                echoKey: "rec:old-1",
                recordId: "old-1",
                sourceKind: "standalone",
                targetId: "codex-cli",
                nativeSessionId: "nat-old-1",
                title: "Zeta Old",
                updatedAt: oldIso,
                createdAt: oldIso,
                active: false,
                nodeId: "local",
                tags: [],
                indexed: true,
              },
              {
                echoKey: "rec:fresh-101",
                recordId: "fresh-101",
                sourceKind: "standalone",
                targetId: "codex-cli",
                nativeSessionId: "nat-fresh-101",
                title: "Alpha Recent",
                note: "alpha note",
                updatedAt: nowIso,
                createdAt: nowIso,
                active: false,
                nodeId: "local",
                tags: [],
                indexed: true,
              },
            ],
            tags: [],
            warnings: [],
          };
        }
        if (method === "echoes.sources.status") {
          return {
            sources: { specVersion: "1", includeStandalone: true, includeNative: true, disabledWorkspaces: [], disabledTargets: [] },
            index: { totalEntries: 2 },
            workspaces: [],
            targets: [],
            standalone: { enabled: true, indexedCount: 2 },
          };
        }
        if (method === "echoes.search") {
          searchCalls.push({ ...(params ?? {}) });
          if (params?.timeRange === "24h") {
            return {
              hits: [
                {
                  echoKey: "rec:fresh-101",
                  recordId: "fresh-101",
                  sourceKind: "standalone",
                  live: true,
                  targetId: "codex-cli",
                  nativeSessionId: "nat-fresh-101",
                  title: "Alpha Recent",
                  note: "alpha note",
                  tags: [],
                  snippet: "alpha note",
                  matchField: "note",
                  updatedAt: nowIso,
                  createdAt: nowIso,
                },
              ],
              warnings: [],
            };
          }
          return {
            hits: [
              {
                echoKey: "rec:old-1",
                recordId: "old-1",
                sourceKind: "standalone",
                live: true,
                targetId: "codex-cli",
                nativeSessionId: "nat-old-1",
                title: "Zeta Old",
                tags: [],
                snippet: "alpha title",
                matchField: "title",
                updatedAt: oldIso,
                createdAt: oldIso,
              },
            ],
            warnings: [],
          };
        }
        return {};
      }) as UiBridge["invoke"],
      onEvent: () => () => {},
      getPreferences: async (): Promise<UiPreferences> => ({ ...DEFAULT_UI_PREFERENCES, motion: "reduced" }),
      setPreferences: async (p): Promise<UiPreferences> => ({ ...DEFAULT_UI_PREFERENCES, motion: "reduced", ...p }),
      onPreferencesChange: () => () => {},
    };

    const prevLocale = i18n.get();
    const prevMotion = motion.get();
    i18n.set("zh-CN");
    motion.set("reduced");
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(
          createElement(UiBridgeProvider, {
            bridge,
            scrollbars: "native",
            children: createElement(PaperToastProvider, null, createElement(EchoesApp)),
          }),
        );
        await wait(40);
      });

      // Keyword-free timeRange/sort changes MUST NOT call echoes.search.
      const toggleBtn = doc.body.findAll((el) => el.tagName === "BUTTON" && el.className.includes("paper-filterbar-toggle"))[0]!;
      await act(async () => { (rProps(toggleBtn).onClick as () => void)(); });
      const btn7d = doc.body.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "近 7 天")[0]!;
      await act(async () => { (rProps(btn7d).onClick as () => void)(); });
      await act(async () => { await wait(240); });
      assert.equal(searchCalls.length, 0, "keyword-free timeRange change must not invoke echoes.search");

      // Clear 7d filter back to all-time before typing keyword.
      await act(async () => { (rProps(btn7d).onClick as () => void)(); });

      // 1) Type keyword -> sends default sort: "updated" (without timeRange when unset).
      const searchInput = doc.body.findAll((el) => el.tagName === "INPUT" && (el.getAttribute("placeholder") ?? "").includes("检索"))[0]!;
      await act(async () => { (rProps(searchInput).onChange as (ev: unknown) => void)({ target: { value: "alpha" } }); });
      await act(async () => { await wait(260); });
      assert.deepEqual(searchCalls[0], { query: "alpha", sort: "updated", limit: 100 });
      assert.match(doc.body.textContent, /Zeta Old/);

      // 2) Change ONLY timeRange to 24h -> re-queries echoes.search with timeRange: "24h", sort: "updated" and renders the recent hit.
      const btn24h = doc.body.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "近 24 小时")[0]!;
      await act(async () => { (rProps(btn24h).onClick as () => void)(); });
      await act(async () => { await wait(260); });
      assert.deepEqual(searchCalls[1], { query: "alpha", timeRange: "24h", sort: "updated", limit: 100 });
      assert.match(doc.body.textContent, /Alpha Recent/);

      // 3) Change ONLY sort to "title" -> re-queries echoes.search with timeRange: "24h", sort: "title".
      const btnTitle = doc.body.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "按标题")[0]!;
      await act(async () => { (rProps(btnTitle).onClick as () => void)(); });
      await act(async () => { await wait(260); });
      assert.deepEqual(searchCalls[2], { query: "alpha", timeRange: "24h", sort: "title", limit: 100 });

      // 4) Clear keyword -> no further echoes.search calls when changing sort again.
      const countBeforeClear = searchCalls.length;
      await act(async () => { (rProps(searchInput).onChange as (ev: unknown) => void)({ target: { value: "" } }); });
      await act(async () => { await wait(260); });
      const btnUpdated = doc.body.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "最近更新")[0]!;
      await act(async () => { (rProps(btnUpdated).onClick as () => void)(); });
      await act(async () => { await wait(260); });
      assert.equal(searchCalls.length, countBeforeClear, "clearing keyword must stop issuing echoes.search");
    } finally {
      await act(async () => { root.unmount(); });
      i18n.set(prevLocale);
      motion.set(prevMotion);
      for (const k of envKeys) {
        if (savedEnv.has(k)) g[k] = savedEnv.get(k);
        else delete g[k];
      }
    }
  });
});
