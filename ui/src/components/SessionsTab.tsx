import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tr } from "@hikoo-core/ai-weaver-ui";
import {
  ActionableErrorNotice,
  ActionMenu,
  Button,
  ConfirmDialog,
  EmptyState,
  FilterBar,
  ListDetailLayout,
  Notice,
  PaperSelect,
  StatusBadge,
  WorkbenchList,
  hasActiveFilters,
  resetFilterState,
  useCardDensity,
  useUiLocale,
  useViewportTier,
  type FilterField,
  type FilterSortOption,
  type FilterState,
  type ListDetailMode,
  type PaperSelectOption,
  type WorkbenchCardProps,
} from "@hikoo-core/ai-weaver-ui/react";
import { resolveAssistantRoleLabel } from "../../../src/session-display.js";
import {
  findGenerationGroupForKey,
  groupSessionGenerations,
  type SessionGenerationGroup,
} from "../../../src/session-generations.js";
import {
  echoesErrorOverrides,
  itemFromSearchHit,
  matchFieldLabel,
  resolveHarnessDisplayName,
  resolveWorkspaceMemberName,
  shortTime,
  sourceLabel,
  type EchoCatalogResponse,
  type EchoHistoryResponse,
  type EchoIndexState,
  type EchoSearchHit,
  type EchoSessionItem,
  type EchoWarning,
  type SourceKind,
} from "../echoes-types.js";
import {
  buildEchoWarningsSignature,
  formatEchoWarningMessage,
  resolveEchoSessionTitle,
} from "../echoes-session-display.js";
import { t } from "../i18n.js";
import { SessionDetailPane } from "./SessionDetailPane.js";

interface SessionCardEntry {
  group: SessionGenerationGroup<EchoSessionItem>;
  item: EchoSessionItem;
  openKey: string;
  allGroupTags: string[];
  hit?: EchoSearchHit;
  matchedGenNumber?: number;
  cacheOnly: boolean;
}

type PendingNavigation =
  | { kind: "select"; key: string }
  | { kind: "back" };

export interface SessionsTabProps {
  items: readonly EchoSessionItem[];
  searchHits: readonly EchoSearchHit[] | null;
  searchLoading?: boolean;
  searchError?: unknown;
  onRetrySearch?: () => void;
  warnings: readonly EchoWarning[];
  allTags: readonly string[];
  catalog: EchoCatalogResponse;
  filterState: FilterState;
  onFilterChange: (next: FilterState) => void;
  selectedKey: string;
  selectedItem: EchoSessionItem | null;
  cacheOnly: boolean;
  cachedSnippet?: string;
  history: EchoHistoryResponse | null;
  listLoading?: boolean;
  historyLoading: boolean;
  loadingMore: boolean;
  historyError: unknown;
  desktopMode: ListDetailMode;
  onDesktopModeChange: (mode: ListDetailMode) => void;
  mobileView: "list" | "detail";
  onMobileViewChange: (view: "list" | "detail") => void;
  syncingIndex: boolean;
  indexState?: EchoIndexState | null;
  onSyncIndex: () => void;
  onForceRebuildIndex: () => void;
  onRefreshList: () => void;
  onSelectSession: (echoKey: string) => void;
  onClearSelection?: () => void;
  sessionResetSeq?: number;
  onNoteDirtyChange?: (dirty: boolean) => void;
  onRefreshHistory: (echoKey: string) => void;
  onLoadMoreHistory: (echoKey: string, oldestId: string) => void;
  onSaveMeta: (echoKey: string, patch: { tags?: string[]; note?: string }) => Promise<void>;
  onContinueItem: (item: EchoSessionItem) => void;
  onResumeCliItem?: (item: EchoSessionItem) => void;
  onHandoffItem: (item: EchoSessionItem) => void;
  onRelayItem?: (item: EchoSessionItem) => void;
  relayAvailable?: boolean;
  onDistillItems?: (items: EchoSessionItem[]) => void;
  onOpenSources?: () => void;
}

const TIME_RANGE_MS: Record<string, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

const MATCH_FIELD_RANK: Readonly<Record<EchoSearchHit["matchField"], number>> = {
  title: 4,
  tag: 3,
  note: 2,
  content: 1,
};

const getEchoKey = (item: EchoSessionItem) => item.echoKey;

