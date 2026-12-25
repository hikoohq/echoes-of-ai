import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  ActionableErrorNotice,
  ActionMenu,
  Button,
  ConfigSectionCard,
  ConfirmDialog,
  EmptyState,
  FilterBar,
  Notice,
  PageSaveBar,
  PropList,
  WorkbenchList,
  EMPTY_FILTER_STATE,
  deepEqualSlice,
  hasActiveFilters,
  resetFilterState,
  useCardDensity,
  usePageDraftState,
  useUiLocale,
  type FilterField,
  type FilterState,
  type PageSaveBarDirtySection,
  type WorkbenchCardProps,
} from "@hikoo-core/ai-weaver-ui/react";
import {
  echoesErrorOverrides,
  errorText,
  shortTime,
  sourceLabel,
  type EchoSourcesConfig,
  type EchoSourcesStatusResponse,
  type SourceKind,
} from "../echoes-types.js";
import { t } from "../i18n.js";

export interface SourceCardTarget {
  key: string;
  kind: SourceKind;
  title: string;
  subtitle: string;
  meta: string;
  workspaceId?: string;
  targetId?: string;
  enabled: boolean;
  effectiveEnabled: boolean;
  savedEffectiveEnabled: boolean;
  pendingToggle: boolean;
  globalNativeOff?: boolean;
  indexedCount: number;
  lastIndexedAt?: string;
}

export type SourcesDraft = Omit<EchoSourcesConfig, "specVersion">;

export interface SourcesTabProps {
  status: EchoSourcesStatusResponse;
  loaded?: boolean;
  loadError?: unknown;
  onRetryLoad?: () => void;
  syncingScope: string | null;
  manualSyncBusy?: boolean;
  savingSources: boolean;
  onSaveSources: (next: SourcesDraft) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
  onSyncScope: (params: {
    scopeKey: string;
    workspaceId?: string;
    targetId?: string;
    sourceKind?: SourceKind;
    sourceKinds?: SourceKind[];
    force?: boolean;
  }) => Promise<void>;
  onClearIndex: (params: {
    workspaceId?: string;
    targetId?: string;
    sourceKind?: SourceKind;
    sourceKinds?: SourceKind[];
  }) => Promise<void>;
  onViewSessions: (target: SourceCardTarget) => void;
}

export function sourceKindsForCard(kind: SourceKind): SourceKind[] {
  return kind === "standalone" ? ["standalone", "relay"] : [kind];
}

function normalizeIdList(list: readonly string[]): string[] {
  return [...new Set(list)].sort();
}

