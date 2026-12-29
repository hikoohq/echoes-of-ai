import type { EchoContinueResponse, EchoSearchHit } from "./echoes-types.js";

export interface EchoSearchCriteriaInput {
  readonly query: string;
  readonly sourceKindKey: string;
  readonly workspaceId: string;
  readonly targetId: string;
  readonly tagsKey: string;
}

export interface EchoSearchState {
  readonly criteriaKey: string;
  readonly hits: EchoSearchHit[] | null;
  readonly error: unknown | null;
  readonly loading: boolean;
}

export interface ResolvedEchoSearchView {
  readonly hits: EchoSearchHit[] | null;
  readonly error: unknown | null;
  readonly loading: boolean;
}

export const IDLE_ECHO_SEARCH_STATE: EchoSearchState = {
  criteriaKey: "",
  hits: null,
  error: null,
  loading: false,
};

export function buildEchoSearchCriteriaKey(input: EchoSearchCriteriaInput): string {
  const trimmed = input.query.trim();
  if (!trimmed) return "";
  return `${trimmed}\u0001${input.sourceKindKey}\u0001${input.workspaceId}\u0001${input.targetId}\u0001${input.tagsKey}`;
}

export function resolveEchoSearchView(
  state: EchoSearchState,
  currentCriteriaKey: string,
): ResolvedEchoSearchView {
  if (!currentCriteriaKey) {
    return { hits: null, error: null, loading: false };
  }
  if (state.criteriaKey !== currentCriteriaKey) {
    return { hits: null, error: null, loading: true };
  }
  return {
    hits: state.hits,
    error: state.error,
    loading: state.loading,
  };
}

export interface LocalEchoMetaPatch {
  readonly updatesNote: boolean;
  readonly note?: string;
  readonly tags?: readonly string[];
}

export function applyLocalEchoMetaUpdate<T extends { echoKey: string; tags: string[]; note?: string }>(
  items: readonly T[],
  echoKey: string,
  patch: LocalEchoMetaPatch,
): T[] {
  return items.map((item) => {
    if (item.echoKey !== echoKey) return item;
    const next: T = {
      ...item,
      ...(patch.tags !== undefined ? { tags: [...patch.tags] } : {}),
    };
    if (patch.updatesNote) {
      if (patch.note) next.note = patch.note;
      else delete next.note;
    }
    return next;
  });
}

export function resolveAttachedContinueEchoKey(
  paramsEchoKey: string,
  res: Pick<EchoContinueResponse, "complete" | "started" | "mode" | "recordId">,
): string | null {
  if (!(res.complete || res.started)) return null;
  if (res.mode !== "attached") return null;
  const recordId = res.recordId?.trim();
  if (!recordId) return null;
  const nextKey = `rec:${recordId}`;
  return nextKey !== paramsEchoKey ? nextKey : null;
}

export function resolveEffectiveMetaSaveKey(
  echoKey: string,
  migratedKeys: ReadonlyMap<string, string>,
): string {
  return migratedKeys.get(echoKey) ?? echoKey;
}
