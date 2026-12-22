import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  mergeHistoryPage,
  shouldRefreshSelectedSessionHistory,
  type EchoHistoryResponse,
} from "./echoes-types.js";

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
    const src = readFileSync(resolve(here, "EchoesApp.tsx"), "utf8");
    const match = /const handleRefreshList = useCallback\(\(\) => \{[\s\S]*?\}, \[[^\]]+\]\);/.exec(src);
    assert.ok(match, "handleRefreshList callback must exist in EchoesApp.tsx");
    assert.match(match[0], /void loadList\(\)/);
    assert.match(match[0], /selectedKeyRef\.current/);
    assert.match(match[0], /loadHistory\(selectedKeyRef\.current\)/);
  });
});
