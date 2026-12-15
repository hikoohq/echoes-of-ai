import { memo, useMemo, useState } from "react";
import {
  ActionMenu,
  Button,
  ConfigSectionCard,
  ConfirmDialog,
  EmptyState,
  FilterBar,
  Notice,
  PropList,
  SaveBoundaryPill,
  WorkbenchList,
  EMPTY_FILTER_STATE,
  hasActiveFilters,
  resetFilterState,
  useCardDensity,
  useUiLocale,
  type FilterField,
  type FilterState,
  type WorkbenchCardProps,
} from "@hikoo-core/ai-weaver-ui/react";
import {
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
  globalNativeOff?: boolean;
  indexedCount: number;
  lastIndexedAt?: string;
}

export interface SourcesTabProps {
  status: EchoSourcesStatusResponse;
  syncingScope: string | null;
  savingSources: boolean;
  onUpdateSources: (patch: Partial<Omit<EchoSourcesConfig, "specVersion">>) => Promise<void>;
  onToggleSource: (target: SourceCardTarget, nextEnabled: boolean) => Promise<void>;
  onSyncScope: (params: {
    scopeKey: string;
    workspaceId?: string;
    targetId?: string;
    sourceKind?: SourceKind;
    force?: boolean;
  }) => Promise<void>;
  onClearIndex: (params: {
    workspaceId?: string;
    targetId?: string;
    sourceKind?: SourceKind;
  }) => Promise<void>;
  onViewSessions: (target: SourceCardTarget) => void;
}

