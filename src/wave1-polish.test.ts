import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildHandoffPreviewParamsSig,
  extractFirstSentenceSummary,
  isBareUuidString,
  isHandoffPreviewStale,
  parseHandoffMaxTurns,
  reconcileHandoffPreviewResponse,
  resolveSessionSummaryTitle,
} from "./session-display.js";

describe("echoes-of-ai handoff and session titles", () => {
  it("#48: parseHandoffMaxTurns strictly validates 1–50 integers without silently clamping invalid inputs", () => {
    assert.deepEqual(parseHandoffMaxTurns("1"), { ok: true, value: 1 });
    assert.deepEqual(parseHandoffMaxTurns("12"), { ok: true, value: 12 });
    assert.deepEqual(parseHandoffMaxTurns("50"), { ok: true, value: 50 });
    assert.deepEqual(parseHandoffMaxTurns(" 24 "), { ok: true, value: 24 });

    for (const bad of ["", "0", "-5", "51", "99999", "1.5", "12abc", "NaN"]) {
      assert.deepEqual(parseHandoffMaxTurns(bad), { ok: false }, `expected "${bad}" to be rejected`);
    }
  });

  it("#48: late or out-of-order preview responses never overwrite manual prompt/cwd edits and stale params block submit", () => {
    const defaultSig = buildHandoffPreviewParamsSig({ maxTurns: "12", includeTools: false, note: "" });
    const shorterSig = buildHandoffPreviewParamsSig({ maxTurns: "3", includeTools: false, note: "" });

    // 1. Clean response with unchanged seq/revs fills prompt & empty cwd
    assert.deepEqual(
      reconcileHandoffPreviewResponse(
        { seq: 1, promptEditRev: 0, cwdEditRev: 0, paramsSig: defaultSig },
        { seq: 1, promptEditRev: 0, cwdEditRev: 0, currentCwd: "", paramsSig: defaultSig },
        "/repo/app",
      ),
      { stale: false, applyPrompt: true, applyCwd: true },
    );

    // 2. Out-of-order response (newer preview request already started) is completely dropped
    assert.deepEqual(
      reconcileHandoffPreviewResponse(
        { seq: 1, promptEditRev: 0, cwdEditRev: 0, paramsSig: defaultSig },
        { seq: 2, promptEditRev: 0, cwdEditRev: 0, currentCwd: "", paramsSig: defaultSig },
        "/repo/app",
      ),
      { stale: true, applyPrompt: false, applyCwd: false },
    );

    // 3. User manually edited prompt while auto-preview was in flight -> prompt is preserved, cwd untouched if already edited
    assert.deepEqual(
      reconcileHandoffPreviewResponse(
        { seq: 1, promptEditRev: 0, cwdEditRev: 0, paramsSig: defaultSig },
        { seq: 1, promptEditRev: 1, cwdEditRev: 0, currentCwd: "", paramsSig: defaultSig },
        "/repo/app",
      ),
      { stale: false, applyPrompt: false, applyCwd: true },
    );
    assert.deepEqual(
      reconcileHandoffPreviewResponse(
        { seq: 1, promptEditRev: 0, cwdEditRev: 0, paramsSig: defaultSig },
        { seq: 1, promptEditRev: 1, cwdEditRev: 1, currentCwd: "", paramsSig: defaultSig },
        "/repo/app",
      ),
      { stale: false, applyPrompt: false, applyCwd: false },
    );

    // 4. User changed maxTurns while earlier 12-turn preview was in flight -> late response is dropped
    assert.deepEqual(
      reconcileHandoffPreviewResponse(
        { seq: 1, promptEditRev: 0, cwdEditRev: 0, paramsSig: defaultSig },
        { seq: 1, promptEditRev: 0, cwdEditRev: 0, currentCwd: "", paramsSig: shorterSig },
        "/repo/app",
      ),
      { stale: true, applyPrompt: false, applyCwd: false },
    );

    // 5. After preview completes, shortening maxTurns without regenerating marks preview stale and blocks stale submit
    assert.equal(
      isHandoffPreviewStale({
        generatedParamsSig: defaultSig,
        currentParamsSig: shorterSig,
        promptCustomized: false,
      }),
      true,
    );
    // Regenerating preview with matching params or manually customizing prompt clears stale block
    assert.equal(
      isHandoffPreviewStale({
        generatedParamsSig: shorterSig,
        currentParamsSig: shorterSig,
        promptCustomized: false,
      }),
      false,
    );
    assert.equal(
      isHandoffPreviewStale({
        generatedParamsSig: defaultSig,
        currentParamsSig: shorterSig,
        promptCustomized: true,
      }),
      false,
    );
  });

  it("extracts readable first-sentence titles instead of bare UUIDs", () => {
    const uuid = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
    assert.equal(isBareUuidString(uuid), true);
    assert.equal(isBareUuidString("Fix login bug"), false);
    assert.equal(
      extractFirstSentenceSummary("  # 修复工作区文件保存冲突。\n更多细节"),
      "修复工作区文件保存冲突。",
    );
    assert.equal(
      extractFirstSentenceSummary("修复发布版本 v0.1.4 标题切分。第二句不应保留"),
      "修复发布版本 v0.1.4 标题切分。",
    );
    assert.equal(
      extractFirstSentenceSummary("Fix v0.1.4 title parsing. Second sentence dropped"),
      "Fix v0.1.4 title parsing.",
    );
    assert.equal(
      resolveSessionSummaryTitle(
        { title: uuid, snippet: "定位弹窗滚动遮挡问题\n第二行", nativeSessionId: uuid, targetId: "codex-cli" },
      ),
      "定位弹窗滚动遮挡问题",
    );
    assert.equal(
      resolveSessionSummaryTitle({ nativeSessionId: uuid, targetId: "codex-cli" }),
      "Codex · 3f2504e0",
    );
  });
});
