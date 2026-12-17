import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Button,
  DirectoryPickerField,
  Field,
  LightDialog,
  Notice,
  PaperSelect,
  WorkspaceSelect,
  focusFormField,
  formatTargetDisplayLabel,
  isEmbeddedHash,
  readRecentWorkspaceIds,
  recordRecentWorkspace,
  usePaperToast,
  type PaperSelectOption,
  type WorkspaceOption,
} from "@hikoo-core/ai-weaver-ui/react";
import { t } from "../i18n.js";
import {
  errorText,
  resolveHarnessDisplayName,
  type EchoCatalogResponse,
  type EchoContinueResponse,
  type EchoHandoffToRelayResponse,
  type EchoSessionItem,
  type EchoTurnOutcome,
  type HandoffPreviewResponse,
} from "../echoes-types.js";

export type HandoffModalMode = "handoff" | "continue-native" | "continue-standalone" | "relay";

export interface HandoffDrawerProps {
  open: boolean;
  mode: HandoffModalMode;
  item: EchoSessionItem | null;
  catalog: EchoCatalogResponse;
  catalogLoading?: boolean;
  onClose: () => void;
  onExited?: () => void;
  onSwitchMode: (mode: HandoffModalMode, expectedEchoKey?: string) => void;
  onPreview: (params: { echoKey: string; maxTurns: number; includeTools: boolean; note?: string }) => Promise<HandoffPreviewResponse>;
  onExecuteHandoff: (params: {
    identity?: string;
    harness?: string;
    cwd: string;
    prompt: string;
    title?: string;
  }) => Promise<EchoTurnOutcome>;
  onContinueSession: (params: {
    echoKey: string;
    identity?: string;
    harness?: string;
    cwd?: string;
    prompt?: string;
  }) => Promise<EchoContinueResponse>;
  onToRelay?: (params: {
    echoKey: string;
    workspaceId: string;
    identity?: string;
    harness?: string;
    title?: string;
    maxTurns: number;
    includeTools: boolean;
    note?: string;
  }) => Promise<EchoHandoffToRelayResponse>;
}

function buildTargetOptions(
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
      label: dup ? `身份 · ${identity.name} (${identity.id})` : `身份 · ${identity.name}`,
    });
  }
  for (const harness of catalog.harnesses) {
    if (compatibleTargetId && harness.targetId !== compatibleTargetId) continue;
    const dup = (harnessNames.get(harness.name) ?? 0) > 1;
    out.push({
      value: `harness:${harness.id}`,
      label: dup ? `AI 引擎 · ${harness.name} (${harness.id})` : `AI 引擎 · ${harness.name}`,
    });
  }
  return out;
}

function formatIncompleteFeedback(res: EchoTurnOutcome): { title: string; text: string } {
  const parts: string[] = [res.error || "首轮执行未完成。"];
  if (res.recordId) parts.push(`已分配记录：${res.recordId}（草稿已保留，可直接重试或手动排查）。`);
  if (!res.closed) {
    parts.push("临时会话未能自动关闭，无需重发，可在会话列表中确认状态。");
  }
  return { title: "首轮未完成", text: parts.join(" ") };
}

