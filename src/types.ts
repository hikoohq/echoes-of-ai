import type { CoreIdentityRef, EffectiveHistorianConfig, GlobalHistorianConfig, HarnessCapabilities, HarnessMessage, SessionRecordSummary } from "@hikoo-core/ai-law-contracts";
import type { GlobalHistorianDiagnostic } from "@hikoo-core/ai-scroll-spec";
import { nonEmptyStringSchema, hikooIdSchema, z } from "@hikoo-core/ai-tide-core";

export const SPEC_VERSION_RE = /^1(?:\.\d+){0,2}$/;
export const SOURCE_KINDS = ["workspace", "relay", "standalone", "native"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

const sourceFilter = {
  sourceKind: z.enum(SOURCE_KINDS).optional(),
  sourceKinds: z.array(z.enum(SOURCE_KINDS)).max(SOURCE_KINDS.length).optional(),
};
export type SourceFilter = { sourceKind?: SourceKind; sourceKinds?: readonly SourceKind[] };
export function matchesSourceKind(kind: SourceKind, { sourceKind, sourceKinds }: SourceFilter) {
  return (sourceKind === undefined || sourceKind === kind) && (sourceKinds === undefined || sourceKinds.includes(kind));
}

export interface EchoHistorianConfigResponse {
  global: GlobalHistorianConfig;
  globalDiagnostic?: GlobalHistorianDiagnostic;
  effective?: EffectiveHistorianConfig;
  identityName?: string;
  missingIdentity: boolean;
  historianCenterAvailable: boolean;
}

export const safeNativeSessionIdSchema = z
  .string()
  .refine(
    (v) =>
      v.length > 0 &&
      v.length <= 256 &&
      v.trim() === v &&
      !/[\x00-\x1f\x7f]/.test(v) &&
      !v.includes("/") &&
      !v.includes("\\") &&
      !v.includes(".."),
    "Invalid nativeSessionId.",
  );

export const echoKeySchema = z
  .string()
  .min(4)
  .max(320)
  .refine(
    (v) => (v.startsWith("rec:") && v.length > 4) || (v.startsWith("nat:") && v.indexOf(":", 4) > 4),
    "Invalid echoKey.",
  );

export const sourcesPatchSchema = z.strictObject({
  includeStandalone: z.boolean().optional(),
  includeNative: z.boolean().optional(),
  disabledWorkspaces: z.array(hikooIdSchema).max(200).optional(),
  disabledTargets: z.array(hikooIdSchema).max(64).optional(),
});

export const metaUpdateSchema = z
  .strictObject({
    echoKey: echoKeySchema,
    tags: z.array(z.string()).max(32).optional(),
    note: z.string().max(1000).optional(),
  })
  .refine((v) => v.tags !== undefined || v.note !== undefined, "Provide tags or note.");

export const listInputSchema = z.object({
  ...sourceFilter,
  workspaceId: hikooIdSchema.optional(),
  targetId: hikooIdSchema.optional(),
  tag: nonEmptyStringSchema.optional(),
  tags: z.array(nonEmptyStringSchema).max(20).optional(),
  query: z.string().max(200).optional(),
  includeNative: z.boolean().optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export const historyInputSchema = z
  .object({
    echoKey: echoKeySchema.optional(),
    workspaceId: hikooIdSchema.optional(),
    memberId: hikooIdSchema.optional(),
    recordId: nonEmptyStringSchema.optional(),
    targetId: hikooIdSchema.optional(),
    nativeSessionId: safeNativeSessionIdSchema.optional(),
    harnessId: hikooIdSchema.optional(),
    cwd: nonEmptyStringSchema.optional(),
    limit: z.number().int().min(1).max(100).optional(),
    beforeId: nonEmptyStringSchema.optional(),
    preferOffline: z.boolean().optional(),
  })
  .refine(
    (v) =>
      Boolean(v.echoKey) ||
      Boolean(v.recordId) ||
      Boolean(v.workspaceId && v.memberId) ||
      Boolean(v.targetId && v.nativeSessionId),
    "Provide echoKey, recordId, workspaceId+memberId, or targetId+nativeSessionId.",
  )
  .refine(
    ({ workspaceId, memberId, recordId, targetId, nativeSessionId, harnessId, cwd }) => {
      const native = targetId !== undefined || nativeSessionId !== undefined || harnessId !== undefined || cwd !== undefined;
      return Boolean(workspaceId) === Boolean(memberId) && (!native || Boolean(targetId && nativeSessionId && !recordId && !workspaceId));
    },
    "Select one session locator.",
  );

export const searchInputSchema = z.object({
  query: nonEmptyStringSchema.max(200),
  ...sourceFilter,
  workspaceId: hikooIdSchema.optional(),
  targetId: hikooIdSchema.optional(),
  tag: nonEmptyStringSchema.optional(),
  tags: z.array(nonEmptyStringSchema).max(20).optional(),
  timeRange: z.enum(["24h", "7d", "30d"]).optional(),
  sort: z.enum(["updated", "title"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type EchoSearchInput = z.infer<typeof searchInputSchema>;

export const indexSyncInputSchema = z.object({
  workspaceId: hikooIdSchema.optional(),
  targetId: hikooIdSchema.optional(),
  ...sourceFilter,
  force: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
});
export type EchoIndexSyncInput = z.infer<typeof indexSyncInputSchema>;

export const indexClearInputSchema = z.strictObject({
  workspaceId: hikooIdSchema.optional(),
  targetId: hikooIdSchema.optional(),
  ...sourceFilter,
  echoKey: echoKeySchema.optional(),
});

export const continueInputSchema = z.strictObject({
  echoKey: echoKeySchema,
  identity: hikooIdSchema.optional(),
  harness: hikooIdSchema.optional(),
  cwd: nonEmptyStringSchema.optional(),
  prompt: nonEmptyStringSchema.max(24000).optional(),
});

export const handoffPreviewInputSchema = z.strictObject({
  echoKey: echoKeySchema,
  maxTurns: z.number().int().min(1).max(50).optional(),
  includeTools: z.boolean().optional(),
  note: z.string().max(2000).optional(),
});

export const handoffToRelayInputSchema = handoffPreviewInputSchema.extend({
  workspaceId: hikooIdSchema, identity: hikooIdSchema.optional(), harness: hikooIdSchema.optional(),
  title: z.string().max(120).optional(),
}).refine(v => !(v.identity && v.harness), "Specify at most one identity or harness.");

export const handoffExecuteInputSchema = z
  .strictObject({
    identity: hikooIdSchema.optional(),
    harness: hikooIdSchema.optional(),
    cwd: nonEmptyStringSchema,
    prompt: nonEmptyStringSchema.max(32000),
    title: z.string().max(120).optional(),
  })
  .refine((v) => (v.identity !== undefined) !== (v.harness !== undefined), "Specify exactly one identity or harness.");

export const readMemberContextInputSchema = z
  .strictObject({
    workspaceId: hikooIdSchema,
    memberId: hikooIdSchema.optional(),
    recordId: nonEmptyStringSchema.optional(),
    nativeSessionId: safeNativeSessionIdSchema.optional(),
    limit: z.number().int().min(1).max(100).optional(),
    beforeId: nonEmptyStringSchema.optional(),
    preferOffline: z.boolean().optional(),
  })
  .refine((v) => Boolean(v.memberId || v.recordId || v.nativeSessionId), "Provide memberId, recordId, or nativeSessionId.");

export const searchWorkspaceInputSchema = z.strictObject({
  workspaceId: hikooIdSchema,
  query: nonEmptyStringSchema.max(200),
  memberId: hikooIdSchema.optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

export interface EchoSessionItem extends SessionRecordSummary {
  echoKey: string;
  predecessorRecordId?: string;
  workspaceName?: string;
  active: boolean;
  nodeId: string;
  tags: string[];
  note?: string;
  indexed: boolean;
  snippet?: string;
  indexTruncated?: boolean;
}

export interface EchoSourcesConfig {
  specVersion: string;
  includeStandalone: boolean;
  includeNative: boolean;
  disabledWorkspaces: string[];
  disabledTargets: string[];
}

export interface EchoMetaEntry {
  tags: string[];
  note?: string;
  updatedAt: string;
}

export interface EchoIndexEntry {
  echoKey: string;
  sourceKind: SourceKind;
  recordId?: string;
  predecessorRecordId?: string;
  workspaceId?: string;
  memberId?: string;
  relayThreadId?: string;
  targetId: string;
  nativeSessionId: string;
  title?: string;
  createdAt?: string;
  updatedAt?: string;
  indexedAt: string;
  textVersion?: number;
  truncated?: boolean;
  snippet: string;
  text: string;
}

export interface EchoWarning {
  code: string;
  message: string;
  sessionTitle?: string;
  targetId?: string;
}

export interface EchoIndexState {
  running: boolean;
  mode?: "auto" | "manual";
  processed: number;
  total: number;
  synced: number;
  failed: number;
  lastCompletedAt?: string;
}

export interface EchoWorkspaceSourceStatus {
  id: string;
  name: string;
  rootPath: string;
  enabled: boolean;
  indexedCount: number;
  lastIndexedAt?: string;
}

export interface EchoTargetSourceStatus {
  targetId: string;
  harnessNames: string[];
  enabled: boolean;
  indexedCount: number;
  lastIndexedAt?: string;
}

export interface EchoSourcesStatusResponse {
  indexState?: EchoIndexState;
  sources: EchoSourcesConfig;
  index: {
    totalEntries: number;
    lastIndexedAt?: string;
    corruptWarning?: EchoWarning;
  };
  workspaces: EchoWorkspaceSourceStatus[];
  targets: EchoTargetSourceStatus[];
  standalone: {
    enabled: boolean;
    indexedCount: number;
    lastIndexedAt?: string;
  };
}

export interface EchoSearchHit {
  echoKey: string;
  ownerHandoffRequired?: boolean;
  sourceKind: SourceKind;
  live?: boolean;
  nativeSessionId?: string;
  harnessId?: string;
  cwd?: string;
  recordId?: string;
  predecessorRecordId?: string;
  workspaceId?: string;
  workspaceName?: string;
  memberId?: string;
  relayThreadId?: string;
  targetId: string;
  title?: string;
  note?: string;
  tags: string[];
  snippet: string;
  matchField: "title" | "tag" | "note" | "content";
  indexTruncated?: boolean;
  createdAt?: string;
  updatedAt?: string;
  /** Cache-only sibling generation summaries needed by the UI to rebuild the complete chain when live items lack them. */
  cachedGenerations?: EchoSessionItem[];
}

export interface EchoHistoryResponse {
  echoKey: string;
  messages: HarnessMessage[];
  truncated: boolean;
  oldestId?: string;
  source: "live" | "offline";
  nodeId: string;
  meta?: EchoMetaEntry;
}

export interface EchoListResponse {
  items: EchoSessionItem[];
  tags: string[];
  warnings: EchoWarning[];
  indexState?: EchoIndexState;
}

export interface EchoSearchResponse {
  hits: EchoSearchHit[];
  warnings: EchoWarning[];
}

export interface EchoCatalogWorkspaceItem {
  id: string;
  name: string;
  rootPath: string;
  description?: string;
  repos?: Array<{ id: string; name?: string; path?: string }>;
  members?: Array<{ id: string; name: string }>;
  userTags: string[];
  archived: boolean;
  hasGroup: boolean;
  groupName?: string;
  groupLifecycle?: "active" | "paused" | "completed";
}

export type EchoAdapterCapabilities = Pick<HarnessCapabilities, "openTui" | "tuiResume" | "openDesktop" | "openDesktopDirectory">;

export interface EchoCatalogResponse {
  relayAvailable?: boolean;
  adapterCapabilities?: Record<string, EchoAdapterCapabilities>;
  workspaces: EchoCatalogWorkspaceItem[];
  harnesses: Array<{ id: string; name: string; targetId: string }>;
  identities: Array<{ id: string; ref: CoreIdentityRef; default: boolean; name: string; harness: string; avatar?: string; description?: string;
    model?: string; userTags: string[] }>;
}

export type EchoHandoffToRelayResponse = { workspaceId: string; threadId: string; messageCount: number; truncated: boolean };

export interface HandoffPreviewResponse {
  echoKey: string;
  prompt: string;
  messageCount: number;
  truncated: boolean;
  suggestedCwd?: string;
}

export interface EchoTurnOutcome {
  sessionId: string;
  recordId?: string;
  nativeSessionId: string | null;
  targetId: string;
  started?: boolean;
  accepted: boolean;
  complete: boolean;
  replyText?: string;
  error?: string;
  closed: boolean;
  closeError?: string;
}

export interface EchoTurnCompletion {
  sessionChanged: true;
  recordId?: string;
  sessionId: string;
  completed: true;
  sendError?: string;
  closeWarning?: string;
  deliveryUncertain?: boolean;
  error?: string;
}

export interface EchoContinueResponse extends EchoTurnOutcome {
  mode: "resumed" | "attached";
}

export function buildEchoKey(record: Pick<SessionRecordSummary, "recordId" | "targetId" | "nativeSessionId">): string {
  return record.recordId ? `rec:${record.recordId}` : `nat:${record.targetId}:${record.nativeSessionId}`;
}

export function parseEchoKey(echoKey: string): { kind: "rec"; recordId: string } | { kind: "nat"; targetId: string; nativeSessionId: string } {
  if (echoKey.startsWith("rec:")) {
    return { kind: "rec", recordId: echoKey.slice(4) };
  }
  const rest = echoKey.slice(4);
  const split = rest.indexOf(":");
  return { kind: "nat", targetId: rest.slice(0, split), nativeSessionId: rest.slice(split + 1) };
}
