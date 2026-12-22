import type { HarnessMessage, SessionRecordSummary } from "@hikoo-core/ai-law-contracts";
import { groupSessionGenerations } from "./session-generations.js";
import { MAX_INDEX_TEXT_CHARS } from "./store.js";
import { buildEchoKey, type EchoIndexEntry, type EchoMetaEntry, type EchoSearchHit, type EchoSessionItem, type EchoSourcesConfig, type SourceKind } from "./types.js";

export const INDEX_TEXT_VERSION = 2;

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

export function extractPlainText(messages: readonly HarnessMessage[]): { text: string; snippet: string } {
  const chunks: string[] = [];
  let snippet = "";
  let total = 0;
  for (const message of messages) {
    for (const part of message.parts) {
      let piece = "";
      if (part.type === "text" || part.type === "reasoning" || part.type === "notice") {
        piece = part.text.trim();
      } else if (part.type === "tool") {
        piece = [part.name, part.title, communicationText(part.name, part.input)].filter(Boolean).join(" ").trim();
      } else if (part.type === "patch" && part.files.length > 0) {
        piece = part.files.join(" ");
      }
      if (!piece) continue;
      if (!snippet && part.type === "text") snippet = piece.replace(/\s+/g, " ").slice(0, 200);
      const remaining = MAX_INDEX_TEXT_CHARS - total;
      if (remaining <= 0) break;
      const clipped = piece.length > remaining ? piece.slice(0, remaining) : piece;
      chunks.push(clipped);
      total += clipped.length + 1;
    }
    if (total >= MAX_INDEX_TEXT_CHARS) break;
  }
  const text = chunks.join("\n");
  return { text, snippet: snippet || text.replace(/\s+/g, " ").slice(0, 200) };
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

export function rankSearchHits(params: {
  query: string;
  items: readonly EchoSessionItem[];
  records: readonly SessionRecordSummary[];
  index: Record<string, EchoIndexEntry>;
  meta: Record<string, EchoMetaEntry>;
  sources: EchoSourcesConfig;
  sourceKind?: SourceKind;
  workspaceId?: string;
  memberId?: string;
  targetId?: string;
  tag?: string;
  tags?: readonly string[];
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
      ...(item.createdAt ? { createdAt: item.createdAt } : {}),
      ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
    };
  };

  // Group complete chains -> filter at complete group level -> pick single best hit per group -> then limit.
  const groups = groupSessionGenerations(pool, (item) => item.echoKey);
  const hits: EchoSearchHit[] = [];
  for (const group of groups) {
    if (params.sourceKind && !group.generations.some((g) => g.sourceKind === params.sourceKind)) continue;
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
      hits.push(
        cachedGenerations.length > 0 ? { ...bestHit, cachedGenerations } : bestHit,
      );
    }
  }

  hits.sort(compareSearchHitsByRelevance);
  return hits.slice(0, params.limit);
}