export function HandoffDrawer({
  open,
  mode,
  item,
  catalog,
  catalogLoading = false,
  onClose,
  onExited,
  onSwitchMode,
  onPreview,
  onExecuteHandoff,
  onContinueSession,
  onToRelay,
}: HandoffDrawerProps) {
  const toast = usePaperToast();
  const fieldPrefix = useId();
  const [targetChoice, setTargetChoice] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [cwd, setCwd] = useState("");
  const [maxTurns, setMaxTurns] = useState("12");
  const [includeTools, setIncludeTools] = useState(false);
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const lastInitKeyRef = useRef("");
  const previewSeqRef = useRef(0);
  const switchToastIdRef = useRef<string | null>(null);
  const editRevRef = useRef(0);
  const contextRef = useRef({ open, echoKey: item?.echoKey ?? "", mode, editRev: 0 });
  contextRef.current = { open, echoKey: item?.echoKey ?? "", mode, editRev: editRevRef.current };

  const dismissSwitchToast = () => {
    if (switchToastIdRef.current) {
      toast.dismiss(switchToastIdRef.current);
      switchToastIdRef.current = null;
    }
  };
  const markEdited = () => {
    editRevRef.current += 1;
    contextRef.current.editRev = editRevRef.current;
    dismissSwitchToast();
  };

  useEffect(() => {
    dismissSwitchToast();
    return () => {
      dismissSwitchToast();
    };
  }, [open, item?.echoKey, mode]);

  const compatibleTargetId = mode === "continue-native" ? item?.targetId : undefined;
  const targetOptions = useMemo(
    () => buildTargetOptions(catalog, compatibleTargetId),
    [catalog, compatibleTargetId],
  );
  const allWorkspaceOptions = useMemo<WorkspaceOption[]>(
    () =>
      catalog.workspaces.map((ws) => ({
        id: ws.id,
        name: ws.name,
        rootPath: ws.rootPath,
        description: ws.description,
        userTags: ws.userTags,
        archived: ws.archived,
        hasGroup: ws.hasGroup,
        groupName: ws.groupName,
        groupLifecycle: ws.groupLifecycle,
      })),
    [catalog.workspaces],
  );
  const workspaceOptions = useMemo<WorkspaceOption[]>(
    () => allWorkspaceOptions.filter((ws) => !ws.hasGroup),
    [allWorkspaceOptions],
  );

  const initKey = open && item ? `${item.echoKey}:${mode}` : "";
  useEffect(() => {
    if (!initKey || !item) {
      lastInitKeyRef.current = "";
      previewSeqRef.current += 1;
      setPreviewBusy(false);
      return;
    }
    if (lastInitKeyRef.current === initKey) return;
    lastInitKeyRef.current = initKey;
    previewSeqRef.current += 1;
    setPreviewBusy(false);

    setCwd(item.cwd ?? "");
    setNote("");
    setTitle(item.title ? (mode === "relay" ? item.title : `交接：${item.title}`).slice(0, 120) : "");
    setPrompt("");
    setSubmitAttempted(false);

    const latestCatalog = catalogRef.current;
    const standaloneWorkspaces = latestCatalog.workspaces.filter((ws) => !ws.hasGroup);
    const matchedWs = item.workspaceId
      ? standaloneWorkspaces.find((ws) => ws.id === item.workspaceId)?.id
      : undefined;
    const activeWorkspaces = standaloneWorkspaces.filter((ws) => !ws.archived);
    const recentMatch = readRecentWorkspaceIds().find((id) => activeWorkspaces.some((ws) => ws.id === id));
    setWorkspaceId(matchedWs ?? recentMatch ?? activeWorkspaces[0]?.id ?? standaloneWorkspaces[0]?.id ?? "");

    if (mode === "continue-standalone") {
      setTargetChoice("");
      return;
    }
    const opts = buildTargetOptions(latestCatalog, mode === "continue-native" ? item.targetId : undefined);
    const preferredHarness =
      mode === "continue-native" && item.harnessId
        ? latestCatalog.harnesses.find((h) => h.id === item.harnessId && h.targetId === item.targetId)
        : undefined;
    const matchingHarness =
      preferredHarness ?? latestCatalog.harnesses.find((h) => h.targetId === item.targetId);
    if (mode === "continue-native" && matchingHarness) {
      setTargetChoice(`harness:${matchingHarness.id}`);
    } else if (opts.length > 0) {
      setTargetChoice(opts[0].value);
    } else {
      setTargetChoice("");
    }
  }, [initKey, item, mode]);

  if (!item) return null;

  const engineLabel =
    resolveHarnessDisplayName(catalog, item.targetId, item.harnessId) ?? formatTargetDisplayLabel(item.targetId, undefined, item.targetId);
  const recordLabel = item.title?.trim() || "";

  const parseTarget = (): { identity?: string; harness?: string } => {
    if (targetChoice.startsWith("identity:")) return { identity: targetChoice.slice(9) };
    if (targetChoice.startsWith("harness:")) return { harness: targetChoice.slice(8) };
    return {};
  };

  const pushErrorToast = (payload: { title?: string; text: string }, allowSwitchHandoff = false) => {
    const canSwitch = allowSwitchHandoff && mode !== "handoff" && mode !== "relay";
    const capturedEchoKey = item.echoKey;
    const capturedMode = mode;
    const capturedEditRev = editRevRef.current;
    if (canSwitch) dismissSwitchToast();
    const id = toast.push({
      tone: "error",
      ...(payload.title ? { title: payload.title } : {}),
      text: payload.text,
      ...(canSwitch
        ? {
            action: {
              label: "改用跨身份交接",
              onClick: () => {
                const cur = contextRef.current;
                if (!cur.open || cur.echoKey !== capturedEchoKey || cur.mode !== capturedMode || cur.editRev !== capturedEditRev) {
                  return;
                }
                switchToastIdRef.current = null;
                onSwitchMode("handoff", capturedEchoKey);
              },
            },
            durationMs: 6000,
          }
        : {}),
    });
    if (canSwitch && id) switchToastIdRef.current = id;
  };

  const handlePreview = async () => {
    const seq = ++previewSeqRef.current;
    setPreviewBusy(true);
    try {
      const turns = Math.min(50, Math.max(1, Number(maxTurns) || 12));
      const res = await onPreview({ echoKey: item.echoKey, maxTurns: turns, includeTools, note: note.trim() || undefined });
      if (seq !== previewSeqRef.current) return;
      setPrompt(res.prompt);
      if (!cwd && res.suggestedCwd) setCwd(res.suggestedCwd);
      toast.push({
        tone: "info",
        text: `已生成预览（实际摘录 ${res.messageCount} 条消息${res.truncated ? "，更早或超长内容已按上限截断" : ""}），可按需修改后确认。`,
      });
    } catch (err) {
      if (seq !== previewSeqRef.current) return;
      pushErrorToast({ text: errorText(err) });
    } finally {
      if (seq === previewSeqRef.current) setPreviewBusy(false);
    }
  };

  const handleSubmit = async () => {
    setSubmitAttempted(true);
    if (mode === "relay") {
      if (!onToRelay) {
        pushErrorToast({ text: "当前未启用多身份接力工作台。" });
        return;
      }
      if (!workspaceId) {
        pushErrorToast({ text: "请先选择一个已登记的工作区（可前往「友AI之馆」新建工作区）。" });
        focusFormField(`${fieldPrefix}-workspace`);
        return;
      }
      setSubmitBusy(true);
      try {
        const ref = parseTarget();
        const turns = Math.min(50, Math.max(1, Number(maxTurns) || 12));
        await onToRelay({
          echoKey: item.echoKey,
          workspaceId,
          ...ref,
          title: title.trim() || undefined,
          maxTurns: turns,
          includeTools,
          note: note.trim() || undefined,
        });
        recordRecentWorkspace(workspaceId);
        onClose();
      } catch (err) {
        pushErrorToast({ text: errorText(err) });
      } finally {
        setSubmitBusy(false);
      }
      return;
    }

    if (mode === "continue-standalone") {
      if (!prompt.trim()) {
        pushErrorToast({ text: "请输入要发往原独立会话的续接消息。" });
        focusFormField(`${fieldPrefix}-prompt`);
        return;
      }
      setSubmitBusy(true);
      try {
        const res = await onContinueSession({ echoKey: item.echoKey, prompt: prompt.trim() });
        if (!res.complete && !res.started) {
          pushErrorToast(formatIncompleteFeedback(res), true);
          return;
        }
        onClose();
      } catch (err) {
        pushErrorToast({ title: "无法直接续接原独立会话", text: errorText(err) }, true);
      } finally {
        setSubmitBusy(false);
      }
      return;
    }

    const ref = parseTarget();
    if (!ref.identity && !ref.harness) {
      pushErrorToast(
        {
          text:
            mode === "continue-native"
              ? `未找到与 ${engineLabel} 兼容的 AI 引擎，跨引擎请改用「跨身份交接」。`
              : "请先选择目标身份或 AI 引擎。",
        },
        mode === "continue-native",
      );
      focusFormField(`${fieldPrefix}-target`);
      return;
    }
    if (!cwd.trim()) {
      pushErrorToast({ text: "请选择工作目录。" });
      focusFormField(`${fieldPrefix}-cwd`);
      return;
    }
    if (mode === "handoff" && !prompt.trim()) {
      pushErrorToast({ text: "请先生成或填写交接上下文提示词。" });
      focusFormField(`${fieldPrefix}-prompt`);
      return;
    }

    setSubmitBusy(true);
    try {
      const res =
        mode === "handoff"
          ? await onExecuteHandoff({
              ...ref,
              cwd: cwd.trim(),
              prompt,
              title: title.trim() || undefined,
            })
          : await onContinueSession({
              echoKey: item.echoKey,
              ...ref,
              cwd: cwd.trim(),
              prompt: prompt.trim() || undefined,
            });
      if (!res.complete && !res.started) {
        pushErrorToast(formatIncompleteFeedback(res));
        return;
      }
      onClose();
    } catch (err) {
      pushErrorToast({ text: errorText(err) }, mode === "continue-native");
    } finally {
      setSubmitBusy(false);
    }
  };

  const drawerTitle =
    mode === "relay"
      ? "转入多身份工作台续聊"
      : mode === "handoff"
        ? "跨身份交接开新会话"
        : mode === "continue-native"
          ? `延续外部原生会话（${engineLabel}）`
          : "延续独立会话";
  const drawerEyebrow =
    mode === "relay"
      ? "多身份接力工作台 · 预载历史上下文"
      : mode === "handoff"
        ? "跨身份交接 · 预览后启动"
        : mode === "continue-native"
          ? "接管同引擎原生会话"
          : "续接原独立记录";

  const defaultTitle = item.title ? (mode === "relay" ? item.title : `交接：${item.title}`).slice(0, 120) : "";
  const hasDraft = Boolean(
    note.trim() ||
      prompt.trim() ||
      title !== defaultTitle ||
      cwd !== (item.cwd ?? ""),
  );

  return (
    <LightDialog
      open={open}
      onClose={onClose}
      closeOnBackdrop={!hasDraft}
      onExited={onExited}
      size="md"
      busy={submitBusy}
      title={drawerTitle}
      eyebrow={drawerEyebrow}
      footer={
        <>
          <Button size="small" disabled={submitBusy} onClick={onClose}>
            {t("echoes.enqueue.cancel", "取消")}
          </Button>
          <Button size="small" variant="primary" busy={submitBusy} onClick={() => void handleSubmit()}>
            {mode === "relay"
              ? "转入工作台并续聊"
              : mode === "handoff"
                ? "确认交接并开新会话"
                : mode === "continue-standalone"
                  ? "发送续接消息"
                  : "确认延续"}
          </Button>
        </>
      }
    >
      <div className="echoes-drawer-form">
        {mode === "relay" ? (
          <>
            <Notice
              tone="info"
              text={
                isEmbeddedHash(window.location.hash)
                  ? "将自动摘录该会话近期上下文并写入所选工作区的多身份接力账本，随后直接跳转「如AI所书」续聊（随时切换不同 AI 身份或派发子 Agent）。"
                  : "将自动摘录该会话近期上下文并写入所选工作区的多身份接力账本；当前为独立窗口，创建后请切回主窗「如AI所书 → 多身份工作台」继续对话。"
              }
            />
            <Field
              label="目标工作区"
              htmlFor={`${fieldPrefix}-workspace`}
              required
              reserveMessageSlot
              hint="多身份接力线程及其账本将归属此工作区目录"
              error={submitAttempted && !workspaceId ? "请先选择一个已登记的工作区。" : undefined}
            >
              {workspaceOptions.length > 0 || catalogLoading ? (
                <WorkspaceSelect
                  id={`${fieldPrefix}-workspace`}
                  aria-label="目标工作区"
                  options={workspaceOptions}
                  allWorkspaces={allWorkspaceOptions}
                  value={workspaceId}
                  loading={catalogLoading}
                  loadingText="正在读取工作区…"
                  placeholder="请选择独立工作区"
                  emptyHint="暂无可用独立工作区（已绑定项目组的工作区不可用于多身份接力），请先新建独立工作区。"
                  onChange={(nextId) => {
                    markEdited();
                    setWorkspaceId(nextId);
                    if (nextId) recordRecentWorkspace(nextId);
                  }}
                />
              ) : (
                <Notice tone="warn" text="暂无可用独立工作区（已绑定项目组的工作区不可用于多身份接力），请先在「友AI之馆」或「多身份工作台」新建独立工作区。" />
              )}
            </Field>
            <Field label="初始身份 / AI 引擎（可选）" hint="进入接力工作台后每一轮均可随时切换">
              <PaperSelect
                label="初始身份 / AI 引擎"
                hideLabel
                allowEmpty
                options={targetOptions}
                values={targetChoice ? [targetChoice] : []}
                placeholder="默认进入后自选"
                onChange={(vals) => setTargetChoice(vals[0] ?? "")}
              />
            </Field>
            <div className="echoes-inline-fields">
              <Field label="摘录最近轮数（1～50）">
                <input
                  className="sp-input"
                  type="number"
                  min={1}
                  max={50}
                  value={maxTurns}
                  onChange={(e) => setMaxTurns(e.target.value)}
                />
              </Field>
              <Field label="接力线程标题（可选）">
                <input
                  className="sp-input"
                  value={title}
                  maxLength={120}
                  placeholder={item.title || "回响转入会话"}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </Field>
            </div>
            <label className="sp-check">
              <input type="checkbox" checked={includeTools} onChange={(e) => setIncludeTools(e.target.checked)} />
              <span>包含工具调用摘要</span>
            </label>
            <Field label="补充交接说明（可选）">
              <input
                className="sp-input"
                value={note}
                placeholder="例如：接着定位并修复剩余边界用例"
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </>
        ) : mode === "continue-standalone" ? (
          <>
            <Notice
              tone="info"
              text={`将按原独立记录${recordLabel ? `「${recordLabel}」` : ""}（引擎：${engineLabel}）发送续接消息；若原属主不符或安装已移除，可直接切换为跨身份交接。`}
            />
            <Field
              label="续接消息"
              htmlFor={`${fieldPrefix}-prompt`}
              required
              reserveMessageSlot
              hint="发送后将在后台续跑，稍后自动同步新回复"
              error={submitAttempted && !prompt.trim() ? "请输入要发往原独立会话的续接消息。" : undefined}
            >
              <textarea
                id={`${fieldPrefix}-prompt`}
                className="sp-input echoes-textarea"
                aria-invalid={submitAttempted && !prompt.trim() ? "true" : undefined}
                rows={5}
                value={prompt}
                placeholder="输入要继续推进的指令…"
                onChange={(e) => {
                  markEdited();
                  setPrompt(e.target.value);
                }}
              />
            </Field>
          </>
        ) : (
          <>
            <Field
              label={mode === "continue-native" ? `兼容目标身份 / AI 引擎（仅限 ${engineLabel}）` : "目标身份 / AI 引擎"}
              htmlFor={`${fieldPrefix}-target`}
              required
              reserveMessageSlot
              hint={mode === "continue-native" ? "原生续接仅支持同引擎目标；如需切到其他引擎，请改用跨身份交接。" : undefined}
              error={
                submitAttempted && !targetChoice
                  ? mode === "continue-native"
                    ? `未找到与 ${engineLabel} 兼容的 AI 引擎。`
                    : "请先选择目标身份或 AI 引擎。"
                  : undefined
              }
            >
              {targetOptions.length > 0 ? (
                <PaperSelect
                  id={`${fieldPrefix}-target`}
                  label="目标身份 / AI 引擎"
                  hideLabel
                  allowEmpty={false}
                  options={targetOptions}
                  values={targetChoice ? [targetChoice] : []}
                  placeholder="请选择本机原生引擎或自定义身份"
                  onChange={(vals) => {
                    markEdited();
                    setTargetChoice(vals[0] ?? "");
                  }}
                />
              ) : (
                <Notice
                  tone="warn"
                  text={
                    mode === "continue-native"
                      ? `暂无匹配 ${engineLabel} 的已登记 AI 引擎或身份，请先登记或切换为跨身份交接。`
                      : "暂无可用身份或 AI 引擎。"
                  }
                />
              )}
            </Field>

            <Field
              label="工作目录"
              htmlFor={`${fieldPrefix}-cwd`}
              required
              reserveMessageSlot
              hint="会话将在此工作目录启动"
              error={submitAttempted && !cwd.trim() ? "请选择工作目录。" : undefined}
            >
              <DirectoryPickerField
                id={`${fieldPrefix}-cwd`}
                value={cwd}
                onChange={(nextCwd) => {
                  markEdited();
                  setCwd(nextCwd);
                }}
                invalid={Boolean(submitAttempted && !cwd.trim())}
                title="选择会话工作目录"
              />
            </Field>

            {mode === "handoff" ? (
              <>
                <div className="echoes-inline-fields">
                  <Field label="摘录最近轮数（1～50）">
                    <input
                      className="sp-input"
                      type="number"
                      min={1}
                      max={50}
                      value={maxTurns}
                      onChange={(e) => setMaxTurns(e.target.value)}
                    />
                  </Field>
                  <Field label="新会话标题（可选）">
                    <input
                      className="sp-input"
                      value={title}
                      maxLength={120}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </Field>
                </div>
                <label className="sp-check">
                  <input type="checkbox" checked={includeTools} onChange={(e) => setIncludeTools(e.target.checked)} />
                  <span>包含工具调用摘要</span>
                </label>
                <Field label="补充交接说明（可选）">
                  <input
                    className="sp-input"
                    value={note}
                    placeholder="例如：重点接着修完单元测试"
                    onChange={(e) => setNote(e.target.value)}
                  />
                </Field>
                <div>
                  <Button size="small" busy={previewBusy} onClick={() => void handlePreview()}>
                    生成交接预览
                  </Button>
                </div>
                <Field
                  label="交接正文预览（可编辑）"
                  htmlFor={`${fieldPrefix}-prompt`}
                  required
                  reserveMessageSlot
                  error={submitAttempted && !prompt.trim() ? "请先生成或填写交接上下文提示词。" : undefined}
                >
                  <textarea
                    id={`${fieldPrefix}-prompt`}
                    className="sp-input echoes-textarea"
                    aria-invalid={submitAttempted && !prompt.trim() ? "true" : undefined}
                    rows={9}
                    value={prompt}
                    placeholder="点击上方「生成交接预览」，确认无误后再提交…"
                    onChange={(e) => {
                  markEdited();
                  setPrompt(e.target.value);
                }}
                  />
                </Field>
              </>
            ) : (
              <Field label="首条续接消息（可选）" hint="留空则只接管登记会话；填写后将在后台发送并稍后同步新回复">
                <textarea
                  className="sp-input echoes-textarea"
                  rows={4}
                  value={prompt}
                  placeholder="可选：直接发一条续接指令…"
                  onChange={(e) => {
                  markEdited();
                  setPrompt(e.target.value);
                }}
                />
              </Field>
            )}
          </>
        )}

      </div>
    </LightDialog>
  );
}
