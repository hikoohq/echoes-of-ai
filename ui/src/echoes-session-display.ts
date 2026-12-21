import type {
  HistorianSessionPickerItem,
  HistorianTierOption,
  IdentityOption,
} from "@hikoo-core/ai-weaver-ui/react";
import { resolveSessionSummaryTitle } from "../../src/session-display.js";
import {
  encodeIdentityKey,
  resolveHarnessDisplayName,
  sourceLabel,
  type EchoCatalogResponse,
  type EchoEnrichedIdentity,
  type EchoEnrichedWorkspace,
  type EchoHistorianConfigResponse,
  type EchoIndexSyncResponse,
  type EchoSessionItem,
  type EchoWarning,
} from "./echoes-types.js";
import { t } from "./i18n.js";

const SELF_EVENT_TTL_MS = 1500;
const LEGACY_NATIVE_LIST_WARNING_RE = /^Could not list native sessions for ([^.\s]+)\.?$/i;

export function markSelfToken(map: Map<string, number[]>, key: string): void {
  const now = Date.now();
  const list = (map.get(key) ?? []).filter((exp) => exp > now);
  list.push(now + SELF_EVENT_TTL_MS);
  map.set(key, list);
}

export function consumeSelfToken(map: Map<string, number[]>, key: string): boolean {
  const now = Date.now();
  const list = (map.get(key) ?? []).filter((exp) => exp > now);
  if (list.length === 0) {
    map.delete(key);
    return false;
  }
  list.shift();
  if (list.length === 0) map.delete(key);
  else map.set(key, list);
  return true;
}

export function repoDisplayName(repo: { id: string; name?: string; path?: string }): string {
  const named = repo.name?.trim();
  if (named) return named;
  const segment = repo.path?.replace(/[\\/]+$/, "").split(/[\\/]/).pop()?.trim();
  return segment || repo.id;
}

export function sessionScopeKey(targets: readonly EchoSessionItem[]): string {
  return [...new Set(targets.map((item) => `${item.workspaceId ?? ""}|${item.memberId ?? ""}|${item.echoKey}`))]
    .sort()
    .join("\u0000");
}

export function resolveEchoSessionTitle(
  item: Pick<EchoSessionItem, "title" | "snippet" | "note" | "nativeSessionId" | "echoKey" | "targetId" | "harnessId">,
  catalog?: EchoCatalogResponse,
): string {
  return resolveSessionSummaryTitle(item, catalog);
}

export function formatEchoWarningMessage(
  warning: EchoWarning,
  catalog: EchoCatalogResponse,
): string {
  const legacyMatch = LEGACY_NATIVE_LIST_WARNING_RE.exec(warning.message.trim());
  const targetId = warning.targetId?.trim() || legacyMatch?.[1]?.trim();
  if (warning.code === "NATIVE_SESSIONS_LIST_FAILED" || legacyMatch) {
    const engine = targetId
      ? (resolveHarnessDisplayName(catalog, targetId, undefined, targetId) ?? targetId)
      : "";
    return engine
      ? t("echoes.warnings.nativeListFailed", "无法读取 {engine} 的原生会话。", { engine })
      : t("echoes.warnings.nativeListFailedGeneric", "部分原生会话暂时无法读取。");
  }
  return warning.message;
}

export function buildEchoWarningsSignature(warnings: readonly EchoWarning[]): string {
  return warnings.map((w) => `${w.code}:${w.targetId ?? ""}:${w.message}`).join("\u0001");
}

export function buildDistillSourcesPayload(targets: readonly EchoSessionItem[]) {
  return targets.map((item) => ({
    echoKey: item.echoKey,
    ...(item.workspaceId ? { workspaceId: item.workspaceId } : {}),
    ...(item.memberId ? { memberId: item.memberId } : {}),
    ...(item.recordId ? { recordId: item.recordId } : {}),
    ...(item.targetId ? { targetId: item.targetId } : {}),
    ...(item.nativeSessionId ? { nativeSessionId: item.nativeSessionId } : {}),
    ...(item.harnessId ? { harnessId: item.harnessId } : {}),
    ...(item.cwd ? { cwd: item.cwd } : {}),
    ...(item.title ? { title: item.title } : {}),
    ...(item.createdAt ? { createdAt: item.createdAt } : {}),
  }));
}

