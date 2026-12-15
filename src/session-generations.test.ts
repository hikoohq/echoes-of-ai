import * as assert from "node:assert/strict";
import { test } from "node:test";
import {
  findGenerationGroupForKey,
  groupSessionGenerations,
  type SessionGenerationRecordLike,
} from "./session-generations.js";

interface StubSession extends SessionGenerationRecordLike {
  echoKey: string;
  title?: string;
}

const keyOf = (s: StubSession) => s.echoKey;

test("Rule 1: workspace seat records merge under seat:<ws>:<member> even with missing middle generation", () => {
  const items: StubSession[] = [
    {
      echoKey: "rec:r3",
      sourceKind: "workspace",
      recordId: "r3",
      predecessorRecordId: "r2-filtered-out",
      workspaceId: "ws-1",
      memberId: "front-lead-neko",
      createdAt: "2026-12-11T03:00:00Z",
      updatedAt: "2026-12-11T03:30:00Z",
      active: true,
    },
    {
      echoKey: "rec:r1",
      sourceKind: "workspace",
      recordId: "r1",
      workspaceId: "ws-1",
      memberId: "front-lead-neko",
      createdAt: "2026-12-11T01:00:00Z",
      updatedAt: "2026-12-11T01:20:00Z",
      active: false,
    },
    {
      echoKey: "rec:other-seat",
      sourceKind: "workspace",
      recordId: "other-seat",
      workspaceId: "ws-1",
      memberId: "eng-lead-neko",
      createdAt: "2026-12-11T02:00:00Z",
      updatedAt: "2026-12-11T02:10:00Z",
    },
  ];

  const groups = groupSessionGenerations(items, keyOf);
  assert.equal(groups.length, 2);

  const frontGroup = groups.find((g) => g.groupKey === "seat:ws-1:front-lead-neko");
  assert.ok(frontGroup);
  assert.deepEqual(frontGroup.generations.map((g) => g.recordId), ["r1", "r3"]);
  assert.equal(frontGroup.latest.recordId, "r3");
  assert.equal(frontGroup.active, true);
  assert.equal(frontGroup.sortTimestamp, "2026-12-11T03:30:00Z");

  const engGroup = groups.find((g) => g.groupKey === "seat:ws-1:eng-lead-neko");
  assert.ok(engGroup);
  assert.equal(engGroup.generations.length, 1);
});

test("Rule 2: standalone secretary rotation chain merges via predecessorRecordId and orders topologically", () => {
  const items: StubSession[] = [
    {
      echoKey: "rec:sec-2",
      sourceKind: "standalone",
      recordId: "sec-2",
      predecessorRecordId: "sec-1",
      createdAt: "2026-12-11T02:00:00Z",
      updatedAt: "2026-12-11T02:50:00Z",
    },
    {
      echoKey: "rec:sec-3",
      sourceKind: "standalone",
      recordId: "sec-3",
      predecessorRecordId: "sec-2",
      createdAt: "2026-12-11T03:00:00Z",
      updatedAt: "2026-12-11T03:10:00Z",
      active: true,
    },
    {
      echoKey: "rec:sec-1",
      sourceKind: "standalone",
      recordId: "sec-1",
      createdAt: "2026-12-11T01:00:00Z",
      updatedAt: "2026-12-11T01:40:00Z",
    },
    // Unrelated standalone session with identical title/time must NOT be merged
    {
      echoKey: "rec:solo-x",
      sourceKind: "standalone",
      recordId: "solo-x",
      title: "Same Title",
      createdAt: "2026-12-11T03:00:00Z",
      updatedAt: "2026-12-11T03:10:00Z",
    },
  ];

  const groups = groupSessionGenerations(items, keyOf);
  assert.equal(groups.length, 2);

  const chain = groups.find((g) => g.groupKey === "chain:sec-1");
  assert.ok(chain);
  assert.deepEqual(chain.generations.map((g) => g.recordId), ["sec-1", "sec-2", "sec-3"]);
  assert.equal(chain.latest.recordId, "sec-3");
  assert.equal(chain.active, true);

  const solo = groups.find((g) => g.groupKey === "single:rec:solo-x");
  assert.ok(solo);
  assert.equal(solo.generations.length, 1);
});

test("Anti-mismerge guards: cross-source, cross-relayThread, relay without predecessor, and native stay separate", () => {
  const items: StubSession[] = [
    // Cross-source predecessor attempt (standalone pointing to workspace)
    {
      echoKey: "rec:ws-1",
      sourceKind: "workspace",
      recordId: "ws-1",
      workspaceId: "w",
      memberId: "m",
      createdAt: "2026-12-11T01:00:00Z",
    },
    {
      echoKey: "rec:st-1",
      sourceKind: "standalone",
      recordId: "st-1",
      predecessorRecordId: "ws-1",
      createdAt: "2026-12-11T02:00:00Z",
    },
    // Same relayThreadId WITHOUT predecessorRecordId must NOT merge
    {
      echoKey: "rec:rel-a",
      sourceKind: "relay",
      recordId: "rel-a",
      relayThreadId: "thread-1",
      createdAt: "2026-12-11T01:00:00Z",
    },
    {
      echoKey: "rec:rel-b",
      sourceKind: "relay",
      recordId: "rel-b",
      relayThreadId: "thread-1",
      createdAt: "2026-12-11T02:00:00Z",
    },
    // Same relayThreadId WITH predecessorRecordId SHOULD merge
    {
      echoKey: "rec:rel-b2",
      sourceKind: "relay",
      recordId: "rel-b2",
      relayThreadId: "thread-1",
      predecessorRecordId: "rel-b",
      createdAt: "2026-12-11T03:00:00Z",
    },
    // Cross-relayThreadId WITH predecessorRecordId must NOT merge
    {
      echoKey: "rec:rel-other-thread",
      sourceKind: "relay",
      recordId: "rel-other-thread",
      relayThreadId: "thread-2",
      predecessorRecordId: "rel-b2",
      createdAt: "2026-12-11T04:00:00Z",
    },
    // Native CLI sessions with same title must stay separate singletons
    {
      echoKey: "nat:codex:n1",
      sourceKind: "native",
      title: "Fix bug",
      createdAt: "2026-12-11T01:00:00Z",
    },
    {
      echoKey: "nat:codex:n2",
      sourceKind: "native",
      title: "Fix bug",
      createdAt: "2026-12-11T01:05:00Z",
    },
  ];

  const groups = groupSessionGenerations(items, keyOf);
  assert.equal(groups.length, 7);

  const relayChain = groups.find((g) => g.groupKey === "chain:rel-b");
  assert.ok(relayChain);
  assert.deepEqual(relayChain.generations.map((g) => g.recordId), ["rel-b", "rel-b2"]);

  assert.ok(groups.some((g) => g.groupKey === "single:rec:rel-a"));
  assert.ok(groups.some((g) => g.groupKey === "single:rec:rel-other-thread"));
  assert.ok(groups.some((g) => g.groupKey === "single:rec:st-1"));
  assert.ok(groups.some((g) => g.groupKey === "single:nat:codex:n1"));
  assert.ok(groups.some((g) => g.groupKey === "single:nat:codex:n2"));
});

