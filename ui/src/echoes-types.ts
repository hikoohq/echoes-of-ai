export type {
  EchoAdapterCapabilities,
  EchoCatalogResponse,
  EchoContinueResponse,
  EchoHistorianConfigResponse,
  EchoHistoryResponse,
  EchoIndexState,
  EchoListResponse,
  EchoMetaEntry,
  EchoSearchHit,
  EchoSearchInput,
  EchoSearchResponse,
  EchoSessionItem,
  EchoSourcesConfig,
  EchoSourcesStatusResponse,
  EchoTargetSourceStatus,
  EchoTurnOutcome,
  EchoWarning,
  EchoWorkspaceSourceStatus,
  HandoffPreviewResponse,
  SourceKind,
} from "../../src/types.js";
import {
  formatTargetDisplayLabel,
  formatVortexError,
  supportsTuiLaunch,
  supportsTuiResume,
  tuiLaunchUnsupportedHint,
  type VortexErrorOverrides,
} from "@hikoo-core/ai-weaver-ui/react";
import { t } from "./i18n.js";
import type {
  EchoAdapterCapabilities,
  EchoCatalogResponse,
  EchoHistoryResponse,
  EchoSearchHit,
  EchoSessionItem,
  EchoTurnOutcome,
  EchoWarning,
  SourceKind,
} from "../../src/types.js";

export type EchoesTabId = "sessions" | "sources" | "knowledge" | "identities" | "cli-workbench" | "settings";

export type IdentityChoiceRef = { harness: string } | { identity: string };

export interface ShellFocusPayload {
  pageId?: string;
  section?: string;
  workspaceId?: string;
  tab?: string;
  itemId?: string;
}

export interface EchoEnrichedIdentity {
  id: string;
  ref?: IdentityChoiceRef;
  default?: boolean;
  name: string;
  harness: string;
  avatar?: string;
  description?: string;
  model?: string;
  userTags?: string[];
}

export function encodeIdentityKey(ref: {
  harness?: string;
  identity?: string;
  harnessId?: string;
  identityId?: string;
}): string {
  if (ref.harness) return `harness:${ref.harness}`;
  if (ref.harnessId) return `harness:${ref.harnessId}`;
  if (ref.identity) return `identity:${ref.identity}`;
  if (ref.identityId) return `identity:${ref.identityId}`;
  return "";
}

export function decodeIdentityKey(key: string): IdentityChoiceRef | null {
  if (key.startsWith("harness:") && key.length > 8) return { harness: key.slice(8) };
  if (key.startsWith("identity:") && key.length > 9) return { identity: key.slice(9) };
  if (key.trim()) return { identity: key.trim() };
  return null;
}

export interface EchoHandoffToRelayResponse {
  workspaceId: string;
  threadId: string;
  messageCount: number;
  truncated: boolean;
}

export interface EchoEnrichedWorkspace {
  id: string;
  name: string;
  rootPath: string;
  repos?: Array<{ id: string; name?: string; path?: string }>;
  members?: Array<{ id: string; name: string }>;
}

/** Maps a member seat id to a readable member name using catalog workspace members (falls back to undefined). */
export function resolveWorkspaceMemberName(
  catalog: EchoCatalogResponse,
  workspaceId: string | undefined,
  memberId: string | undefined,
): string | undefined {
  const mid = memberId?.trim();
  if (!mid) return undefined;
  const workspaces = catalog.workspaces as unknown as EchoEnrichedWorkspace[];
  const ws = workspaceId ? workspaces.find((w) => w.id === workspaceId) : undefined;
  const pool = ws?.members ?? workspaces.flatMap((w) => w.members ?? []);
  const found = pool.find((m) => m.id === mid)?.name?.trim();
  return found || undefined;
}

/** Resolves a readable AI engine name from catalog harnesses, falling back to the shared readable target formatter. */
export function resolveHarnessDisplayName(
  catalog: EchoCatalogResponse,
  targetId: string | undefined,
  harnessId?: string,
  fallback = "",
): string | undefined {
  const tid = targetId?.trim();
  const hid = harnessId?.trim();
  if (!tid && !hid) return undefined;
  const harnesses = catalog.harnesses;
  const named = (hid ? harnesses.find((h) => h.id.trim() === hid)?.name?.trim() : undefined)
    ?? (tid ? harnesses.find((h) => h.targetId.trim() === tid)?.name?.trim() : undefined);
  if (named) return named;
  return formatTargetDisplayLabel(tid || hid, undefined, fallback);
}

export interface EchoIndexSyncResponse {
  synced: number;
  skipped: number;
  failed: number;
  warnings: EchoWarning[];
}

export interface EchoIndexClearResponse {
  cleared: number;
  remaining: number;
}