export function formatSyncScopeToast(
  res: EchoIndexSyncResponse,
  locale: string,
): { tone: "ok" | "warn" | "error"; text: string; durationMs?: number; sound?: "knock" } {
  const partialWarnings = (res.warnings ?? []).filter((w) => w.code === "INDEX_SYNC_PARTIAL");
  const otherWarnings = (res.warnings ?? []).filter((w) => w.code !== "INDEX_SYNC_PARTIAL");
  const failedCount = res.failed || partialWarnings.length;
  if (failedCount > 0) {
    const titles = partialWarnings
      .map((w) =>
        w.sessionTitle?.trim() ||
        w.message
          .replace(/^同步\s+/, "")
          .replace(/\s*失败.*$/, "")
          .replace(/^「|」暂时读不到正文$/g, "")
          .trim(),
      )
      .filter(Boolean);
    const sep = locale === "en" ? ", " : "、";
    const preview = titles.slice(0, 3).join(sep);
    const sample = preview
      ? failedCount > 3
        ? t("echoes.sync.partialSampleMore", "（如：{preview} 等 {failed} 条）", { preview, failed: failedCount })
        : t("echoes.sync.partialSample", "（如：{preview}）", { preview })
      : "";
    return {
      tone: "error",
      text: t(
        "echoes.sync.partial",
        "已更新 {synced} 条会话的搜索索引，另有 {failed} 条会话暂时读不到{sample}，暂无法被搜索到。请确认这些会话在原应用中仍存在且有读取权限后，再点同步。",
        { synced: res.synced, failed: failedCount, sample },
      ),
      durationMs: 8000,
    };
  }
  if (otherWarnings.length > 0) {
    return {
      tone: "warn",
      text: t("echoes.sync.warning", "已更新 {synced} 条会话的搜索索引（{message}）。", {
        synced: res.synced,
        message: otherWarnings[0].message,
      }),
    };
  }
  return {
    tone: "ok",
    text: res.skipped
      ? t("echoes.sync.doneSkipped", "已更新 {synced} 条会话的搜索索引，跳过 {skipped} 条。", {
          synced: res.synced,
          skipped: res.skipped,
        })
      : t("echoes.sync.done", "已更新 {synced} 条会话的搜索索引。", { synced: res.synced }),
    sound: "knock",
  };
}

export function buildPickerSessionItems(
  pool: readonly EchoSessionItem[],
  catalog?: EchoCatalogResponse,
): HistorianSessionPickerItem[] {
  return pool.map((item) => ({
    id: item.echoKey,
    title: resolveEchoSessionTitle(item, catalog),
    sourceKind: item.sourceKind,
    sourceLabel: sourceLabel(item.sourceKind),
    workspaceId: item.workspaceId,
    workspaceName: item.workspaceName,
    targetId: item.targetId,
    updatedAt: item.updatedAt ?? item.createdAt,
    subtitle: item.note || item.snippet || item.cwd,
  }));
}

export function buildDistillIdentityOptions(identities: readonly unknown[]): IdentityOption[] {
  const raw = [...(identities as readonly EchoEnrichedIdentity[])].sort(
    (a, b) => Number(Boolean(b.default)) - Number(Boolean(a.default)),
  );
  return raw.map((item) => {
    const ref = item.ref ?? (item.default ? { harness: item.harness } : { identity: item.id });
    return {
      id: encodeIdentityKey(ref),
      name: item.name,
      harness: item.harness,
      avatar: item.avatar,
      description: item.description?.trim() || (item.default ? "直接使用本机原生配置，无需新建身份" : undefined),
      model: item.model,
      userTags: item.userTags,
    };
  });
}

export function buildEmbeddedDistillTiers(
  sharedWorkspace: EchoEnrichedWorkspace | null,
  historianConfig: EchoHistorianConfigResponse | null,
): HistorianTierOption[] {
  const out: HistorianTierOption[] = [
    {
      tier: "global",
      label: t("echoes.historian.l1Label", "全局知识库 (L1)"),
      pathPrefix: "~/.hikoo/knowledge",
    },
  ];
  if (sharedWorkspace) {
    out.push({
      tier: "workspace",
      label: `${t("echoes.historian.l3Label", "工作区纪要 (L3)")} · ${sharedWorkspace.name}`,
      pathPrefix: ".hikoo/chronicle",
    });
    const effectiveCfg = historianConfig?.effective?.config ?? historianConfig?.global;
    const customRepoDocs = effectiveCfg?.repoDocsRelPath?.trim();
    for (const repo of sharedWorkspace.repos ?? []) {
      out.push({
        tier: "repo",
        repoId: repo.id,
        label: `${t("echoes.historian.l2Label", "仓库知识 (L2)")} · ${repoDisplayName(repo)}`,
        pathPrefix: customRepoDocs ? `${repo.id}/${customRepoDocs}` : `.hikoo/repo-knowledge/${repo.id}`,
      });
    }
  }
  return out;
}