export const SourcesTab = memo(function SourcesTab({
  status,
  loaded = true,
  loadError = null,
  onRetryLoad,
  syncingScope,
  manualSyncBusy = false,
  savingSources,
  onSaveSources,
  onDirtyChange,
  onSyncScope,
  onClearIndex,
  onViewSessions,
}: SourcesTabProps) {
  const locale = useUiLocale();
  const topCardRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [filterState, setFilterState] = useState<FilterState>(EMPTY_FILTER_STATE);
  const { density, setDensity } = useCardDensity("list");
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [pendingClearCard, setPendingClearCard] = useState<SourceCardTarget | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const serverDraft = useMemo<SourcesDraft>(
    () => ({
      includeStandalone: status.sources.includeStandalone,
      includeNative: status.sources.includeNative,
      disabledWorkspaces: normalizeIdList(status.sources.disabledWorkspaces),
      disabledTargets: normalizeIdList(status.sources.disabledTargets),
    }),
    [
      status.sources.disabledTargets,
      status.sources.disabledWorkspaces,
      status.sources.includeNative,
      status.sources.includeStandalone,
    ],
  );
  const sourcesDraft = usePageDraftState(serverDraft, {
    entityKey: loaded ? "echoes-sources" : "echoes-sources-loading",
    isEqual: deepEqualSlice,
  });

  useEffect(() => {
    setSaveError(null);
  }, [sourcesDraft.changeToken]);

  useEffect(() => {
    onDirtyChange?.(loaded && sourcesDraft.dirty);
  }, [loaded, onDirtyChange, sourcesDraft.dirty]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const disabledWsSet = useMemo(
    () => new Set(sourcesDraft.draft.disabledWorkspaces),
    [sourcesDraft.draft.disabledWorkspaces],
  );
  const disabledTargetSet = useMemo(
    () => new Set(sourcesDraft.draft.disabledTargets),
    [sourcesDraft.draft.disabledTargets],
  );
  const savedDisabledWsSet = useMemo(
    () => new Set(sourcesDraft.baseline.disabledWorkspaces),
    [sourcesDraft.baseline.disabledWorkspaces],
  );
  const savedDisabledTargetSet = useMemo(
    () => new Set(sourcesDraft.baseline.disabledTargets),
    [sourcesDraft.baseline.disabledTargets],
  );

  const cards = useMemo<SourceCardTarget[]>(() => {
    const { includeStandalone, includeNative } = sourcesDraft.draft;
    const savedIncludeStandalone = sourcesDraft.baseline.includeStandalone;
    const savedIncludeNative = sourcesDraft.baseline.includeNative;
    const list: SourceCardTarget[] = [
      {
        key: "standalone",
        kind: "standalone",
        title: sourceLabel("standalone"),
        subtitle: t("echoes.sources.standaloneSub", "通过 Hikoo 独立启动的会话记录；停用后仅从列表隐藏并跳过索引。"),
        meta: t("echoes.sources.standaloneMeta", "来源 · 独立会话"),
        enabled: includeStandalone,
        effectiveEnabled: includeStandalone,
        savedEffectiveEnabled: savedIncludeStandalone,
        pendingToggle: includeStandalone !== savedIncludeStandalone,
        indexedCount: status.standalone.indexedCount,
        lastIndexedAt: status.standalone.lastIndexedAt,
      },
      ...status.workspaces.map((ws) => {
        const enabled = !disabledWsSet.has(ws.id);
        const savedEnabled = !savedDisabledWsSet.has(ws.id);
        return {
          key: `ws:${ws.id}`,
          kind: "workspace" as const,
          title: ws.name,
          subtitle: ws.rootPath,
          meta: t("echoes.sources.wsMeta", "工作区会话 · {id}", { id: ws.id }),
          workspaceId: ws.id,
          enabled,
          effectiveEnabled: enabled,
          savedEffectiveEnabled: savedEnabled,
          pendingToggle: enabled !== savedEnabled,
          indexedCount: ws.indexedCount,
          lastIndexedAt: ws.lastIndexedAt,
        };
      }),
      ...status.targets.map((target) => {
        const enabled = !disabledTargetSet.has(target.targetId);
        const savedEnabled = !savedDisabledTargetSet.has(target.targetId);
        const effectiveEnabled = includeNative && enabled;
        const savedEffectiveEnabled = savedIncludeNative && savedEnabled;
        return {
          key: `target:${target.targetId}`,
          kind: "native" as const,
          title: target.targetId,
          subtitle:
            target.harnessNames.length > 0
              ? t("echoes.sources.nativeRegistered", "已登记 AI 引擎：{names}", { names: target.harnessNames.join("、") })
              : t("echoes.sources.nativeOrphan", "当前无已登记 AI 引擎（仅保留本地缓存索引）"),
          meta:
            target.harnessNames.length > 0
              ? t("echoes.sources.nativeMetaReg", "原生 CLI 会话 · 已登记 AI 引擎")
              : t("echoes.sources.nativeMetaCache", "原生 CLI 会话 · 残留缓存"),
          targetId: target.targetId,
          enabled,
          effectiveEnabled,
          savedEffectiveEnabled,
          pendingToggle: enabled !== savedEnabled || effectiveEnabled !== savedEffectiveEnabled,
          globalNativeOff: !includeNative,
          indexedCount: target.indexedCount,
          lastIndexedAt: target.lastIndexedAt,
        };
      }),
    ];
    return list;
  }, [
    disabledTargetSet,
    disabledWsSet,
    locale,
    savedDisabledTargetSet,
    savedDisabledWsSet,
    sourcesDraft.baseline.includeNative,
    sourcesDraft.baseline.includeStandalone,
    sourcesDraft.draft,
    status.standalone,
    status.targets,
    status.workspaces,
  ]);

  const filterFields = useMemo<FilterField[]>(
    () => [
      {
        id: "kind",
        label: t("echoes.filter.sourceKind", "来源类型"),
        quick: true,
        options: [
          { value: "workspace", label: sourceLabel("workspace") },
          { value: "native", label: sourceLabel("native") },
          { value: "standalone", label: sourceLabel("standalone") },
        ],
      },
      {
        id: "state",
        label: t("echoes.filter.state", "状态"),
        options: [
          { value: "enabled", label: t("echoes.filter.enabled", "已启用") },
          { value: "disabled", label: t("echoes.filter.disabled", "已停用") },
        ],
      },
    ],
    [locale],
  );

  const visibleCards = useMemo(() => {
    const q = filterState.query.trim().toLowerCase();
    const kindFilter = filterState.values.kind?.[0] ?? "";
    const stateFilter = filterState.values.state?.[0] ?? "";
    return cards.filter((card) => {
      if (kindFilter && card.kind !== kindFilter) return false;
      if (stateFilter === "enabled" && !card.effectiveEnabled) return false;
      if (stateFilter === "disabled" && card.effectiveEnabled) return false;
      if (q) {
        const hay = `${card.title} ${card.meta} ${card.subtitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cards, filterState]);

  const enabledWorkspaces = status.workspaces.filter((w) => !disabledWsSet.has(w.id)).length;
  const enabledTargets = status.targets.filter((target) => !disabledTargetSet.has(target.targetId)).length;

  const toggleCardEnabled = (card: SourceCardTarget, nextEnabled: boolean) => {
    sourcesDraft.setDraft((prev) => {
      if (card.kind === "standalone") {
        return { ...prev, includeStandalone: nextEnabled };
      }
      if (card.kind === "workspace" && card.workspaceId) {
        const nextDisabled = nextEnabled
          ? prev.disabledWorkspaces.filter((id) => id !== card.workspaceId)
          : normalizeIdList([...prev.disabledWorkspaces, card.workspaceId]);
        return { ...prev, disabledWorkspaces: nextDisabled };
      }
      if (card.kind === "native" && card.targetId) {
        const nextDisabled = nextEnabled
          ? prev.disabledTargets.filter((id) => id !== card.targetId)
          : normalizeIdList([...prev.disabledTargets, card.targetId]);
        return { ...prev, disabledTargets: nextDisabled };
      }
      return prev;
    });
  };

  const dirtySections = useMemo<PageSaveBarDirtySection[]>(() => {
    const list: PageSaveBarDirtySection[] = [];
    const { draft, baseline } = sourcesDraft;
    if (
      draft.includeStandalone !== baseline.includeStandalone ||
      draft.includeNative !== baseline.includeNative
    ) {
      list.push({
        id: "global-toggles",
        label: t("echoes.sources.sectionGlobal", "全局采集开关"),
        onJump: () => topCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      });
    }
    if (!deepEqualSlice(draft.disabledWorkspaces, baseline.disabledWorkspaces)) {
      list.push({
        id: "workspaces",
        label: t("echoes.sources.sectionWorkspaces", "工作区会话来源"),
        onJump: () => gridRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      });
    }
    if (!deepEqualSlice(draft.disabledTargets, baseline.disabledTargets)) {
      list.push({
        id: "targets",
        label: t("echoes.sources.sectionTargets", "原生 CLI 会话来源"),
        onJump: () => gridRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      });
    }
    return list;
  }, [locale, sourcesDraft.baseline, sourcesDraft.draft]);

  const handleSave = async () => {
    if (!loaded || savingSources || !sourcesDraft.dirty) return;
    const submitted: SourcesDraft = {
      includeStandalone: sourcesDraft.draft.includeStandalone,
      includeNative: sourcesDraft.draft.includeNative,
      disabledWorkspaces: normalizeIdList(sourcesDraft.draft.disabledWorkspaces),
      disabledTargets: normalizeIdList(sourcesDraft.draft.disabledTargets),
    };
    setSaveError(null);
    try {
      await onSaveSources(submitted);
      sourcesDraft.commit(submitted, "echoes-sources");
    } catch (err) {
      setSaveError(errorText(err));
    }
  };

  const buildCard = (card: SourceCardTarget): WorkbenchCardProps => {
    const isSyncing = syncingScope === card.key;
    const statusBadge = card.pendingToggle
      ? {
          tone: "waiting" as const,
          label: card.effectiveEnabled
            ? t("echoes.sources.pendingEnable", "待保存·启用")
            : t("echoes.sources.pendingDisable", "待保存·停用"),
        }
      : !card.enabled
        ? { tone: "idle" as const, label: t("echoes.filter.disabled", "已停用") }
        : card.globalNativeOff
          ? { tone: "waiting" as const, label: t("echoes.filter.disabled", "已停用") }
          : { tone: "ok" as const, label: t("echoes.filter.enabled", "已启用") };
    const anyManualSync = syncingScope !== null || manualSyncBusy;
    const syncDisabled = !loaded || !card.savedEffectiveEnabled || anyManualSync;
    const syncTitle = !loaded
      ? t("echoes.sources.loadingTitle", "正在读取来源配置…")
      : !card.savedEffectiveEnabled && card.effectiveEnabled
        ? t("echoes.sources.saveBeforeSync", "请先点击底部「保存」使启用生效后再同步")
        : undefined;

    return {
      title: card.title,
      meta: card.meta,
      status: statusBadge,
      summary: card.subtitle,
      metrics: [
        { label: t("echoes.filter.source", "来源"), value: sourceLabel(card.kind) },
        { label: t("echoes.filter.indexedYes", "已索引"), value: `${card.indexedCount}` },
        { label: t("echoes.sources.lastIndexed", "最近索引时间"), value: card.lastIndexedAt ? shortTime(card.lastIndexedAt).slice(5) : "—" },
      ],
      showCompactFooter: true,
      footer: (
        <div
          className="echoes-source-card-actions"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.stopPropagation();
            }
          }}
        >
          <Button
            size="small"
            variant="quiet"
            className="echoes-source-sync-btn"
            data-action="sync-source"
            disabled={syncDisabled}
            title={syncTitle}
            onClick={(event) => {
              event.stopPropagation();
              if (syncDisabled) return;
              const kinds = sourceKindsForCard(card.kind);
              void onSyncScope({
                scopeKey: card.key,
                ...(card.workspaceId ? { workspaceId: card.workspaceId } : {}),
                ...(card.targetId ? { targetId: card.targetId } : {}),
                ...(kinds.length > 1 ? { sourceKinds: kinds } : { sourceKind: card.kind }),
              });
            }}
          >
            {isSyncing ? t("echoes.sources.syncing", "同步中…") : t("echoes.sources.syncOne", "仅同步此源")}
          </Button>
          <ActionMenu
            buttonSize="small"
            align="end"
            ariaLabel={t("echoes.sources.moreActions", "更多来源操作")}
            items={[
              card.enabled
                ? {
                    id: "disable",
                    label: t("echoes.sources.disable", "停用来源"),
                    disabled: !loaded || savingSources,
                    onSelect: () => toggleCardEnabled(card, false),
                  }
                : {
                    id: "enable",
                    label: t("echoes.sources.enable", "启用来源"),
                    disabled: !loaded || savingSources,
                    onSelect: () => toggleCardEnabled(card, true),
                  },
              {
                id: "clear",
                label: t("echoes.sources.clearOne", "清空缓存"),
                danger: true,
                separatorBefore: true,
                disabled: card.indexedCount === 0,
                onSelect: () => setPendingClearCard(card),
              },
            ]}
          />
        </div>
      ),
    };
  };

  return (
    <div className="echoes-tab-body">
      <div className="echoes-sources-scroll">
        <div className="echoes-sources-surface">
          {!loaded && Boolean(loadError) && (
            <div className="echoes-sources-notice">
              <ActionableErrorNotice
                error={loadError}
                title={t("echoes.sources.loadErrTitle", "读取来源配置失败")}
                overrides={echoesErrorOverrides()}
                onRetry={onRetryLoad}
              />
            </div>
          )}

          {!loaded && !loadError && (
            <div className="echoes-sources-notice">
              <Notice
                tone="info"
                title={t("echoes.sources.loadingTitle", "正在读取来源配置…")}
                text={t("echoes.sources.loadingText", "配置加载完成前暂不可修改采集开关或提交保存。")}
              />
            </div>
          )}

          {status.index.corruptWarning && (
            <div className="echoes-sources-notice">
              <Notice
                tone="warn"
                title={t("echoes.sources.corruptTitle", "本地全文索引异常")}
                text={status.index.corruptWarning.message}
              />
            </div>
          )}

          <div className="echoes-sources-card-wrap" ref={topCardRef}>
            <ConfigSectionCard
              title={t("echoes.sources.cardTitle", "索引与采集范围")}
              subtitle={t("echoes.sources.cardSubUnified", "调整采集来源开关后，点击底部保存栏统一落盘生效；仅只读扫描并建立本地检索索引，绝不改动原记录。")}
              dirty={loaded && sourcesDraft.dirty}
              actions={
                <>
                  <Button
                    size="small"
                    variant="primary"
                    busy={syncingScope === "all"}
                    disabled={!loaded || ((syncingScope !== null || manualSyncBusy) && syncingScope !== "all")}
                    onClick={() => void onSyncScope({ scopeKey: "all" })}
                  >
                    {t("echoes.sources.syncAll", "同步搜索索引")}
                  </Button>
                  <Button
                    size="small"
                    busy={syncingScope === "force"}
                    disabled={!loaded || ((syncingScope !== null || manualSyncBusy) && syncingScope !== "force")}
                    onClick={() => void onSyncScope({ scopeKey: "force", force: true })}
                  >
                    {t("echoes.sources.forceRebuild", "强制重建索引")}
                  </Button>
                  <Button
                    size="small"
                    variant="danger"
                    disabled={status.index.totalEntries === 0 && !status.index.corruptWarning}
                    onClick={() => setConfirmClearAll(true)}
                  >
                    {t("echoes.sources.clearCache", "清空本地缓存")}
                  </Button>
                </>
              }
            >
              <PropList
                items={[
                  { label: t("echoes.sources.totalIndexed", "已索引会话"), value: `${status.index.totalEntries}` },
                  { label: t("echoes.sources.lastIndexed", "最近索引时间"), value: shortTime(status.index.lastIndexedAt) },
                  { label: t("echoes.sources.enabledWs", "启用工作区会话"), value: `${enabledWorkspaces} / ${status.workspaces.length}` },
                  {
                    label: t("echoes.sources.nativeScan", "原生 CLI 会话采集"),
                    value: sourcesDraft.draft.includeNative
                      ? `${enabledTargets} / ${status.targets.length}`
                      : t("echoes.filter.disabled", "已停用"),
                  },
                ]}
              />

              <div className="echoes-sources-toggles" data-echoes-source-toggles="">
                <label className="sp-check">
                  <input
                    type="checkbox"
                    checked={sourcesDraft.draft.includeStandalone}
                    disabled={!loaded || savingSources}
                    onChange={(e) => {
                      if (!loaded) return;
                      sourcesDraft.patchDraft({ includeStandalone: e.target.checked });
                    }}
                  />
                  <span>{t("echoes.sources.includeStandalone", "采集独立会话")}</span>
                </label>
                <label className="sp-check">
                  <input
                    type="checkbox"
                    checked={sourcesDraft.draft.includeNative}
                    disabled={!loaded || savingSources}
                    onChange={(e) => {
                      if (!loaded) return;
                      sourcesDraft.patchDraft({ includeNative: e.target.checked });
                    }}
                  />
                  <span>{t("echoes.sources.includeNative", "采集原生 CLI 会话")}</span>
                </label>
              </div>
            </ConfigSectionCard>
          </div>

          <div className="echoes-sources-filter-wrap">
            <FilterBar
              state={filterState}
              onChange={setFilterState}
              fields={filterFields}
              mode="list"
              searchPlaceholder={t("echoes.sources.filterPh", "筛选来源…")}
              resultCount={visibleCards.length}
              density={density}
              onDensityChange={setDensity}
            />
          </div>

          <div className="echoes-sources-grid" ref={gridRef}>
            <WorkbenchList
              items={visibleCards}
              getKey={(card) => card.key}
              mode="list"
              density={density}
              role="list"
              onOpen={onViewSessions}
              card={buildCard}
              loading={!loaded && visibleCards.length === 0}
              loadingLabel={t("echoes.sources.loadingTitle", "正在读取来源配置…")}
              ariaLabel={t("echoes.sources.listAria", "会话来源列表")}
              empty={
                <EmptyState
                  inline
                  text={hasActiveFilters(filterState) ? t("echoes.sessions.emptyFiltered", "当前筛选条件下暂无匹配会话。") : t("echoes.sessions.emptyAll", "当前来源范围内暂无会话记录。")}
                  actions={
                    hasActiveFilters(filterState) ? (
                      <Button size="small" variant="quiet" onClick={() => setFilterState(resetFilterState(filterState))}>
                        {t("echoes.sessions.resetFilter", "重置筛选")}
                      </Button>
                    ) : undefined
                  }
                />
              }
            />
          </div>

          <PageSaveBar
            mode="edit"
            dirty={loaded && sourcesDraft.dirty}
            saving={savingSources}
            canSave={loaded && !savingSources}
            dirtySections={loaded ? dirtySections : []}
            errorText={saveError}
            changeToken={sourcesDraft.changeToken}
            onSave={handleSave}
            onReset={() => {
              setSaveError(null);
              sourcesDraft.reset();
            }}
          />
        </div>
      </div>

      <ConfirmDialog
        open={confirmClearAll}
        title={t("echoes.sources.clearAllTitle", "清空本地全文索引缓存")}
        text={t("echoes.sources.clearAllText", "此操作仅清空本地 index.json 检索缓存（下次可随时重新同步），绝不会修改或删除任何原始会话文件、标签或备注。")}
        confirmLabel={t("echoes.sources.clearAllConfirm", "确认清空")}
        danger
        onCancel={() => setConfirmClearAll(false)}
        onConfirm={() => {
          setConfirmClearAll(false);
          void onClearIndex({});
        }}
      />

      <ConfirmDialog
        open={pendingClearCard !== null}
        title={
          pendingClearCard
            ? t("echoes.sources.clearOneTitle", "清空来源缓存「{name}」", { name: pendingClearCard.title })
            : undefined
        }
        text={t(
          "echoes.sources.clearAllText",
          "此操作仅清空本地 index.json 检索缓存（下次可随时重新同步），绝不会修改或删除任何原始会话文件、标签或备注。",
        )}
        confirmLabel={t("echoes.sources.clearAllConfirm", "确认清空")}
        danger
        onCancel={() => setPendingClearCard(null)}
        onConfirm={() => {
          const target = pendingClearCard;
          setPendingClearCard(null);
          if (target) {
            const kinds = sourceKindsForCard(target.kind);
            void onClearIndex({
              ...(target.workspaceId ? { workspaceId: target.workspaceId } : {}),
              ...(target.targetId ? { targetId: target.targetId } : {}),
              ...(kinds.length > 1 ? { sourceKinds: kinds } : { sourceKind: target.kind }),
            });
          }
        }}
      />
    </div>
  );
});
