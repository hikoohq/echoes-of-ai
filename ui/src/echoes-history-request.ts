import type { EchoSearchHit, EchoSessionItem } from "./echoes-types.js";
import { itemFromSearchHit } from "./echoes-types.js";

export type EchoHistoryRequestPayload = {
  echoKey: string;
  limit: number;
  beforeId?: string;
  workspaceId?: string;
  memberId?: string;
  recordId?: string;
  targetId?: string;
  nativeSessionId?: string;
  harnessId?: string;
  cwd?: string;
};

/**
 * Resolves a known session summary for `echoKey` across live items, retained selection, and search hits.
 */
export function findKnownEchoSessionItem(
  echoKey: string,
  sources: {
    items: readonly EchoSessionItem[];
    retainedSelected: EchoSessionItem | null;
    searchHits: readonly EchoSearchHit[] | null;
  },
): EchoSessionItem | null {
  const fromItems = sources.items.find((item) => item.echoKey === echoKey);
  if (fromItems) return fromItems;
  if (sources.retainedSelected?.echoKey === echoKey) return sources.retainedSelected;
  if (sources.searchHits) {
    for (const hit of sources.searchHits) {
      if (hit.echoKey === echoKey) return itemFromSearchHit(hit);
      const sibling = hit.cachedGenerations?.find((gen) => gen.echoKey === echoKey);
      if (sibling) return sibling;
    }
  }
  return null;
}

/**
 * Builds the `echoes.history` RPC request payload with direct session location hints whenever known,
 * avoiding full native rediscovery on 40-item pagination while preserving cold-link `echoKey` fallback.
 */
export function buildEchoHistoryRequest(
  echoKey: string,
  item: EchoSessionItem | null | undefined,
  beforeId?: string,
): EchoHistoryRequestPayload {
  const payload: EchoHistoryRequestPayload = {
    echoKey,
    limit: 40,
    ...(beforeId ? { beforeId } : {}),
  };
  if (!item || item.echoKey !== echoKey) return payload;
  if (item.sourceKind === "native" && item.targetId && item.nativeSessionId) {
    payload.targetId = item.targetId;
    payload.nativeSessionId = item.nativeSessionId;
    if (item.harnessId) payload.harnessId = item.harnessId;
    if (item.cwd) payload.cwd = item.cwd;
    return payload;
  }
  if (item.workspaceId && item.memberId && item.recordId) {
    payload.workspaceId = item.workspaceId;
    payload.memberId = item.memberId;
    payload.recordId = item.recordId;
    return payload;
  }
  if (item.recordId) {
    payload.recordId = item.recordId;
  }
  return payload;
}
