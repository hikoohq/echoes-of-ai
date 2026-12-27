import type { FilterState } from "@hikoo-core/ai-weaver-ui/react";
import type { EchoSearchInput, SourceKind } from "./echoes-types.js";

export type EchoSearchTimeRange = NonNullable<EchoSearchInput["timeRange"]>;
export type EchoSearchSort = NonNullable<EchoSearchInput["sort"]>;

const VALID_TIME_RANGES = new Set<string>(["24h", "7d", "30d"]);

export function normalizeEchoSearchTimeRange(raw?: string): EchoSearchTimeRange | undefined {
  return raw && VALID_TIME_RANGES.has(raw) ? (raw as EchoSearchTimeRange) : undefined;
}

export function normalizeEchoSearchSort(raw?: string): EchoSearchSort {
  return raw === "title" ? "title" : "updated";
}

export function buildEchoSearchDepsKey(filterState: FilterState): string {
  const trimmed = filterState.query.trim();
  const sourceKinds = (filterState.values.sourceKind ?? []).filter(Boolean);
  const workspaceId = filterState.values.workspaceId?.[0] ?? "";
  const targetId = filterState.values.targetId?.[0] ?? "";
  const tags = (filterState.values.tags ?? []).filter(Boolean);
  const timeRange = normalizeEchoSearchTimeRange(filterState.values.timeRange?.[0]) ?? "";
  const sort = normalizeEchoSearchSort(filterState.sort);
  return [
    trimmed,
    sourceKinds.join(","),
    workspaceId,
    targetId,
    tags.join("\u0000"),
    timeRange,
    sort,
  ].join("\u0001");
}

/**
 * Builds the `echoes.search` RPC payload from current FilterBar state.
 * Returns `null` when there is no non-empty search keyword so keyword-free browsing stays untouched.
 */
export function buildEchoSearchRequest(
  filterState: FilterState,
  limit = 100,
): EchoSearchInput | null {
  const trimmed = filterState.query.trim();
  if (!trimmed) return null;
  const activeSourceKinds = (filterState.values.sourceKind ?? []).filter(Boolean) as SourceKind[];
  const workspaceId = filterState.values.workspaceId?.[0] ?? "";
  const targetId = filterState.values.targetId?.[0] ?? "";
  const tags = (filterState.values.tags ?? []).filter(Boolean);
  const timeRange = normalizeEchoSearchTimeRange(filterState.values.timeRange?.[0]);
  const sort = normalizeEchoSearchSort(filterState.sort);
  return {
    query: trimmed,
    ...(activeSourceKinds.length > 1
      ? { sourceKinds: activeSourceKinds }
      : activeSourceKinds.length === 1
        ? { sourceKind: activeSourceKinds[0] }
        : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(targetId ? { targetId } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(timeRange ? { timeRange } : {}),
    sort,
    limit,
  };
}
