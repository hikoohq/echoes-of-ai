import type { CoreIdentityRef } from "@hikoo-core/ai-law-contracts";
import type { EchoCatalogResponse, EchoSessionItem } from "./types.js";

export type SpeakerSessionInput = Partial<
  Pick<EchoSessionItem, "sourceKind" | "identityRef" | "harnessId" | "targetId" | "memberId">
>;

export interface SpeakerIdentityEntry {
  id: string;
  ref?: CoreIdentityRef;
  default?: boolean;
  name: string;
  harness?: string;
}

export interface SpeakerHarnessEntry {
  id: string;
  name: string;
  targetId: string;
}

export interface SpeakerCatalogInput {
  identities?: readonly SpeakerIdentityEntry[];
  harnesses?: readonly SpeakerHarnessEntry[];
}

export interface ResolveSpeakerOptions {
  fallback?: string;
  /** Append group seat id concisely when resolving workspace sessions (default true). */
  includeSeat?: boolean;
}

const KNOWN_ENGINE_LABELS: Readonly<Record<string, string>> = {
  aider: "Aider",
  "amp-cli": "Amp",
  antigravity: "Antigravity",
  "antigravity-cli": "Antigravity",
  "antigravity-desktop": "Antigravity",
  "auggie-cli": "Auggie",
  claude: "Claude Code",
  "claude-code": "Claude Code",
  "claude-code-cli": "Claude Code",
  "cline-cli": "Cline",
  codebuddy: "CodeBuddy",
  "codebuddy-cn": "CodeBuddy CN",
  codex: "Codex",
  "codex-cli": "Codex",
  "copilot-cli": "GitHub Copilot",
  cursor: "Cursor",
  "cursor-cli": "Cursor",
  "cursor-desktop": "Cursor",
  "droid-cli": "Droid",
  dsh: "DSH",
  gemini: "Gemini CLI",
  "gemini-cli": "Gemini CLI",
  "goose-cli": "Goose",
  "grok-cli": "Grok",
  kimi: "Kimi",
  "kiro-cli": "Kiro",
  "kiro-desktop": "Kiro",
  "minimax-code": "MiniMax Code",
  opencode: "OpenCode",
  "openhands-cli": "OpenHands",
  "pi-cli": "Pi",
  qoder: "Qoder",
  "qoder-cn": "Qoder CN",
  "qwen-code": "Qwen Code",
  trae: "Trae",
  "trae-cn": "Trae CN",
  traework: "Trae Work",
  "traework-cn": "Trae Work CN",
  "vibe-cli": "Vibe",
  windsurf: "Windsurf",
  "windsurf-desktop": "Windsurf",
  workbuddy: "WorkBuddy",
  "workbuddy-ai": "WorkBuddy",
  zcode: "ZCode",
  "zed-desktop": "Zed",
};

export const HANDOFF_MAX_TURNS_MIN = 1;
export const HANDOFF_MAX_TURNS_MAX = 50;
export const HANDOFF_MAX_TURNS_DEFAULT = 12;

/**
 * Strictly validates handoff/relay turn count input (1–50 integer, #48).
 * Rejects negative, zero, decimal, non-numeric, or out-of-range values instead of silently clamping.
 */
export function parseHandoffMaxTurns(
  raw: string,
): { ok: true; value: number } | { ok: false } {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return { ok: false };
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < HANDOFF_MAX_TURNS_MIN || parsed > HANDOFF_MAX_TURNS_MAX) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

export interface HandoffPreviewParams {
  maxTurns: string;
  includeTools: boolean;
  note: string;
}

export function buildHandoffPreviewParamsSig(params: HandoffPreviewParams): string {
  return `${params.maxTurns.trim()}\0${params.includeTools ? "1" : "0"}\0${params.note.trim()}`;
}

export interface HandoffPreviewStartSnapshot {
  seq: number;
  promptEditRev: number;
  cwdEditRev: number;
  paramsSig: string;
}

export interface HandoffPreviewCurrentState {
  seq: number;
  promptEditRev: number;
  cwdEditRev: number;
  currentCwd: string;
  paramsSig: string;
}

