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
  useUiLocale,
  type WorkspaceOption,
  type WorkspaceQuickCreateInput,
  type WorkspaceQuickCreateResult,
  type WorkspaceSelectHandle,
} from "@hikoo-core/ai-weaver-ui/react";
import type { WorkspaceInspectTargetsResult, WorkspaceTargetMode } from "@hikoo-core/ai-law-contracts";
import {
  HANDOFF_MAX_TURNS_DEFAULT,
  buildHandoffPreviewParamsSig,
  parseHandoffMaxTurns,
  reconcileHandoffPreviewResponse,
} from "../../../src/session-display.js";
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
import {
  buildHandoffTargetOptions,
  deriveHandoffDefaultTitle,
  deriveHandoffSourceSummary,
  formatHandoffPreviewNotice,
  formatIncompleteFeedback,
  getHandoffDrawerCopy,
  isHandoffDraftPreviewStale,
  mergeCarriedHandoffPrompt,
  mergeHandoffWorkspaceOptions,
  parseTargetChoice,
  resolveCarriedHandoffInstruction,
  resolveInitialRelayWorkspaceId,
  resolveInitialTargetChoice,
  validateHandoffSessionSubmit,
  type HandoffModalMode,
} from "../handoff-draft.js";

export type { HandoffModalMode };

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
  onCreateWorkspace?: (input: WorkspaceQuickCreateInput) => Promise<WorkspaceQuickCreateResult>;
  onInspectTargets?: (input: {
    paths: string[];
    mode: WorkspaceTargetMode;
    storageParentDir?: string;
  }) => Promise<WorkspaceInspectTargetsResult>;
  onUnarchiveWorkspace?: (workspaceId: string) => Promise<void>;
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
  onCreateWorkspace,
  onInspectTargets,
  onUnarchiveWorkspace,
}: HandoffDrawerProps) {
  const locale = useUiLocale();
  const fieldPrefix = useId();
  const [targetChoice, setTargetChoice] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [cwd, setCwd] = useState("");
  const [maxTurns, setMaxTurns] = useState(String(HANDOFF_MAX_TURNS_DEFAULT));
  const [includeTools, setIncludeTools] = useState(false);
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [localWorkspaces, setLocalWorkspaces] = useState<WorkspaceOption[]>([]);
  const [unarchivedWorkspaceIds, setUnarchivedWorkspaceIds] = useState<string[]>([]);
  const workspaceSelectRef = useRef<WorkspaceSelectHandle | null>(null);
  const [inlineFeedback, setInlineFeedback] = useState<{
    tone: "info" | "error";
    title?: string;
    text: string;
    allowSwitchHandoff?: boolean;
  } | null>(null);

  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;
  const lastInitKeyRef = useRef("");
  const prevContextRef = useRef<{ echoKey: string; mode: HandoffModalMode } | null>(null);
  const currentPromptRef = useRef("");
  const carriedInstructionRef = useRef("");
  const lastPreviewPromptRef = useRef<string | null>(null);
  const previewSeqRef = useRef(0);
  const promptEditRevRef = useRef(0);
  const cwdEditRevRef = useRef(0);
  const currentCwdRef = useRef("");
  const currentParamsSigRef = useRef(
    buildHandoffPreviewParamsSig({
      maxTurns: String(HANDOFF_MAX_TURNS_DEFAULT),
      includeTools: false,
      note: "",
    }),
  );
  const generatedPreviewSigRef = useRef<string | null>(null);
  const promptCustomizedRef = useRef(false);

  const currentParamsSig = buildHandoffPreviewParamsSig({ maxTurns, includeTools, note });
  currentCwdRef.current = cwd;
  currentPromptRef.current = prompt;
  currentParamsSigRef.current = currentParamsSig;

  const markPromptEdited = () => {
    promptEditRevRef.current += 1;
    promptCustomizedRef.current = true;
    setInlineFeedback(null);
  };

  const markCwdEdited = (nextCwd: string) => {
    cwdEditRevRef.current += 1;
    currentCwdRef.current = nextCwd;
    setInlineFeedback(null);
  };

  const markParamsEdited = (next: { maxTurns: string; includeTools: boolean; note: string }) => {
    currentParamsSigRef.current = buildHandoffPreviewParamsSig(next);
    setInlineFeedback(null);
  };

  useEffect(() => {
    setInlineFeedback(null);
  }, [open, item?.echoKey, mode]);

  const compatibleTargetId = mode === "continue-native" ? item?.targetId : undefined;
  const targetOptions = useMemo(
    () => buildHandoffTargetOptions(catalog, compatibleTargetId),
    [catalog, compatibleTargetId, locale],
  );
  const allWorkspaceOptions = useMemo<WorkspaceOption[]>(
    () => mergeHandoffWorkspaceOptions(catalog.workspaces, localWorkspaces, unarchivedWorkspaceIds),
    [catalog.workspaces, localWorkspaces, unarchivedWorkspaceIds],
  );
  const workspaceOptions = useMemo<WorkspaceOption[]>(
    () => allWorkspaceOptions.filter((ws) => !ws.hasGroup),
    [allWorkspaceOptions],
  );

  const initKey = open && item ? `${item.echoKey}:${mode}` : "";
  useEffect(() => {
    if (!initKey || !item) {
      lastInitKeyRef.current = "";
      prevContextRef.current = null;
      carriedInstructionRef.current = "";
      lastPreviewPromptRef.current = null;
      previewSeqRef.current += 1;
      setPreviewBusy(false);
      return;
    }
    if (lastInitKeyRef.current === initKey) return;
    lastInitKeyRef.current = initKey;
    const prevCtx = prevContextRef.current;
    const switchedFromContinueToHandoff = Boolean(
      prevCtx &&
        prevCtx.echoKey === item.echoKey &&
        (prevCtx.mode === "continue-standalone" || prevCtx.mode === "continue-native") &&
        mode === "handoff",
    );
    const carriedInstruction = switchedFromContinueToHandoff ? currentPromptRef.current : "";
    const hasCarriedInstruction = Boolean(carriedInstruction.trim());
    const carriedCwd =
      switchedFromContinueToHandoff && prevCtx?.mode === "continue-native" && currentCwdRef.current.trim()
        ? currentCwdRef.current
        : "";
    prevContextRef.current = { echoKey: item.echoKey, mode };
    carriedInstructionRef.current = hasCarriedInstruction ? carriedInstruction : "";
    lastPreviewPromptRef.current = null;

    previewSeqRef.current += 1;
    promptEditRevRef.current = 0;
    cwdEditRevRef.current = 0;
    generatedPreviewSigRef.current = null;
    promptCustomizedRef.current = false;
    setPreviewBusy(false);

    const initialCwd = carriedCwd || (item.cwd ?? "");
    const initialMaxTurns = String(HANDOFF_MAX_TURNS_DEFAULT);
    const initialParamsSig = buildHandoffPreviewParamsSig({
      maxTurns: initialMaxTurns,
      includeTools: false,
      note: "",
    });
    currentCwdRef.current = initialCwd;
    currentParamsSigRef.current = initialParamsSig;

    setCwd(initialCwd);
    setMaxTurns(initialMaxTurns);
    setIncludeTools(false);
    setNote("");
    const latestCatalog = catalogRef.current;
    setTitle(deriveHandoffDefaultTitle(item, mode, latestCatalog));
    const initialPrompt = hasCarriedInstruction ? carriedInstruction : "";
    currentPromptRef.current = initialPrompt;
    setPrompt(initialPrompt);
    setSubmitAttempted(false);
    setInlineFeedback(null);
    setLocalWorkspaces([]);
    setUnarchivedWorkspaceIds([]);

    const latestWorkspaceOpts: WorkspaceOption[] = latestCatalog.workspaces.map((ws) => ({
      id: ws.id,
      name: ws.name,
      rootPath: ws.rootPath,
      archived: ws.archived,
      hasGroup: ws.hasGroup,
    }));
    setWorkspaceId(resolveInitialRelayWorkspaceId(latestWorkspaceOpts, item.workspaceId, readRecentWorkspaceIds()));

    const opts = buildHandoffTargetOptions(latestCatalog, mode === "continue-native" ? item.targetId : undefined);
    setTargetChoice(resolveInitialTargetChoice(latestCatalog, mode, item, opts));

    // #48: auto-generate initial handoff preview on open while guarding against late overwrite of manual edits.
    if (mode === "handoff") {
      const started = {
        seq: previewSeqRef.current,
        promptEditRev: promptEditRevRef.current,
        cwdEditRev: cwdEditRevRef.current,
        paramsSig: initialParamsSig,
      };
      setPreviewBusy(true);
      void onPreviewRef
        .current({
          echoKey: item.echoKey,
          maxTurns: HANDOFF_MAX_TURNS_DEFAULT,
          includeTools: false,
        })
        .then((res) => {
          const decision = reconcileHandoffPreviewResponse(
            started,
            {
              seq: previewSeqRef.current,
              promptEditRev: promptEditRevRef.current,
              cwdEditRev: cwdEditRevRef.current,
              currentCwd: currentCwdRef.current,
              paramsSig: currentParamsSigRef.current,
            },
            res.suggestedCwd,
          );
          if (decision.stale) return;
          if (decision.applyCwd && res.suggestedCwd) {
            currentCwdRef.current = res.suggestedCwd;
            setCwd(res.suggestedCwd);
          }
          if (decision.applyPrompt) {
            generatedPreviewSigRef.current = started.paramsSig;
            lastPreviewPromptRef.current = res.prompt;
            const nextPrompt = hasCarriedInstruction
              ? mergeCarriedHandoffPrompt(res.prompt, carriedInstruction)
              : res.prompt;
            promptCustomizedRef.current = false;
            currentPromptRef.current = nextPrompt;
            setPrompt(nextPrompt);
            setInlineFeedback({ tone: "info", text: formatHandoffPreviewNotice(res, true) });
          }
        })
        .catch((err) => {
          if (started.seq !== previewSeqRef.current) return;
          setInlineFeedback({ tone: "error", text: errorText(err) });
        })
        .finally(() => {
          if (started.seq === previewSeqRef.current) setPreviewBusy(false);
        });
    }
  }, [initKey, item, mode]);

  if (!item) return null;

  const parsedTurns = parseHandoffMaxTurns(maxTurns);
  const turnsError =
    (mode === "handoff" || mode === "relay") && !parsedTurns.ok
      ? t("echoes.handoff.turnsError", "请输入 1～50 之间的整数轮数。")
      : undefined;

  const engineLabel =
    resolveHarnessDisplayName(catalog, item.targetId, item.harnessId) ??
    formatTargetDisplayLabel(item.targetId, undefined, item.targetId);
  const recordLabel = deriveHandoffSourceSummary(item, catalog);

  const handleInlineCreateWorkspace = onCreateWorkspace
    ? async (input: WorkspaceQuickCreateInput): Promise<WorkspaceQuickCreateResult> => {
        const created = await onCreateWorkspace(input);
        setLocalWorkspaces((prev) => [
          {
            id: created.id,
            name: created.name || input.name,
            rootPath: created.rootPath || input.rootPath || "",
            archived: false,
            hasGroup: false,
          },
          ...prev.filter((ws) => ws.id !== created.id),
        ]);
        setWorkspaceId(created.id);
        setInlineFeedback(null);
        recordRecentWorkspace(created.id);
        return created;
      }
    : undefined;

  const handleInlineUnarchiveWorkspace = onUnarchiveWorkspace
    ? async (targetWorkspaceId: string) => {
        await onUnarchiveWorkspace(targetWorkspaceId);
        setUnarchivedWorkspaceIds((prev) =>
          prev.includes(targetWorkspaceId) ? prev : [...prev, targetWorkspaceId],
        );
      }
    : undefined;

  const pushErrorNotice = (payload: { title?: string; text: string }, allowSwitchHandoff = false) => {
    const canSwitch = allowSwitchHandoff && mode !== "handoff" && mode !== "relay";
    setInlineFeedback({
      tone: "error",
      ...(payload.title ? { title: payload.title } : {}),
      text: payload.text,
      allowSwitchHandoff: canSwitch,
    });
  };

  const handlePreview = async () => {
    if (!parsedTurns.ok) {
      setSubmitAttempted(true);
      pushErrorNotice({ text: t("echoes.handoff.turnsRangeError", "摘录最近轮数需为 1～50 之间的整数。") });
      focusFormField(`${fieldPrefix}-max-turns`);
      return;
    }
    const seq = ++previewSeqRef.current;
    const started = {
      seq,
      promptEditRev: promptEditRevRef.current,
      cwdEditRev: cwdEditRevRef.current,
      paramsSig: currentParamsSigRef.current,
    };
    setPreviewBusy(true);
    setInlineFeedback(null);
    try {
      const res = await onPreview({
        echoKey: item.echoKey,
        maxTurns: parsedTurns.value,
        includeTools,
        note: note.trim() || undefined,
      });
      const decision = reconcileHandoffPreviewResponse(
        started,
        {
          seq: previewSeqRef.current,
          promptEditRev: promptEditRevRef.current,
          cwdEditRev: cwdEditRevRef.current,
          currentCwd: currentCwdRef.current,
          paramsSig: currentParamsSigRef.current,
        },
        res.suggestedCwd,
      );
      if (decision.stale) return;
      if (decision.applyCwd && res.suggestedCwd) {
        currentCwdRef.current = res.suggestedCwd;
        setCwd(res.suggestedCwd);
      }
      if (decision.applyPrompt) {
        generatedPreviewSigRef.current = started.paramsSig;
        const nextCarried = resolveCarriedHandoffInstruction({
          carriedInstruction: carriedInstructionRef.current,
          currentPrompt: currentPromptRef.current,
          promptCustomized: promptCustomizedRef.current,
          lastPreviewPrompt: lastPreviewPromptRef.current,
        });
        carriedInstructionRef.current = nextCarried;
        lastPreviewPromptRef.current = res.prompt;
        const nextPrompt = nextCarried
          ? mergeCarriedHandoffPrompt(res.prompt, nextCarried)
          : res.prompt;
        promptCustomizedRef.current = false;
        currentPromptRef.current = nextPrompt;
        setPrompt(nextPrompt);
        setInlineFeedback({ tone: "info", text: formatHandoffPreviewNotice(res, false) });
      }
    } catch (err) {
      if (seq !== previewSeqRef.current) return;
      pushErrorNotice({ text: errorText(err) });
    } finally {
      if (seq === previewSeqRef.current) setPreviewBusy(false);
    }
  };

  const handleSubmit = async () => {
    setSubmitAttempted(true);
    if (mode === "relay") {
      if (!onToRelay) {
        pushErrorNotice({ text: t("echoes.handoff.relayUnavailable", "当前未启用多身份接力工作台。") });
        return;
      }
      const pendingInlineCreate = Boolean(workspaceSelectRef.current?.isCreateOpen());
      if (pendingInlineCreate) {
        const createErr = workspaceSelectRef.current?.validatePendingCreate();
        if (createErr) return;
      } else if (!workspaceId) {
        pushErrorNotice({
          text: t("echoes.handoff.workspaceRequired", "请先选择一个已登记的工作区（可前往「工作区」新建工作区）。"),
        });
        focusFormField(`${fieldPrefix}-workspace`);
        return;
      }
      if (!parsedTurns.ok) {
        pushErrorNotice({ text: t("echoes.handoff.turnsRangeError", "摘录最近轮数需为 1～50 之间的整数。") });
        focusFormField(`${fieldPrefix}-max-turns`);
        return;
      }
      setSubmitBusy(true);
      try {
        let resolvedWorkspaceId = workspaceId;
        if (workspaceSelectRef.current?.isCreateOpen()) {
          const createdId = await workspaceSelectRef.current.commitPendingCreate();
          if (!createdId) return;
          resolvedWorkspaceId = createdId;
        }
        if (!resolvedWorkspaceId) {
          pushErrorNotice({
            text: t("echoes.handoff.workspaceRequired", "请先选择一个已登记的工作区（可前往「工作区」新建工作区）。"),
          });
          focusFormField(`${fieldPrefix}-workspace`);
          return;
        }
        const ref = parseTargetChoice(targetChoice);
        await onToRelay({
          echoKey: item.echoKey,
          workspaceId: resolvedWorkspaceId,
          ...ref,
          title: title.trim() || undefined,
          maxTurns: parsedTurns.value,
          includeTools,
          note: note.trim() || undefined,
        });
        recordRecentWorkspace(resolvedWorkspaceId);
        onClose();
      } catch (err) {
        pushErrorNotice({ text: errorText(err) });
      } finally {
        setSubmitBusy(false);
      }
      return;
    }

    if (mode === "continue-standalone") {
      if (!prompt.trim()) {
        pushErrorNotice({
          text: t("echoes.handoff.standalonePromptRequired", "请输入要发往原独立会话的续接消息。"),
        });
        focusFormField(`${fieldPrefix}-prompt`);
        return;
      }
      setSubmitBusy(true);
      try {
        const res = await onContinueSession({ echoKey: item.echoKey, prompt: prompt.trim() });
        if (!res.complete && !res.started) {
          pushErrorNotice(formatIncompleteFeedback(res), true);
          return;
        }
        onClose();
      } catch (err) {
        pushErrorNotice(
          { title: t("echoes.handoff.standaloneFailTitle", "无法直接续接原独立会话"), text: errorText(err) },
          true,
        );
      } finally {
        setSubmitBusy(false);
      }
      return;
    }

    if (mode === "handoff" && previewBusy) return;
    const ref = parseTargetChoice(targetChoice);
    const validationErr = validateHandoffSessionSubmit({
      mode,
      hasTarget: Boolean(ref.identity || ref.harness),
      engineLabel,
      cwd,
      turnsValid: parsedTurns.ok,
      prompt,
      previewStale: isHandoffDraftPreviewStale({
        generatedParamsSig: generatedPreviewSigRef.current,
        currentParamsSig,
        promptCustomized: promptCustomizedRef.current,
        hasCarriedInstruction: Boolean(carriedInstructionRef.current.trim()),
      }),
    });
    if (validationErr) {
      pushErrorNotice({ text: validationErr.text }, Boolean(validationErr.allowSwitchHandoff));
      focusFormField(`${fieldPrefix}-${validationErr.fieldSuffix}`);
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
        pushErrorNotice(formatIncompleteFeedback(res));
        return;
      }
      onClose();
    } catch (err) {
      pushErrorNotice({ text: errorText(err) }, mode === "continue-native");
    } finally {
      setSubmitBusy(false);
    }
  };

  const { title: drawerTitle, eyebrow: drawerEyebrow, submitLabel } = getHandoffDrawerCopy(mode, engineLabel);
  const defaultTitle = deriveHandoffDefaultTitle(item, mode, catalog);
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
          <Button
            size="small"
            variant="primary"
            busy={submitBusy}
            disabled={mode === "handoff" && previewBusy}
            onClick={() => void handleSubmit()}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <div className="echoes-drawer-form">
        {inlineFeedback && (
          <Notice
            tone={inlineFeedback.tone}
            title={inlineFeedback.title}
            text={inlineFeedback.text}
            actions={
              inlineFeedback.allowSwitchHandoff ? (
                <Button
                  size="small"
                  onClick={() => {
                    setInlineFeedback(null);
                    onSwitchMode("handoff", item.echoKey);
                  }}
                >
                  {t("echoes.handoff.switchToHandoff", "改用跨身份交接")}
                </Button>
              ) : undefined
            }
          />
        )}
        {mode === "relay" ? (
          <>
            <Notice
              tone="info"
              text={
                isEmbeddedHash(window.location.hash)
                  ? t(
                      "echoes.handoff.relayNoticeEmbedded",
                      "将自动摘录该会话近期上下文并写入所选工作区的多身份接力账本，随后直接跳转「聊天」多身份工作台续聊（随时切换不同 AI 身份或派发子 Agent）。",
                    )
                  : t(
                      "echoes.handoff.relayNoticeStandalone",
                      "将自动摘录该会话近期上下文并写入所选工作区的多身份接力账本；当前为独立窗口，创建后请切回主窗「聊天 → 多身份工作台」继续对话。",
                    )
              }
            />
            <Field
              label={t("echoes.handoff.workspaceLabel", "目标工作区")}
              htmlFor={`${fieldPrefix}-workspace`}
              required
              reserveMessageSlot
              hint={t("echoes.handoff.workspaceHint", "多身份接力线程及其账本将归属此工作区目录")}
              error={
                submitAttempted && !workspaceId && !workspaceSelectRef.current?.isCreateOpen()
                  ? t("echoes.handoff.workspaceRequiredShort", "请先选择一个已登记的工作区。")
                  : undefined
              }
            >
              <WorkspaceSelect
                id={`${fieldPrefix}-workspace`}
                actionRef={workspaceSelectRef}
                aria-label={t("echoes.handoff.workspaceLabel", "目标工作区")}
                options={workspaceOptions}
                allWorkspaces={allWorkspaceOptions}
                value={workspaceId}
                loading={catalogLoading}
                loadingText={t("echoes.handoff.workspaceLoading", "正在读取工作区…")}
                placeholder={t("echoes.handoff.workspacePlaceholder", "请选择独立工作区")}
                emptyHint={t(
                  "echoes.handoff.workspaceEmptyHint",
                  "暂无可用独立工作区（已绑定项目组的工作区不可用于多身份接力），请先新建独立工作区。",
                )}
                initialCreateRootPath={item.cwd || undefined}
                onCreateWorkspace={handleInlineCreateWorkspace}
                onInspectTargets={onInspectTargets}
                onUnarchiveWorkspace={handleInlineUnarchiveWorkspace}
                duplicateUnavailableHint={(existing) =>
                  existing.hasGroup
                    ? t(
                        "echoes.handoff.workspaceBoundDup",
                        "工作区「{name}」已绑定项目组，请改选或新建独立工作区。",
                        { name: existing.groupName ?? existing.name },
                      )
                    : null
                }
                onChange={(nextId) => {
                  setInlineFeedback(null);
                  setWorkspaceId(nextId);
                  if (nextId) recordRecentWorkspace(nextId);
                }}
              />
            </Field>
            <Field
              label={t("echoes.handoff.initialTargetLabel", "初始身份 / AI 引擎（可选）")}
              hint={t("echoes.handoff.initialTargetHint", "进入接力工作台后每一轮均可随时切换")}
            >
              <PaperSelect
                label={t("echoes.handoff.initialTargetAria", "初始身份 / AI 引擎")}
                hideLabel
                allowEmpty
                options={targetOptions}
                values={targetChoice ? [targetChoice] : []}
                placeholder={t("echoes.handoff.initialTargetPh", "默认进入后自选")}
                onChange={(vals) => setTargetChoice(vals[0] ?? "")}
              />
            </Field>
            <div className="echoes-inline-fields">
              <Field
                label={t("echoes.handoff.maxTurnsLabel", "摘录最近轮数（1～50）")}
                htmlFor={`${fieldPrefix}-max-turns`}
                reserveMessageSlot
                error={turnsError}
              >
                <input
                  id={`${fieldPrefix}-max-turns`}
                  className="sp-input"
                  type="number"
                  min={1}
                  max={50}
                  step={1}
                  aria-invalid={turnsError ? "true" : undefined}
                  value={maxTurns}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    markParamsEdited({ maxTurns: nextVal, includeTools, note });
                    setMaxTurns(nextVal);
                  }}
                />
              </Field>
              <Field label={t("echoes.handoff.relayTitleLabel", "接力线程标题（可选）")}>
                <input
                  className="sp-input"
                  value={title}
                  maxLength={120}
                  placeholder={recordLabel || t("echoes.handoff.relayTitlePh", "历史会话转入")}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </Field>
            </div>
            <label className="sp-check">
              <input
                type="checkbox"
                checked={includeTools}
                onChange={(e) => {
                  const checked = e.target.checked;
                  markParamsEdited({ maxTurns, includeTools: checked, note });
                  setIncludeTools(checked);
                }}
              />
              <span>{t("echoes.handoff.includeTools", "包含工具调用摘要")}</span>
            </label>
            <Field label={t("echoes.handoff.noteLabel", "补充交接说明（可选）")}>
              <input
                className="sp-input"
                value={note}
                placeholder={t("echoes.handoff.relayNotePh", "例如：接着定位并修复剩余边界用例")}
                onChange={(e) => {
                  const nextNote = e.target.value;
                  markParamsEdited({ maxTurns, includeTools, note: nextNote });
                  setNote(nextNote);
                }}
              />
            </Field>
          </>
        ) : mode === "continue-standalone" ? (
          <>
            <Notice
              tone="info"
              text={
                recordLabel
                  ? t(
                      "echoes.handoff.standaloneNoticeNamed",
                      "将按原独立记录「{record}」（引擎：{engine}）发送续接消息；若原属主不符或安装已移除，可直接切换为跨身份交接。",
                      { record: recordLabel, engine: engineLabel },
                    )
                  : t(
                      "echoes.handoff.standaloneNotice",
                      "将按原独立记录（引擎：{engine}）发送续接消息；若原属主不符或安装已移除，可直接切换为跨身份交接。",
                      { engine: engineLabel },
                    )
              }
            />
            <Field
              label={t("echoes.handoff.standalonePromptLabel", "续接消息")}
              htmlFor={`${fieldPrefix}-prompt`}
              required
              reserveMessageSlot
              hint={t("echoes.handoff.standalonePromptHint", "发送后将在后台续跑，稍后自动同步新回复")}
              error={
                submitAttempted && !prompt.trim()
                  ? t("echoes.handoff.standalonePromptRequired", "请输入要发往原独立会话的续接消息。")
                  : undefined
              }
            >
              <textarea
                id={`${fieldPrefix}-prompt`}
                className="sp-input echoes-textarea"
                aria-invalid={submitAttempted && !prompt.trim() ? "true" : undefined}
                rows={5}
                value={prompt}
                placeholder={t("echoes.handoff.standalonePromptPh", "输入要继续推进的指令…")}
                onChange={(e) => {
                  markPromptEdited();
                  setPrompt(e.target.value);
                }}
              />
            </Field>
          </>
        ) : (
          <>
            <Field
              label={
                mode === "continue-native"
                  ? t("echoes.handoff.nativeTargetLabel", "兼容目标身份 / AI 引擎（仅限 {engine}）", {
                      engine: engineLabel,
                    })
                  : t("echoes.handoff.targetLabel", "目标身份 / AI 引擎")
              }
              htmlFor={`${fieldPrefix}-target`}
              required
              reserveMessageSlot
              hint={
                mode === "continue-native"
                  ? t("echoes.handoff.nativeTargetHint", "原生续接仅支持同引擎目标；如需切到其他引擎，请改用跨身份交接。")
                  : undefined
              }
              error={
                submitAttempted && !targetChoice
                  ? mode === "continue-native"
                    ? t("echoes.handoff.nativeTargetMissingShort", "未找到与 {engine} 兼容的 AI 引擎。", {
                        engine: engineLabel,
                      })
                    : t("echoes.handoff.targetRequired", "请先选择目标身份或 AI 引擎。")
                  : undefined
              }
            >
              {targetOptions.length > 0 ? (
                <PaperSelect
                  id={`${fieldPrefix}-target`}
                  label={t("echoes.handoff.targetLabel", "目标身份 / AI 引擎")}
                  hideLabel
                  allowEmpty={false}
                  options={targetOptions}
                  values={targetChoice ? [targetChoice] : []}
                  placeholder={t("echoes.handoff.targetPh", "请选择本机原生引擎或自定义身份")}
                  onChange={(vals) => {
                    setInlineFeedback(null);
                    setTargetChoice(vals[0] ?? "");
                  }}
                />
              ) : (
                <Notice
                  tone="warn"
                  text={
                    mode === "continue-native"
                      ? t(
                          "echoes.handoff.nativeTargetEmpty",
                          "暂无匹配 {engine} 的已登记 AI 引擎或身份，请先登记或切换为跨身份交接。",
                          { engine: engineLabel },
                        )
                      : t("echoes.handoff.targetEmpty", "暂无可用身份或 AI 引擎。")
                  }
                />
              )}
            </Field>

            <Field
              label={t("echoes.handoff.cwdLabel", "工作目录")}
              htmlFor={`${fieldPrefix}-cwd`}
              required
              reserveMessageSlot
              hint={t("echoes.handoff.cwdHint", "会话将在此工作目录启动")}
              error={
                submitAttempted && !cwd.trim()
                  ? t("echoes.handoff.cwdRequired", "请选择工作目录。")
                  : undefined
              }
            >
              <DirectoryPickerField
                id={`${fieldPrefix}-cwd`}
                value={cwd}
                onChange={(nextCwd) => {
                  markCwdEdited(nextCwd);
                  setCwd(nextCwd);
                }}
                invalid={Boolean(submitAttempted && !cwd.trim())}
                title={t("echoes.handoff.cwdPickerTitle", "选择会话工作目录")}
              />
            </Field>

            {mode === "handoff" ? (
              <>
                <div className="echoes-inline-fields">
                  <Field
                    label={t("echoes.handoff.maxTurnsLabel", "摘录最近轮数（1～50）")}
                    htmlFor={`${fieldPrefix}-max-turns`}
                    reserveMessageSlot
                    error={turnsError}
                  >
                    <input
                      id={`${fieldPrefix}-max-turns`}
                      className="sp-input"
                      type="number"
                      min={1}
                      max={50}
                      step={1}
                      aria-invalid={turnsError ? "true" : undefined}
                      value={maxTurns}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        markParamsEdited({ maxTurns: nextVal, includeTools, note });
                        setMaxTurns(nextVal);
                      }}
                    />
                  </Field>
                  <Field label={t("echoes.handoff.newTitleLabel", "新会话标题（可选）")}>
                    <input
                      className="sp-input"
                      value={title}
                      maxLength={120}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </Field>
                </div>
                <label className="sp-check">
                  <input
                    type="checkbox"
                    checked={includeTools}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      markParamsEdited({ maxTurns, includeTools: checked, note });
                      setIncludeTools(checked);
                    }}
                  />
                  <span>{t("echoes.handoff.includeTools", "包含工具调用摘要")}</span>
                </label>
                <Field label={t("echoes.handoff.noteLabel", "补充交接说明（可选）")}>
                  <input
                    className="sp-input"
                    value={note}
                    placeholder={t("echoes.handoff.handoffNotePh", "例如：重点接着修完单元测试")}
                    onChange={(e) => {
                      const nextNote = e.target.value;
                      markParamsEdited({ maxTurns, includeTools, note: nextNote });
                      setNote(nextNote);
                    }}
                  />
                </Field>
                <div>
                  <Button
                    id={`${fieldPrefix}-preview-btn`}
                    size="small"
                    busy={previewBusy}
                    onClick={() => void handlePreview()}
                  >
                    {t("echoes.handoff.generatePreviewBtn", "生成交接预览")}
                  </Button>
                </div>
                <Field
                  label={t("echoes.handoff.previewPromptLabel", "交接正文预览（可编辑）")}
                  htmlFor={`${fieldPrefix}-prompt`}
                  required
                  reserveMessageSlot
                  error={
                    submitAttempted && !prompt.trim()
                      ? t("echoes.handoff.promptRequired", "请先生成或填写交接上下文提示词。")
                      : undefined
                  }
                >
                  <textarea
                    id={`${fieldPrefix}-prompt`}
                    className="sp-input echoes-textarea"
                    aria-invalid={submitAttempted && !prompt.trim() ? "true" : undefined}
                    rows={9}
                    value={prompt}
                    placeholder={t("echoes.handoff.previewPromptPh", "点击上方「生成交接预览」，确认无误后再提交…")}
                    onChange={(e) => {
                      markPromptEdited();
                      setPrompt(e.target.value);
                    }}
                  />
                </Field>
              </>
            ) : (
              <Field
                label={t("echoes.handoff.nativeFirstPromptLabel", "首条续接消息（可选）")}
                hint={t(
                  "echoes.handoff.nativeFirstPromptHint",
                  "留空则只接管登记会话；填写后将在后台发送并稍后同步新回复",
                )}
              >
                <textarea
                  className="sp-input echoes-textarea"
                  rows={4}
                  value={prompt}
                  placeholder={t("echoes.handoff.nativeFirstPromptPh", "可选：直接发一条续接指令…")}
                  onChange={(e) => {
                    markPromptEdited();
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
