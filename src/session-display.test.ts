import * as assert from "node:assert/strict";
import { test } from "node:test";
import {
  resolveAssistantRoleLabel,
  resolveAssistantSpeakerLabel,
  resolveEngineDisplayName,
  type SpeakerCatalogInput,
} from "./session-display.js";

const CATALOG: SpeakerCatalogInput = {
  identities: [
    { id: "neko", ref: { identity: "neko" }, default: false, name: "猫猫", harness: "antigravity" },
    { id: "whale-max", ref: { identity: "whale-max" }, default: false, name: "大肥鱼", harness: "claude-main" },
    { id: "dragon-sol", ref: { identity: "dragon-sol" }, default: false, name: "大龙女", harness: "codex-main" },
    { id: "default:claude-main", ref: { harness: "claude-main" }, default: true, name: "Claude Code", harness: "claude-main" },
  ],
  harnesses: [
    { id: "claude-main", name: "Claude Code", targetId: "claude-code" },
    { id: "codex-main", name: "Codex", targetId: "codex-cli" },
    { id: "ag-local", name: "Antigravity", targetId: "antigravity-desktop" },
  ],
};

test("resolveAssistantRoleLabel prioritizes saved identity display name", () => {
  assert.equal(
    resolveAssistantRoleLabel(
      { sourceKind: "standalone", identityRef: { identity: "neko" }, harnessId: "ag-local", targetId: "antigravity-desktop" },
      CATALOG,
    ),
    "猫猫",
  );
  assert.equal(
    resolveAssistantRoleLabel(
      { sourceKind: "relay", identityRef: { identity: "whale-max" }, targetId: "claude-code" },
      CATALOG,
    ),
    "大肥鱼",
  );
});

test("resolveAssistantRoleLabel appends concise seat id for workspace sessions when distinct", () => {
  assert.equal(
    resolveAssistantRoleLabel(
      {
        sourceKind: "workspace",
        memberId: "front-lead-neko",
        identityRef: { identity: "neko" },
        harnessId: "ag-local",
        targetId: "antigravity-desktop",
      },
      CATALOG,
    ),
    "猫猫 · front-lead-neko",
  );
  assert.equal(
    resolveAssistantRoleLabel(
      {
        sourceKind: "workspace",
        memberId: "猫猫",
        identityRef: { identity: "neko" },
        targetId: "antigravity-desktop",
      },
      CATALOG,
    ),
    "猫猫",
  );
  assert.equal(
    resolveAssistantRoleLabel(
      {
        sourceKind: "workspace",
        memberId: "front-lead-neko",
        identityRef: { identity: "neko" },
        targetId: "antigravity-desktop",
      },
      CATALOG,
      { includeSeat: false },
    ),
    "猫猫",
  );
});

test("resolveAssistantRoleLabel smoothly degrades deleted identity to local engine name without leaking slug", () => {
  assert.equal(
    resolveAssistantRoleLabel(
      { sourceKind: "standalone", identityRef: { identity: "deleted-persona" }, targetId: "claude-code" },
      CATALOG,
    ),
    "Claude Code",
  );
  // Deleted saved identity with no engine fields returns undefined (never raw slug)
  assert.equal(
    resolveAssistantRoleLabel(
      { sourceKind: "standalone", identityRef: { identity: "deleted-persona" } },
      CATALOG,
    ),
    undefined,
  );
});

test("resolveAssistantRoleLabel resolves local harness/engine names and known engine fallback map", () => {
  assert.equal(
    resolveAssistantRoleLabel(
      { sourceKind: "native", identityRef: { harness: "claude-main" }, harnessId: "claude-main", targetId: "claude-code" },
      CATALOG,
    ),
    "Claude Code",
  );
  assert.equal(
    resolveAssistantRoleLabel({ sourceKind: "native", targetId: "codex-cli" }, CATALOG),
    "Codex",
  );
  assert.equal(
    resolveAssistantRoleLabel({ sourceKind: "native", targetId: "antigravity-desktop" }, { identities: [], harnesses: [] }),
    "Antigravity",
  );
  assert.equal(
    resolveAssistantRoleLabel({ sourceKind: "native", targetId: "claude-code-cli" }, { identities: [], harnesses: [] }),
    "Claude Code",
  );
});

test("resolveAssistantRoleLabel returns undefined and resolveAssistantSpeakerLabel uses fallback when all missing", () => {
  assert.equal(resolveAssistantRoleLabel({ sourceKind: "standalone" }, CATALOG), undefined);
  assert.equal(resolveAssistantSpeakerLabel({ sourceKind: "standalone" }, CATALOG), "助手");
  assert.equal(
    resolveAssistantSpeakerLabel({ sourceKind: "standalone" }, CATALOG, { fallback: "Assistant" }),
    "Assistant",
  );
  assert.equal(resolveAssistantSpeakerLabel(null, CATALOG, { fallback: "Assistant" }), "Assistant");
  assert.equal(resolveEngineDisplayName({ harnessKeys: ["", undefined, "  "], targetId: "  " }, CATALOG), undefined);
});

test("resolveEngineDisplayName separates harnessKeys from targetId and never leaks unknown harness slug", () => {
  // Legitimate catalog where a harness happens to have id === "codex-cli" pointing to another target.
  const trickyCatalog: SpeakerCatalogInput = {
    identities: [],
    harnesses: [
      { id: "codex-cli", name: "My Claude Harness", targetId: "claude-code" },
      { id: "custom-ag", name: "Local AG", targetId: "antigravity-desktop" },
    ],
  };
  // targetId must NEVER be looked up against harness.id
  assert.equal(
    resolveAssistantRoleLabel({ sourceKind: "native", targetId: "codex-cli" }, trickyCatalog),
    "Codex",
  );
  // Explicit harnessId matching harness.id resolves to that harness's display name
  assert.equal(
    resolveAssistantRoleLabel({ sourceKind: "standalone", harnessId: "codex-cli", targetId: "claude-code" }, trickyCatalog),
    "My Claude Harness",
  );
  // Unknown harness + unknown targetId falls back to targetId (never harness slug)
  assert.equal(
    resolveAssistantRoleLabel(
      { sourceKind: "standalone", harnessId: "deleted-harness-slug", targetId: "custom-engine-x" },
      { identities: [], harnesses: [] },
    ),
    "custom-engine-x",
  );
  // Unknown harness + missing targetId returns undefined (never harness slug)
  assert.equal(
    resolveAssistantRoleLabel(
      { sourceKind: "standalone", identityRef: { harness: "deleted-harness-slug" }, harnessId: "deleted-harness-slug" },
      { identities: [], harnesses: [] },
    ),
    undefined,
  );
});

test("resolveAssistantRoleLabel ignores Object.prototype keys like constructor/toString", () => {
  assert.equal(
    resolveAssistantRoleLabel(
      { sourceKind: "workspace", memberId: "seat-1", targetId: "constructor" },
      { identities: [], harnesses: [] },
    ),
    "constructor · seat-1",
  );
  assert.equal(
    resolveAssistantRoleLabel(
      { sourceKind: "workspace", memberId: "seat-1", targetId: "toString" },
      { identities: [], harnesses: [] },
    ),
    "toString · seat-1",
  );
});
