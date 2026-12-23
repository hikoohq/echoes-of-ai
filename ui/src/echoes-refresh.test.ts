import * as assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  mergeHistoryPage,
  shouldRefreshSelectedSessionHistory,
  type EchoHistoryResponse,
  type EchoSearchHit,
  type EchoSessionItem,
} from "./echoes-types.js";
import {
  buildEchoHistoryRequest,
  findKnownEchoSessionItem,
} from "./echoes-history-request.js";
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
