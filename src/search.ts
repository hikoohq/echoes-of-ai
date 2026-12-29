import type { HarnessMessage, SessionRecordSummary } from "@hikoo-core/ai-law-contracts";
import { resolveSessionSummaryTitle, type SpeakerHarnessEntry } from "./session-display.js";
import { groupSessionGenerations } from "./session-generations.js";
import { MAX_INDEX_TEXT_CHARS } from "./store.js";
import { buildEchoKey, matchesSourceKind, parseEchoKey, type EchoIndexEntry, type EchoMetaEntry, type EchoSearchHit, type EchoSearchInput, type EchoSessionItem, type EchoSourcesConfig } from "./types.js";

export const INDEX_TEXT_VERSION = 3;

export function isRecordEnabled(record: Pick<SessionRecordSummary, "sourceKind" | "workspaceId" | "targetId">, sources: EchoSourcesConfig): boolean {
  if (record.sourceKind === "standalone" || record.sourceKind === "relay") return sources.includeStandalone;
  if (record.sourceKind === "native") {
    return sources.includeNative && !sources.disabledTargets.includes(record.targetId);
  }
  if (record.workspaceId && sources.disabledWorkspaces.includes(record.workspaceId)) return false;
  return true;
}

export function matchesTagFilter(itemTags: readonly string[], { tag, tags }: { tag?: string; tags?: readonly string[] }): boolean {
  return (!tag || itemTags.includes(tag)) && (!tags?.length || tags.some((value) => itemTags.includes(value)));
}

function communicationText(name: string, input?: string): string {
  if (!input || !/(?:^|__|[.:/])(?:send_message|write_doc|propose_group_message)$/i.test(name)) return "";
  try {
    const payload = JSON.parse(input) as { text?: unknown; content?: unknown; title?: unknown; parts?: unknown } | null;
    const fields = [payload?.text, payload?.content, payload?.title].filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
    if (Array.isArray(payload?.parts)) {
      for (const part of payload.parts) if (typeof part?.text === "string" && part.text.trim()) fields.push(part.text);
    }
    return fields.join("\n");
  } catch {
    return input.slice(0, MAX_INDEX_TEXT_CHARS);
  }
}

function partText(part: HarnessMessage["parts"][number]): string {
  if (part.type === "text" || part.type === "reasoning" || part.type === "notice") return part.text.trim();
  if (part.type === "tool") return [part.name, part.title, communicationText(part.name, part.input)].filter(Boolean).join(" ").trim();
  if (part.type === "patch") return part.files.join(" ");
  if (part.type === "file") return [part.filename, part.mimeType].filter(Boolean).join(" ").trim();
  return "";
}

// Consume newest messages first for the budget, then present the retained text in chronological order.
export function createIndexText() {
  const chunks: string[] = [];
  let snippet = "";
  let total = 0;
  return {
    get full(): boolean { return total >= MAX_INDEX_TEXT_CHARS; },
    prepend(message: HarnessMessage): boolean {
      const lines: string[] = [];
      let firstText = "";
      let fits = true;
      for (const part of message.parts) {
        const piece = partText(part);
        if (!piece) continue;
        const separator = total > 0 ? 1 : 0;
        const remaining = MAX_INDEX_TEXT_CHARS - total - separator;
        const clipped = piece.slice(0, Math.max(remaining, 0));
        if (clipped) {
          lines.push(clipped);
          total += separator + clipped.length;
          if (!firstText && part.type === "text") firstText = clipped.replace(/\s+/g, " ").slice(0, 200);
        }
        if (clipped.length < piece.length) {
          fits = false;
          break;
        }
      }
      if (lines.length) chunks.push(lines.join("\n"));
      if (firstText) snippet = firstText;
      return fits;
    },
    finish(): { text: string; snippet: string } {
      const text = [...chunks].reverse().join("\n");
      return { text, snippet: snippet || text.replace(/\s+/g, " ").slice(0, 200) };
    },
  };
}

export function extractPlainText(messages: readonly HarnessMessage[]): { text: string; snippet: string } {
  const index = createIndexText();
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!index.prepend(messages[i])) break;
  }
  return index.finish();
}

export function buildExcerpt(text: string, queryLower: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  const idx = compact.toLowerCase().indexOf(queryLower);
  if (idx < 0) return compact.slice(0, 180);
  const start = Math.max(0, idx - 50);
  const end = Math.min(compact.length, idx + queryLower.length + 110);
  return `${start > 0 ? "…" : ""}${compact.slice(start, end)}${end < compact.length ? "…" : ""}`;
}

