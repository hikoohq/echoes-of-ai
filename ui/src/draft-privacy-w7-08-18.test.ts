import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EchoSearchHit, EchoSessionItem } from "./echoes-types.js";
import {
  buildEchoSearchCriteriaKey,
  IDLE_ECHO_SEARCH_STATE,
  resolveEchoSearchView,
} from "./echoes-search-state.js";
import {
  reconcileEchoListWithConfirmedMeta,
  recordConfirmedEchoMeta,
  type ConfirmedEchoMetaEntry,
} from "./echoes-meta-reconcile.js";

function makeSession(overrides: Partial<EchoSessionItem> = {}): EchoSessionItem {
  return {
    echoKey: "rec:s1",
    sourceKind: "standalone",
    recordId: "s1",
    targetId: "codex-cli",
    nativeSessionId: "nat-1",
    title: "Session One",
    active: false,
    nodeId: "local",
    indexed: true,
    updatedAt: "2026-12-27T08:00:00.000Z",
    tags: ["old-tag"],
    note: "old note",
    ...overrides,
  };
}

describe("W7-08: echoes search criteria binding", () => {
  it("never reuses hits or errors from a previous keyword or filter set", () => {
    const alphaKey = buildEchoSearchCriteriaKey({
      query: "alpha",
      sourceKindKey: "",
      workspaceId: "",
      targetId: "",
      tagsKey: "",
    });
    const betaKey = buildEchoSearchCriteriaKey({
      query: "beta",
      sourceKindKey: "",
      workspaceId: "",
      targetId: "",
      tagsKey: "",
    });
    const alphaHit: EchoSearchHit = {
      echoKey: "rec:a",
      sourceKind: "standalone",
      targetId: "codex-cli",
      title: "Alpha",
      tags: [],
      snippet: "alpha hit",
      matchField: "content",
    };

    const alphaState = { criteriaKey: alphaKey, hits: [alphaHit], error: null, loading: false };
    assert.equal(resolveEchoSearchView(alphaState, alphaKey).hits?.length, 1);

    const switched = resolveEchoSearchView(alphaState, betaKey);
    assert.equal(switched.active, true);
    assert.equal(switched.hits, null, "previous keyword hits must be hidden as soon as criteria change");
    assert.equal(switched.loading, true);

    const cleared = resolveEchoSearchView(IDLE_ECHO_SEARCH_STATE, "");
    assert.equal(cleared.active, false);
    assert.equal(cleared.hits, null);
  });
});

describe("W7-18: echoes confirmed meta reconciliation against slow list responses", () => {
  it("preserves saved and cleared notes/tags over stale list responses while pruning on fresh reads", () => {
    const store = new Map<string, ConfirmedEchoMetaEntry>();
    recordConfirmedEchoMeta(store, "rec:s1", 1, { note: null, tags: [] });

    const afterStale = reconcileEchoListWithConfirmedMeta({
      items: [
        makeSession({ echoKey: "rec:s1", note: "stale note", tags: ["stale-tag"] }),
        makeSession({ echoKey: "rec:s2", note: "other note", tags: ["keep-tag"] }),
      ],
      listTags: ["keep-tag", "stale-tag"],
      confirmedMeta: store,
      requestStartSeq: 0,
    });
    assert.equal("note" in afterStale.items[0], false, "cleared note must stay deleted across stale list");
    assert.deepEqual(afterStale.items[0].tags, [], "cleared tags must stay empty across stale list");
    assert.deepEqual(afterStale.tags, ["keep-tag"]);
    assert.equal(afterStale.items[1].note, "other note");

    const afterFresh = reconcileEchoListWithConfirmedMeta({
      items: [makeSession({ echoKey: "rec:s1", note: "external note", tags: ["ext-tag"] })],
      listTags: ["ext-tag"],
      confirmedMeta: store,
      requestStartSeq: 1,
    });
    assert.equal(afterFresh.items[0].note, "external note");
    assert.deepEqual(afterFresh.items[0].tags, ["ext-tag"]);
    assert.equal(store.size, 0);
  });
});