export const SourcesTab = memo(function SourcesTab({
  status,
  syncingScope,
  savingSources,
  onUpdateSources,
  onToggleSource,
  onSyncScope,
  onClearIndex,
  onViewSessions,
}: SourcesTabProps) {
  const locale = useUiLocale();
  const [filterState, setFilterState] = useState<FilterState>(EMPTY_FILTER_STATE);
  const { density, setDensity } = useCardDensity("list");
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [pendingDisableCard, setPendingDisableCard] = useState<SourceCardTarget | null>(null);
  const [pendingClearCard, setPendingClearCard] = useState<SourceCardTarget | null>(null);

  const cards = useMemo<SourceCardTarget[]>(() => {
    const list: SourceCardTarget[] = [
      {
        key: "standalone",
        kind: "standalone",
        title: sourceLabel("standalone"),
        subtitle: t("echoes.sources.standaloneSub", "通过 Hikoo 独立运行的外部记录；停用后仅从列表隐藏并跳过索引。"),
        meta: t("echoes.sources.standaloneMeta", "Hikoo 独立记录"),
        enabled: status.standalone.enabled,
        effectiveEnabled: status.standalone.enabled,
        indexedCount: status.standalone.indexedCount,
        lastIndexedAt: status.standalone.lastIndexedAt,
      },
      ...status.workspaces.map((ws) => ({
        key: `ws:${ws.id}`,
        kind: "workspace" as const,
        title: ws.name,
        subtitle: ws.rootPath,
        meta: t("echoes.sources.wsMeta", "工作区 · {id}", { id: ws.id }),
        workspaceId: ws.id,
        enabled: ws.enabled,
        effectiveEnabled: ws.enabled,
        indexedCount: ws.indexedCount,
        lastIndexedAt: ws.lastIndexedAt,
      })),
      ...status.targets.map((target) => ({
        key: `target:${target.targetId}`,
        kind: "native" as const,
        title: target.targetId,
        subtitle:
          target.harnessNames.length > 0
            ? t("echoes.sources.nativeRegistered", "已登记 AI 引擎：{names}", { names: target.harnessNames.join("、") })
            : t("echoes.sources.nativeOrphan", "当前无已登记 AI 引擎（仅保留本地缓存索引）"),
        meta:
          target.harnessNames.length > 0
            ? t("echoes.sources.nativeMetaReg", "原生 CLI · 已登记 AI 引擎")
            : t("echoes.sources.nativeMetaCache", "原生 CLI · 残留缓存"),
        targetId: target.targetId,
        enabled: target.enabled,
        effectiveEnabled: status.sources.includeNative && target.enabled,
        globalNativeOff: !status.sources.includeNative,
        indexedCount: target.indexedCount,
        lastIndexedAt: target.lastIndexedAt,
      })),
    ];
    return list;
  }, [locale, status]);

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

  const enabledWorkspaces = status.workspaces.filter((w) => w.enabled).length;
  const enabledTargets = status.targets.filter((t) => t.enabled).length;

  const toggleCardEnabled = async (card: SourceCardTarget, nextEnabled: boolean) => {
    await onToggleSource(card, nextEnabled);
  };

  const buildCard = (card: SourceCardTarget): WorkbenchCardProps => {
    const isSyncing = syncingScope === card.key;
    const statusBadge = !card.enabled
      ? { tone: "idle" as const, label: t("echoes.filter.disabled", "已停用") }
      : card.globalNativeOff
        ? { tone: "waiting" as const, label: t("echoes.filter.disabled", "已停用") }
        : { tone: "ok" as const, label: t("echoes.filter.enabled", "已启用") };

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
            disabled={!card.effectiveEnabled || syncingScope !== null}
            onClick={(event) => {
              event.stopPropagation();
              void onSyncScope({
                scopeKey: card.key,
                ...(card.workspaceId ? { workspaceId: card.workspaceId } : {}),
                ...(card.targetId ? { targetId: card.targetId } : {}),
                sourceKind: card.kind,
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
                    disabled: savingSources,
                    onSelect: () => setPendingDisableCard(card),
                  }
                : {
                    id: "enable",
                    label: t("echoes.sources.enable", "启用来源"),
                    disabled: savingSources,
                    onSelect: () => {
                      void toggleCardEnabled(card, true);
                    },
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
          {status.index.corruptWarning && (
            <div className="echoes-sources-notice">
              <Notice tone="warn" title="本地全文索引异常" text={status.index.corruptWarning.message} />
            </div>
          )}

          <div className="echoes-sources-card-wrap">
            <ConfigSectionCard
              title={t("echoes.sources.cardTitle", "索引与采集范围")}
              subtitle={t("echoes.sources.cardSub", "勾选来源开关立即生效；仅只读扫描并建立本地检索索引，绝不改动原记录。")}
              badge={<SaveBoundaryPill state="instant" />}
              actions={
                <>
                  <Button
                    size="small"
                    variant="primary"
                    busy={syncingScope === "all"}
                    disabled={syncingScope !== null && syncingScope !== "all"}
                    onClick={() => void onSyncScope({ scopeKey: "all" })}
                  >
                    {t("echoes.sources.syncAll", "全量同步索引")}
                  </Button>
                  <Button
                    size="small"
                    busy={syncingScope === "force"}
                    disabled={syncingScope !== null && syncingScope !== "force"}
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
                  { label: t("echoes.sources.enabledWs", "启用工作区"), value: `${enabledWorkspaces} / ${status.workspaces.length}` },
                  {
                    label: t("echoes.sources.nativeScan", "原生 CLI 扫描"),
                    value: status.sources.includeNative
                      ? `${enabledTargets} / ${status.targets.length}`
                      : t("echoes.filter.disabled", "已停用"),
                  },
                ]}
              />

              <div className="echoes-sources-toggles">
                <label className="sp-check">
                  <input
                    type="checkbox"
                    checked={status.sources.includeStandalone}
                    disabled={savingSources}
                    onChange={(e) => void onUpdateSources({ includeStandalone: e.target.checked })}
                  />
                  <span>{t("echoes.sources.includeStandalone", "包含独立会话")}</span>
                </label>
                <label className="sp-check">
                  <input
                    type="checkbox"
                    checked={status.sources.includeNative}
                    disabled={savingSources}
                    onChange={(e) => void onUpdateSources({ includeNative: e.target.checked })}
                  />
                  <span>{t("echoes.sources.includeNative", "扫描原生 CLI 历史")}</span>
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

          <div className="echoes-sources-grid">
            <WorkbenchList
              items={visibleCards}
              getKey={(card) => card.key}
              mode="list"
              density={density}
              role="list"
              onOpen={onViewSessions}
              card={buildCard}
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
        open={pendingDisableCard !== null}
        title={
          pendingDisableCard
            ? t("echoes.sources.disableTitle", "停用来源「{name}」", { name: pendingDisableCard.title })
            : undefined
        }
        text={t(
          "echoes.sources.disableConfirmText",
          "停用后仅在列表中隐藏并跳过索引，不修改或删除磁盘文件。确认停用？",
        )}
        confirmLabel={t("echoes.sources.disable", "停用来源")}
        danger
        onCancel={() => setPendingDisableCard(null)}
        onConfirm={() => {
          const target = pendingDisableCard;
          setPendingDisableCard(null);
          if (target) void toggleCardEnabled(target, false);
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
            void onClearIndex({
              ...(target.workspaceId ? { workspaceId: target.workspaceId } : {}),
              ...(target.targetId ? { targetId: target.targetId } : {}),
              sourceKind: target.kind,
            });
          }
        }}
      />
    </div>
  );
});
