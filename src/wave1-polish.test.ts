import * as assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildHandoffPreviewParamsSig,
  extractFirstSentenceSummary,
  isBareUuidString,
  isHandoffPreviewStale,
  parseHandoffMaxTurns,
  reconcileHandoffPreviewResponse,
  resolveSessionSummaryTitle,
} from "./session-display.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(here);

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(full));
    else if ((ent.name.endsWith(".ts") || ent.name.endsWith(".tsx")) && !ent.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

/** Strips comments and localized `t("key", "zh fallback"...)` fallback literals so any bare Han stands out. */
function stripCommentsAndLocalizedFallbacks(source: string): string {
  const noComments = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  return noComments.replace(/\bt\(\s*["'][A-Za-z0-9_.-]+["']\s*,\s*"(?:[^"\\]|\\.)*"/g, 't("key", ""');
}

describe("Wave 1 echoes-of-ai polish regressions (#35, #48, #71, #17, #79)", () => {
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

  it("#48/#35/#17/#79: zero bare Han in HandoffDrawer, zero missing echoes.* t() keys, zero Han in EN, and zero legacy brand names", () => {
    const legacyRe = /(?:万径通|AI之手|AI 之手|友AI之馆|友 AI 之馆|命途|AI的回响|AI 的回响|忆庭|Path of AI|Library of AI|Gate of AI|Hand of AI|Echoes of AI)/;
    const hanRe = /[\u4e00-\u9fff]/;

    const handoffSrc = readFileSync(join(repoRoot, "ui", "src", "components", "HandoffDrawer.tsx"), "utf8");
    assert.doesNotMatch(handoffSrc, /usePaperToast|toast\.push/, "HandoffDrawer must use inline Notice instead of bottom-right toast");
    const strippedHandoff = stripCommentsAndLocalizedFallbacks(handoffSrc);
    const bareHanMatch = strippedHandoff.match(/[^\n]*[\u4e00-\u9fff][^\n]*/);
    assert.equal(bareHanMatch, null, `Bare Chinese found outside t() in HandoffDrawer.tsx: ${bareHanMatch?.[0]}`);

    const indexHtml = readFileSync(join(repoRoot, "ui", "index.html"), "utf8");
    const title = indexHtml.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "";
    assert.doesNotMatch(title, legacyRe, `ui/index.html <title> must not contain legacy names: ${title}`);

    const contractSrc = readFileSync(join(repoRoot, "src", "contract.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(contractSrc, legacyRe, "src/contract.ts must not contain legacy brand names");

    const manifest = JSON.parse(readFileSync(join(repoRoot, "plugin.json"), "utf8")) as {
      name?: string;
      ui?: { title?: string };
    };
    assert.doesNotMatch(manifest.name ?? "", legacyRe, `plugin.json name must not contain legacy names: ${manifest.name}`);
    assert.doesNotMatch(manifest.ui?.title ?? "", legacyRe, `plugin.json ui.title must not contain legacy names: ${manifest.ui?.title}`);

    const i18nSrc = readFileSync(join(repoRoot, "ui", "src", "i18n.ts"), "utf8");
    const registeredKeys = new Set<string>();
    for (const m of i18nSrc.matchAll(/["'](echoes\.[A-Za-z0-9_.-]+)["']\s*:\s*\{/g)) {
      registeredKeys.add(m[1]!);
    }
    assert.ok(registeredKeys.has("echoes.sessions.listLoading"), "#35 listLoading key must be registered");
    assert.ok(registeredKeys.has("echoes.guide.goKnowledge"), "goKnowledge key must be registered");

    for (const m of i18nSrc.matchAll(/\ben\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
      assert.doesNotMatch(m[1]!, hanRe, `EN translation leaked Han characters: ${m[1]}`);
    }

    const missing: string[] = [];
    for (const file of walkFiles(join(repoRoot, "ui", "src"))) {
      const content = readFileSync(file, "utf8");
      const stripped = content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      assert.doesNotMatch(stripped, legacyRe, `${file} must not contain legacy brand names`);
      for (const m of content.matchAll(/\bt\(\s*["'](echoes\.[A-Za-z0-9_.-]+)["']/g)) {
        if (!registeredKeys.has(m[1]!)) missing.push(`${file.slice(repoRoot.length + 1)} -> ${m[1]}`);
      }
    }
    assert.deepEqual(missing, [], `Unregistered echoes.* t() keys: ${missing.join(", ")}`);

    for (const rel of ["src/archive.ts", "src/handoff.ts", "src/historian.ts"]) {
      const stripped = readFileSync(join(repoRoot, rel), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      assert.doesNotMatch(stripped, legacyRe, `${rel} must not contain legacy brand names`);
    }
  });

  it("extracts readable first-sentence titles instead of bare UUIDs and keeps HandoffDrawer layout/title/create wiring clean", () => {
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

    const indexHtml = readFileSync(join(repoRoot, "ui", "index.html"), "utf8");
    assert.match(indexHtml, /<title>历史会话 · History<\/title>/);

    const styles = readFileSync(join(repoRoot, "ui", "src", "styles.css"), "utf8");
    assert.match(styles, /\.echoes-drawer-form\s*\{[\s\S]*flex-direction:\s*column;[\s\S]*padding-bottom:/);
  });
});
