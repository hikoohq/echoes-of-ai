import type { FilterState } from "@hikoo-core/ai-weaver-ui/react";
import type { EchoSearchInput, SourceKind } from "./echoes-types.js";

type EchoSearchTimeRange = NonNullable<EchoSearchInput["timeRange"]>;
type EchoSearchSort = NonNullable<EchoSearchInput["sort"]>;

const VALID_TIME_RANGES = new Set<string>(["24h", "7d", "30d"]);

/**
 * Builds the `echoes.search` RPC payload from current FilterBar state.
 * Returns `null` when there is no non-empty search keyword so keyword-free browsing stays untouched.
 */
export function buildEchoSearchRequest(
  filterState: FilterState,
  limit = 100,
): EchoSearchInput | null {
  const query = filterState.query.trim();
  if (!query) return null;
  const sourceKinds = (filterState.values.sourceKind ?? []).filter(Boolean) as SourceKind[];
  const workspaceId = filterState.values.workspaceId?.[0] ?? "";
  const targetId = filterState.values.targetId?.[0] ?? "";
  const tags = (filterState.values.tags ?? []).filter(Boolean);
  const rawTimeRange = filterState.values.timeRange?.[0];
  const timeRange =
    rawTimeRange && VALID_TIME_RANGES.has(rawTimeRange)
      ? (rawTimeRange as EchoSearchTimeRange)
      : undefined;
  const sort: EchoSearchSort = filterState.sort === "title" ? "title" : "updated";
  return {
    query,
    ...(sourceKinds.length > 1
      ? { sourceKinds }
      : sourceKinds.length === 1
        ? { sourceKind: sourceKinds[0] }
        : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(targetId ? { targetId } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(timeRange ? { timeRange } : {}),
    sort,
    limit,
  };
}

export function buildEchoSearchDepsKey(request: EchoSearchInput | null): string {
  if (!request) return "";
  const sources = request.sourceKinds?.join(",") ?? request.sourceKind ?? "";
  return [
    request.query,
    sources,
    request.workspaceId ?? "",
    request.targetId ?? "",
    request.tags?.join("\u0000") ?? "",
    request.timeRange ?? "",
    request.sort ?? "updated",
  ].join("\u0001");
}
