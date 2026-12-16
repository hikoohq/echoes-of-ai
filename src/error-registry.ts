import type { ErrorRegistryEntry } from "@hikoo-core/ai-law-contracts";

export const PLUGIN_ERROR_REGISTRY: readonly ErrorRegistryEntry[] = [
  { code: "ECHO_META_RESTORE_FAILED", ref: "EC-1075", categories: ["FAILED_PRECONDITION"], retryable: false },
  { code: "HISTORIAN_CENTER_UNAVAILABLE", ref: "EC-1005", categories: ["FAILED_PRECONDITION"], retryable: false },
  { code: "MEMBER_SESSION_HANDOFF_REQUIRED", ref: "EC-1018", categories: ["FAILED_PRECONDITION"], retryable: false },
  { code: "PERMISSION_DENIED", ref: "EC-1022", categories: ["FORBIDDEN"], retryable: false },
  { code: "RELAY_NOT_AVAILABLE", ref: "EC-1037", categories: ["NOT_SUPPORTED"], retryable: false },
  { code: "SESSION_OWNER_HANDOFF_REQUIRED", ref: "EC-1042", categories: ["FAILED_PRECONDITION"], retryable: false },
  { code: "TARGET_MISMATCH", ref: "EC-1054", categories: ["FAILED_PRECONDITION"], retryable: false },
  { code: "TARGET_NOT_FOUND", ref: "EC-1064", categories: ["FAILED_PRECONDITION"], retryable: false },
  { code: "HISTORIAN_COMING_SOON", ref: "AW-1243", categories: ["FAILED_PRECONDITION"], retryable: false },
];
