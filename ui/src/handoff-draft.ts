import type { PaperSelectOption, WorkspaceOption } from "@hikoo-core/ai-weaver-ui/react";
import {
  extractFirstSentenceSummary,
  isBareUuidString,
  isHandoffPreviewStale,
} from "../../src/session-display.js";
import type { EchoCatalogResponse, EchoSessionItem, EchoTurnOutcome } from "./echoes-types.js";
import { t } from "./i18n.js";

export type HandoffModalMode = "handoff" | "continue-native" | "continue-standalone" | "relay";

/**
 * True when an archived record cannot be resumed directly from Echoes and should guide the user
 * to cross-identity handoff instead: workspace member records, multi-identity relay records
 * (including offline-cached ones without live owner hints), or any record flagged as owned by
 * another plugin/owner.
 */
export function requiresOwnerHandoff(
  item: Pick<EchoSessionItem, "sourceKind" | "ownerHandoffRequired">,
): boolean {
  return (
    item.sourceKind === "workspace" ||
    item.sourceKind === "relay" ||
    item.ownerHandoffRequired === true
  );
}

/**
 * Combines a generated handoff context excerpt with a user's already-entered instruction when
 * switching from Continue -> Handoff so the user's instruction is never cleared or dropped even
 * when historical transcript text contains the same words.
 */
export function mergeCarriedHandoffPrompt(
  previewPrompt: string,
  carriedInstruction: string,
): string {
  const carried = carriedInstruction.trim();
  if (!carried) return previewPrompt;
  const preview = previewPrompt.trimEnd();
  if (!preview.trim()) return carriedInstruction;
  const heading = t("echoes.handoff.carriedReplyHeading", "本轮答复：");
  return `${preview}\n\n${heading}\n${carriedInstruction.trimStart()}`;
}

export function shouldKeepCarriedHandoffInstruction(state: {
  carriedInstruction: string;
  currentPrompt: string;
  promptCustomized: boolean;
}): boolean {
  const carried = state.carriedInstruction.trim();
  if (!carried) return false;
  if (!state.promptCustomized) return true;
  const trimmedPrompt = state.currentPrompt.trim();
  if (trimmedPrompt === carried) return true;
  const heading = t("echoes.handoff.carriedReplyHeading", "本轮答复：");
  return (
    trimmedPrompt === `${heading}\n${carried}` ||
    trimmedPrompt.endsWith(`\n${heading}\n${carried}`)
  );
}

/**
 * Resolves the carried user reply to re-attach when regenerating a handoff preview.
 * Preserves edits made directly under the appended reply heading (e.g. changing "同意" to
 * "不同意") without resurrecting a withdrawn reply or matching substrings inside history.
 */
export function resolveCarriedHandoffInstruction(state: {
  carriedInstruction: string;
  currentPrompt: string;
  promptCustomized: boolean;
  lastPreviewPrompt?: string | null;
}): string {
  const carried = state.carriedInstruction.trim();
  if (!carried) return "";
  if (!state.promptCustomized) return state.carriedInstruction;
  const heading = t("echoes.handoff.carriedReplyHeading", "本轮答复：");
  const basePreview = state.lastPreviewPrompt?.trimEnd();
  if (basePreview) {
    const prefix = `${basePreview}\n\n${heading}\n`;
    if (state.currentPrompt.startsWith(prefix)) {
      const edited = state.currentPrompt.slice(prefix.length);
      return edited.trim() ? edited : "";
    }
  }
  return shouldKeepCarriedHandoffInstruction(state) ? state.carriedInstruction : "";
}

export function isHandoffDraftPreviewStale(state: {
  generatedParamsSig: string | null;
  currentParamsSig: string;
  promptCustomized: boolean;
  hasCarriedInstruction?: boolean;
}): boolean {
  if (state.promptCustomized) return false;
  if (!state.generatedParamsSig) return Boolean(state.hasCarriedInstruction);
  return isHandoffPreviewStale(state);
}

export function buildHandoffTargetOptions(
  catalog: EchoCatalogResponse,
  compatibleTargetId?: string,
): PaperSelectOption[] {
  const harnessById = new Map(catalog.harnesses.map((h) => [h.id, h]));
  const identityNames = new Map<string, number>();
  for (const identity of catalog.identities) {
    identityNames.set(identity.name, (identityNames.get(identity.name) ?? 0) + 1);
  }
  const harnessNames = new Map<string, number>();
  for (const harness of catalog.harnesses) {
    harnessNames.set(harness.name, (harnessNames.get(harness.name) ?? 0) + 1);
  }
  const out: PaperSelectOption[] = [];
  for (const identity of catalog.identities) {
    if ((identity as { default?: boolean }).default) continue;
    const linked = harnessById.get(identity.harness);
    if (compatibleTargetId && linked?.targetId !== compatibleTargetId) continue;
    const dup = (identityNames.get(identity.name) ?? 0) > 1;
    out.push({
      value: `identity:${identity.id}`,
      label: dup
        ? t("echoes.handoff.targetIdentityDup", "身份 · {name} ({id})", { name: identity.name, id: identity.id })
        : t("echoes.handoff.targetIdentity", "身份 · {name}", { name: identity.name }),
    });
  }
  for (const harness of catalog.harnesses) {
    if (compatibleTargetId && harness.targetId !== compatibleTargetId) continue;
    const dup = (harnessNames.get(harness.name) ?? 0) > 1;
    out.push({
      value: `harness:${harness.id}`,
      label: dup
        ? t("echoes.handoff.targetHarnessDup", "AI 引擎 · {name} ({id})", { name: harness.name, id: harness.id })
        : t("echoes.handoff.targetHarness", "AI 引擎 · {name}", { name: harness.name }),
    });
  }
  return out;
}