export interface HandoffPreviewReconcileResult {
  stale: boolean;
  applyPrompt: boolean;
  applyCwd: boolean;
}

/**
 * Guards async handoff preview responses against out-of-order arrival and user manual edits (#48).
 */
export function reconcileHandoffPreviewResponse(
  started: HandoffPreviewStartSnapshot,
  current: HandoffPreviewCurrentState,
  suggestedCwd?: string,
): HandoffPreviewReconcileResult {
  if (started.seq !== current.seq || started.paramsSig !== current.paramsSig) {
    return { stale: true, applyPrompt: false, applyCwd: false };
  }
  const applyPrompt = started.promptEditRev === current.promptEditRev;
  const applyCwd =
    Boolean(suggestedCwd?.trim()) &&
    !current.currentCwd.trim() &&
    started.cwdEditRev === current.cwdEditRev;
  return { stale: false, applyPrompt, applyCwd };
}

/**
 * True when preview parameters changed after a preview was generated and the user has not
 * manually edited the prompt since then (#48).
 */
export function isHandoffPreviewStale(state: {
  generatedParamsSig: string | null;
  currentParamsSig: string;
  promptCustomized: boolean;
}): boolean {
  if (!state.generatedParamsSig || state.promptCustomized) return false;
  return state.generatedParamsSig !== state.currentParamsSig;
}

function clean(value?: string | null): string {
  return typeof value === "string" ? value.trim() : "";
}

function ownString(record: Readonly<Record<string, string>> | undefined, key: string): string | undefined {
  if (!record || !Object.hasOwn(record, key)) return undefined;
  const val = record[key];
  return typeof val === "string" ? clean(val) || undefined : undefined;
}

export interface EngineLookupInput {
  harnessKeys?: readonly (string | undefined)[];
  targetId?: string;
}

export function resolveEngineDisplayName(
  input: EngineLookupInput,
  catalog?: SpeakerCatalogInput,
): string | undefined {
  const harnessKeys = [...new Set((input.harnessKeys ?? []).map(clean).filter(Boolean))];
  const targetId = clean(input.targetId);
  if (harnessKeys.length === 0 && !targetId) return undefined;

  const harnesses = catalog?.harnesses ?? [];
  const identities = catalog?.identities ?? [];

  for (const key of harnessKeys) {
    const byId = harnesses.find((h) => clean(h.id) === key);
    if (byId && clean(byId.name)) return clean(byId.name);
  }
  for (const key of harnessKeys) {
    const defaultIdent = identities.find(
      (ident) => ident.default && (clean(ident.ref?.harness) === key || clean(ident.harness) === key),
    );
    if (defaultIdent && clean(defaultIdent.name)) return clean(defaultIdent.name);
  }

  if (targetId) {
    const byTarget = harnesses.find((h) => clean(h.targetId) === targetId);
    if (byTarget && clean(byTarget.name)) return clean(byTarget.name);

    const known = ownString(KNOWN_ENGINE_LABELS, targetId.toLowerCase());
    if (known) return known;

    return targetId;
  }

  return undefined;
}

export function resolveSavedIdentityName(
  identityRef: CoreIdentityRef | undefined,
  catalog?: SpeakerCatalogInput,
): string | undefined {
  const savedId = clean(identityRef?.identity);
  if (!savedId) return undefined;
  const identities = catalog?.identities ?? [];
  const exact = identities.find((ident) => clean(ident.ref?.identity) === savedId);
  if (exact && clean(exact.name)) return clean(exact.name);
  const byId = identities.find((ident) => !ident.default && clean(ident.id) === savedId);
  if (byId && clean(byId.name)) return clean(byId.name);
  return undefined;
}

/**
 * Contract-aligned resolver:
 * P1: Saved identity display name via `item.identityRef.identity` (falls through to P2 if deleted/missing)
 * P2: Local engine display name via harnessKeys (`identityRef.harness` / `harnessId` -> `h.id`),
 *     then `targetId` (`h.targetId` -> built-in friendly name -> raw `targetId`)
 * P3: Returns `undefined` when none match so `<SessionTranscriptView>` falls back to localized "助手"/"Assistant".
 */