test("Cycle and self-reference safety: terminates deterministically without infinite loop", () => {
  const items: StubSession[] = [
    // Self-referential singleton
    {
      echoKey: "rec:self",
      sourceKind: "standalone",
      recordId: "self",
      predecessorRecordId: "self",
      createdAt: "2026-12-11T01:00:00Z",
    },
    // 2-cycle standalone chain: c1 <-> c2
    {
      echoKey: "rec:c2",
      sourceKind: "standalone",
      recordId: "c2",
      predecessorRecordId: "c1",
      createdAt: "2026-12-11T02:00:00Z",
    },
    {
      echoKey: "rec:c1",
      sourceKind: "standalone",
      recordId: "c1",
      predecessorRecordId: "c2",
      createdAt: "2026-12-11T01:00:00Z",
    },
    // 3-node with partial cycle: p1 -> p2 <-> p3
    {
      echoKey: "rec:p3",
      sourceKind: "standalone",
      recordId: "p3",
      predecessorRecordId: "p2",
      createdAt: "2026-12-11T03:00:00Z",
    },
    {
      echoKey: "rec:p2",
      sourceKind: "standalone",
      recordId: "p2",
      predecessorRecordId: "p3",
      createdAt: "2026-12-11T02:00:00Z",
    },
    {
      echoKey: "rec:p1",
      sourceKind: "standalone",
      recordId: "p1",
      createdAt: "2026-12-11T01:00:00Z",
    },
  ];
  // Link p2 <- p1 via workspace seat to test mixed acyclic+cyclic ordering
  const seatWithCycle: StubSession[] = [
    {
      echoKey: "rec:w1",
      sourceKind: "workspace",
      recordId: "w1",
      workspaceId: "ws",
      memberId: "m1",
      createdAt: "2026-12-11T01:00:00Z",
    },
    {
      echoKey: "rec:w3",
      sourceKind: "workspace",
      recordId: "w3",
      predecessorRecordId: "w2",
      workspaceId: "ws",
      memberId: "m1",
      createdAt: "2026-12-11T03:00:00Z",
    },
    {
      echoKey: "rec:w2",
      sourceKind: "workspace",
      recordId: "w2",
      predecessorRecordId: "w3",
      workspaceId: "ws",
      memberId: "m1",
      createdAt: "2026-12-11T02:00:00Z",
    },
  ];

  const groups = groupSessionGenerations(items, keyOf);
  const selfGroup = groups.find((g) => g.groupKey === "single:rec:self");
  assert.ok(selfGroup);
  assert.equal(selfGroup.generations.length, 1);

  const cycleGroup = groups.find((g) => g.groupKey === "chain:c1");
  assert.ok(cycleGroup);
  assert.deepEqual(cycleGroup.generations.map((g) => g.recordId), ["c1", "c2"]);

  const seatGroups = groupSessionGenerations(seatWithCycle, keyOf);
  assert.equal(seatGroups.length, 1);
  assert.deepEqual(seatGroups[0].generations.map((g) => g.recordId), ["w1", "w2", "w3"]);
});

test("findGenerationGroupForKey locates any generation and supports active-earlier-generation aggregation", () => {
  const items: StubSession[] = [
    {
      echoKey: "rec:g1",
      sourceKind: "workspace",
      recordId: "g1",
      workspaceId: "ws",
      memberId: "m",
      createdAt: "2026-12-11T01:00:00Z",
      updatedAt: "2026-12-11T04:00:00Z",
      active: true,
    },
    {
      echoKey: "rec:g2",
      sourceKind: "workspace",
      recordId: "g2",
      predecessorRecordId: "g1",
      workspaceId: "ws",
      memberId: "m",
      createdAt: "2026-12-11T02:00:00Z",
      updatedAt: "2026-12-11T02:30:00Z",
      active: false,
    },
  ];

  const groups = groupSessionGenerations(items, keyOf);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].active, true);
  assert.equal(groups[0].latest.recordId, "g2");
  assert.equal(groups[0].sortTimestamp, "2026-12-11T04:00:00Z");

  const found = findGenerationGroupForKey(groups, "rec:g1", keyOf);
  assert.ok(found);
  assert.equal(found.generationIndex, 0);
  assert.equal(found.group.groupKey, "seat:ws:m");
});