export function formatIncompleteFeedback(res: EchoTurnOutcome): { title: string; text: string } {
  const parts: string[] = [res.error || t("echoes.handoff.incompleteDefault", "首轮执行未完成。")];
  if (res.recordId) {
    parts.push(
      t("echoes.handoff.incompleteRecordId", "已分配记录：{id}（草稿已保留，可直接重试或手动排查）。", {
        id: res.recordId,
      }),
    );
  }
  if (!res.closed) {
    parts.push(
      t("echoes.handoff.incompleteNotClosed", "临时会话未能自动关闭，无需重发，可在会话列表中确认状态。"),
    );
  }
  return { title: t("echoes.handoff.incompleteTitle", "首轮未完成"), text: parts.join(" ") };
}

export function deriveHandoffSourceSummary(
  item: Pick<EchoSessionItem, "title" | "snippet" | "note" | "nativeSessionId" | "echoKey" | "targetId" | "harnessId">,
  _catalog?: EchoCatalogResponse,
): string {
  const raw = item.title?.trim() ?? "";
  if (raw && !isBareUuidString(raw)) return raw.slice(0, 120);
  const fromSnippet = extractFirstSentenceSummary(item.snippet);
  if (fromSnippet) return fromSnippet.slice(0, 120);
  const fromNote = extractFirstSentenceSummary(item.note);
  if (fromNote) return fromNote.slice(0, 120);
  return "";
}

export function deriveHandoffDefaultTitle(
  item: Pick<EchoSessionItem, "title" | "snippet" | "note" | "nativeSessionId" | "echoKey" | "targetId" | "harnessId">,
  mode: HandoffModalMode,
  catalog?: EchoCatalogResponse,
): string {
  const summary = deriveHandoffSourceSummary(item, catalog);
  if (!summary) return "";
  return (
    mode === "relay"
      ? summary
      : t("echoes.handoff.defaultTitlePrefix", "交接：{title}", { title: summary })
  ).slice(0, 120);
}

export function resolveInitialRelayWorkspaceId(
  workspaces: readonly WorkspaceOption[],
  itemWorkspaceId: string | undefined,
  recentIds: readonly string[],
): string {
  const active = workspaces.filter((ws) => !ws.hasGroup && !ws.archived);
  const matched = itemWorkspaceId ? active.find((ws) => ws.id === itemWorkspaceId)?.id : undefined;
  const recentMatch = recentIds.find((id) => active.some((ws) => ws.id === id));
  return matched ?? recentMatch ?? active[0]?.id ?? "";
}

export function resolveInitialTargetChoice(
  catalog: EchoCatalogResponse,
  mode: HandoffModalMode,
  item: Pick<EchoSessionItem, "targetId" | "harnessId">,
  options: readonly PaperSelectOption[],
): string {
  if (mode === "continue-standalone") return "";
  const preferredHarness =
    mode === "continue-native" && item.harnessId
      ? catalog.harnesses.find((h) => h.id === item.harnessId && h.targetId === item.targetId)
      : undefined;
  const matchingHarness = preferredHarness ?? catalog.harnesses.find((h) => h.targetId === item.targetId);
  if (mode === "continue-native" && matchingHarness) return `harness:${matchingHarness.id}`;
  return options[0]?.value ?? "";
}

export function parseTargetChoice(choice: string): { identity?: string; harness?: string } {
  if (choice.startsWith("identity:")) return { identity: choice.slice(9) };
  if (choice.startsWith("harness:")) return { harness: choice.slice(8) };
  return {};
}

