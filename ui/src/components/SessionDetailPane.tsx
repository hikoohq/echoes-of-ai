import { memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { tr } from "@hikoo-core/ai-weaver-ui";
import {
  ActionableErrorNotice,
  ActionMenu,
  Button,
  ConfigSectionCard,
  ConfigSubTabPanel,
  ConfigSubTabs,
  DetailBar,
  EmptyState,
  Notice,
  PageSaveBar,
  PropList,
  SessionTranscriptView,
  StatusBadge,
  TranscriptLayoutToggle,
  UserTagEditor,
  deepEqualSlice,
  usePageDraftState,
  usePaperToast,
  useUiLocale,
  type PageSaveBarDirtySection,
} from "@hikoo-core/ai-weaver-ui/react";
import { resolveAssistantRoleLabel } from "../../../src/session-display.js";
import {
  echoesErrorOverrides,
  errorText,
  resolveEchoTuiResumeState,
  resolveHarnessDisplayName,
  resolveWorkspaceMemberName,
  shortTime,
  sourceLabel,
  type EchoCatalogResponse,
  type EchoHistoryResponse,
  type EchoSessionItem,
} from "../echoes-types.js";
import { resolveEchoSessionTitle } from "../echoes-session-display.js";
import { t } from "../i18n.js";

export type SessionDetailSubTab = "transcript" | "meta";

export interface SessionDetailPaneProps {
  item: EchoSessionItem;
  catalog: EchoCatalogResponse;
  cacheOnly?: boolean;
  cachedSnippet?: string;
  allTags: readonly string[];
  history: EchoHistoryResponse | null;
  historyLoading: boolean;
  loadingMore: boolean;
  historyError: unknown;
  fullWidth?: boolean;
  onToggleFullWidth?: () => void;
  generationBar?: ReactNode;
  resetToTranscriptSeq?: number;
  onBack?: () => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onSaveMeta: (patch: { tags?: string[]; note?: string }) => Promise<void>;
  onContinue: () => void;
  onResumeCli?: () => void;
  onOpenHandoff: () => void;
  onOpenRelay?: () => void;
  onDistill?: () => void;
  onNoteDirtyChange?: (dirty: boolean) => void;
}

interface SessionMetaDraft {
  note: string;
  tags: string[];
}

function sameSessionMetaDraft(a: SessionMetaDraft, b: SessionMetaDraft): boolean {
  return a.note.trim() === b.note.trim() && deepEqualSlice(a.tags, b.tags);
}

export const SessionDetailPane = memo(function SessionDetailPane({
  item,
  catalog,
  cacheOnly = false,
  cachedSnippet,
  allTags,
  history,
  historyLoading,
  loadingMore,
  historyError,
  fullWidth = false,
  onToggleFullWidth,
  generationBar,
  resetToTranscriptSeq = 0,
  onBack,
  onRefresh,
  onLoadMore,
  onSaveMeta,
  onContinue,
  onResumeCli,
  onOpenHandoff,
  onOpenRelay,
  onDistill,
  onNoteDirtyChange,
}: SessionDetailPaneProps) {
  const locale = useUiLocale();
  const toast = usePaperToast();
  const idPrefix = useId();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [subTab, setSubTab] = useState<SessionDetailSubTab>("transcript");

  const serverMeta = useMemo<SessionMetaDraft>(
    () => ({
      note: item.note ?? "",
      tags: [...item.tags],
    }),
    [item.note, item.tags],
  );
  const metaDraft = usePageDraftState(serverMeta, {
    entityKey: item.echoKey,
    isEqual: sameSessionMetaDraft,
  });
  const [savingMeta, setSavingMeta] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const title = resolveEchoSessionTitle(item, catalog);
  const noteChanged = metaDraft.draft.note.trim() !== metaDraft.baseline.note.trim();
  const tagsChanged = !deepEqualSlice(metaDraft.draft.tags, metaDraft.baseline.tags);
  const metaDirty = metaDraft.dirty;

  const tagValidationError = useMemo(() => {
    if (metaDraft.draft.tags.length > 32) {
      return t("echoes.detail.tagsOverLimit", "最多保存 32 个标签，请先移除多余项。");
    }
    if (metaDraft.draft.tags.some((tag) => tag.length > 40)) {
      return t("echoes.detail.tagsTooLong", "存在超过 40 字的标签，请先移除后再保存。");
    }
    return null;
  }, [locale, metaDraft.draft.tags]);

  useEffect(() => {
    setSaveError(null);
  }, [item.echoKey, metaDraft.changeToken]);

  useEffect(() => {
    onNoteDirtyChange?.(metaDirty);
  }, [metaDirty, onNoteDirtyChange]);

  useEffect(
    () => () => {
      onNoteDirtyChange?.(false);
    },
    [onNoteDirtyChange],
  );

  useEffect(() => {
    if (resetToTranscriptSeq > 0) {
      setSubTab("transcript");
    }
  }, [resetToTranscriptSeq]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [item.echoKey, subTab]);

  const activeHistory = history && history.echoKey === item.echoKey ? history : null;
  const canLoadMore = !historyLoading && Boolean(activeHistory?.truncated && activeHistory.oldestId);
  const { supported: tuiSupported, hint: tuiHint } = resolveEchoTuiResumeState(
    item.targetId,
    catalog.adapterCapabilities,
  );

  const assistantFallback = tr("shared.transcript.assistant", "助手");
  const resolvedRoleLabel = useMemo(
    () => resolveAssistantRoleLabel(item, catalog),
    [catalog, item, locale],
  );
  const assistantLabel = resolvedRoleLabel ?? assistantFallback;
  const roleLabels = useMemo(
    () => (resolvedRoleLabel ? { assistant: resolvedRoleLabel } : undefined),
    [resolvedRoleLabel],
  );

  const subtitleParts = useMemo(() => {
    const parts = [sourceLabel(item.sourceKind), assistantLabel];
    const engineName = resolveHarnessDisplayName(catalog, item.targetId, item.harnessId, item.targetId);
    if (item.targetId && engineName && !assistantLabel.toLowerCase().includes(engineName.toLowerCase())) {
      parts.push(engineName);
    }
    return parts.filter(Boolean);
  }, [assistantLabel, catalog, item.harnessId, item.sourceKind, item.targetId, locale]);

  const metaBadgeCount = item.tags.length + (item.note?.trim() ? 1 : 0);
  const isWorkspaceSession = item.sourceKind === "workspace";

  const dirtySections = useMemo<PageSaveBarDirtySection[]>(() => {
    const list: PageSaveBarDirtySection[] = [];
    if (tagsChanged) {
      list.push({
        id: "tags",
        label: t("echoes.detail.sectionTags", "我的标签"),
        onJump: () => setSubTab("meta"),
      });
    }
    if (noteChanged) {
      list.push({
        id: "note",
        label: t("echoes.detail.sectionNote", "会话备注"),
        onJump: () => setSubTab("meta"),
      });
    }
    return list;
  }, [locale, noteChanged, tagsChanged]);

  const submitMeta = async () => {
    if (savingMeta || tagValidationError) return;
    const submitted: SessionMetaDraft = {
      note: metaDraft.draft.note,
      tags: [...metaDraft.draft.tags],
    };
    const patch: { note?: string; tags?: string[] } = {};
    if (noteChanged) patch.note = submitted.note;
    if (tagsChanged) patch.tags = submitted.tags;
    if (patch.note === undefined && patch.tags === undefined) return;
    const submittedKey = item.echoKey;
    setSavingMeta(true);
    setSaveError(null);
    try {
      await onSaveMeta(patch);
      metaDraft.commit(submitted, submittedKey, submitted);
    } catch (err) {
      const msg = errorText(err);
      setSaveError(msg);
      toast.push({
        tone: "error",
        title: t("echoes.detail.metaSaveFail", "保存标签与备注失败（可修改或直接重试）"),
        text: msg,
      });
    } finally {
      setSavingMeta(false);
    }
  };

  return (
    <div className="sp-inspector echoes-detail-pane" data-echoes-detail-pane="">
      <DetailBar
        title={title}
        subtitle={subtitleParts.join(" · ")}
        onBack={onBack}
        actions={
          <>
            {!cacheOnly &&
              (isWorkspaceSession ? (
                <Button size="small" variant="primary" data-action="handoff-session" onClick={onOpenHandoff}>
                  {t("echoes.sessions.handoff", "跨身份交接…")}
                </Button>
              ) : (
                <Button size="small" variant="primary" data-action="continue-session" onClick={onContinue}>
                  {t("echoes.sessions.continue", "延续会话")}
                </Button>
              ))}
            <ActionMenu
              ariaLabel={t("echoes.sessions.moreActions", "更多操作")}
              items={[
                ...(!cacheOnly && !isWorkspaceSession
                  ? [
                      {
                        id: "handoff",
                        label: t("echoes.sessions.handoff", "跨身份交接…"),
                        onSelect: onOpenHandoff,
                      },
                    ]
                  : []),
                ...(!cacheOnly && isWorkspaceSession
                  ? [
                      {
                        id: "continue",
                        label: t("echoes.sessions.continue", "延续会话"),
                        onSelect: onContinue,
                      },
                    ]
                  : []),
                ...(!cacheOnly && onResumeCli
                  ? [
                      {
                        id: "resume-cli",
                        label: t("echoes.sessions.resumeCli", "在终端继续…"),
                        description: !tuiSupported ? tuiHint : undefined,
                        disabled: !tuiSupported,
                        onSelect: onResumeCli,
                      },
                    ]
                  : []),
                ...(!cacheOnly && onOpenRelay
                  ? [
                      {
                        id: "to-relay",
                        label: t("echoes.sessions.toRelay", "转入多身份工作台续聊"),
                        onSelect: onOpenRelay,
                      },
                    ]
                  : []),
                ...(!cacheOnly && onDistill
                  ? [
                      {
                        id: "distill",
                        label: t("echoes.sessions.distillAction", "知识提炼…"),
                        onSelect: onDistill,
                      },
                    ]
                  : []),
                ...(onToggleFullWidth
                  ? [
                      {
                        id: "toggle-width",
                        label: fullWidth
                          ? t("echoes.detail.restoreSplit", "双栏视图")
                          : t("echoes.detail.expandFull", "全宽阅读"),
                        separatorBefore: !cacheOnly,
                        onSelect: onToggleFullWidth,
                      },
                    ]
                  : []),
                {
                  id: "refresh",
                  label: t("echoes.sessions.refresh", "刷新"),
                  disabled: historyLoading,
                  separatorBefore: !onToggleFullWidth && !cacheOnly,
                  onSelect: onRefresh,
                },
              ]}
            />
          </>
        }
      />

      <div className="echoes-detail-subbar" data-echoes-subbar="">
        <ConfigSubTabs<SessionDetailSubTab>
          className="echoes-detail-subtabs"
          idPrefix={`${idPrefix}-sub`}
          ariaLabel={t("echoes.detail.subtabAria", "会话详情分区")}
          value={subTab}
          onChange={setSubTab}
          items={[
            {
              id: "transcript",
              label: t("echoes.detail.tabTranscript", "上下文"),
              badge: activeHistory ? activeHistory.messages.length : undefined,
            },
            {
              id: "meta",
              label: t("echoes.detail.tabMeta", "信息与备注"),
              dirty: metaDirty,
              badge: !metaDirty && metaBadgeCount > 0 ? metaBadgeCount : undefined,
            },
          ]}
        />

        {subTab === "transcript" && (
          <div className="echoes-detail-subbar-tools">
            <TranscriptLayoutToggle />
            {onToggleFullWidth && (
              <Button
                size="small"
                variant="quiet"
                className="echoes-width-toggle-btn"
                data-action="toggle-detail-width"
                onClick={onToggleFullWidth}
              >
                {fullWidth
                  ? t("echoes.detail.restoreSplit", "双栏视图")
                  : t("echoes.detail.expandFull", "全宽阅读")}
              </Button>
            )}
          </div>
        )}
      </div>

      {generationBar}

      <div ref={scrollRef} className="echoes-detail-scroll" data-echoes-detail-scroll="">
        {cacheOnly && (
          <div className="echoes-detail-notices">
            <Notice
              tone="info"
              title={t("echoes.detail.cacheTitle", "当前仅命中本地全文索引缓存")}
              text={
                cachedSnippet
                  ? t("echoes.detail.cacheSnippet", "命中摘录：{text}", { text: cachedSnippet })
                  : t("echoes.detail.cacheFallback", "原会话不在当前实时列表中，下方将尝试回读原始记录。")
              }
            />
          </div>
        )}

        <ConfigSubTabPanel
          id="transcript"
          activeValue={subTab}
          idPrefix={`${idPrefix}-sub`}
          keepMounted
          className="echoes-transcript-panel"
        >
          <div className="echoes-transcript-stage" data-echoes-transcript-stage="">
            {Boolean(historyError) && !activeHistory ? (
              <ActionableErrorNotice
                error={historyError}
                title={t("echoes.detail.historyErrTitle", "暂时无法读取会话正文")}
                overrides={echoesErrorOverrides()}
                onRetry={onRefresh}
              />
            ) : historyLoading && !activeHistory ? (
              <div className="echoes-transcript-empty">
                <EmptyState center loading loadingText={t("echoes.detail.historyLoading", "正在读取会话历史…")} />
              </div>
            ) : !activeHistory ? (
              <div className="echoes-transcript-empty">
                <EmptyState center text={t("echoes.detail.historyEmpty", "该会话暂无可展示的历史消息。")} />
              </div>
            ) : (
              <SessionTranscriptView
                messages={activeHistory.messages}
                mode="history"
                roleLabels={roleLabels}
                emptyText={t("echoes.detail.historyEmpty", "该会话暂无可展示的历史消息。")}
                hasOlder={canLoadMore}
                loadingOlder={loadingMore}
                onLoadOlder={onLoadMore}
                loadOlderLabel={t("echoes.detail.loadOlder", "加载更早消息")}
                formatTime={shortTime}
              />
            )}
          </div>
        </ConfigSubTabPanel>

        <ConfigSubTabPanel
          id="meta"
          activeValue={subTab}
          idPrefix={`${idPrefix}-sub`}
          keepMounted
          className="echoes-meta-panel"
        >
          <PropList
            items={[
              { label: t("echoes.filter.source", "来源"), value: sourceLabel(item.sourceKind) },
              { label: t("echoes.detail.speaker", "发言人 / 身份"), value: assistantLabel },
              {
                label: t("echoes.filter.harness", "Harness"),
                value: item.targetId
                  ? (resolveHarnessDisplayName(catalog, item.targetId, item.harnessId, item.targetId) ?? item.targetId)
                  : "—",
                hint: item.targetId || undefined,
              },
              ...(item.workspaceId
                ? [
                    {
                      label: t("echoes.detail.workspaceMember", "工作区 / 成员"),
                      value: (() => {
                        const memberName = resolveWorkspaceMemberName(catalog, item.workspaceId, item.memberId);
                        return `${item.workspaceName ?? item.workspaceId}${memberName ? ` · ${memberName}` : ""}`;
                      })(),
                    },
                  ]
                : []),
              {
                label: t("echoes.detail.status", "会话状态"),
                value: cacheOnly ? (
                  <StatusBadge tone="waiting">{t("echoes.sessions.cacheOnly", "仅缓存")}</StatusBadge>
                ) : item.active ? (
                  <StatusBadge tone="working">{t("echoes.sessions.running", "运行中")}</StatusBadge>
                ) : (
                  <StatusBadge tone="ok">{t("echoes.sessions.archived", "历史存档")}</StatusBadge>
                ),
              },
              { label: t("echoes.detail.node", "执行节点"), value: item.nodeId || "local", mono: true },
              { label: t("echoes.detail.updated", "更新时间"), value: shortTime(item.updatedAt ?? item.createdAt) },
            ]}
          />

          {item.cwd && (
            <div className="echoes-dir-strip">
              <div className="sp-directory">
                <div className="sp-directory-main">
                  <span className="sp-directory-path" title={item.cwd}>
                    {item.cwd}
                  </span>
                  <span className="sp-directory-note">
                    {t("echoes.detail.nativeId", "原生会话 ID：{id}", { id: item.nativeSessionId })}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="echoes-detail-cards">
            <ConfigSectionCard
              title={t("echoes.detail.metaTitle", "标签与备注")}
              subtitle={t("echoes.detail.metaSubUnified", "标签与备注改动统一由底部保存栏一并落盘本机，绝不改动原始会话文件。")}
              dirty={metaDirty}
            >
              <div className="echoes-meta-grid">
                <UserTagEditor
                  itemKey={item.echoKey}
                  userTags={metaDraft.draft.tags}
                  suggestions={allTags}
                  onChange={(tags) => metaDraft.patchDraft({ tags })}
                />
                <div className="echoes-note-row">
                  <input
                    className="sp-input"
                    value={metaDraft.draft.note}
                    placeholder={t("echoes.detail.notePh", "添加简短备注（便于后续检索）…")}
                    maxLength={1000}
                    onChange={(e) => metaDraft.patchDraft({ note: e.target.value })}
                  />
                </div>
              </div>
            </ConfigSectionCard>
          </div>
        </ConfigSubTabPanel>

        <PageSaveBar
          mode="edit"
          dirty={metaDirty}
          saving={savingMeta}
          canSave={!tagValidationError}
          dirtySections={dirtySections}
          errorText={tagValidationError ?? saveError}
          changeToken={metaDraft.changeToken}
          onSave={submitMeta}
          onReset={() => {
            setSaveError(null);
            metaDraft.reset();
          }}
        />
      </div>
    </div>
  );
});