export const SEARCH_MATCH_FIELD_RANK: Readonly<Record<EchoSearchHit["matchField"], number>> = {
  title: 4,
  tag: 3,
  note: 2,
  content: 1,
};

export function compareSearchHitsByRelevance(a: EchoSearchHit, b: EchoSearchHit): number {
  const rankDiff = SEARCH_MATCH_FIELD_RANK[b.matchField] - SEARCH_MATCH_FIELD_RANK[a.matchField];
  if (rankDiff !== 0) return rankDiff;
  return (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
}

const RANGE_DAYS = { "24h": 1, "7d": 7, "30d": 30 };

export function rankSearchHits(params: EchoSearchInput & {
  items: readonly EchoSessionItem[];
  records: readonly SessionRecordSummary[];
  index: Record<string, EchoIndexEntry>;
  meta: Record<string, EchoMetaEntry>;
  sources: EchoSourcesConfig;
  harnesses?: readonly SpeakerHarnessEntry[];
  memberId?: string;
  limit: number;
}): EchoSearchHit[] {
  const q = params.query.trim().toLowerCase();
  const byKey = new Map(params.items.map((item) => [item.echoKey, item]));
  const currentSources = new Map(params.records.map((record) => [buildEchoKey(record), record.sourceKind]));
  const registeredSessions = new Set(
    params.items
      .filter((item) => item.sourceKind !== "native")
      .map(({ targetId, nativeSessionId }) => `${targetId}\0${nativeSessionId}`),
  );

  // Build unified enabled pool (live items + cache-only index entries) BEFORE grouping,
  // so live and cached generations of the same chain merge before group-level filtering & dedupe.
  const pool: EchoSessionItem[] = [...params.items];
  for (const entry of Object.values(params.index)) {
    if (byKey.has(entry.echoKey)) continue;
    const source = currentSources.get(entry.echoKey);
    if (source && source !== entry.sourceKind) continue;
    if (entry.sourceKind === "native" && registeredSessions.has(`${entry.targetId}\0${entry.nativeSessionId}`)) continue;
    if (!isRecordEnabled(entry, params.sources)) continue;
    const entryMeta = params.meta[entry.echoKey];
    const tags = entryMeta?.tags ?? [];
    const derivedRecordId =
      entry.recordId?.trim() || (entry.echoKey.startsWith("rec:") ? entry.echoKey.slice(4) : undefined);
    pool.push({
      echoKey: entry.echoKey,
      sourceKind: entry.sourceKind,
      ...(derivedRecordId ? { recordId: derivedRecordId } : {}),
      ...(entry.predecessorRecordId ? { predecessorRecordId: entry.predecessorRecordId } : {}),
      ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
      ...(entry.memberId ? { memberId: entry.memberId } : {}),
      ...(entry.relayThreadId ? { relayThreadId: entry.relayThreadId } : {}),
      targetId: entry.targetId,
      nativeSessionId: entry.nativeSessionId,
      ...(entry.title ? { title: entry.title } : {}),
      ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
      ...(entry.updatedAt ? { updatedAt: entry.updatedAt } : {}),
      active: false,
      nodeId: "local",
      tags,
      ...(entryMeta?.note ? { note: entryMeta.note } : {}),
      indexed: true,
      ...(entry.snippet ? { snippet: entry.snippet } : {}),
      ...(entry.truncated === true ? { indexTruncated: true } : {}),
    });
  }

  const evaluateItem = (item: EchoSessionItem, indexed?: EchoIndexEntry): EchoSearchHit | null => {
    let matchField: EchoSearchHit["matchField"] | null = null;
    let snippet = indexed?.snippet ?? item.note ?? item.title ?? "";
    if (item.title?.toLowerCase().includes(q)) {
      matchField = "title";
      snippet = buildExcerpt(item.title, q);
    } else if (item.tags.some((t) => t.toLowerCase().includes(q))) {
      matchField = "tag";
      snippet = `标签：${item.tags.join("、")}`;
    } else if (item.note?.toLowerCase().includes(q)) {
      matchField = "note";
      snippet = buildExcerpt(item.note, q);
    } else if (indexed && indexed.text.toLowerCase().includes(q)) {
      matchField = "content";
      snippet = buildExcerpt(indexed.text, q);
    }
    if (!matchField) return null;
    const derivedRecordId =
      item.recordId?.trim() || (item.echoKey.startsWith("rec:") ? item.echoKey.slice(4) : undefined);
    return {
      echoKey: item.echoKey,
      sourceKind: item.sourceKind,
      ...(byKey.has(item.echoKey) && {
        live: true,
        ...(item.ownerHandoffRequired && { ownerHandoffRequired: true }),
        nativeSessionId: item.nativeSessionId,
        ...(item.harnessId ? { harnessId: item.harnessId } : {}),
        ...(item.cwd ? { cwd: item.cwd } : {}),
      }),
      ...(derivedRecordId ? { recordId: derivedRecordId } : {}),
      ...(item.predecessorRecordId ? { predecessorRecordId: item.predecessorRecordId } : {}),
      ...(item.workspaceId ? { workspaceId: item.workspaceId } : {}),
      ...(item.workspaceName ? { workspaceName: item.workspaceName } : {}),
      ...(item.memberId ? { memberId: item.memberId } : {}),
      ...(item.relayThreadId ? { relayThreadId: item.relayThreadId } : {}),
      targetId: item.targetId,
      ...(item.title ? { title: item.title } : {}),
      ...(item.note ? { note: item.note } : {}),
      tags: item.tags,
      snippet,
      matchField,
      ...(indexed?.truncated === true ? { indexTruncated: true } : {}),
      ...(item.createdAt ? { createdAt: item.createdAt } : {}),
      ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
    };
  };

  // Group complete chains -> filter at complete group level -> pick single best hit per group -> then limit.
  const groups = groupSessionGenerations(pool, (item) => item.echoKey);
  const cutoff = params.timeRange ? Date.now() - RANGE_DAYS[params.timeRange] * 86_400_000 : undefined;
  const hits: Array<{ hit: EchoSearchHit; updated: number; title: string }> = [];
  for (const group of groups) {
    if (cutoff !== undefined && !group.generations.some(g => Date.parse(g.updatedAt ?? g.createdAt ?? "") >= cutoff)) continue;
    if (!group.generations.some((g) => matchesSourceKind(g.sourceKind, params))) continue;
    if (params.workspaceId && !group.generations.some((g) => g.workspaceId === params.workspaceId)) continue;
    if (params.memberId && !group.generations.some((g) => g.memberId === params.memberId)) continue;
    if (params.targetId && !group.generations.some((g) => g.targetId === params.targetId)) continue;
    if ((params.tag || params.tags?.length) && !group.generations.some((g) => matchesTagFilter(g.tags, params))) {
      continue;
    }

    let bestHit: EchoSearchHit | null = null;
    let bestGenIdx = -1;
    for (let i = 0; i < group.generations.length; i += 1) {
      const gen = group.generations[i];
      const hit = evaluateItem(gen, params.index[gen.echoKey]);
      if (!hit) continue;
      if (!bestHit) {
        bestHit = hit;
        bestGenIdx = i;
        continue;
      }
      const cmp = compareSearchHitsByRelevance(hit, bestHit);
      if (cmp < 0 || (cmp === 0 && i > bestGenIdx)) {
        bestHit = hit;
        bestGenIdx = i;
      }
    }
    if (bestHit) {
      const cachedGenerations = group.generations.filter(
        (g) => !byKey.has(g.echoKey) && g.echoKey !== bestHit.echoKey,
      );
      const updated = Date.parse(group.sortTimestamp);
      let title = "";
      if (params.sort === "title") {
        let item = group.latest;
        if (!bestHit.live && bestHit.matchField === "note" && bestHit.echoKey === item.echoKey) {
          // itemFromSearchHit builds this card from the note excerpt and the ID carried by the key.
          const key = parseEchoKey(item.echoKey);
          item = { ...item, snippet: bestHit.snippet, nativeSessionId: key.kind === "nat" ? key.nativeSessionId : item.echoKey };
        }
        title = resolveSessionSummaryTitle(item, { harnesses: params.harnesses });
      }
      hits.push({
        hit: cachedGenerations.length > 0 ? { ...bestHit, cachedGenerations } : bestHit,
        updated: Number.isFinite(updated) ? updated : -Infinity,
        title,
      });
    }
  }

  if (params.sort === "title") hits.sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
  else if (params.sort === "updated") hits.sort((a, b) => b.updated - a.updated);
  else hits.sort((a, b) => compareSearchHitsByRelevance(a.hit, b.hit));
  return hits.slice(0, params.limit).map(({ hit }) => hit);
}