export function getHandoffDrawerCopy(
  mode: HandoffModalMode,
  engineLabel: string,
): { title: string; eyebrow: string; submitLabel: string } {
  if (mode === "relay") {
    return {
      title: t("echoes.handoff.titleRelay", "转入多身份工作台续聊"),
      eyebrow: t("echoes.handoff.eyebrowRelay", "多身份接力工作台 · 预载历史上下文"),
      submitLabel: t("echoes.handoff.submitRelay", "转入工作台并续聊"),
    };
  }
  if (mode === "handoff") {
    return {
      title: t("echoes.handoff.titleHandoff", "跨身份交接开新会话"),
      eyebrow: t("echoes.handoff.eyebrowHandoff", "跨身份交接 · 预览后启动"),
      submitLabel: t("echoes.handoff.submitHandoff", "确认交接并开新会话"),
    };
  }
  if (mode === "continue-native") {
    return {
      title: t("echoes.handoff.titleContinueNative", "延续外部原生会话（{engine}）", { engine: engineLabel }),
      eyebrow: t("echoes.handoff.eyebrowContinueNative", "接管同引擎原生会话"),
      submitLabel: t("echoes.handoff.submitNative", "确认延续"),
    };
  }
  return {
    title: t("echoes.handoff.titleContinueStandalone", "延续独立会话"),
    eyebrow: t("echoes.handoff.eyebrowContinueStandalone", "续接原独立记录"),
    submitLabel: t("echoes.handoff.submitStandalone", "发送续接消息"),
  };
}

export function mergeHandoffWorkspaceOptions(
  catalogWorkspaces: EchoCatalogResponse["workspaces"],
  localWorkspaces: readonly WorkspaceOption[],
  unarchivedWorkspaceIds: readonly string[],
): WorkspaceOption[] {
  const unarchivedSet = new Set(unarchivedWorkspaceIds);
  const catalogIds = new Set(catalogWorkspaces.map((ws) => ws.id));
  const extras = localWorkspaces.filter((ws) => !catalogIds.has(ws.id));
  const base: WorkspaceOption[] = catalogWorkspaces.map((ws) => ({
    id: ws.id,
    name: ws.name,
    rootPath: ws.rootPath,
    description: ws.description,
    userTags: ws.userTags,
    archived: unarchivedSet.has(ws.id) ? false : ws.archived,
    hasGroup: ws.hasGroup,
    groupName: ws.groupName,
    groupLifecycle: ws.groupLifecycle,
  }));
  return extras.length > 0 ? [...extras, ...base] : base;
}

export function formatHandoffPreviewNotice(
  res: { messageCount: number; truncated?: boolean },
  auto: boolean,
): string {
  if (auto) {
    return res.truncated
      ? t(
          "echoes.handoff.autoPreviewTruncated",
          "已自动生成交接预览（摘录 {count} 条消息，更早或超长内容已按上限截断），可按需调整后确认。",
          { count: res.messageCount },
        )
      : t(
          "echoes.handoff.autoPreviewOk",
          "已自动生成交接预览（摘录 {count} 条消息），可按需调整后确认。",
          { count: res.messageCount },
        );
  }
  return res.truncated
    ? t(
        "echoes.handoff.previewTruncated",
        "已生成预览（实际摘录 {count} 条消息，更早或超长内容已按上限截断），可按需修改后确认。",
        { count: res.messageCount },
      )
    : t(
        "echoes.handoff.previewOk",
        "已生成预览（实际摘录 {count} 条消息），可按需修改后确认。",
        { count: res.messageCount },
      );
}

export interface HandoffValidationFailure {
  readonly fieldSuffix: "target" | "cwd" | "max-turns" | "prompt" | "preview-btn";
  readonly text: string;
  readonly allowSwitchHandoff?: boolean;
}

export function validateHandoffSessionSubmit(input: {
  mode: "handoff" | "continue-native";
  hasTarget: boolean;
  engineLabel: string;
  cwd: string;
  turnsValid: boolean;
  prompt: string;
  previewStale: boolean;
}): HandoffValidationFailure | null {
  if (!input.hasTarget) {
    return {
      fieldSuffix: "target",
      text:
        input.mode === "continue-native"
          ? t("echoes.handoff.nativeTargetMissing", "未找到与 {engine} 兼容的 AI 引擎，跨引擎请改用「跨身份交接」。", {
              engine: input.engineLabel,
            })
          : t("echoes.handoff.targetRequired", "请先选择目标身份或 AI 引擎。"),
      allowSwitchHandoff: input.mode === "continue-native",
    };
  }
  if (!input.cwd.trim()) {
    return { fieldSuffix: "cwd", text: t("echoes.handoff.cwdRequired", "请选择工作目录。") };
  }
  if (input.mode === "handoff" && !input.turnsValid) {
    return {
      fieldSuffix: "max-turns",
      text: t("echoes.handoff.turnsRangeError", "摘录最近轮数需为 1～50 之间的整数。"),
    };
  }
  if (input.mode === "handoff" && !input.prompt.trim()) {
    return {
      fieldSuffix: "prompt",
      text: t("echoes.handoff.promptRequired", "请先生成或填写交接上下文提示词。"),
    };
  }
  if (input.mode === "handoff" && input.previewStale) {
    return {
      fieldSuffix: "preview-btn",
      text: t("echoes.handoff.previewStaleError", "摘录参数已变更，请先点击「生成交接预览」更新正文后再提交。"),
    };
  }
  return null;
}