export interface NoticeMessage {
  tone: "info" | "ok" | "warn" | "error";
  title?: string;
  text: string;
}

export interface EchoTuiResumeState {
  supported: boolean;
  hint?: string;
}

export function resolveEchoTuiResumeState(
  targetId: string | undefined,
  adapterCapabilities?: Record<string, EchoAdapterCapabilities>,
): EchoTuiResumeState {
  if (!targetId) return { supported: true };
  const caps = adapterCapabilities?.[targetId];
  if (supportsTuiResume(caps)) return { supported: true };
  if (supportsTuiLaunch(caps)) {
    return {
      supported: false,
      hint: t("echoes.tui.resumeUnsupported", "当前引擎支持在终端新建会话，但暂不支持直接续接历史原生会话。"),
    };
  }
  return { supported: false, hint: tuiLaunchUnsupportedHint() };
}

export const SOURCE_LABELS: Record<SourceKind, string> = {
  workspace: "工作区",
  relay: "多身份接力",
  standalone: "独立会话",
  native: "原生 CLI",
};

export function sourceLabel(kind: SourceKind): string {
  if (kind === "workspace") return t("echoes.source.workspace", "工作区");
  if (kind === "relay") return t("echoes.source.relay", "多身份接力");
  if (kind === "standalone") return t("echoes.source.standalone", "独立会话");
  return t("echoes.source.native", "原生 CLI");
}

export const MATCH_FIELD_LABELS: Record<EchoSearchHit["matchField"], string> = {
  title: "标题",
  tag: "标签",
  note: "备注",
  content: "正文",
};

export function matchFieldLabel(field: EchoSearchHit["matchField"]): string {
  if (field === "title") return t("echoes.match.title", "标题");
  if (field === "tag") return t("echoes.match.tag", "标签");
  if (field === "note") return t("echoes.match.note", "备注");
  return t("echoes.match.content", "正文");
}

export function echoesErrorOverrides(): VortexErrorOverrides {
  const notFound = t(
    "echoes.err.recordNotFound",
    "这条会话的原始记录已经找不到了（可能已被移动或清理）。请先刷新「历史会话」列表，或到原 AI 应用里确认。",
  );
  const permDenied = t(
    "echoes.err.permissionDenied",
    "暂时读不到这条会话的正文，Hikoo 没有权限访问该引擎的历史记录目录。请检查目录权限后重试。",
  );
  return {
    RECORD_NOT_FOUND: notFound,
    PERMISSION_DENIED: permDenied,
    EACCES: permDenied,
    EPERM: permDenied,
  };
}

export function errorText(err: unknown): string {
  const obj = err && typeof err === "object" ? (err as { code?: unknown; message?: unknown; details?: Record<string, unknown> }) : undefined;
  const detailCode = typeof obj?.details?.code === "string" ? obj.details.code : undefined;
  const rawMsg = typeof err === "string" ? err : typeof obj?.message === "string" ? obj.message : "";
  if (detailCode === "RECORD_NOT_FOUND" || /has no readable log/i.test(rawMsg)) {
    return t(
      "echoes.err.recordNotFound",
      "这条会话的原始记录已经找不到了（可能已被移动或清理）。请先刷新「历史会话」列表，或到原 AI 应用里确认。",
    );
  }
  if (detailCode === "PERMISSION_DENIED" || /\b(EACCES|EPERM)\b|permission denied/i.test(rawMsg)) {
    return t(
      "echoes.err.permissionDenied",
      "暂时读不到这条会话的正文，Hikoo 没有权限访问该引擎的历史记录目录。请检查目录权限后重试。",
    );
  }
  return formatVortexError(err);
}

export function mergeHistoryPage(
  previous: EchoHistoryResponse | null,
  page: EchoHistoryResponse,
  beforeId?: string,
): EchoHistoryResponse {
  if (!previous || previous.echoKey !== page.echoKey) return page;
  if (beforeId) {
    const existing = new Set(previous.messages.map(({ id }) => id));
    return { ...page, messages: [...page.messages.filter(({ id }) => !existing.has(id)), ...previous.messages] };
  }

  const latest = new Set(page.messages.map(({ id }) => id));
  const overlap = previous.messages.findIndex(({ id }) => latest.has(id));
  if (overlap < 0) return page;
  return {
    ...page,
    messages: [...previous.messages.slice(0, overlap), ...page.messages],
    oldestId: previous.oldestId,
    truncated: previous.truncated,
  };
}

export interface SelectedSessionVersionState {
  key: string;
  sig: string;
}

export function buildSelectedSessionVersionSig(
  item: Pick<EchoSessionItem, "updatedAt" | "summary" | "snippet" | "active"> | null | undefined,
): string {
  if (!item) return "";
  return `${item.updatedAt ?? ""}\u0001${item.summary ?? ""}\u0001${item.snippet ?? ""}\u0001${item.active ? "1" : "0"}`;
}