export function resolveAssistantRoleLabel(
  item: SpeakerSessionInput | null | undefined,
  catalog?: Pick<EchoCatalogResponse, "identities" | "harnesses"> | SpeakerCatalogInput,
  options: Omit<ResolveSpeakerOptions, "fallback"> = {},
): string | undefined {
  if (!item) return undefined;

  const savedName = resolveSavedIdentityName(item.identityRef, catalog);
  const engineName = resolveEngineDisplayName(
    {
      harnessKeys: [item.identityRef?.harness, item.harnessId],
      targetId: item.targetId,
    },
    catalog,
  );
  const baseName = savedName || engineName;
  if (!baseName) return undefined;

  if (options.includeSeat !== false && item.sourceKind === "workspace") {
    const seat = clean(item.memberId);
    if (seat && seat.toLowerCase() !== baseName.toLowerCase()) {
      return `${baseName} · ${seat}`;
    }
  }
  return baseName;
}

export function resolveAssistantSpeakerLabel(
  item: SpeakerSessionInput | null | undefined,
  catalog?: Pick<EchoCatalogResponse, "identities" | "harnesses"> | SpeakerCatalogInput,
  options: ResolveSpeakerOptions = {},
): string {
  const fallback = clean(options.fallback) || "助手";
  return resolveAssistantRoleLabel(item, catalog, options) ?? fallback;
}

const BARE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_SUMMARY_MAX_CHARS = 80;

export function isBareUuidString(value?: string | null): boolean {
  return Boolean(value && BARE_UUID_RE.test(value.trim()));
}

/**
 * Extracts a concise single-line first-sentence summary from message text or snippet.
 */
export function extractFirstSentenceSummary(raw?: string | null, maxChars = SESSION_SUMMARY_MAX_CHARS): string {
  if (!raw) return "";
  const firstNonEmptyLine = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s>#*\-•]+/, "").trim())
    .find((line) => line.length > 0 && !isBareUuidString(line));
  if (!firstNonEmptyLine) return "";
  const compact = firstNonEmptyLine.replace(/\s+/g, " ").trim();
  const sentenceEnd = compact.search(/[。！？]|[!?.](?:\s|$)/);
  const candidate =
    sentenceEnd >= 4 && sentenceEnd < maxChars
      ? compact.slice(0, sentenceEnd + 1)
      : compact;
  const chars = Array.from(candidate);
  if (chars.length <= maxChars) return candidate;
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join("").trimEnd()}…`;
}

/**
 * Resolves a human-readable session title, preferring non-UUID title -> first-sentence summary
 * from snippet/note/first user message -> concise `{engine} · {shortId}` fallback.
 */
export function resolveSessionSummaryTitle(
  item: {
    title?: string;
    snippet?: string;
    note?: string;
    nativeSessionId?: string;
    echoKey?: string;
    targetId?: string;
    harnessId?: string;
  },
  catalog?: SpeakerCatalogInput,
  firstUserText?: string,
): string {
  const rawTitle = clean(item.title);
  if (rawTitle && !isBareUuidString(rawTitle)) return rawTitle;
  const fromUser = extractFirstSentenceSummary(firstUserText);
  if (fromUser) return fromUser;
  const fromSnippet = extractFirstSentenceSummary(item.snippet);
  if (fromSnippet) return fromSnippet;
  const fromNote = extractFirstSentenceSummary(item.note);
  if (fromNote) return fromNote;
  const engine = resolveEngineDisplayName(
    { harnessKeys: [item.harnessId], targetId: item.targetId },
    catalog,
  );
  const rawId = clean(item.nativeSessionId) || clean(item.echoKey);
  if (engine && rawId) {
    const shortId = isBareUuidString(rawId) ? rawId.slice(0, 8) : rawId.slice(0, 12);
    return `${engine} · ${shortId}`;
  }
  return rawTitle || rawId;
}