function compareTimestampDesc(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  const aValid = Number.isFinite(ta);
  const bValid = Number.isFinite(tb);
  if (aValid && bValid && ta !== tb) return tb - ta;
  if (aValid !== bValid) return bValid ? 1 : -1;
  return b.localeCompare(a);
}

export const SessionsTab = memo(function SessionsTab({
  items,
  searchHits,
  searchLoading = false,
  searchError = null,
  onRetrySearch,
  warnings,
  allTags,
  catalog,
  filterState,
  onFilterChange,
  selectedKey,
  selectedItem,
  cacheOnly,
  cachedSnippet,
  history,
  listLoading = false,
  historyLoading,
  loadingMore,
  historyError,
  desktopMode,
  onDesktopModeChange,
  mobileView,
  onMobileViewChange,
  syncingIndex,
  indexState = null,
  onSyncIndex,
  onForceRebuildIndex,
  onRefreshList,
  onSelectSession,
  onClearSelection,
  sessionResetSeq = 0,
  onNoteDirtyChange,
  onRefreshHistory,
  onLoadMoreHistory,
  onSaveMeta,
  onContinueItem,
  onResumeCliItem,
  onHandoffItem,
  onRelayItem,
  relayAvailable = false,
  onDistillItems,
  onOpenSources,
}: SessionsTabProps) {
  const tier = useViewportTier();
  const locale = useUiLocale();
  const effectiveView: ListDetailMode = tier === "mobile" ? mobileView : desktopMode;
  const { density, setDensity } = useCardDensity(effectiveView);
  const noteDirtyRef = useRef(false);
  const [pendingNav, setPendingNav] = useState<PendingNavigation | null>(null);
  const [resetToTranscriptSeq, setResetToTranscriptSeq] = useState(0);
  const [dismissedWarningSig, setDismissedWarningSig] = useState("");

  const handleNoteDirtyChange = useCallback(
    (dirty: boolean) => {
      noteDirtyRef.current = dirty;
      onNoteDirtyChange?.(dirty);
    },
    [onNoteDirtyChange],
  );

  const sorts = useMemo<readonly FilterSortOption[]>(
    () => [
      { value: "updated", label: t("echoes.sort.updated", "最近更新") },
      { value: "title", label: t("echoes.sort.title", "按标题") },
    ],
    [locale],
  );

  const itemsByKey = useMemo(() => new Map(items.map((item) => [item.echoKey, item])), [items]);

  const filterFields = useMemo<FilterField[]>(() => {
    const targetIds = new Set<string>(catalog.harnesses.map((h) => h.targetId).filter((v) => v.trim()));
    for (const item of items) {
      if (item.targetId.trim()) targetIds.add(item.targetId.trim());
    }
    const targetOptions = [...targetIds]
      .map((id) => ({ value: id, label: resolveHarnessDisplayName(catalog, id, undefined, id) ?? id }))
      .sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));

    const workspaceMap = new Map(catalog.workspaces.map((w) => [w.id, w.name]));
    for (const item of items) {
      if (item.workspaceId && !workspaceMap.has(item.workspaceId)) {
        workspaceMap.set(item.workspaceId, item.workspaceName ?? item.workspaceId);
      }
    }
    const workspaceOptions = [...workspaceMap.entries()]
      .sort((a, b) => a[1].localeCompare(b[1], "zh-CN"))
      .map(([id, name]) => ({ value: id, label: name }));

    const selectedTags = filterState.values.tags ?? [];
    const tagSet = new Set([...allTags, ...selectedTags]);
    const tagOptions = [...tagSet].sort().map((tag) => ({ value: tag, label: `#${tag}` }));

    const sourceOptions: Array<{ value: SourceKind; label: string }> = [
      { value: "workspace", label: sourceLabel("workspace") },
      { value: "relay", label: sourceLabel("relay") },
      { value: "standalone", label: sourceLabel("standalone") },
      { value: "native", label: sourceLabel("native") },
    ];

    const fields: FilterField[] = [
      { id: "sourceKind", label: t("echoes.filter.source", "来源"), quick: true, multiple: true, options: sourceOptions },
    ];
    if (targetOptions.length > 0) {
      fields.push({ id: "targetId", label: t("echoes.filter.harness", "AI 引擎"), options: targetOptions });
    }
    if (workspaceOptions.length > 0) {
      fields.push({ id: "workspaceId", label: t("echoes.filter.workspace", "工作区"), options: workspaceOptions });
    }
    if (tagOptions.length > 0) {
      fields.push({ id: "tags", label: t("echoes.filter.tags", "我的标签"), multiple: true, options: tagOptions });
    }
    fields.push({
      id: "timeRange",
      label: t("echoes.filter.timeRange", "时间范围"),
      options: [
        { value: "24h", label: t("echoes.filter.24h", "近 24 小时") },
        { value: "7d", label: t("echoes.filter.7d", "近 7 天") },
        { value: "30d", label: t("echoes.filter.30d", "近 30 天") },
      ],
    });
    return fields;
  }, [allTags, catalog.harnesses, catalog.workspaces, filterState.values.tags, items, locale]);

  const sourceKindFilters = (filterState.values.sourceKind ?? []).filter(Boolean) as SourceKind[];
  const sourceKindFiltersKey = sourceKindFilters.join("\u0000");
  const workspaceIdFilter = filterState.values.workspaceId?.[0] ?? "";
  const targetIdFilter = filterState.values.targetId?.[0] ?? "";
  const timeRangeFilter = filterState.values.timeRange?.[0] ?? "";
  const selectedTagFilter = filterState.values.tags ?? [];
  const selectedTagFilterKey = selectedTagFilter.join("\u0000");
  const sortBy = filterState.sort || "updated";

  const allGroups = useMemo(() => {
    const pool: EchoSessionItem[] = [...items];
    const seenKeys = new Set<string>(items.map(getEchoKey));
    if (searchHits) {
      for (const hit of searchHits) {
        if (!seenKeys.has(hit.echoKey)) {
          seenKeys.add(hit.echoKey);
          pool.push(itemFromSearchHit(hit));
        }
        for (const sibling of hit.cachedGenerations ?? []) {
          if (!seenKeys.has(sibling.echoKey)) {
            seenKeys.add(sibling.echoKey);
            pool.push(sibling);
          }
        }
      }
    }
    return groupSessionGenerations(pool, getEchoKey);
  }, [items, searchHits]);

  const groupByEchoKey = useMemo(() => {
    const map = new Map<string, SessionGenerationGroup<EchoSessionItem>>();
    for (const group of allGroups) {
      for (const gen of group.generations) {
        map.set(gen.echoKey, group);
      }
    }
    return map;
  }, [allGroups]);

  const isSearching = Boolean(filterState.query.trim());

  const rows = useMemo<SessionCardEntry[]>(() => {
    if (isSearching && !searchHits) {
      return [];
    }
    const activeTags = selectedTagFilterKey ? selectedTagFilterKey.split("\u0000") : [];
    const cutoffMs = timeRangeFilter && TIME_RANGE_MS[timeRangeFilter] ? Date.now() - TIME_RANGE_MS[timeRangeFilter] : 0;

    const activeSourceKinds = sourceKindFiltersKey ? (sourceKindFiltersKey.split("\u0000") as SourceKind[]) : [];
    const matchesGroupFilters = (group: SessionGenerationGroup<EchoSessionItem>) => {
      if (activeSourceKinds.length > 0 && !group.generations.some((g) => activeSourceKinds.includes(g.sourceKind))) {
        return false;
      }
      if (workspaceIdFilter && !group.generations.some((g) => g.workspaceId === workspaceIdFilter)) {
        return false;
      }
      if (targetIdFilter && !group.generations.some((g) => g.targetId === targetIdFilter)) {
        return false;
      }
      if (activeTags.length > 0 && !group.generations.some((g) => activeTags.some((tag) => g.tags.includes(tag)))) {
        return false;
      }
      if (cutoffMs > 0) {
        const hitRange = group.generations.some((g) => {
          const ts = Date.parse(g.updatedAt ?? g.createdAt ?? "");
          return Number.isFinite(ts) && ts >= cutoffMs;
        });
        if (!hitRange) return false;
      }
      return true;
    };

    const collectGroupTags = (group: SessionGenerationGroup<EchoSessionItem>): string[] => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const gen of group.generations) {
        for (const tag of gen.tags) {
          if (!seen.has(tag)) {
            seen.add(tag);
            out.push(tag);
          }
        }
      }
      return out;
    };

    let entries: SessionCardEntry[];
    if (searchHits) {
      const bestByGroup = new Map<
        string,
        { group: SessionGenerationGroup<EchoSessionItem>; hit: EchoSearchHit; matchedIdx: number }
      >();
      for (const hit of searchHits) {
        const group = groupByEchoKey.get(hit.echoKey);
        if (!group) continue;
        const matchedIdx = group.generations.findIndex((g) => g.echoKey === hit.echoKey);
        const existing = bestByGroup.get(group.groupKey);
        if (!existing) {
          bestByGroup.set(group.groupKey, { group, hit, matchedIdx });
          continue;
        }
        const rankDiff = MATCH_FIELD_RANK[hit.matchField] - MATCH_FIELD_RANK[existing.hit.matchField];
        const tsDiff =
          rankDiff === 0
            ? compareTimestampDesc(hit.updatedAt ?? "", existing.hit.updatedAt ?? "")
            : 0;
        const isBetter =
          rankDiff > 0 ||
          (rankDiff === 0 && tsDiff < 0) ||
          (rankDiff === 0 && tsDiff === 0 && matchedIdx > existing.matchedIdx);
        if (isBetter) {
          bestByGroup.set(group.groupKey, { group, hit, matchedIdx });
        }
      }
      entries = [];
      for (const { group, hit, matchedIdx } of bestByGroup.values()) {
        if (!matchesGroupFilters(group)) continue;
        const liveInGroup = Boolean(hit.live) || group.generations.some((g) => itemsByKey.has(g.echoKey));
        entries.push({
          group,
          item: group.latest,
          openKey: hit.echoKey,
          allGroupTags: collectGroupTags(group),
          hit,
          matchedGenNumber: group.generations.length > 1 && matchedIdx >= 0 ? matchedIdx + 1 : undefined,
          cacheOnly: !liveInGroup,
        });
      }
    } else {
      entries = allGroups.filter(matchesGroupFilters).map((group) => ({
        group,
        item: group.latest,
        openKey: group.latest.echoKey,
        allGroupTags: collectGroupTags(group),
        cacheOnly: false,
      }));
    }

    const sorted = [...entries];
    if (sortBy === "title") {
      sorted.sort((a, b) =>
        resolveEchoSessionTitle(a.item, catalog).localeCompare(resolveEchoSessionTitle(b.item, catalog), "zh-CN"),
      );
    } else {
      sorted.sort((a, b) =>
        compareTimestampDesc(
          a.group.sortTimestamp || a.item.updatedAt || a.item.createdAt || "",
          b.group.sortTimestamp || b.item.updatedAt || b.item.createdAt || "",
        ),
      );
    }
    return sorted;
  }, [
    allGroups,
    catalog,
    groupByEchoKey,
    isSearching,
    itemsByKey,
    searchHits,
    selectedTagFilterKey,
    sortBy,
    sourceKindFiltersKey,
    targetIdFilter,
    timeRangeFilter,
    workspaceIdFilter,
  ]);

  const filtersActive = hasActiveFilters(filterState);

  const selectedEchoKey = selectedItem?.echoKey ?? "";
  const selectedGroupMatch = useMemo(
    () => (selectedEchoKey ? findGenerationGroupForKey(allGroups, selectedEchoKey, getEchoKey) : null),
    [allGroups, selectedEchoKey],
  );
  const selectedGroup = selectedGroupMatch?.group ?? null;
  const selectedGroupKey = selectedGroup?.groupKey ?? "";

  const activeHistory = selectedItem && history && history.echoKey === selectedItem.echoKey ? history : null;
  const historyOldestId = activeHistory?.oldestId;

  const requestSelectSession = useCallback(
    (nextKey: string, options: { resetToTranscript?: boolean } = {}) => {
      if (noteDirtyRef.current && nextKey !== selectedKey) {
        setPendingNav({ kind: "select", key: nextKey });
        return;
      }
      if (nextKey !== selectedKey) {
        onSelectSession(nextKey);
      } else {
        onMobileViewChange("detail");
        if (desktopMode === "list") onDesktopModeChange("split");
        if (options.resetToTranscript && !noteDirtyRef.current) {
          setResetToTranscriptSeq((n) => n + 1);
        }
      }
    },
    [desktopMode, onDesktopModeChange, onMobileViewChange, onSelectSession, selectedKey],
  );

  const handleOpenCard = useCallback(
    (entry: SessionCardEntry) => {
      requestSelectSession(entry.openKey, { resetToTranscript: true });
    },
    [requestSelectSession],
  );

  const handleDetailBack = useCallback(() => {
    if (noteDirtyRef.current) {
      setPendingNav({ kind: "back" });
      return;
    }
    onMobileViewChange("list");
  }, [onMobileViewChange]);

  const handleToggleFullWidth = useCallback(() => {
    onDesktopModeChange(desktopMode === "detail" ? "split" : "detail");
  }, [desktopMode, onDesktopModeChange]);

  const handleDetailRefresh = useCallback(() => {
    if (selectedEchoKey) onRefreshHistory(selectedEchoKey);
  }, [onRefreshHistory, selectedEchoKey]);

  const handleDetailLoadMore = useCallback(() => {
    if (selectedEchoKey && historyOldestId) {
      onLoadMoreHistory(selectedEchoKey, historyOldestId);
    }
  }, [historyOldestId, onLoadMoreHistory, selectedEchoKey]);

  const handleDetailSaveMeta = useCallback(
    (patch: { tags?: string[]; note?: string }) => {
      if (!selectedEchoKey) return Promise.resolve();
      return onSaveMeta(selectedEchoKey, patch);
    },
    [onSaveMeta, selectedEchoKey],
  );

  const handleDetailContinue = useCallback(() => {
    if (selectedItem) onContinueItem(selectedItem);
  }, [onContinueItem, selectedItem]);

  const handleDetailResumeCli = useCallback(() => {
    if (selectedItem && onResumeCliItem) onResumeCliItem(selectedItem);
  }, [onResumeCliItem, selectedItem]);

  const handleDetailOpenHandoff = useCallback(() => {
    if (selectedItem) onHandoffItem(selectedItem);
  }, [onHandoffItem, selectedItem]);

  const handleDetailOpenRelay = useCallback(() => {
    if (selectedItem && onRelayItem) onRelayItem(selectedItem);
  }, [onRelayItem, selectedItem]);

  const handleDetailDistill = useCallback(() => {
    if (selectedItem && onDistillItems) onDistillItems([selectedItem]);
  }, [onDistillItems, selectedItem]);

  const generationBar = useMemo(() => {
    if (!selectedGroup || selectedGroup.generations.length <= 1 || !selectedItem) return null;
    const total = selectedGroup.generations.length;
    const activeIdx = selectedGroupMatch?.generationIndex ?? total - 1;
    const isLatest = activeIdx === total - 1;
    const options: PaperSelectOption[] = [];
    for (let i = total - 1; i >= 0; i -= 1) {
      const gen = selectedGroup.generations[i];
      const genNum = i + 1;
      const isGenLatest = i === total - 1;
      const stamp = shortTime(gen.updatedAt ?? gen.createdAt);
      const speaker = resolveAssistantRoleLabel(gen, catalog, { includeSeat: false });
      const descParts = [
        stamp,
        gen.active ? t("echoes.sessions.running", "运行中") : undefined,
        speaker && speaker !== gen.targetId ? speaker : gen.targetId || undefined,
        gen.recordId ? gen.recordId.slice(0, 8) : undefined,
      ].filter(Boolean);
      options.push({
        value: gen.echoKey,
        label: isGenLatest
          ? t("echoes.gen.latestOption", "第 {gen} 代（当前）", { gen: genNum })
          : t("echoes.gen.prevOption", "第 {gen} 代", { gen: genNum }),
        description: descParts.join(" · "),
      });
    }

    return (
      <div className="echoes-gen-bar" data-echoes-gen-bar="" data-gen-count={total}>
        <div className="echoes-gen-bar-lead">
          <StatusBadge tone={isLatest ? "ok" : "waiting"}>
            {isLatest
              ? t("echoes.gen.totalBadge", "共 {count} 代", { count: total })
              : t("echoes.gen.viewingPrev", "回看前代 · 共 {count} 代", { count: total })}
          </StatusBadge>
          <div className="echoes-gen-select-wrap">
            <PaperSelect
              size="small"
              allowEmpty={false}
              hideLabel
              label={t("echoes.gen.switcherLabel", "会话世代")}
              options={options}
              values={[selectedItem.echoKey]}
              onChange={(vals) => {
                const next = vals[0];
                if (next && next !== selectedItem.echoKey) {
                  requestSelectSession(next);
                }
              }}
            />
          </div>
        </div>
        {!isLatest && (
          <Button
            size="small"
            variant="quiet"
            data-action="gen-back-latest"
            onClick={() => requestSelectSession(selectedGroup.latest.echoKey)}
          >
            {t("echoes.gen.backLatest", "回到最新代")}
          </Button>
        )}
      </div>
    );
  }, [catalog, locale, requestSelectSession, selectedGroup, selectedGroupMatch?.generationIndex, selectedItem]);

  const buildCard = ({
    group,
    item,
    allGroupTags,
    hit,
    matchedGenNumber,
    cacheOnly: isCacheOnly,
  }: SessionCardEntry): WorkbenchCardProps => {
    const genCount = group.generations.length;
    const isMultiGen = genCount > 1;
    const speakerName =
      resolveAssistantRoleLabel(item, catalog, { includeSeat: false }) ??
      resolveHarnessDisplayName(catalog, item.targetId, item.harnessId, tr("shared.transcript.assistant", "助手")) ??
      tr("shared.transcript.assistant", "助手");
    const memberName = resolveWorkspaceMemberName(catalog, item.workspaceId, item.memberId);
    const metaParts = [sourceLabel(item.sourceKind), speakerName];
    if (hit) {
      metaParts.push(
        matchedGenNumber
          ? t("echoes.gen.hitGen", "命中第 {gen} 代 · {field}", {
              gen: matchedGenNumber,
              field: matchFieldLabel(hit.matchField),
            })
          : matchFieldLabel(hit.matchField),
      );
    } else if (item.workspaceName) {
      metaParts.push(memberName ? `${item.workspaceName} / ${memberName}` : item.workspaceName);
    }

    const status = group.active
      ? { tone: "working" as const, label: t("echoes.sessions.running", "运行中") }
      : isCacheOnly
        ? { tone: "waiting" as const, label: t("echoes.sessions.cacheOnly", "仅缓存") }
        : undefined;

    const summaryText = hit?.snippet || item.note || item.snippet || item.cwd;
    const badgeText = isMultiGen
      ? t("echoes.gen.totalBadge", "共 {count} 代", { count: genCount })
      : hit
        ? matchFieldLabel(hit.matchField)
        : memberName ?? undefined;

    const metrics: Array<{ label: string; value: string }> = [
      { label: t("echoes.filter.source", "来源"), value: sourceLabel(item.sourceKind) },
      {
        label: t("echoes.filter.harness", "AI 引擎"),
        value: item.targetId
          ? (resolveHarnessDisplayName(catalog, item.targetId, item.harnessId, item.targetId) ?? item.targetId)
          : "—",
      },
    ];
    if (item.workspaceName) {
      metrics.push({ label: t("echoes.filter.workspace", "工作区"), value: item.workspaceName });
    } else if (isCacheOnly) {
      metrics.push({
        label: t("echoes.detail.status", "会话状态"),
        value: t("echoes.sessions.cacheOnly", "仅缓存"),
      });
    } else if (isMultiGen) {
      metrics.push({
        label: t("echoes.gen.switcherLabel", "会话世代"),
        value: t("echoes.gen.totalBadge", "共 {count} 代", { count: genCount }),
      });
    }

    const updatedText = shortTime(group.sortTimestamp || item.updatedAt || item.createdAt);
    return {
      title: resolveEchoSessionTitle(item, catalog),
      meta: metaParts.join(" · "),
      status,
      badge: badgeText,
      summary: summaryText,
      showCompactSummary: Boolean(summaryText),
      tags: allGroupTags,
      metrics,
      updated: updatedText,
      showCompactFooter: Boolean(updatedText && updatedText !== "—"),
    };
  };

  const isBackgroundIndexing = Boolean(indexState?.running);
  const warningSignature = buildEchoWarningsSignature(warnings);
  const visibleWarning =
    warnings.length > 0 && dismissedWarningSig !== warningSignature ? warnings[0] : null;

  return (
    <div className="echoes-tab-body">
      {visibleWarning && (
        <div className="echoes-top-warnings" data-echoes-warning-banner="true">
          <Notice
            tone="info"
            text={formatEchoWarningMessage(visibleWarning, catalog)}
            actions={
              <Button
                size="small"
                variant="quiet"
                data-action="dismiss-warning"
                onClick={() => setDismissedWarningSig(warningSignature)}
              >
                {t("echoes.warnings.dismiss", "关闭")}
              </Button>
            }
          />
        </div>
      )}

      <div className="echoes-sessions-shell">
        <div className="echoes-sessions-main">
          <ListDetailLayout
            className="echoes-instrument"
            persistKey="echoes.sessions"
            listTitle={t("echoes.sessions.listTitle", "会话记录")}
            listCount={rows.length}
            workbench
            resizable
            snapDistance={120}
            splitShare={tier === "tablet" ? 42 : 33}
            mode={desktopMode}
            onModeChange={onDesktopModeChange}
            mobileView={mobileView}
            listActions={
              <>
                <Button size="small" variant="quiet" onClick={onRefreshList}>
                  {t("echoes.sessions.refresh", "刷新")}
                </Button>
                <ActionMenu
                  buttonSize="small"
                  align="end"
                  ariaLabel={t("echoes.sessions.indexMenu", "索引选项")}
                  items={[
                    {
                      id: "refresh-index",
                      label: syncingIndex
                        ? t("echoes.sources.syncing", "同步中…")
                        : t("echoes.sessions.refreshIndex", "同步搜索索引"),
                      disabled: syncingIndex,
                      onSelect: onSyncIndex,
                    },
                    {
                      id: "force-rebuild-index",
                      label: t("echoes.sessions.forceRebuildIndex", "强制重建索引"),
                      disabled: syncingIndex,
                      separatorBefore: true,
                      onSelect: onForceRebuildIndex,
                    },
                  ]}
                />
              </>
            }
            listToolbar={
              <>
                <FilterBar
                  state={filterState}
                  onChange={onFilterChange}
                  fields={filterFields}
                  sorts={sorts}
                  quickLimit={1}
                  searchPlaceholder={t("echoes.sessions.searchPh", "检索会话…")}
                  resultCount={rows.length}
                  density={density}
                  onDensityChange={setDensity}
                />
                {items.length === 0 && !listLoading && !isSearching && !filtersActive && (
                  <p className="sp-meta" data-echoes-dynamic-filter-hint="true">
                    {t(
                      "echoes.sessions.filterDynamicHint",
                      "接入引擎或同步会话后，将自动出现按工作区、AI 引擎与标签筛选。",
                    )}
                  </p>
                )}
              </>
            }
            list={
              <WorkbenchList
                items={rows}
                getKey={(entry) => entry.group.groupKey}
                selectedKey={selectedGroupKey}
                density={density}
                onOpen={handleOpenCard}
                card={buildCard}
                loading={(listLoading || (isSearching && searchLoading)) && rows.length === 0}
                loadingLabel={
                  isSearching && searchLoading
                    ? t("echoes.sessions.searchLoading", "正在检索会话…")
                    : t("echoes.sessions.listLoading", "正在读取会话记录…")
                }
                ariaLabel={t("echoes.sessions.listAria", "会话记录列表")}
                empty={
                  isSearching && Boolean(searchError) ? (
                    <ActionableErrorNotice
                      error={searchError}
                      title={t("echoes.sessions.searchErrTitle", "搜索会话失败")}
                      overrides={echoesErrorOverrides()}
                      onRetry={onRetrySearch ?? onRefreshList}
                    />
                  ) : (
                    <EmptyState
                      inline
                      text={
                        isSearching
                          ? isBackgroundIndexing
                            ? t(
                                "echoes.sessions.emptySearchIndexing",
                                "暂无匹配结果，后台仍在整理历史索引，可稍后再试或更换关键词。",
                              )
                            : t(
                                "echoes.sessions.emptySearch",
                                "没有命中该关键词的会话，可更换关键词或刷新索引后再试。",
                              )
                          : filtersActive
                            ? t("echoes.sessions.emptyFiltered", "当前筛选条件下暂无匹配会话。")
                            : t("echoes.sessions.emptyAll", "当前来源范围内暂无会话记录。")
                      }
                      actions={
                        isSearching || filtersActive ? (
                          <>
                            {isSearching && !isBackgroundIndexing && (
                              <Button
                                size="small"
                                variant="quiet"
                                busy={syncingIndex}
                                disabled={syncingIndex}
                                onClick={onSyncIndex}
                              >
                                {t("echoes.sessions.refreshIndex", "同步搜索索引")}
                              </Button>
                            )}
                            {filtersActive && (
                              <Button
                                size="small"
                                variant="quiet"
                                onClick={() => onFilterChange(resetFilterState(filterState))}
                              >
                                {t("echoes.sessions.resetFilter", "重置筛选")}
                              </Button>
                            )}
                          </>
                        ) : tier === "mobile" && onOpenSources ? (
                          <Button size="small" variant="quiet" onClick={onOpenSources}>
                            {t("echoes.guide.s.handoffActionSources", "设置收集范围")}
                          </Button>
                        ) : undefined
                      }
                    />
                  )
                }
              />
            }
            detailSwapKey={selectedItem?.echoKey ?? "empty"}
            detail={
              selectedItem ? (
                <SessionDetailPane
                  key={`${selectedItem.echoKey}:${sessionResetSeq}`}
                  item={selectedItem}
                  catalog={catalog}
                  cacheOnly={cacheOnly}
                  cachedSnippet={cachedSnippet}
                  allTags={allTags}
                  history={history}
                  historyLoading={historyLoading}
                  loadingMore={loadingMore}
                  historyError={historyError}
                  fullWidth={desktopMode === "detail"}
                  onToggleFullWidth={tier !== "mobile" ? handleToggleFullWidth : undefined}
                  generationBar={generationBar}
                  resetToTranscriptSeq={resetToTranscriptSeq}
                  onBack={tier === "mobile" ? handleDetailBack : undefined}
                  onRefresh={handleDetailRefresh}
                  onLoadMore={handleDetailLoadMore}
                  onSaveMeta={handleDetailSaveMeta}
                  onContinue={handleDetailContinue}
                  onResumeCli={
                    onResumeCliItem && (selectedItem.recordId || selectedItem.cwd) ? handleDetailResumeCli : undefined
                  }
                  onOpenHandoff={handleDetailOpenHandoff}
                  onOpenRelay={relayAvailable && onRelayItem ? handleDetailOpenRelay : undefined}
                  onDistill={onDistillItems ? handleDetailDistill : undefined}
                  onNoteDirtyChange={handleNoteDirtyChange}
                />
              ) : (
                <div className="echoes-empty-center">
                  {listLoading && rows.length === 0 ? (
                    <EmptyState
                      center
                      loading
                      loadingText={t("echoes.sessions.listLoading", "正在读取会话记录…")}
                    />
                  ) : (
                    <EmptyState
                      center
                      title={
                        items.length === 0
                          ? t("echoes.sessions.emptyAll", "当前来源范围内暂无会话记录。")
                          : t("echoes.sessions.selectTitle", "选择一条会话回看")
                      }
                      text={
                        items.length === 0
                          ? t(
                              "echoes.sessions.emptyDynamicFiltersHint",
                              "接入本机 AI 引擎或在「来源管理」启用对应会话目录后，此处将自动呈现历史记录及工作区、引擎与标签筛选。",
                            )
                          : t(
                              "echoes.sessions.selectText",
                              "可按来源、AI 引擎、工作区与标签筛选历史对话，支持全文检索、延续会话与跨身份预览交接。",
                            )
                      }
                      actions={
                        items.length === 0 && onOpenSources ? (
                          <Button size="small" variant="primary" onClick={onOpenSources}>
                            {t("echoes.guide.s.handoffActionSources", "设置收集范围")}
                          </Button>
                        ) : tier === "mobile" ? (
                          <Button size="small" onClick={handleDetailBack}>
                            {t("echoes.sessions.backList", "返回列表")}
                          </Button>
                        ) : undefined
                      }
                    />
                  )}
                </div>
              )
            }
          />
        </div>
      </div>

      <ConfirmDialog
        open={pendingNav !== null}
        title={t("echoes.detail.noteDiscardTitle", "放弃未保存的标签与备注？")}
        text={
          pendingNav?.kind === "back"
            ? t("echoes.detail.noteDiscardBackText", "当前会话的标签或备注修改尚未保存，返回列表后会丢失未保存改动。")
            : t("echoes.detail.noteDiscardText", "当前会话的标签或备注修改尚未保存，切换会话后会丢失未保存改动。")
        }
        confirmLabel={
          pendingNav?.kind === "back"
            ? t("echoes.detail.noteDiscardBackConfirm", "放弃并返回")
            : t("echoes.detail.noteDiscardConfirm", "放弃并切换")
        }
        cancelLabel={t("echoes.enqueue.cancel", "取消")}
        danger
        onCancel={() => setPendingNav(null)}
        onConfirm={() => {
          const next = pendingNav;
          noteDirtyRef.current = false;
          onNoteDirtyChange?.(false);
          setPendingNav(null);
          if (!next) return;
          if (next.kind === "back") {
            onClearSelection?.();
            onMobileViewChange("list");
          } else {
            onSelectSession(next.key);
          }
        }}
      />
    </div>
  );
});