export function shouldRefreshSelectedSessionHistory(
  prev: SelectedSessionVersionState | null,
  selectedItem: Pick<EchoSessionItem, "echoKey" | "updatedAt" | "summary" | "snippet" | "active"> | null | undefined,
): { next: SelectedSessionVersionState | null; shouldReload: boolean } {
  if (!selectedItem?.echoKey) return { next: null, shouldReload: false };
  const next: SelectedSessionVersionState = {
    key: selectedItem.echoKey,
    sig: buildSelectedSessionVersionSig(selectedItem),
  };
  const shouldReload = Boolean(prev && prev.key === next.key && prev.sig !== next.sig);
  return { next, shouldReload };
}

export function shortTime(iso?: string): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function buildOutcomeNotice(label: string, res: EchoTurnOutcome & { started?: boolean }): NoticeMessage {
  if (res.started) {
    const recordPart = res.recordId ? t("echoes.outcome.recordPart", "记录：{id}", { id: res.recordId }) : "";
    return {
      tone: "ok",
      title: t("echoes.outcome.dispatchedTitle", "{label}已派发（{targetId}）", { label, targetId: res.targetId }),
      text: t("echoes.outcome.dispatchedText", "后台执行中，完成后将自动同步新回复并刷新历史记录。{recordPart}", {
        recordPart,
      }),
    };
  }
  const parts: string[] = [];
  if (res.recordId) parts.push(t("echoes.outcome.recordPart", "记录：{id}", { id: res.recordId }).trim());
  if (res.replyText?.trim()) {
    parts.push(t("echoes.outcome.replyPart", "回复：{text}", { text: res.replyText.trim().slice(0, 180) }));
  }
  if (res.closed) {
    parts.push(t("echoes.outcome.closedOk", "临时会话已自动关闭。"));
  } else {
    parts.push(
      t(
        "echoes.outcome.closedWarn",
        "消息已处理完，回复已保存在「历史会话」中。临时会话未能自动关闭，无需重发，可在会话列表中确认状态。",
      ),
    );
  }
  return {
    tone: res.closed ? "ok" : "warn",
    title: t("echoes.outcome.doneTitle", "{label}（{targetId}）", { label, targetId: res.targetId }),
    text: parts.join(" · "),
  };
}

export function itemFromSearchHit(hit: EchoSearchHit): EchoSessionItem {
  const recordId =
    hit.recordId?.trim() || (hit.echoKey.startsWith("rec:") ? hit.echoKey.slice(4) : undefined);
  const parsedNativeId =
    hit.echoKey.startsWith("nat:") && hit.echoKey.indexOf(":", 4) > 4
      ? hit.echoKey.slice(hit.echoKey.indexOf(":", 4) + 1)
      : undefined;
  return {
    echoKey: hit.echoKey,
    sourceKind: hit.sourceKind,
    ...(hit.ownerHandoffRequired ? { ownerHandoffRequired: true } : {}),
    ...(recordId ? { recordId } : {}),
    ...(hit.predecessorRecordId ? { predecessorRecordId: hit.predecessorRecordId } : {}),
    ...(hit.workspaceId ? { workspaceId: hit.workspaceId } : {}),
    ...(hit.workspaceName ? { workspaceName: hit.workspaceName } : {}),
    ...(hit.memberId ? { memberId: hit.memberId } : {}),
    ...(hit.relayThreadId ? { relayThreadId: hit.relayThreadId } : {}),
    targetId: hit.targetId,
    ...(hit.harnessId ? { harnessId: hit.harnessId } : {}),
    nativeSessionId: hit.nativeSessionId ?? parsedNativeId ?? hit.echoKey,
    ...(hit.cwd ? { cwd: hit.cwd } : {}),
    ...(hit.title ? { title: hit.title } : {}),
    ...(hit.createdAt ? { createdAt: hit.createdAt } : {}),
    ...(hit.updatedAt ? { updatedAt: hit.updatedAt } : {}),
    active: false,
    nodeId: "local",
    ...(hit.note ? { note: hit.note } : {}),
    tags: hit.tags,
    indexed: true,
    snippet: hit.snippet,
  };
}

export function sourceKindsForCard(kind: SourceKind): SourceKind[] {
  return kind === "standalone" ? ["standalone", "relay"] : [kind];
}

export function formatIndexCorruptWarning(warning: EchoWarning): { title: string; text: string } {
  const title = t("echoes.sources.corruptTitle", "本地全文索引异常");
  const text =
    warning.code === "INDEX_CORRUPT"
      ? t(
          "echoes.sources.corruptBody",
          "全文索引缓存已损坏，已按空索引降级；点击「同步索引」可重建。",
        )
      : warning.message;
  return { title, text };
}
