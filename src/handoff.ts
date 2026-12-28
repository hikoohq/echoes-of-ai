import { isAbsolute } from "node:path";
import {
  failedPrecondition,
  invalidArgument,
  notSupported,
  type HarnessMessage,
  type HarnessTurnResult,
  type PluginHostBridge,
  type SerializedVortexError,
} from "@hikoo-core/ai-law-contracts";
import type { z } from "@hikoo-core/ai-tide-core";
import { formatHarnessMessagesForHandoff } from "@hikoo-core/ai-tide-core/knowledge-jobs";
import { RELAY_ENTRIES, RELAY_PLUGIN, type EchoesArchive } from "./archive.js";
import { extractFirstSentenceSummary, isBareUuidString } from "./session-display.js";
import type { EchoContinueResponse, EchoHandoffToRelayResponse, EchoTurnCompletion, EchoTurnOutcome, HandoffPreviewResponse,
  handoffToRelayInputSchema } from "./types.js";

type OpenedSession = { id: string; recordId?: string; nativeSessionId: string | null; targetId: string };
type CloseResult = { closed: boolean; closeError?: string };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class EchoesHandoff {
  private readonly opening = new Set<Promise<OpenedSession>>();
  private readonly openHandles = new Map<string, Promise<CloseResult> | undefined>();
  private disposed = false;

  constructor(
    private readonly host: PluginHostBridge,
    private readonly archive: EchoesArchive,
    private readonly onChanged: (event: EchoTurnCompletion) => void,
    private readonly migrateNativeEntry: (fromKey: string, toKey: string) => Promise<void>,
  ) {}

  private async openHandle(method: "sessions.open" | "sessions.resume", params: Record<string, unknown>): Promise<OpenedSession> {
    if (this.disposed) throw failedPrecondition("回响已停止。");
    const pending = this.host.callCapability<OpenedSession>("harness.runtime", method, params).then(opened => {
      this.openHandles.set(opened.id, undefined);
      return opened;
    });
    this.opening.add(pending);
    try {
      const opened = await pending;
      if (this.disposed) throw failedPrecondition("回响已停止。");
      return opened;
    } finally { this.opening.delete(pending); }
  }

  private closeHandle(sessionId: string): Promise<CloseResult> {
    if (!this.openHandles.has(sessionId)) return Promise.resolve({ closed: true });
    const pending = this.openHandles.get(sessionId);
    if (pending) return pending;
    const closing = this.host.callCapability("harness.runtime", "harness.closeSession", { sessionId }).then(
      () => { this.openHandles.delete(sessionId); return { closed: true }; },
      error => {
        if ((error as Partial<SerializedVortexError> | undefined)?.code === "NOT_FOUND") this.openHandles.delete(sessionId);
        else this.openHandles.set(sessionId, undefined);
        return { closed: false, closeError: errorText(error) };
      },
    );
    this.openHandles.set(sessionId, closing);
    return closing;
  }

  private dispatchTurn(opened: OpenedSession, prompt: string): EchoTurnOutcome {
    if (this.disposed) throw failedPrecondition("回响已停止。");
    setImmediate(() => {
      if (!this.disposed) void this.finishTurn(opened, prompt);
    });
    return {
      sessionId: opened.id, recordId: opened.recordId, nativeSessionId: opened.nativeSessionId, targetId: opened.targetId,
      started: true, accepted: true, complete: false, closed: false,
    };
  }

  private async finishTurn({ id: sessionId, recordId }: OpenedSession, text: string): Promise<void> {
    let sendError: string | undefined;
    let deliveryUncertain = false;
    try {
      const turn = await this.host.callCapability<HarnessTurnResult>("harness.runtime", "harness.send", { sessionId, text });
      sendError = turn.error || (turn.accepted === false ? "目标会话未接受指令。" : undefined);
      if (!sendError && turn.complete === false) {
        deliveryUncertain = true;
        sendError = "这次续接没有收到确认，暂时无法判断是否已送达。请先打开原会话查看，确认没收到再重试。";
      }
    } catch (cause) {
      const details = (cause as Partial<SerializedVortexError> | undefined)?.details as Record<string, unknown> | undefined;
      const detailCode = typeof details?.code === "string" ? details.code : undefined;
      if (
        details?.deliveryUncertain === true ||
        detailCode === "DELIVERY_UNVERIFIED" ||
        detailCode === "REPLY_UNVERIFIED" ||
        detailCode === "STREAM_INTERRUPTED"
      ) {
        deliveryUncertain = true;
        sendError = "这次续接没有收到确认，暂时无法判断是否已送达。请先打开原会话查看，确认没收到再重试。";
      } else {
        sendError = errorText(cause);
      }
    } finally {
      const { closeError } = await this.closeHandle(sessionId);
      const closeWarning = !sendError && closeError
        ? "消息已处理完，回复已保存在「历史会话」中。临时会话未能自动关闭，无需重发，可在会话列表中确认状态。"
        : undefined;
      if (!this.disposed) {
        this.onChanged({
          sessionChanged: true,
          recordId,
          sessionId,
          completed: true,
          ...(sendError ? { sendError, error: sendError } : {}),
          ...(deliveryUncertain ? { deliveryUncertain: true } : {}),
          ...(closeWarning ? { closeWarning } : {}),
        });
      }
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await Promise.allSettled(this.opening);
    await Promise.all([...this.openHandles.keys()].map((sessionId) => this.closeHandle(sessionId)));
  }

  private async resolveCompatibleNativeRef(
    record: { targetId: string; harnessId?: string },
    params: { identity?: string; harness?: string },
  ): Promise<{ identity: string } | { harness: string }> {
    const cat = await this.archive.catalog();
    const harnessById = new Map(cat.harnesses.map((h) => [h.id, h]));

    if (params.identity) {
      const identity = cat.identities.find((i) => i.id === params.identity);
      const linked = identity ? harnessById.get(identity.harness) : undefined;
      if (!identity || !linked) {
        throw failedPrecondition(`未找到目标身份「${params.identity}」或其关联的 AI 引擎，请先登记或改用「跨身份交接」。`, {
          code: "TARGET_NOT_FOUND",
        });
      }
      if (linked.targetId !== record.targetId) {
        throw failedPrecondition(
          `身份「${identity.name}」使用 ${linked.targetId}，与原生会话来源 ${record.targetId} 不兼容；跨引擎请改用「跨身份交接」。`,
          { code: "TARGET_MISMATCH" },
        );
      }
      return { identity: identity.id };
    }

    if (params.harness) {
      const harness = harnessById.get(params.harness);
      if (!harness) {
        throw failedPrecondition(`未找到已登记的 AI 引擎「${params.harness}」，请先登记或改用「跨身份交接」。`, {
          code: "TARGET_NOT_FOUND",
        });
      }
      if (harness.targetId !== record.targetId) {
        throw failedPrecondition(
          `AI 引擎「${harness.name}」（${harness.targetId}）与原生会话来源 ${record.targetId} 不兼容；跨引擎请改用「跨身份交接」。`,
          { code: "TARGET_MISMATCH" },
        );
      }
      return { harness: harness.id };
    }

    if (record.harnessId) {
      const preferred = harnessById.get(record.harnessId);
      if (preferred && preferred.targetId === record.targetId) return { harness: preferred.id };
    }
    const matched = cat.harnesses.find((h) => h.targetId === record.targetId);
    if (!matched) {
      throw failedPrecondition(`未找到匹配 ${record.targetId} 的已登记 AI 引擎，请先登记或改用「跨身份交接」。`, {
        code: "TARGET_NOT_FOUND",
      });
    }
    return { harness: matched.id };
  }

  async continueSession(params: {
    echoKey: string;
    identity?: string;
    harness?: string;
    cwd?: string;
    prompt?: string;
  }): Promise<EchoContinueResponse> {
    const record = await this.archive.resolveRecord(params.echoKey);
    if (record.sourceKind === "workspace") {
      throw failedPrecondition(
        "项目组成员会话不支持在回响中直接续接，请使用「跨身份交接」开新会话，或在如AI所书中继续。",
        { code: "MEMBER_SESSION_HANDOFF_REQUIRED", workspaceId: record.workspaceId, memberId: record.memberId },
      );
    }

    let opened: OpenedSession;
    let mode: "resumed" | "attached";
    if ((record.sourceKind === "standalone" || record.sourceKind === "relay") && record.recordId) {
      try {
        opened = await this.openHandle("sessions.resume", { recordId: record.recordId });
      } catch (error) {
        const code = (error as Partial<SerializedVortexError> | undefined)?.code;
        if (code !== "FORBIDDEN" && code !== "NOT_FOUND") throw error;
        throw failedPrecondition(
          "该独立会话可能归属其他插件或 Hikoo 后台服务（如秘书会话），或原记录已失效；请改用「跨身份交接」开新会话，或在原工具中继续。",
          { code: "SESSION_OWNER_HANDOFF_REQUIRED", recordId: record.recordId },
        );
      }
      mode = "resumed";
    } else {
      const cwd = params.cwd ?? record.cwd;
      if (!cwd || !isAbsolute(cwd)) {
        throw invalidArgument("延续外部原生会话需要提供绝对路径工作目录（cwd）。");
      }
      const ref = await this.resolveCompatibleNativeRef(record, params);
      opened = await this.openHandle("sessions.open", {
        ...ref,
        cwd,
        nativeSessionId: record.nativeSessionId,
      });
      mode = "attached";
    }

    try {
      if (mode === "attached" && opened.recordId) {
        await this.migrateNativeEntry(record.echoKey, `rec:${opened.recordId}`);
      }
      if (params.prompt) return { ...this.dispatchTurn(opened, params.prompt), mode };
    } catch (error) {
      await this.closeHandle(opened.id);
      throw error;
    }
    const cleanup = await this.closeHandle(opened.id);

    return {
      sessionId: opened.id,
      recordId: opened.recordId,
      nativeSessionId: opened.nativeSessionId,
      targetId: opened.targetId,
      mode,
      accepted: true,
      complete: true,
      closed: cleanup.closed,
      ...(cleanup.closeError ? { closeError: cleanup.closeError } : {}),
    };
  }

  async previewHandoff(params: {
    echoKey: string;
    maxTurns?: number;
    includeTools?: boolean;
    note?: string;
  }): Promise<HandoffPreviewResponse & { sourceSummary?: string }> {
    return (await this.prepareHandoff(params)).preview;
  }

  private async prepareHandoff(params: { echoKey: string; maxTurns?: number; includeTools?: boolean; note?: string }) {
    const record = await this.archive.resolveRecord(params.echoKey);
    const maxTurns = params.maxTurns ?? 12;
    const limit = Math.min(100, maxTurns * 2);
    const pages: HarnessMessage[][] = [];
    const seen = new Set<string>();
    const cursors = new Set<string>();
    let beforeId: string | undefined;
    let turns = 0;
    let earlier = false;
    for (let i = 0; i < 8; i++) {
      const page = await this.archive.history({ echoKey: record.echoKey, limit: i === 0 ? limit : Math.max(40, limit), beforeId });
      const messages = page.messages.filter(({ id }) => !seen.has(id));
      for (const { id } of messages) seen.add(id);
      let start = 0;
      for (let j = messages.length - 1; j >= 0; j--) {
        if (messages[j].role === "user" && ++turns === maxTurns) {
          start = j;
          break;
        }
      }
      pages.unshift(messages.slice(start));
      earlier = page.truncated || start > 0;
      if (turns === maxTurns || !page.truncated || !page.oldestId || cursors.has(page.oldestId)) break;
      beforeId = page.oldestId;
      cursors.add(beforeId);
    }
    const messages = pages.flat();
    const recent = turns ? messages : messages.slice(-maxTurns * 2);
    const { body, truncated, includedCount, entries } = formatHarnessMessagesForHandoff(recent, {
      includeTools: Boolean(params.includeTools), includeEntries: true,
    });
    const isTruncated = truncated || earlier || messages.length > recent.length;
    const firstUserMsg = recent
      .filter((m: HarnessMessage) => m.role === "user")
      .map((m: HarnessMessage) =>
        m.parts
          .filter((p): p is { type: "text"; text: string } => p.type === "text" && typeof p.text === "string")
          .map((p) => p.text)
          .join("\n")
          .trim(),
      )
      .find(Boolean);
    const rawRecordTitle = record.title?.trim() ?? "";
    const sourceSummary =
      (rawRecordTitle && !isBareUuidString(rawRecordTitle) ? rawRecordTitle.slice(0, 120) : "") ||
      extractFirstSentenceSummary(firstUserMsg) ||
      undefined;
    const sourceHeader = [
      "以下是来自已有会话的历史上下文摘录，供继续推进任务参考：",
      `- 来源：${sourceSummary ?? record.title ?? record.nativeSessionId}（${record.targetId}）`,
      ...(record.cwd ? [`- 原工作目录：${record.cwd}`] : []),
    ].join("\n");
    const supplement = params.note?.trim();
    const header = sourceHeader + (supplement ? "\n- 交接说明：" + supplement : "");
    const prompt = [
      header,
      body || "（原会话暂无可摘录正文）",
      isTruncated ? "（更早或超长内容已按上限截断）" : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const preview = {
      echoKey: record.echoKey,
      prompt,
      messageCount: includedCount,
      truncated: isTruncated,
      ...(record.cwd ? { suggestedCwd: record.cwd } : {}),
      ...(sourceSummary ? { sourceSummary } : {}),
    };
    return { preview, sourceHeader, supplement, entries };
  }

  async handoffToRelay({ workspaceId, title, identity, harness, ...input }: z.infer<typeof handoffToRelayInputSchema>): Promise<EchoHandoffToRelayResponse> {
    const method = this.archive.relayImportMethod();
    if (!method) throw notSupported("未安装支持多身份接力工作台的插件。", { code: "RELAY_NOT_AVAILABLE" });
    const { preview, sourceHeader, supplement, entries } = await this.prepareHandoff(input);
    const { echoKey, prompt, messageCount, truncated, sourceSummary } = preview;
    const identityRef = identity ? { identity } : harness ? { harness } : undefined;
    const result = await this.host.callCapability<EchoHandoffToRelayResponse>("groups", method, {
      workspaceId, title: title?.trim() || undefined, ...(sourceSummary ? { sourceSummary } : {}),
      identityRef, sourceEchoKey: echoKey,
      ...(method === RELAY_ENTRIES ? { sourceHeader, ...(supplement && { supplement }), entries, truncated } : { seedText: prompt }),
    }, { pluginId: RELAY_PLUGIN });
    return { workspaceId, threadId: result.threadId, messageCount: result.messageCount ?? messageCount, truncated: result.truncated ?? truncated };
  }

  async executeHandoff(params: {
    identity?: string;
    harness?: string;
    cwd: string;
    prompt: string;
    title?: string;
  }): Promise<EchoTurnOutcome> {
    if (!isAbsolute(params.cwd)) {
      throw invalidArgument("工作目录（cwd）必须是绝对路径。");
    }
    const ref = params.identity ? { identity: params.identity } : { harness: params.harness! };
    const opened = await this.openHandle("sessions.open", {
      ...ref,
      cwd: params.cwd,
      ...(params.title?.trim() ? { extra: { title: params.title.trim() } } : {}),
    });

    return this.dispatchTurn(opened, params.prompt);
  }
}
