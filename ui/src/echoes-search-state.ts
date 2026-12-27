import type { EchoSearchHit } from "./echoes-types.js";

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
  readonly active: boolean;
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
    return { active: false, hits: null, error: null, loading: false };
  }
  if (state.criteriaKey !== currentCriteriaKey) {
    return { active: true, hits: null, error: null, loading: true };
  }
  return {
    active: true,
    hits: state.hits,
    error: state.error,
    loading: state.loading,
  };
}
