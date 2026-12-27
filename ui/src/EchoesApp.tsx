import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isHistorianFeatureEnabled, type WorkspaceInspectTargetsResult, type WorkspaceTargetMode } from "@hikoo-core/ai-law-contracts";
import { tr } from "@hikoo-core/ai-weaver-ui";
import {
  Button,
  ConfigSectionCard,
  ConfirmDialog,
  EMPTY_FILTER_STATE,
  GuideTriggerButton,
  HistorianDistillDrawer,
  HistorianSessionPicker,
  IdentityQuickLaunchDialog,
  IdentitySelect,
  IdentityWorkbench,
  KnowledgeBrowser,
  PageSaveBar,
  PaperTabs,
  ProgressiveGuidePanel,
  StandaloneSettingsPanel,
  useHostSurface,
  usePageDraftState,
  usePaperToast,
  usePersistedSubView,
  useProgressiveGuideState,
  useUiBridge,
  useUiEvent,
  useUiLocale,
  useUiPreferences,
  type FilterState,
  type GuideStep,
  type HistorianDistillRunParams,
  type HistorianDistillSaveParams,
  type HistorianJobSnapshot,
  type HistorianJobStarted,
  type HistorianSessionPickerItem,
  type HistorianSourceItem,
  type HistorianTierOption,
  type IdentityWorkbenchFocusRequest,
  type IdentityOption,
  type IdentityQuickLaunchResult,
  type KnowledgeEntryDetail,
  type KnowledgeEntrySummary,
  type KnowledgeTier,
  type ListDetailMode,
  type PaperTabItem,
  type WorkspaceQuickCreateInput,
  type WorkspaceQuickCreateResult,
} from "@hikoo-core/ai-weaver-ui/react";
import { CliWorkbench } from "@hikoo-core/ai-weaver-ui/terminal";
import { EmbeddedDistillDrawer } from "./components/EmbeddedDistillDrawer.js";
import { HandoffDrawer, type HandoffModalMode } from "./components/HandoffDrawer.js";
import { SessionsTab } from "./components/SessionsTab.js";
import { SourcesTab, sourceKindsForCard, type SourceCardTarget, type SourcesDraft } from "./components/SourcesTab.js";
import {
  buildOutcomeNotice,
  decodeIdentityKey,
  encodeIdentityKey,
  errorText,
  itemFromSearchHit,
  mergeHistoryPage,
  shouldRefreshSelectedSessionHistory,
  shortTime,
  type EchoCatalogResponse,
  type EchoContinueResponse,
  type EchoEnrichedWorkspace,
  type EchoHandoffToRelayResponse,
  type EchoHistorianConfigResponse,
  type EchoHistoryResponse,
  type EchoIndexClearResponse,
  type EchoIndexState,
  type EchoIndexSyncResponse,
  type EchoListResponse,
  type EchoSearchHit,
  type EchoSearchResponse,
  type EchoSessionItem,
  type EchoSourcesConfig,
  type EchoSourcesStatusResponse,
  type EchoTurnOutcome,
  type EchoWarning,
  type EchoesTabId,
  type HandoffPreviewResponse,
  type SelectedSessionVersionState,
  type ShellFocusPayload,
  type SourceKind,
} from "./echoes-types.js";
import {
  buildDistillIdentityOptions,
  buildDistillSourcesPayload,
  buildEmbeddedDistillTiers,
  buildPickerSessionItems,
  consumeSelfToken,
  formatSyncScopeToast,
  markSelfToken,
  resolveEchoSessionTitle,
  sessionScopeKey,
} from "./echoes-session-display.js";
import { t } from "./i18n.js";
import { buildEchoHistoryRequest, findKnownEchoSessionItem } from "./echoes-history-request.js";
import {
  applyConfirmedMetaToItem,
  reconcileEchoListWithConfirmedMeta,
  recordConfirmedEchoMeta,
  type ConfirmedEchoMetaEntry,
} from "./echoes-meta-reconcile.js";
import {
  buildEchoSearchCriteriaKey,
  IDLE_ECHO_SEARCH_STATE,
  resolveEchoSearchView,
  type EchoSearchState,
} from "./echoes-search-state.js";
import {
  BACKGROUND_INDEX_REFRESH_MS,
  createEchoesRefreshScheduler,
  type EchoesPendingRefresh,
  type EchoesRefreshFlags,
} from "./echoes-refresh-scheduler.js";

const DEFAULT_SOURCES: EchoSourcesConfig = {
  specVersion: "1",
  includeStandalone: true,
  includeNative: true,
  disabledWorkspaces: [],
  disabledTargets: [],
};
const DEFAULT_SOURCES_STATUS: EchoSourcesStatusResponse = {
  sources: DEFAULT_SOURCES,
  index: { totalEntries: 0 },
  workspaces: [],
  targets: [],
  standalone: { enabled: true, indexedCount: 0 },
};
const DEFAULT_CATALOG: EchoCatalogResponse = { workspaces: [], harnesses: [], identities: [] };
const MAX_DISTILL_SESSIONS = 20;
const RELEVANT_OPENDATA_KINDS = new Set(["workspace", "identity", "harness"]);
const ECHOES_TABS_ALL: readonly EchoesTabId[] = [
  "sessions",
  "sources",
  "knowledge",
  "identities",
  "cli-workbench",
  "settings",
];
const ECHOES_TABS_NO_HISTORIAN: readonly EchoesTabId[] = [
  "sessions",
  "sources",
  "identities",
  "cli-workbench",
  "settings",
];
const STANDALONE_ONLY_ECHOES_TABS = new Set<EchoesTabId>([
  "knowledge",
  "identities",
  "cli-workbench",
  "settings",
]);

type ActiveHandoff = { open: boolean; mode: HandoffModalMode; item: EchoSessionItem } | null;

type OpenDataChangedPayload = {
  kind?: string;
  resourceKind?: string;
  id?: string;
};

export function EchoesApp() {
  const historianEnabled = isHistorianFeatureEnabled();
  const bridge = useUiBridge();
  const toast = usePaperToast();
  const surface = useHostSurface();
  const locale = useUiLocale();
  const { preferences } = useUiPreferences();
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;

  const [activeTab, setActiveTab] = usePersistedSubView<EchoesTabId>(
    "hikoo.subview.echoes.tab",
    historianEnabled ? ECHOES_TABS_ALL : ECHOES_TABS_NO_HISTORIAN,
    "sessions",
  );
  const [items, setItems] = useState<EchoSessionItem[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<EchoWarning[]>([]);
  const [sourcesStatus, setSourcesStatus] = useState<EchoSourcesStatusResponse>(DEFAULT_SOURCES_STATUS);
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const [sourcesLoadError, setSourcesLoadError] = useState<unknown>(null);
  const [catalog, setCatalog] = useState<EchoCatalogResponse>(DEFAULT_CATALOG);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [listLoading, setListLoading] = useState(true);
  const [loadedOnce, setLoadedOnce] = useState(false);

  const [filterState, setFilterState] = useState<FilterState>(EMPTY_FILTER_STATE);
  const [searchState, setSearchState] = useState<EchoSearchState>(IDLE_ECHO_SEARCH_STATE);
  const [searchRev, setSearchRev] = useState(0);

  const [selectedKey, setSelectedKey] = useState("");
  const [history, setHistory] = useState<EchoHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [historyError, setHistoryError] = useState<unknown>(null);

  const [desktopMode, setDesktopMode] = useState<ListDetailMode>("split");
  const [mobileView, setMobileView] = useState<"list" | "detail">("list");
  const [handoffModal, setHandoffModal] = useState<ActiveHandoff>(null);
  const [resumeCliItem, setResumeCliItem] = useState<EchoSessionItem | null>(null);
  const [cliRunningCount, setCliRunningCount] = useState(0);
  const [cliFocusTerminalId, setCliFocusTerminalId] = useState<string | null>(null);
  const [distillTargets, setDistillTargets] = useState<EchoSessionItem[]>([]);
  const [distillOpen, setDistillOpen] = useState(false);
  const [pickerSessions, setPickerSessions] = useState<EchoSessionItem[] | null>(null);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [activeDistillJobId, setActiveDistillJobId] = useState<string | null>(null);
  const [activeDistillJob, setActiveDistillJob] = useState<HistorianJobSnapshot | null>(null);
  const [activeDistillTarget, setActiveDistillTarget] = useState<{ tier: KnowledgeTier; repoId?: string } | null>(null);
  const [distillExistingEntries, setDistillExistingEntries] = useState<KnowledgeEntrySummary[]>([]);
  const [knowledgeEntries, setKnowledgeEntries] = useState<KnowledgeEntrySummary[]>([]);
  const [knowledgeLoading, setKnowledgeLoading] = useState(false);
  const [knowledgeHighlight, setKnowledgeHighlight] = useState<{
    tier: KnowledgeTier;
    repoId?: string;
    relativePath: string;
  } | null>(null);
  const [historianConfig, setHistorianConfig] = useState<EchoHistorianConfigResponse | null>(null);
  const [savingDefaultIdentity, setSavingDefaultIdentity] = useState(false);
  const [syncingScope, setSyncingScope] = useState<string | null>(null);
  const [savingSources, setSavingSources] = useState(false);
  const [indexState, setIndexState] = useState<EchoIndexState | null>(null);

  const historySeqRef = useRef(0);
  const listSeqRef = useRef(0);
  const sourcesSeqRef = useRef(0);
  const searchSeqRef = useRef(0);
  const knowledgeSeqRef = useRef(0);
  const distillEntriesSeqRef = useRef(0);
  const pickerSeqRef = useRef(0);
  const indexEventVersionRef = useRef(0);
  const indexMutationRevRef = useRef(0);
  const quietSearchRevRef = useRef(-1);
  const lastSearchDepsKeyRef = useRef("");
  const selectedKeyRef = useRef(selectedKey);
  selectedKeyRef.current = selectedKey;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const historyRef = useRef(history);
  historyRef.current = history;
  const metaWriteSeqRef = useRef(0);
  const confirmedMetaRef = useRef<Map<string, ConfirmedEchoMetaEntry>>(new Map());
  const activeDistillJobIdRef = useRef(activeDistillJobId);
  activeDistillJobIdRef.current = activeDistillJobId;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const distillOpenRef = useRef(distillOpen);
  distillOpenRef.current = distillOpen;
  const filterQueryRef = useRef(filterState.query);
  filterQueryRef.current = filterState.query;
  const sourcesLoadedRef = useRef(false);
  const sourcesDirtyRef = useRef(false);
  const knowledgeLoadedRef = useRef(false);
  const knowledgeDirtyRef = useRef(false);
  const selfTagEventsRef = useRef<Map<string, number[]>>(new Map());
  const selfMetaEventsRef = useRef<Map<string, number[]>>(new Map());
  const shellVisibleRef = useRef(
    typeof document === "undefined" || document.documentElement.dataset.spViewHidden !== "true",
  );
  const documentHiddenRef = useRef(typeof document !== "undefined" && document.hidden === true);
  const isPageVisible = () => shellVisibleRef.current && !documentHiddenRef.current;
  const activeDistillScopeRef = useRef<string | null>(null);
  const distillJobsCacheRef = useRef<Map<string, HistorianJobSnapshot>>(new Map());
  const lastPanelFocusRef = useRef<HTMLElement | null>(null);
  const wasModalOpenRef = useRef(false);

  const noteDirtyRef = useRef(false);
  const sourcesEditDirtyRef = useRef(false);
  const defaultIdentityDirtyRef = useRef(false);
  const resetDefaultIdentityRef = useRef<() => void>(() => {});
  const [sessionResetSeq, setSessionResetSeq] = useState(0);
  const [sourcesResetSeq, setSourcesResetSeq] = useState(0);
  const [pendingNoteConfirm, setPendingNoteConfirm] = useState<{
    title?: string;
    text: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  const handleSessionNoteDirtyChange = useCallback((dirty: boolean) => {
    noteDirtyRef.current = dirty;
  }, []);

  const handleSourcesDirtyChange = useCallback((dirty: boolean) => {
    sourcesEditDirtyRef.current = dirty;
  }, []);

  const guardCurrentTabLeave = useCallback((action: () => void) => {
    const currentTab = activeTabRef.current;
    if (currentTab === "sessions" && noteDirtyRef.current) {
      setPendingNoteConfirm({
        title: t("echoes.detail.noteDiscardTitle", "放弃未保存的标签与备注？"),
        text: t("echoes.detail.noteDiscardTabText", "当前会话的标签或备注修改尚未保存，切换页签后会丢失未保存改动。"),
        confirmLabel: t("echoes.detail.noteDiscardConfirm", "放弃并切换"),
        onConfirm: () => {
          noteDirtyRef.current = false;
          setSessionResetSeq((n) => n + 1);
          action();
        },
      });
      return;
    }
    if (currentTab === "sources" && sourcesEditDirtyRef.current) {
      setPendingNoteConfirm({
        title: t("echoes.sources.discardTitle", "放弃未保存的来源配置？"),
        text: t("echoes.sources.discardText", "来源管理页有尚未保存的采集开关改动，离开后将丢失这些未保存改动。"),
        confirmLabel: t("echoes.detail.noteDiscardConfirm", "放弃并切换"),
        onConfirm: () => {
          sourcesEditDirtyRef.current = false;
          setSourcesResetSeq((n) => n + 1);
          action();
        },
      });
      return;
    }
    if (currentTab === "knowledge" && defaultIdentityDirtyRef.current) {
      setPendingNoteConfirm({
        title: t("echoes.historian.discardIdentityTitle", "放弃未保存的默认知识提炼身份？"),
        text: t("echoes.historian.discardIdentityText", "默认知识提炼身份修改尚未保存，离开后将恢复原设置。"),
        confirmLabel: t("echoes.detail.noteDiscardConfirm", "放弃并切换"),
        onConfirm: () => {
          resetDefaultIdentityRef.current();
          action();
        },
      });
      return;
    }
    action();
  }, []);

  const modalOpen =
    Boolean(handoffModal?.open) ||
    (historianEnabled && distillOpen) ||
    Boolean(resumeCliItem) ||
    pendingNoteConfirm !== null;

  useEffect(() => {
    document.documentElement.lang = preferences.locale || "zh-CN";
  }, [preferences.locale]);

  useEffect(() => {
    if (modalOpen) {
      wasModalOpenRef.current = true;
    } else if (wasModalOpenRef.current) {
      wasModalOpenRef.current = false;
      const prev = lastPanelFocusRef.current;
      if (prev?.isConnected) prev.focus();
    }
  }, [modalOpen]);

  useEffect(() => {
    if (surface === "embedded" && STANDALONE_ONLY_ECHOES_TABS.has(activeTab)) {
      setActiveTab("sessions");
    }
  }, [activeTab, setActiveTab, surface]);

  const sourceKindFilters = (filterState.values.sourceKind ?? []).filter(Boolean) as SourceKind[];
  const sourceKindKey = sourceKindFilters.join(",");
  const targetIdFilter = filterState.values.targetId?.[0] ?? "";
  const workspaceIdFilter = filterState.values.workspaceId?.[0] ?? "";
  const tagsKey = (filterState.values.tags ?? []).join("\u0000");

  const currentSearchCriteriaKey = buildEchoSearchCriteriaKey({
    query: filterState.query,
    sourceKindKey,
    workspaceId: workspaceIdFilter,
    targetId: targetIdFilter,
    tagsKey,
  });
  const activeSearchView = resolveEchoSearchView(searchState, currentSearchCriteriaKey);
  const searchHits = activeSearchView.hits;
  const searchError = activeSearchView.error;
  const searchLoading = activeSearchView.loading;
  const searchHitsRef = useRef(searchHits);
  searchHitsRef.current = searchHits;

  const loadSourcesStatus = useCallback(async (options?: { quiet?: boolean }) => {
    if (!bridge) return;
    const seq = ++sourcesSeqRef.current;
    const seenVer = indexEventVersionRef.current;
    if (!options?.quiet) setSourcesLoadError(null);
    try {
      const next = await bridge.invoke<EchoSourcesStatusResponse>("echoes.sources.status");
      if (seq !== sourcesSeqRef.current) return;
      sourcesLoadedRef.current = true;
      sourcesDirtyRef.current = false;
      setSourcesLoaded(true);
      setSourcesLoadError(null);
      setSourcesStatus(next);
      if (seenVer === indexEventVersionRef.current && next.indexState !== undefined) {
        setIndexState(next.indexState);
      }
    } catch (err) {
      if (seq === sourcesSeqRef.current && !options?.quiet) {
        setSourcesLoadError(err);
      }
    }
  }, [bridge]);

  const loadCatalog = useCallback(async () => {
    if (!bridge) return;
    setCatalogLoading(true);
    try {
      setCatalog(await bridge.invoke<EchoCatalogResponse>("echoes.catalog"));
    } catch (err) {
      toast.push({ tone: "error", text: errorText(err) });
    } finally {
      setCatalogLoading(false);
    }
  }, [bridge, toast]);

  const loadList = useCallback(async (options?: { quiet?: boolean }) => {
    if (!bridge) return;
    const seq = ++listSeqRef.current;
    const seenVer = indexEventVersionRef.current;
    const startMetaSeq = metaWriteSeqRef.current;
    setListLoading(true);
    try {
      // Load full enabled-source records so multi-generation chains stay intact
      // before group-level filtering in SessionsTab (and active note drafts are not unmounted by filters).
      const listRes = await bridge.invoke<EchoListResponse>("echoes.list", {});
      if (seq !== listSeqRef.current) return;
      const reconciled = reconcileEchoListWithConfirmedMeta({
        items: listRes.items,
        listTags: listRes.tags,
        confirmedMeta: confirmedMetaRef.current,
        requestStartSeq: startMetaSeq,
      });
      itemsRef.current = reconciled.items;
      setItems(reconciled.items);
      setAllTags(reconciled.tags);
      setWarnings(listRes.warnings);
      if (seenVer === indexEventVersionRef.current && listRes.indexState !== undefined) {
        setIndexState(listRes.indexState);
      }
      setLoadedOnce(true);
    } catch (err) {
      if (seq === listSeqRef.current) {
        setLoadedOnce(true);
        if (!options?.quiet) toast.push({ tone: "error", text: errorText(err) });
      }
    } finally {
      if (seq === listSeqRef.current) setListLoading(false);
    }
  }, [bridge, toast]);

  const loadHistorianConfig = useCallback(
    async (workspaceId?: string) => {
      if (!bridge) return;
      try {
        const next = await bridge.invoke<EchoHistorianConfigResponse>(
          "echoes.historian.configGet",
          workspaceId ? { workspaceId } : {},
        );
        setHistorianConfig(next);
      } catch {
        // Non-fatal if global historian config is unreadable.
      }
    },
    [bridge],
  );

  const loadKnowledge = useCallback(async () => {
    if (!bridge) return;
    const seq = ++knowledgeSeqRef.current;
    setKnowledgeLoading(true);
    try {
      const res = await bridge.invoke<{ entries: KnowledgeEntrySummary[] }>("echoes.knowledge.list", {
        tier: "global",
      });
      if (seq !== knowledgeSeqRef.current) return;
      knowledgeLoadedRef.current = true;
      knowledgeDirtyRef.current = false;
      setKnowledgeEntries(res.entries);
    } catch (err) {
      if (seq === knowledgeSeqRef.current) toast.push({ tone: "error", text: errorText(err) });
    } finally {
      if (seq === knowledgeSeqRef.current) setKnowledgeLoading(false);
    }
  }, [bridge, toast]);

  const sharedDistillWorkspace = useMemo<EchoEnrichedWorkspace | null>(() => {
    const wsIds = [...new Set(distillTargets.map((item) => item.workspaceId).filter((v): v is string => Boolean(v)))];
    if (wsIds.length !== 1) return null;
    const workspaces = catalog.workspaces as unknown as EchoEnrichedWorkspace[];
    return workspaces.find((w) => w.id === wsIds[0]) ?? null;
  }, [catalog.workspaces, distillTargets]);
  const sharedDistillWorkspaceIdRef = useRef<string | undefined>(undefined);
  sharedDistillWorkspaceIdRef.current = sharedDistillWorkspace?.id;

  const loadDistillExistingEntries = useCallback(async () => {
    if (!bridge) return;
    const seq = ++distillEntriesSeqRef.current;
    try {
      const res = await bridge.invoke<{ entries: KnowledgeEntrySummary[] }>("echoes.knowledge.list", {
        tier: "global",
      });
      if (seq !== distillEntriesSeqRef.current) return;
      setDistillExistingEntries(res.entries);
    } catch (err) {
      if (seq === distillEntriesSeqRef.current) toast.push({ tone: "error", text: errorText(err) });
    }
  }, [bridge, toast]);

  const hydrateDistillJob = useCallback(
    (snap: HistorianJobSnapshot) => {
      distillJobsCacheRef.current.set(snap.jobId, snap);
      if (snap.state === "ready" && !snap.draft && bridge) {
        void bridge
          .invoke<HistorianJobSnapshot>("echoes.historian.jobGet", { jobId: snap.jobId })
          .then((full) => {
            distillJobsCacheRef.current.set(full.jobId, full);
            if (activeDistillJobIdRef.current === full.jobId) setActiveDistillJob(full);
          })
          .catch((err) => {
            if (activeDistillJobIdRef.current === snap.jobId) {
              toast.push({ tone: "error", text: errorText(err) });
            }
          });
        return;
      }
      if (activeDistillJobIdRef.current === snap.jobId) {
        setActiveDistillJob(snap);
      }
    },
    [bridge, toast],
  );

  useEffect(() => {
    void loadCatalog();
    if (historianEnabled) void loadHistorianConfig();
  }, [historianEnabled, loadCatalog, loadHistorianConfig]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (activeTab === "sources" && (!sourcesLoadedRef.current || sourcesDirtyRef.current)) {
      void loadSourcesStatus();
    }
  }, [activeTab, loadSourcesStatus]);

  useEffect(() => {
    if (historianEnabled && activeTab === "knowledge" && surface === "standalone") {
      void loadKnowledge();
      void loadHistorianConfig();
    }
  }, [activeTab, historianEnabled, loadHistorianConfig, loadKnowledge, surface]);

  const loadPickerSessions = useCallback(async () => {
    if (!bridge) return;
    const seq = ++pickerSeqRef.current;
    const startMetaSeq = metaWriteSeqRef.current;
    setPickerLoading(true);
    setPickerError(null);
    try {
      const res = await bridge.invoke<EchoListResponse>("echoes.list", {});
      if (seq !== pickerSeqRef.current) return;
      const reconciled = reconcileEchoListWithConfirmedMeta({
        items: res.items,
        listTags: res.tags,
        confirmedMeta: confirmedMetaRef.current,
        requestStartSeq: startMetaSeq,
        pruneSatisfied: false,
      });
      setPickerSessions(reconciled.items);
    } catch (err) {
      if (seq === pickerSeqRef.current) setPickerError(errorText(err));
    } finally {
      if (seq === pickerSeqRef.current) setPickerLoading(false);
    }
  }, [bridge]);

  useEffect(() => {
    if (!historianEnabled || !distillOpen) return;
    if (surface === "embedded") {
      void loadHistorianConfig(sharedDistillWorkspace?.id);
    } else {
      void loadDistillExistingEntries();
      void loadHistorianConfig();
      void loadPickerSessions();
    }
  }, [distillOpen, historianEnabled, loadDistillExistingEntries, loadHistorianConfig, loadPickerSessions, sharedDistillWorkspace?.id, surface]);

  const flushScheduledRefresh = useCallback((pending: EchoesPendingRefresh) => {
    const quietOpt = pending.quiet ? { quiet: true } : undefined;
    if (pending.catalog) void loadCatalog();
    if (pending.list) void loadList(quietOpt);
    if (pending.sources) {
      if (activeTabRef.current === "sources") void loadSourcesStatus(quietOpt);
      else {
        sourcesSeqRef.current += 1;
        sourcesDirtyRef.current = true;
      }
    }
    if (pending.knowledge) {
      if (activeTabRef.current === "knowledge") void loadKnowledge();
      else {
        knowledgeSeqRef.current += 1;
        knowledgeDirtyRef.current = true;
      }
      if (historianEnabled && distillOpenRef.current && surfaceRef.current === "standalone") {
        void loadDistillExistingEntries();
      }
    }
    if (pending.historian && historianEnabled) {
      void loadHistorianConfig(distillOpenRef.current ? sharedDistillWorkspaceIdRef.current : undefined);
    }
    if (pending.search && filterQueryRef.current.trim()) {
      setSearchRev((r) => {
        const next = r + 1;
        if (pending.quiet) quietSearchRevRef.current = next;
        return next;
      });
    }
  }, [historianEnabled, loadCatalog, loadDistillExistingEntries, loadHistorianConfig, loadKnowledge, loadList, loadSourcesStatus]);

  const flushScheduledRefreshRef = useRef(flushScheduledRefresh);
  flushScheduledRefreshRef.current = flushScheduledRefresh;

  const refreshSchedulerRef = useRef<ReturnType<typeof createEchoesRefreshScheduler> | null>(null);
  if (!refreshSchedulerRef.current) {
    refreshSchedulerRef.current = createEchoesRefreshScheduler({
      isVisible: () => isPageVisible(),
      onFlush: (pending) => flushScheduledRefreshRef.current(pending),
    });
  }

  const scheduleRefresh = useCallback((flags: EchoesRefreshFlags) => {
    refreshSchedulerRef.current?.schedule(flags);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const syncDocumentVisibility = () => {
      documentHiddenRef.current = document.hidden === true;
      refreshSchedulerRef.current?.onVisibilityChange(isPageVisible());
    };
    document.addEventListener("visibilitychange", syncDocumentVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncDocumentVisibility);
      refreshSchedulerRef.current?.dispose();
    };
  }, []);

  useUiEvent<{ visible?: boolean }>("shell.visibility", (payload) => {
    const nextShellVisible = payload?.visible !== false;
    shellVisibleRef.current = nextShellVisible;
    refreshSchedulerRef.current?.onVisibilityChange(nextShellVisible, nextShellVisible);
  });

  const loadHistoryRef = useRef<(echoKey: string, beforeId?: string) => Promise<void>>(async () => undefined);

  const reloadAll = useCallback(() => {
    refreshSchedulerRef.current?.cancelAndClear();
    void loadCatalog();
    void loadList();
    if (activeTabRef.current === "sources") void loadSourcesStatus();
    else {
      sourcesSeqRef.current += 1;
      sourcesDirtyRef.current = true;
    }
    if (activeTabRef.current === "knowledge") void loadKnowledge();
    else {
      knowledgeSeqRef.current += 1;
      knowledgeDirtyRef.current = true;
    }
    if (filterQueryRef.current.trim()) setSearchRev((r) => r + 1);
    if (selectedKeyRef.current) void loadHistoryRef.current(selectedKeyRef.current);
  }, [loadCatalog, loadKnowledge, loadList, loadSourcesStatus]);

  useUiEvent<OpenDataChangedPayload>("opendata.changed", (payload) => {
    if (payload?.kind === "user-tags") {
      if (payload.resourceKind === "session") {
        if (payload.id && consumeSelfToken(selfTagEventsRef.current, payload.id)) return;
        scheduleRefresh({ list: true, search: true });
        return;
      }
      if (payload.resourceKind === "identity" || payload.resourceKind === "harness" || payload.resourceKind === "workspace") {
        scheduleRefresh({ catalog: true });
      }
      return;
    }
    if (payload?.kind && !RELEVANT_OPENDATA_KINDS.has(payload.kind)) return;
    scheduleRefresh({ catalog: true, list: true, sources: true, knowledge: true, search: true });
  });

  useUiEvent<{ workspaceId?: string }>("hikoo.library-of-ai.changed", () => {
    scheduleRefresh({ catalog: true });
  });

  useUiEvent<{ groupChanged?: boolean; listPrefsChanged?: boolean }>("hikoo.as-ai-has-written.changed", (payload) => {
    if (payload?.groupChanged || payload?.listPrefsChanged) {
      scheduleRefresh({ catalog: true });
    }
  });

  useUiEvent<{
    echoKey?: string;
    sourcesChanged?: boolean;
    indexChanged?: boolean;
    indexState?: EchoIndexState;
    sessionChanged?: boolean;
    historianChanged?: boolean;
    knowledgeChanged?: boolean;
    distillJob?: HistorianJobSnapshot;
    completed?: boolean;
    recordId?: string;
    sendError?: string;
    closeWarning?: string;
    deliveryUncertain?: boolean;
    error?: string;
  }>("hikoo.echoes-of-ai.changed", (payload) => {
    if (payload?.indexState !== undefined) {
      indexEventVersionRef.current += 1;
      setIndexState(payload.indexState);
    }
    if (payload?.distillJob) {
      if (historianEnabled) hydrateDistillJob(payload.distillJob);
      return;
    }
    if (payload?.knowledgeChanged) {
      if (historianEnabled) {
        if (!isPageVisible()) {
          scheduleRefresh({ knowledge: true });
        } else if (activeTabRef.current === "knowledge" && surfaceRef.current === "standalone") {
          void loadKnowledge();
        } else {
          knowledgeSeqRef.current += 1;
          knowledgeDirtyRef.current = true;
        }
        if (isPageVisible() && distillOpenRef.current && surfaceRef.current === "standalone") {
          void loadDistillExistingEntries();
        }
      }
      return;
    }
    if (payload?.historianChanged && !payload.sourcesChanged && !payload.indexChanged && !payload.sessionChanged) {
      if (historianEnabled) {
        if (!isPageVisible()) {
          scheduleRefresh({ historian: true });
        } else {
          void loadHistorianConfig(distillOpenRef.current ? sharedDistillWorkspaceIdRef.current : undefined);
        }
      }
      return;
    }
    if (
      payload?.indexState !== undefined &&
      !payload.sourcesChanged &&
      !payload.indexChanged &&
      !payload.sessionChanged &&
      !payload.echoKey &&
      !payload.completed
    ) {
      if (payload.indexState.running === false) {
        refreshSchedulerRef.current?.flushIfPending();
      }
      return;
    }
    if (
      payload?.echoKey &&
      !payload.sourcesChanged &&
      !payload.indexChanged &&
      !payload.sessionChanged &&
      !payload.historianChanged &&
      !payload.completed &&
      consumeSelfToken(selfMetaEventsRef.current, payload.echoKey)
    ) {
      return;
    }
    const isBackgroundIndexRefresh = Boolean(
      payload?.indexChanged &&
        payload.indexState?.mode === "auto" &&
        !payload.sourcesChanged &&
        !payload.sessionChanged &&
        !payload.completed,
    );
    const isRunningAutoIndex = isBackgroundIndexRefresh && payload?.indexState?.running === true;
    scheduleRefresh({
      list: true,
      sources: Boolean(payload?.sourcesChanged || payload?.indexChanged),
      search: true,
      quiet: isBackgroundIndexRefresh,
      ...(isRunningAutoIndex ? { throttleMs: BACKGROUND_INDEX_REFRESH_MS } : {}),
    });
    if (payload?.completed) {
      const sendErr = payload.sendError ?? payload.error;
      if (sendErr) {
        const msg = payload.deliveryUncertain
          ? t(
              "echoes.continue.deliveryUncertain",
              "这次续接没有收到确认，暂时无法判断是否已送达。请先打开原会话查看，确认没收到再重试。",
            )
          : t("echoes.continue.bgFailed", "后台续接未能完成：{error}", { error: errorText(sendErr) });
        toast.push({ tone: "error", text: msg });
      } else if (payload.closeWarning) {
        toast.push({ tone: "warn", text: payload.closeWarning });
      } else {
        toast.push({ tone: "ok", text: t("echoes.continue.bgDone", "后台会话回合已完成，已刷新历史记录。") });
      }
      const targetKey = payload.recordId ? `rec:${payload.recordId}` : selectedKeyRef.current;
      if (targetKey && targetKey === selectedKeyRef.current) {
        void loadHistory(targetKey);
      }
    }
  });

  useUiEvent<ShellFocusPayload>("shell.focus", (payload) => {
    if (!payload) return;
    if (payload.tab === "knowledge") {
      if (!historianEnabled) return;
      if (surfaceRef.current === "embedded") {
        if (bridge) {
          void bridge
            .invoke("shell.navigate", {
              pageId: "written-historian",
              section: "historian",
              tab: "knowledge",
              ...(payload.workspaceId ? { workspaceId: payload.workspaceId } : {}),
              ...(payload.itemId ? { itemId: payload.itemId } : {}),
            })
            .catch(() => {
              setActiveTab("sessions");
            });
        }
        return;
      }
    }
    const focusable = new Set<EchoesTabId>(
      surfaceRef.current === "standalone" && historianEnabled
        ? ["sessions", "sources", "knowledge"]
        : ["sessions", "sources"],
    );
    const nextTab =
      payload.tab && focusable.has(payload.tab as EchoesTabId)
        ? (payload.tab as EchoesTabId)
        : undefined;
    if (payload.workspaceId) {
      const applyWorkspaceFocus = () => {
        if (nextTab) setActiveTab(nextTab);
        setFilterState((prev) => ({
          ...prev,
          values: { ...prev.values, workspaceId: [payload.workspaceId!] },
        }));
      };
      if (nextTab && nextTab !== activeTabRef.current) {
        guardCurrentTabLeave(applyWorkspaceFocus);
      } else {
        applyWorkspaceFocus();
      }
      return;
    }
    if (nextTab && nextTab !== activeTabRef.current) {
      guardCurrentTabLeave(() => setActiveTab(nextTab));
    }
  });

  useEffect(() => {
    const trimmed = filterState.query.trim();
    const depsKey = buildEchoSearchCriteriaKey({
      query: filterState.query,
      sourceKindKey,
      workspaceId: workspaceIdFilter,
      targetId: targetIdFilter,
      tagsKey,
    });
    const sameCriteria = depsKey === lastSearchDepsKeyRef.current;
    lastSearchDepsKeyRef.current = depsKey;
    const quiet = sameCriteria && searchRev === quietSearchRevRef.current;
    if (!bridge || !trimmed) {
      searchSeqRef.current += 1;
      setSearchState(IDLE_ECHO_SEARCH_STATE);
      return;
    }
    const seq = ++searchSeqRef.current;
    const tags = tagsKey ? tagsKey.split("\u0000") : [];
    const activeSourceKinds = sourceKindKey ? (sourceKindKey.split(",") as SourceKind[]) : [];
    if (!sameCriteria) {
      setSearchState({ criteriaKey: depsKey, hits: null, error: null, loading: true });
    } else if (!quiet) {
      setSearchState((prev) => ({
        criteriaKey: depsKey,
        hits: prev.criteriaKey === depsKey && !prev.error ? prev.hits : null,
        error: null,
        loading: true,
      }));
    }
    const runSearch = () => {
      if (!isPageVisible()) {
        scheduleRefresh({ search: true, quiet });
        return;
      }
      const startMetaSeq = metaWriteSeqRef.current;
      void bridge
        .invoke<EchoSearchResponse>("echoes.search", {
          query: trimmed,
          // Server performs complete-group filtering & per-group best-hit dedupe before applying limit,
          // so passing all active filter facets prevents high-volume unmatched groups from crowding out results.
          ...(activeSourceKinds.length > 1
            ? { sourceKinds: activeSourceKinds }
            : activeSourceKinds.length === 1
              ? { sourceKind: activeSourceKinds[0] }
              : {}),
          ...(workspaceIdFilter ? { workspaceId: workspaceIdFilter } : {}),
          ...(targetIdFilter ? { targetId: targetIdFilter } : {}),
          ...(tags.length > 0 ? { tags } : {}),
          limit: 100,
        })
        .then((res) => {
          if (seq !== searchSeqRef.current) return;
          const reconciledHits = res.hits.map((hit) => {
            const confirmed = confirmedMetaRef.current.get(hit.echoKey);
            if (!confirmed) return hit;
            const { item } = applyConfirmedMetaToItem(
              {
                echoKey: hit.echoKey,
                sourceKind: hit.sourceKind,
                targetId: hit.targetId,
                nativeSessionId: hit.nativeSessionId ?? "",
                title: hit.title,
                active: false,
                nodeId: "local",
                indexed: true,
                tags: hit.tags,
                ...(hit.note ? { note: hit.note } : {}),
              },
              confirmed,
              startMetaSeq,
            );
            const nextHit: EchoSearchHit = { ...hit, tags: item.tags };
            if (item.note !== undefined) nextHit.note = item.note;
            else delete nextHit.note;
            return nextHit;
          });
          setSearchState({ criteriaKey: depsKey, hits: reconciledHits, error: null, loading: false });
          setWarnings(res.warnings);
        })
        .catch((err) => {
          if (seq !== searchSeqRef.current) return;
          if (!quiet) toast.push({ tone: "error", text: errorText(err) });
          setSearchState((prev) => {
            if (quiet && prev.criteriaKey === depsKey && prev.hits !== null) {
              return { ...prev, loading: false };
            }
            return { criteriaKey: depsKey, hits: null, error: err, loading: false };
          });
        });
    };
    const timer = window.setTimeout(runSearch, sameCriteria ? 0 : 180);
    return () => window.clearTimeout(timer);
  }, [bridge, filterState.query, sourceKindKey, workspaceIdFilter, targetIdFilter, tagsKey, searchRev, scheduleRefresh, toast]);

  const loadHistory = useCallback(
    async (echoKey: string, beforeId?: string) => {
      if (!bridge || !echoKey) return;
      const seq = ++historySeqRef.current;
      if (beforeId) setLoadingMore(true);
      else {
        setHistoryLoading(true);
        setHistoryError(null);
      }
      try {
        const knownItem = findKnownEchoSessionItem(echoKey, {
          items: itemsRef.current,
          retainedSelected: retainedSelectedRef.current,
          searchHits: searchHitsRef.current,
        });
        const res = await bridge.invoke<EchoHistoryResponse>(
          "echoes.history",
          buildEchoHistoryRequest(echoKey, knownItem, beforeId),
        );
        if (seq !== historySeqRef.current) return;
        setHistory((prev) => mergeHistoryPage(prev, res, beforeId));
      } catch (err) {
        if (seq !== historySeqRef.current) return;
        const msg = errorText(err);
        const hasLoadedHistory = Boolean(historyRef.current && historyRef.current.echoKey === echoKey);
        if (beforeId || hasLoadedHistory) {
          toast.push({ tone: "error", text: msg });
        } else {
          setHistoryError(err);
        }
      } finally {
        if (seq === historySeqRef.current) {
          setHistoryLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [bridge, toast],
  );

  loadHistoryRef.current = loadHistory;

  useUiEvent("throne.reconnected", () => {
    if (!isPageVisible()) {
      scheduleRefresh({ catalog: true, list: true, sources: true, knowledge: true, historian: true, search: true, quiet: false });
      return;
    }
    reloadAll();
  });

  const retainedSelectedRef = useRef<EchoSessionItem | null>(null);
  const retainedSelectedLiveRef = useRef(false);
  const selectedVersionRef = useRef<SelectedSessionVersionState | null>(null);
  const [retainedRev, setRetainedRev] = useState(0);

  const clearSelection = useCallback(() => {
    retainedSelectedRef.current = null;
    retainedSelectedLiveRef.current = false;
    selectedVersionRef.current = null;
    setSelectedKey("");
    setHistory(null);
    setHistoryError(null);
  }, []);

  const selectSession = useCallback(
    (echoKey: string) => {
      const sameSelection = echoKey === selectedKeyRef.current;
      if (!sameSelection) {
        selectedVersionRef.current = null;
        setSelectedKey(echoKey);
        setHistory(null);
        setHistoryError(null);
      }
      setMobileView("detail");
      setDesktopMode((prev) => (prev === "list" ? "split" : prev));
      void loadHistory(echoKey);
    },
    [loadHistory],
  );

  const liveSelectedItem = useMemo(
    () => items.find((i) => i.echoKey === selectedKey) ?? null,
    [items, selectedKey],
  );
  const cachedHit = useMemo(
    () => (!liveSelectedItem && searchHits ? searchHits.find((h) => h.echoKey === selectedKey) ?? null : null),
    [liveSelectedItem, searchHits, selectedKey],
  );
  const cachedSiblingItem = useMemo(() => {
    if (liveSelectedItem || cachedHit || !searchHits || !selectedKey) return null;
    for (const hit of searchHits) {
      const sibling = hit.cachedGenerations?.find((g) => g.echoKey === selectedKey);
      if (sibling) return sibling;
    }
    return null;
  }, [cachedHit, liveSelectedItem, searchHits, selectedKey]);
  const resolvedSelectedItem = useMemo(
    () => liveSelectedItem ?? (cachedHit ? itemFromSearchHit(cachedHit) : cachedSiblingItem),
    [cachedHit, cachedSiblingItem, liveSelectedItem],
  );
  const resolvedSelectedIsLive = Boolean(liveSelectedItem || cachedHit?.live === true);
  if (!selectedKey) {
    retainedSelectedRef.current = null;
    retainedSelectedLiveRef.current = false;
  } else if (resolvedSelectedItem) {
    retainedSelectedRef.current = resolvedSelectedItem;
    retainedSelectedLiveRef.current = resolvedSelectedIsLive;
  }
  const selectedItem = useMemo(() => {
    void retainedRev;
    if (!selectedKey) return null;
    if (resolvedSelectedItem) return resolvedSelectedItem;
    const retained = retainedSelectedRef.current;
    return retained && retained.echoKey === selectedKey ? retained : null;
  }, [resolvedSelectedItem, retainedRev, selectedKey]);
  const selectedIsLive = resolvedSelectedItem ? resolvedSelectedIsLive : retainedSelectedLiveRef.current;

  useEffect(() => {
    const { next, shouldReload } = shouldRefreshSelectedSessionHistory(selectedVersionRef.current, selectedItem);
    selectedVersionRef.current = next;
    if (shouldReload && selectedItem) {
      void loadHistory(selectedItem.echoKey);
    }
  }, [loadHistory, selectedItem]);

  const manualSyncBusy = syncingScope !== null || Boolean(indexState?.running && indexState.mode === "manual");

  const handleSyncScope = useCallback(
    async (params: {
      scopeKey: string;
      workspaceId?: string;
      targetId?: string;
      sourceKind?: SourceKind;
      sourceKinds?: SourceKind[];
      force?: boolean;
    }) => {
      if (!bridge || manualSyncBusy) return;
      const startMutationRev = indexMutationRevRef.current;
      setSyncingScope(params.scopeKey);
      try {
        const res = await bridge.invoke<EchoIndexSyncResponse>("echoes.index.sync", {
          ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
          ...(params.targetId ? { targetId: params.targetId } : {}),
          ...(params.sourceKinds?.length
            ? { sourceKinds: params.sourceKinds }
            : params.sourceKind
              ? { sourceKind: params.sourceKind }
              : {}),
          ...(params.force ? { force: true } : {}),
        });
        if (startMutationRev === indexMutationRevRef.current) {
          toast.push(formatSyncScopeToast(res, locale));
        }
        void loadSourcesStatus();
        void loadList();
        setSearchRev((r) => r + 1);
        if (selectedKeyRef.current) void loadHistory(selectedKeyRef.current);
      } catch (err) {
        if (startMutationRev === indexMutationRevRef.current) {
          const msg = errorText(err);
          toast.push({ tone: "error", text: msg });
        }
      } finally {
        setSyncingScope(null);
      }
    },
    [bridge, loadHistory, loadList, loadSourcesStatus, locale, manualSyncBusy, toast],
  );

  const handleSaveSources = useCallback(
    async (next: SourcesDraft) => {
      if (!bridge || !sourcesLoadedRef.current) return;
      setSavingSources(true);
      try {
        await bridge.invoke<EchoSourcesConfig>("echoes.sources.set", next);
        indexMutationRevRef.current += 1;
        const msg = t("echoes.sources.saved", "来源配置已保存。");
        toast.push({ tone: "ok", text: msg, sound: "knock" });
        await loadSourcesStatus();
        void loadList();
        if (filterQueryRef.current.trim()) setSearchRev((r) => r + 1);
      } catch (err) {
        const msg = errorText(err);
        toast.push({ tone: "error", text: msg });
        throw err;
      } finally {
        setSavingSources(false);
      }
    },
    [bridge, loadList, loadSourcesStatus, toast],
  );

  const handleClearIndex = useCallback(
    async (params: { workspaceId?: string; targetId?: string; sourceKind?: SourceKind; sourceKinds?: SourceKind[] }) => {
      if (!bridge) return;
      try {
        const res = await bridge.invoke<EchoIndexClearResponse>("echoes.index.clear", params);
        indexMutationRevRef.current += 1;
        const msg = t("echoes.index.cleared", "已清缓存 {cleared} 条（余 {remaining}）", {
          cleared: res.cleared,
          remaining: res.remaining,
        });
        toast.push({ tone: "ok", text: msg, sound: "knock" });
        await loadSourcesStatus();
        void loadList();
        setSearchRev((r) => r + 1);
      } catch (err) {
        const msg = errorText(err);
        toast.push({ tone: "error", text: msg });
      }
    },
    [bridge, loadList, loadSourcesStatus, toast],
  );

  const handleContinueItem = useCallback(
    (item: EchoSessionItem) => {
      if (item.sourceKind === "workspace") {
        toast.push({
          tone: "warn",
          title: t("echoes.continue.workspaceTitle", "成员会话需走跨身份交接"),
          text: t("echoes.continue.workspaceText", "项目组成员会话不支持在历史会话中直接续接，请点击「跨身份交接…」开新会话，或在群聊工作台中继续。"),
          action: {
            label: t("echoes.continue.handoffAction", "跨身份交接"),
            onClick: () => setHandoffModal({ open: true, mode: "handoff", item }),
          },
          durationMs: 6000,
        });
        selectSession(item.echoKey);
        return;
      }
      setHandoffModal({
        open: true,
        mode: item.sourceKind === "native" ? "continue-native" : "continue-standalone",
        item,
      });
    },
    [selectSession, toast],
  );

  const handleHandoffItem = useCallback((item: EchoSessionItem) => {
    setHandoffModal({ open: true, mode: "handoff", item });
  }, []);

  const handleRelayItem = useCallback((item: EchoSessionItem) => {
    setHandoffModal({ open: true, mode: "relay", item });
  }, []);

  const handleSaveMeta = useCallback(
    async (echoKey: string, patch: { tags?: string[]; note?: string }, statusText?: string) => {
      const resolvedStatus = statusText ?? t("echoes.meta.saved", "已保存会话标签/备注。");
      if (!bridge) return;
      const updatesTags = patch.tags !== undefined;
      if (updatesTags) markSelfToken(selfTagEventsRef.current, echoKey);
      markSelfToken(selfMetaEventsRef.current, echoKey);
      let res: { echoKey: string; meta: { tags: string[]; note?: string } | null };
      try {
        res = await bridge.invoke<{ echoKey: string; meta: { tags: string[]; note?: string } | null }>(
          "echoes.meta.update",
          { echoKey, ...patch },
        );
      } catch (err) {
        if (updatesTags) consumeSelfToken(selfTagEventsRef.current, echoKey);
        consumeSelfToken(selfMetaEventsRef.current, echoKey);
        throw err;
      }
      const nextTags = patch.tags !== undefined ? (res?.meta?.tags ?? patch.tags) : undefined;
      const updatesNote = patch.note !== undefined;
      const nextNote = updatesNote ? (res?.meta?.note ?? undefined) : undefined;
      const writeSeq = ++metaWriteSeqRef.current;
      recordConfirmedEchoMeta(confirmedMetaRef.current, echoKey, writeSeq, {
        ...(updatesNote ? { note: nextNote ?? null } : {}),
        ...(nextTags !== undefined ? { tags: nextTags } : {}),
      });
      const nextItems = itemsRef.current.map((item) => {
        if (item.echoKey !== echoKey) return item;
        const updated: EchoSessionItem = {
          ...item,
          ...(nextTags !== undefined ? { tags: nextTags } : {}),
        };
        if (updatesNote) {
          if (nextNote) updated.note = nextNote;
          else delete updated.note;
        }
        return updated;
      });
      itemsRef.current = nextItems;
      setItems(nextItems);
      if (retainedSelectedRef.current?.echoKey === echoKey) {
        const nextRetained: EchoSessionItem = {
          ...retainedSelectedRef.current,
          ...(nextTags !== undefined ? { tags: nextTags } : {}),
        };
        if (updatesNote) {
          if (nextNote) nextRetained.note = nextNote;
          else delete nextRetained.note;
        }
        retainedSelectedRef.current = nextRetained;
        setRetainedRev((r) => r + 1);
      }
      if (nextTags !== undefined) {
        setAllTags([...new Set(nextItems.flatMap((item) => item.tags))].sort());
      }
      if (filterQueryRef.current.trim()) setSearchRev((r) => r + 1);
      toast.push({ tone: "ok", text: resolvedStatus, sound: "knock" });
    },
    [bridge, toast],
  );

  const handleViewSourceSessions = useCallback(
    (target: SourceCardTarget) => {
      const nextValues: Record<string, string[]> = {
        sourceKind: sourceKindsForCard(target.kind),
      };
      if (target.kind === "workspace" && target.workspaceId) nextValues.workspaceId = [target.workspaceId];
      else if (target.kind === "native" && target.targetId) nextValues.targetId = [target.targetId];
      const apply = (preserveSessionDraft: boolean) => {
        setFilterState({ ...EMPTY_FILTER_STATE, values: nextValues });
        if (!preserveSessionDraft) {
          clearSelection();
          setMobileView("list");
        }
        setDesktopMode((prev) => (prev === "detail" ? "split" : prev));
        setActiveTab("sessions");
      };
      if (sourcesEditDirtyRef.current) {
        const hasSessionDraft = Boolean(noteDirtyRef.current && selectedKeyRef.current);
        setPendingNoteConfirm({
          title: t("echoes.sources.discardTitle", "放弃未保存的来源配置？"),
          text: t("echoes.sources.discardText", "来源管理页有尚未保存的采集开关改动，离开后将丢失这些未保存改动。"),
          confirmLabel: t("echoes.detail.noteDiscardConfirm", "放弃并切换"),
          onConfirm: () => {
            sourcesEditDirtyRef.current = false;
            setSourcesResetSeq((n) => n + 1);
            apply(hasSessionDraft);
          },
        });
        return;
      }
      if (noteDirtyRef.current && selectedKeyRef.current) {
        setPendingNoteConfirm({
          title: t("echoes.detail.noteDiscardTitle", "放弃未保存的标签与备注？"),
          text: t("echoes.detail.noteDiscardText", "当前会话的标签或备注修改尚未保存，切换会话后会丢失未保存改动。"),
          confirmLabel: t("echoes.detail.noteDiscardConfirm", "放弃并切换"),
          onConfirm: () => {
            noteDirtyRef.current = false;
            setSessionResetSeq((n) => n + 1);
            apply(false);
          },
        });
        return;
      }
      apply(false);
    },
    [clearSelection],
  );

  const pickerPool = useMemo(() => {
    const base = pickerSessions ?? items;
    const byKey = new Map<string, EchoSessionItem>();
    for (const item of base) byKey.set(item.echoKey, item);
    for (const item of distillTargets) {
      if (!byKey.has(item.echoKey)) byKey.set(item.echoKey, item);
    }
    return [...byKey.values()];
  }, [distillTargets, items, pickerSessions]);

  const pickerItems = useMemo<HistorianSessionPickerItem[]>(
    () => buildPickerSessionItems(pickerPool, catalog),
    [catalog, locale, pickerPool],
  );

  const selectedDistillIds = useMemo(
    () => new Set(distillTargets.map((item) => item.echoKey)),
    [distillTargets],
  );

  const resetDistillJobIfScopeChanged = useCallback((nextTargets: readonly EchoSessionItem[]) => {
    const nextScope = sessionScopeKey(nextTargets);
    if (activeDistillScopeRef.current !== nextScope) {
      activeDistillJobIdRef.current = null;
      activeDistillScopeRef.current = nextScope;
      setActiveDistillJobId(null);
      setActiveDistillJob(null);
      setActiveDistillTarget(null);
    }
  }, []);

  const handleToggleDistillTarget = useCallback(
    (echoKey: string) => {
      setDistillTargets((prev) => {
        const exists = prev.some((item) => item.echoKey === echoKey);
        let next: EchoSessionItem[];
        if (exists) {
          next = prev.filter((item) => item.echoKey !== echoKey);
        } else {
          if (prev.length >= MAX_DISTILL_SESSIONS) return prev;
          const found = pickerPool.find((item) => item.echoKey === echoKey);
          if (!found) return prev;
          next = [...prev, found];
        }
        resetDistillJobIfScopeChanged(next);
        return next;
      });
    },
    [pickerPool, resetDistillJobIfScopeChanged],
  );

  const handleClearDistillTargets = useCallback(() => {
    setDistillTargets([]);
    resetDistillJobIfScopeChanged([]);
  }, [resetDistillJobIfScopeChanged]);

  const distillIdentities = useMemo<IdentityOption[]>(
    () => buildDistillIdentityOptions(catalog.identities),
    [catalog.identities],
  );

  const configuredDefaultIdentityKey = useMemo(
    () =>
      historianConfig
        ? encodeIdentityKey({
            identityId: historianConfig.global.identityId,
            harnessId: historianConfig.global.harnessId,
          })
        : "",
    [historianConfig],
  );

  const defaultIdentityDraft = usePageDraftState(configuredDefaultIdentityKey, {
    entityKey: "echoes-standalone-default-identity",
  });
  defaultIdentityDirtyRef.current = defaultIdentityDraft.dirty;
  resetDefaultIdentityRef.current = defaultIdentityDraft.reset;
  const [defaultIdentitySaveError, setDefaultIdentitySaveError] = useState<string | null>(null);

  useEffect(() => {
    setDefaultIdentitySaveError(null);
  }, [defaultIdentityDraft.changeToken]);

  const defaultDistillIdentityId = configuredDefaultIdentityKey || distillIdentities[0]?.id || "";

  const standaloneKnowledgeTiers = useMemo<HistorianTierOption[]>(
    () => [
      {
        tier: "global",
        label: t("echoes.historian.l1Label", "全局知识库 (L1)"),
        pathPrefix: "~/.hikoo/knowledge",
      },
    ],
    [locale],
  );

  const embeddedDistillTiers = useMemo<HistorianTierOption[]>(
    () => buildEmbeddedDistillTiers(sharedDistillWorkspace, historianConfig),
    [historianConfig, locale, sharedDistillWorkspace],
  );

  const handleSaveStandaloneDefaultIdentity = useCallback(async () => {
    if (!bridge || savingDefaultIdentity || !defaultIdentityDraft.dirty) return;
    const submittedKey = defaultIdentityDraft.draft;
    setSavingDefaultIdentity(true);
    setDefaultIdentitySaveError(null);
    try {
      const ref = submittedKey ? decodeIdentityKey(submittedKey) : null;
      const next = await bridge.invoke<EchoHistorianConfigResponse>(
        "echoes.historian.setDefaultIdentity",
        ref && "harness" in ref
          ? { harnessId: ref.harness }
          : ref && "identity" in ref
            ? { identityId: ref.identity }
            : {},
      );
      setHistorianConfig(next);
      defaultIdentityDraft.commit(submittedKey, "echoes-standalone-default-identity");
      toast.push({
        tone: "ok",
        text: t("echoes.historian.standaloneIdSaved", "已更新全局默认知识提炼身份。"),
        sound: "knock",
      });
    } catch (err) {
      const msg = errorText(err);
      setDefaultIdentitySaveError(msg);
      toast.push({ tone: "error", text: msg });
    } finally {
      setSavingDefaultIdentity(false);
    }
  }, [bridge, defaultIdentityDraft, savingDefaultIdentity, toast]);

  const handleOpenPolicyConfig = useCallback(
    (workspaceId?: string) => {
      if (!bridge) return;
      void bridge
        .invoke("shell.navigate", {
          pageId: "written-historian",
          section: "historian",
          tab: "config",
          ...(workspaceId ? { workspaceId } : {}),
        })
        .catch(() => undefined);
    },
    [bridge],
  );

  const handleEmbeddedEnqueue = useCallback(
    async (params: {
      targetTier: KnowledgeTier;
      workspaceId?: string;
      repoId?: string;
      identityId?: string;
      harnessId?: string;
      topic?: string;
      instruction?: string;
    }) => {
      if (!bridge) throw new Error("UI bridge unavailable.");
      const echoKeys = distillTargets.map((item) => item.echoKey);
      const sources = buildDistillSourcesPayload(distillTargets);
      const started = await bridge.invoke<HistorianJobStarted>("echoes.historian.enqueue", {
        echoKeys,
        sources,
        targetTier: params.targetTier,
        ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
        ...(params.repoId ? { repoId: params.repoId } : {}),
        ...(params.identityId ? { identityId: params.identityId } : {}),
        ...(params.harnessId ? { harnessId: params.harnessId } : {}),
        ...(params.topic ? { topic: params.topic } : {}),
        ...(params.instruction ? { instruction: params.instruction } : {}),
      });
      setDistillOpen(false);
      toast.push({
        tone: "ok",
        title: t("echoes.enqueue.toastTitle", "已加入知识提炼队列"),
        text: params.topic || t("echoes.enqueue.selectedCount", "已选 {count} 条离线会话作为提炼素材", { count: distillTargets.length }),
        sound: "stamp",
        durationMs: 5200,
        action: {
          label: t("echoes.enqueue.toastAction", "查看提炼任务 →"),
          onClick: () => {
            void bridge
              .invoke("shell.navigate", {
                pageId: "written-historian",
                section: "historian",
                tab: "jobs",
                itemId: started.jobId,
              })
              .catch(() => undefined);
          },
        },
      });
    },
    [bridge, distillTargets, toast],
  );

  const distillSources = useMemo<HistorianSourceItem[]>(
    () =>
      distillTargets.map((item) => ({
        id: item.echoKey,
        kind: "session",
        title: resolveEchoSessionTitle(item, catalog),
        provider: item.targetId,
        workspaceId: item.workspaceId,
        createdAt: item.updatedAt ?? item.createdAt,
      })),
    [catalog, distillTargets],
  );

  const handleDistillItems = useCallback(
    (targets: EchoSessionItem[]) => {
      if (!historianEnabled || targets.length === 0) return;
      const limited = targets.slice(0, MAX_DISTILL_SESSIONS);
      if (targets.length > MAX_DISTILL_SESSIONS) {
        toast.push({
          tone: "warn",
          text: t("echoes.distill.limitWarn", "单次知识提炼最多勾选 {max} 条会话，已按上限截取。", {
            max: MAX_DISTILL_SESSIONS,
          }),
        });
      }
      const nextScope = sessionScopeKey(limited);
      setDistillTargets(limited);
      const existingJobId = activeDistillJobIdRef.current;
      if (existingJobId && activeDistillScopeRef.current === nextScope) {
        if (bridge) {
          void bridge
            .invoke<HistorianJobSnapshot>("echoes.historian.jobGet", { jobId: existingJobId })
            .then((snap) => {
              distillJobsCacheRef.current.set(snap.jobId, snap);
              if (activeDistillJobIdRef.current === snap.jobId) setActiveDistillJob(snap);
            })
            .catch(() => {});
        }
      } else {
        activeDistillJobIdRef.current = null;
        activeDistillScopeRef.current = nextScope;
        setActiveDistillJobId(null);
        setActiveDistillJob(null);
        setActiveDistillTarget(null);
      }
      setDistillOpen(true);
    },
    [bridge, historianEnabled, toast],
  );

  const handleStartDistill = useCallback(
    async (params: HistorianDistillRunParams): Promise<HistorianJobStarted> => {
      if (!bridge) throw new Error("UI bridge unavailable.");
      const echoKeys = distillTargets.map((item) => item.echoKey);
      const sources = buildDistillSourcesPayload(distillTargets);
      const ref = decodeIdentityKey(params.identityId);
      if (!ref) throw new Error(t("echoes.distill.identityRequired", "请先选择用于执行知识提炼的身份。"));
      activeDistillScopeRef.current = sessionScopeKey(distillTargets);
      setActiveDistillTarget({ tier: "global" });
      const started = await bridge.invoke<HistorianJobStarted>("echoes.historian.distill", {
        echoKeys,
        sources,
        ...("harness" in ref ? { harnessId: ref.harness } : { identityId: ref.identity }),
        instruction: params.instruction,
        targetTier: "global",
        ...(params.topic ? { topic: params.topic } : {}),
      });
      activeDistillJobIdRef.current = started.jobId;
      setActiveDistillJobId(started.jobId);
      const cached = distillJobsCacheRef.current.get(started.jobId);
      if (cached && (cached.state !== "ready" || cached.draft)) {
        setActiveDistillJob(cached);
      } else {
        void bridge
          .invoke<HistorianJobSnapshot>("echoes.historian.jobGet", { jobId: started.jobId })
          .then((snap) => {
            distillJobsCacheRef.current.set(snap.jobId, snap);
            if (activeDistillJobIdRef.current === snap.jobId) {
              setActiveDistillJob((prev) =>
                prev && prev.jobId === snap.jobId && prev.state === "ready" && prev.draft ? prev : snap,
              );
            }
          })
          .catch(() => {});
      }
      toast.push({ tone: "info", text: t("echoes.distill.dispatched", "已派发知识提炼任务（后台生成草稿中）…") });
      return started;
    },
    [bridge, distillTargets, sharedDistillWorkspace?.id, toast],
  );

  const handleCancelDistill = useCallback(
    async (jobId: string) => {
      if (!bridge) return;
      try {
        const snap = await bridge.invoke<HistorianJobSnapshot>("echoes.historian.jobCancel", { jobId });
        distillJobsCacheRef.current.set(snap.jobId, snap);
        setActiveDistillJob(snap);
        toast.push({ tone: "info", text: t("echoes.distill.cancelled", "已取消本次知识提炼。") });
      } catch (err) {
        const msg = errorText(err);
        toast.push({ tone: "error", text: msg });
      }
    },
    [bridge, toast],
  );

  const handleReadKnowledge = useCallback(
    async (entry: KnowledgeEntrySummary): Promise<KnowledgeEntryDetail> => {
      if (!bridge) throw new Error("UI bridge unavailable.");
      return await bridge.invoke<KnowledgeEntryDetail>("echoes.knowledge.read", {
        tier: "global",
        relativePath: entry.relativePath,
      });
    },
    [bridge],
  );

  const handleSaveKnowledge = useCallback(
    async (params: HistorianDistillSaveParams & { workspaceId?: string }): Promise<KnowledgeEntryDetail> => {
      if (!bridge) throw new Error("UI bridge unavailable.");
      const saved = await bridge.invoke<KnowledgeEntryDetail>("echoes.knowledge.save", {
        tier: "global",
        relativePath: params.relativePath,
        mode: params.mode,
        content: params.content,
      });
      toast.push({ tone: "ok", title: t("echoes.knowledge.savedTitle", "已沉淀开放知识"), text: saved.relativePath, sound: "stamp" });
      await loadKnowledge();
      return saved;
    },
    [bridge, loadKnowledge, toast],
  );

  const handleTriggerDistillFromKnowledge = useCallback(() => {
    setDistillOpen(true);
  }, []);

  const handleSyncAll = useCallback(() => {
    void handleSyncScope({ scopeKey: "all" });
  }, [handleSyncScope]);

  const handleForceRebuildAll = useCallback(() => {
    void handleSyncScope({ scopeKey: "force", force: true });
  }, [handleSyncScope]);

  const handleRetrySearch = useCallback(() => {
    if (!filterQueryRef.current.trim()) return;
    setSearchRev((r) => r + 1);
  }, []);

  const handleRefreshList = useCallback(() => {
    void loadList();
    if (filterQueryRef.current.trim()) {
      setSearchRev((r) => r + 1);
    }
    if (selectedKeyRef.current) {
      void loadHistory(selectedKeyRef.current);
    }
  }, [loadHistory, loadList]);

  const handleSelectSession = useCallback(
    (echoKey: string) => {
      selectSession(echoKey);
    },
    [selectSession],
  );

  const handleRefreshHistory = useCallback(
    (echoKey: string) => {
      void loadHistory(echoKey);
    },
    [loadHistory],
  );

  const handleLoadMoreHistory = useCallback(
    (echoKey: string, oldestId: string) => {
      void loadHistory(echoKey, oldestId);
    },
    [loadHistory],
  );

  const handleSaveKnowledgeFromBrowser = useCallback(
    (params: HistorianDistillSaveParams & { workspaceId?: string }) => handleSaveKnowledge(params),
    [handleSaveKnowledge],
  );

  const handleRefreshKnowledge = useCallback(() => {
    void loadKnowledge();
  }, [loadKnowledge]);

  const handleIdentityLaunched = useCallback(
    (result: IdentityQuickLaunchResult) => {
      if (result.mode === "desktop") {
        const name = result.identityName || result.identityRef.identity || result.identityRef.harness || "Desktop";
        toast.push({
          tone: "ok",
          text:
            result.directoryApplied === false
              ? t("echoes.launch.desktopMainDone", "已打开「{name}」原生桌面端主窗口（该桌面端暂不支持直接定位目录）。", { name })
              : t("echoes.launch.desktopDone", "已在原生桌面端打开「{name}」。", { name }),
        });
        return;
      }
      if (result.mode !== "embedded") return;
      if (surface === "standalone") {
        if (result.terminalId) setCliFocusTerminalId(result.terminalId);
        setActiveTab("cli-workbench");
      } else {
        void bridge
          ?.invoke("shell.navigate", {
            pageId: "written-chat",
            section: "chat",
            tab: "cli-groups",
            ...(result.terminalId ? { itemId: result.terminalId } : {}),
            ...(result.cwd ? { cwd: result.cwd } : {}),
          })
          .catch(() => undefined);
      }
    },
    [bridge, setActiveTab, surface, toast],
  );

  const handleResumeCliItem = useCallback((item: EchoSessionItem) => {
    setResumeCliItem(item);
  }, []);

  const sessionsContent = useMemo(
    () => (
      <SessionsTab
        items={items}
        searchHits={searchHits}
        searchLoading={searchLoading}
        searchError={searchError}
        onRetrySearch={handleRetrySearch}
        warnings={warnings}
        allTags={allTags}
        catalog={catalog}
        filterState={filterState}
        onFilterChange={setFilterState}
        selectedKey={selectedKey}
        selectedItem={selectedItem}
        cacheOnly={Boolean(selectedItem && !selectedIsLive)}
        cachedSnippet={!selectedIsLive ? (cachedHit?.snippet ?? selectedItem?.snippet) : undefined}
        history={history}
        listLoading={listLoading}
        historyLoading={historyLoading}
        loadingMore={loadingMore}
        historyError={historyError}
        desktopMode={desktopMode}
        onDesktopModeChange={setDesktopMode}
        mobileView={mobileView}
        onMobileViewChange={setMobileView}
        syncingIndex={manualSyncBusy}
        indexState={indexState}
        onSyncIndex={handleSyncAll}
        onForceRebuildIndex={handleForceRebuildAll}
        onRefreshList={handleRefreshList}
        onSelectSession={handleSelectSession}
        onClearSelection={clearSelection}
        sessionResetSeq={sessionResetSeq}
        onNoteDirtyChange={handleSessionNoteDirtyChange}
        onRefreshHistory={handleRefreshHistory}
        onLoadMoreHistory={handleLoadMoreHistory}
        onSaveMeta={handleSaveMeta}
        onContinueItem={handleContinueItem}
        onResumeCliItem={handleResumeCliItem}
        onHandoffItem={handleHandoffItem}
        onRelayItem={handleRelayItem}
        relayAvailable={Boolean((catalog as EchoCatalogResponse & { relayAvailable?: boolean }).relayAvailable)}
        onDistillItems={historianEnabled ? handleDistillItems : undefined}
        onOpenSources={() => guardCurrentTabLeave(() => setActiveTab("sources"))}
      />
    ),
    [
      allTags,
      cachedHit,
      catalog,
      clearSelection,
      desktopMode,
      filterState,
      handleContinueItem,
      handleResumeCliItem,
      handleDistillItems,
      handleHandoffItem,
      handleRelayItem,
      handleLoadMoreHistory,
      handleRefreshHistory,
      handleRefreshList,
      handleRetrySearch,
      handleSaveMeta,
      handleSelectSession,
      handleSessionNoteDirtyChange,
      handleSyncAll,
      handleForceRebuildAll,
      historianEnabled,
      history,
      historyError,
      historyLoading,
      indexState,
      items,
      listLoading,
      loadingMore,
      manualSyncBusy,
      mobileView,
      searchError,
      searchHits,
      searchLoading,
      selectedIsLive,
      selectedItem,
      selectedKey,
      sessionResetSeq,
      warnings,
    ],
  );

  const handleRetryLoadSources = useCallback(() => {
    void loadSourcesStatus();
  }, [loadSourcesStatus]);

  const sourcesContent = useMemo(
    () => (
      <SourcesTab
        key={`sources:${sourcesResetSeq}`}
        status={sourcesStatus}
        loaded={sourcesLoaded}
        loadError={sourcesLoadError}
        onRetryLoad={handleRetryLoadSources}
        syncingScope={syncingScope}
        manualSyncBusy={manualSyncBusy}
        savingSources={savingSources}
        onSaveSources={handleSaveSources}
        onDirtyChange={handleSourcesDirtyChange}
        onSyncScope={handleSyncScope}
        onClearIndex={handleClearIndex}
        onViewSessions={handleViewSourceSessions}
      />
    ),
    [
      handleClearIndex,
      handleRetryLoadSources,
      handleSaveSources,
      handleSourcesDirtyChange,
      handleSyncScope,
      handleViewSourceSessions,
      manualSyncBusy,
      savingSources,
      sourcesLoadError,
      sourcesLoaded,
      sourcesResetSeq,
      sourcesStatus,
      syncingScope,
    ],
  );

  const [workbenchFocus, setWorkbenchFocus] = useState<IdentityWorkbenchFocusRequest | null>(null);
  const workbenchFocusSeqRef = useRef(0);
  const handleOpenIdentityScan = useCallback(() => {
    guardCurrentTabLeave(() => {
      setActiveTab("identities");
      setWorkbenchFocus({ seq: ++workbenchFocusSeqRef.current, scan: true });
    });
  }, [guardCurrentTabLeave]);

  const knowledgeContent = useMemo(
    () => (
      <div className="echoes-tab-body">
        <div className="echoes-knowledge-wrap">
          <div className="echoes-standalone-id-bar">
            <ConfigSectionCard
              title={t("echoes.historian.standaloneIdTitle", "默认知识提炼身份（仅写入全局默认 ~/.hikoo/historian.json）")}
              subtitle={t("echoes.historian.standaloneIdSubUnified", "独立窗口仅读写全局 L1 知识库；调整默认身份后请点击底部保存栏落盘，不覆盖其他全局策略。")}
              dirty={defaultIdentityDraft.dirty}
            >
              <div className="echoes-standalone-id-row">
                <div className="echoes-standalone-id-picker">
                  <IdentitySelect
                    label={t("echoes.historian.standaloneIdTitle", "默认知识提炼身份")}
                    options={distillIdentities}
                    value={defaultIdentityDraft.draft}
                    disabled={savingDefaultIdentity}
                    allowEmpty
                    emptyLabel={t("echoes.sessions.clearChecks", "清空")}
                    placeholder={t("echoes.historian.standaloneIdPh", "选择默认知识提炼身份或本机原生引擎…")}
                    emptyAction={{
                      label: tr("shared.identity.emptyScanBtn", "尚未登记本机 AI 工具 · 一键扫描登记"),
                      hint: tr(
                        "shared.identity.emptyScanHint",
                        "扫描本机已装 AI 工具，完成信任签认后自动返回当前草稿并选中。",
                      ),
                      onClick: handleOpenIdentityScan,
                    }}
                    onChange={(val) => defaultIdentityDraft.setDraft(val)}
                  />
                </div>
                {defaultIdentityDraft.draft && (
                  <Button
                    size="small"
                    variant="quiet"
                    disabled={savingDefaultIdentity}
                    onClick={() => defaultIdentityDraft.setDraft("")}
                  >
                    {t("echoes.sessions.clearChecks", "清空")}
                  </Button>
                )}
              </div>
            </ConfigSectionCard>
          </div>
          <KnowledgeBrowser
            entries={knowledgeEntries}
            tiers={standaloneKnowledgeTiers}
            loading={knowledgeLoading}
            highlightPath={knowledgeHighlight?.relativePath}
            highlightTier={knowledgeHighlight?.tier}
            onRead={handleReadKnowledge}
            onSave={handleSaveKnowledgeFromBrowser}
            onRefresh={handleRefreshKnowledge}
            onTriggerDistill={handleTriggerDistillFromKnowledge}
            distillButtonLabel={t("echoes.historian.distillFromSessions", "从会话提炼…")}
          />
          <PageSaveBar
            mode="edit"
            dirty={defaultIdentityDraft.dirty}
            saving={savingDefaultIdentity}
            dirtySections={
              defaultIdentityDraft.dirty
                ? [{ id: "default-identity", label: t("echoes.historian.standaloneIdShort", "默认知识提炼身份") }]
                : undefined
            }
            errorText={defaultIdentitySaveError}
            changeToken={defaultIdentityDraft.changeToken}
            onSave={handleSaveStandaloneDefaultIdentity}
            onReset={() => {
              setDefaultIdentitySaveError(null);
              defaultIdentityDraft.reset();
            }}
          />
        </div>
      </div>
    ),
    [
      defaultIdentityDraft,
      defaultIdentitySaveError,
      distillIdentities,
      handleOpenIdentityScan,
      handleReadKnowledge,
      handleRefreshKnowledge,
      handleSaveKnowledgeFromBrowser,
      handleSaveStandaloneDefaultIdentity,
      handleTriggerDistillFromKnowledge,
      knowledgeEntries,
      knowledgeHighlight,
      knowledgeLoading,
      locale,
      savingDefaultIdentity,
      standaloneKnowledgeTiers,
    ],
  );

  const identitiesContent = useMemo(
    () => (
      <div className="echoes-tab-body">
        <IdentityWorkbench
          surface="standalone"
          active={activeTab === "identities"}
          focusRequest={workbenchFocus}
          onLaunched={handleIdentityLaunched}
          onChanged={reloadAll}
        />
      </div>
    ),
    [activeTab, handleIdentityLaunched, reloadAll, workbenchFocus],
  );
  const cliWorkbenchContent = useMemo(
    () => (
      <div className="echoes-tab-body echoes-tab-body--cli">
        <CliWorkbench
          surface="standalone"
          active={activeTab === "cli-workbench"}
          focusTerminalId={cliFocusTerminalId}
          onRunningCountChange={setCliRunningCount}
        />
      </div>
    ),
    [activeTab, cliFocusTerminalId],
  );
  const settingsContent = useMemo(() => <StandaloneSettingsPanel />, []);

  const indexedCount = useMemo(
    () => (sourcesLoaded ? sourcesStatus.index.totalEntries : items.filter((item) => item.indexed).length),
    [items, sourcesLoaded, sourcesStatus.index.totalEntries],
  );
  const hasActiveSessionFilter = Boolean(
    sourceKindFilters.length > 0 || workspaceIdFilter || targetIdFilter || tagsKey || filterState.query.trim(),
  );
  const echoesEmpty =
    loadedOnce &&
    !hasActiveSessionFilter &&
    items.length === 0 &&
    (!sourcesLoaded || sourcesStatus.index.totalEntries === 0);
  const guide = useProgressiveGuideState("hikoo.guide.echoes", echoesEmpty);

  const guideSteps = useMemo<GuideStep[]>(
    () => [
      {
        id: "sync",
        title: t("echoes.guide.s.syncTitle", "收集本机的 AI 聊天记录"),
        detail: t(
          "echoes.guide.s.syncDetail",
          "读取各 AI 工具保存在本机的聊天记录并建立搜索；只读取，不改原文件。",
        ),
        status: indexedCount > 0 ? "ready" : "pending",
        actionLabel: manualSyncBusy
          ? t("echoes.guide.s.syncBusy", "正在同步…")
          : t("echoes.guide.s.syncAction", "立即同步全部"),
        onAction: () => {
          void handleSyncScope({ scopeKey: "all" });
        },
      },
      {
        id: "search",
        title: t("echoes.guide.s.searchTitle", "用关键词找回旧对话"),
        detail: t(
          "echoes.guide.s.searchDetail",
          "输入报错信息或关键词，还能按项目（工作区）和 AI 工具筛选。",
        ),
        status: items.length > 0 ? "ready" : "pending",
        actionLabel: t("echoes.guide.s.searchAction", "去搜索"),
        onAction: () => {
          const go = () => {
            setActiveTab("sessions");
            window.setTimeout(() => {
              document.querySelector<HTMLInputElement>(".sp-filter-search input, input[type='search']")?.focus();
            }, 50);
          };
          if (activeTabRef.current !== "sessions") guardCurrentTabLeave(go);
          else go();
        },
      },
      ...(items.length > 0
        ? [
            {
              id: "handoff",
              title: t("echoes.guide.s.handoffTitle", "接着聊，或交给另一个 AI"),
              detail: t(
                "echoes.guide.s.handoffDetail",
                "打开任意一条记录就能接着聊；也可以生成一份交接说明，让另一个 AI 工具接手。",
              ),
              status: "ready" as const,
              actionLabel: t("echoes.guide.s.handoffActionSessions", "查看会话记录"),
              onAction: () => {
                if (activeTabRef.current !== "sessions") guardCurrentTabLeave(() => setActiveTab("sessions"));
              },
            },
          ]
        : []),
    ],
    [guardCurrentTabLeave, handleSyncScope, indexedCount, items.length, locale, manualSyncBusy],
  );

  const guideBand = guide.open ? (
    <ProgressiveGuidePanel
      storageKey="hikoo.guide.echoes"
      title={t("echoes.guide.title", "历史会话 · 速查指引")}
      subtitle={t(
        "echoes.guide.subtitle",
        "把电脑上各个 AI 工具的聊天记录收在一起，随时搜索、接着聊。只读取，不改原记录。",
      )}
      open={guide.open}
      onOpenChange={guide.setOpen}
      hideCollapsedBar
      compact
      questions={[]}
      steps={guideSteps}
    />
  ) : null;

  const tabs = useMemo<PaperTabItem[]>(
    () => [
      { id: "sessions", label: t("echoes.tabs.sessions", "会话记录"), content: <>{activeTab === "sessions" ? guideBand : null}{sessionsContent}</> },
      { id: "sources", label: t("echoes.tabs.sources", "来源管理"), content: <>{activeTab === "sources" ? guideBand : null}{sourcesContent}</> },
      ...(historianEnabled
        ? [{ id: "knowledge", label: t("echoes.tabs.knowledge", "知识沉淀"), align: "end" as const, standaloneOnly: true, content: <>{activeTab === "knowledge" ? guideBand : null}{knowledgeContent}</> }]
        : []),
      { id: "identities", label: t("echoes.tabs.identities", "身份"), align: "end", standaloneOnly: true, content: <>{activeTab === "identities" ? guideBand : null}{identitiesContent}</> },
      {
        id: "cli-workbench",
        label: t("echoes.tabs.cliWorkbench", "CLI 工作台"),
        badge: cliRunningCount > 0 ? cliRunningCount : undefined,
        align: "end",
        standaloneOnly: true,
        content: cliWorkbenchContent,
      },
      { id: "settings", label: t("echoes.tabs.settings", "设置"), align: "end", standaloneOnly: true, content: <>{activeTab === "settings" ? guideBand : null}{settingsContent}</> },
    ],
    [activeTab, cliRunningCount, cliWorkbenchContent, guideBand, historianEnabled, identitiesContent, knowledgeContent, locale, sessionsContent, settingsContent, sourcesContent],
  );
  const handoffEchoKey = handoffModal?.item.echoKey ?? "";

  const resumeCliIdentity = useMemo(() => {
    if (!resumeCliItem) return undefined;
    if (resumeCliItem.harnessId) return { harness: resumeCliItem.harnessId };
    const matched = catalog.harnesses.filter((h) => h.targetId === resumeCliItem.targetId);
    return matched.length === 1 ? { harness: matched[0].id } : undefined;
  }, [catalog.harnesses, resumeCliItem]);

  const handleTabChange = useCallback(
    (nextId: EchoesTabId) => {
      if (nextId === activeTab) return;
      guardCurrentTabLeave(() => setActiveTab(nextId));
    },
    [activeTab, guardCurrentTabLeave],
  );

  const indexingLabel = indexState?.running
    ? indexState.total > 0
      ? t("echoes.status.indexingProgress", "正在整理索引 {done}/{total}", {
          done: Math.min(indexState.processed, indexState.total),
          total: indexState.total,
        })
      : t("echoes.status.indexing", "正在整理索引…")
    : "";

  return (
    <main className="echoes-root" id="echoes-page" data-dialog-inert-root="">
      <section
        className="echoes-shell"
        id="panel"
        onFocusCapture={(event) => {
          if (!modalOpen && event.target instanceof HTMLElement) {
            lastPanelFocusRef.current = event.target;
          }
        }}
      >
        <PaperTabs
          className="echoes-tabs"
          tabs={tabs}
          activeId={activeTab}
          onChange={(id) => handleTabChange(id as EchoesTabId)}
          ariaLabel={t("echoes.tabs.aria", "历史会话分区")}
          trailing={
            <div className="echoes-tabs-trailing">
              {indexingLabel && (
                <span
                  className="echoes-status-indexing"
                  role="status"
                  aria-live="polite"
                  data-echoes-indexing="true"
                  title={indexingLabel}
                >
                  <span className="echoes-status-indexing-dot" aria-hidden="true" />
                  <span className="echoes-status-indexing-text">{indexingLabel}</span>
                </span>
              )}
              <GuideTriggerButton open={guide.open} onToggle={guide.toggle} attention={echoesEmpty} />
            </div>
          }
        />
      </section>

      <HandoffDrawer
        open={Boolean(handoffModal?.open)}
        mode={handoffModal?.mode ?? "handoff"}
        item={handoffModal?.item ?? null}
        catalog={catalog}
        catalogLoading={catalogLoading}
        onClose={() => setHandoffModal((prev) => (prev ? { ...prev, open: false } : null))}
        onExited={() => setHandoffModal((prev) => (prev && !prev.open ? null : prev))}
        onSwitchMode={(nextMode, expectedEchoKey) =>
          setHandoffModal((prev) =>
            prev && prev.open && (!expectedEchoKey || prev.item.echoKey === expectedEchoKey)
              ? { ...prev, mode: nextMode }
              : prev,
          )
        }
        onPreview={(params) => bridge!.invoke<HandoffPreviewResponse>("echoes.handoff.preview", params)}
        onExecuteHandoff={async (params) => {
          const res = await bridge!.invoke<EchoTurnOutcome>("echoes.handoff.execute", params);
          if (res.complete || res.started) {
            const notice = buildOutcomeNotice(t("echoes.outcome.handoff", "交接会话"), res);
            toast.push({
              tone: notice.tone,
              title: notice.title ?? t("echoes.outcome.handoffStarted", "跨身份交接已发起"),
              text: notice.text,
              ...(notice.tone === "ok" ? { sound: "stamp" as const } : {}),
            });
          }
          return res;
        }}
        onContinueSession={async (params) => {
          const res = await bridge!.invoke<EchoContinueResponse>("echoes.continue", params);
          if (res.complete || res.started) {
            const label =
              res.mode === "attached"
                ? t("echoes.outcome.attachedNative", "接管外部原生会话")
                : t("echoes.outcome.continueStandalone", "续接独立会话");
            const notice = buildOutcomeNotice(label, res);
            toast.push({
              tone: notice.tone,
              title: notice.title ?? label,
              text: notice.text,
              ...(notice.tone === "ok" ? { sound: "stamp" as const } : {}),
            });
            if (selectedKeyRef.current === params.echoKey) {
              const key = res.mode === "attached" && res.recordId ? `rec:${res.recordId}` : params.echoKey;
              const applySwitch = () => {
                if (key !== params.echoKey && sourceKindFilters.length === 1 && sourceKindFilters[0] === "native") {
                  setFilterState((prev) => ({ ...prev, values: { ...prev.values, sourceKind: [] } }));
                }
                setSelectedKey(key);
                if (key !== params.echoKey) {
                  void loadList();
                }
                void loadHistory(key);
              };
              if (key !== params.echoKey && noteDirtyRef.current) {
                setPendingNoteConfirm({
                  text: t("echoes.detail.noteDiscardText", "当前会话的标签或备注修改尚未保存，切换会话后会丢失未保存改动。"),
                  confirmLabel: t("echoes.detail.noteDiscardConfirm", "放弃并切换"),
                  onConfirm: () => {
                    noteDirtyRef.current = false;
                    setSessionResetSeq((n) => n + 1);
                    applySwitch();
                  },
                });
              } else {
                applySwitch();
              }
            }
          }
          return res;
        }}
        onToRelay={async (params) => {
          const res = await bridge!.invoke<EchoHandoffToRelayResponse>("echoes.handoff.toRelay", params);
          const threadLabel = params.title?.trim() || res.threadId;
          const truncatedSuffix = res.truncated ? t("echoes.relay.truncatedSuffix", "（超长内容已截断）") : "";
          const base = t("echoes.relay.createdBase", "已摘录 {count} 条消息创建接力线程「{title}」{truncated}", {
            count: res.messageCount,
            title: threadLabel,
            truncated: truncatedSuffix,
          });
          try {
            await bridge!.invoke("shell.navigate", {
              pageId: "written-chat",
              workspaceId: res.workspaceId,
              tab: "relay",
              itemId: res.threadId,
            });
            const summary = t("echoes.relay.jumpSummary", "{base}，正在跳转多身份工作台。", { base });
            toast.push({
              tone: "ok",
              title: t("echoes.relay.jumpTitle", "已转入多身份工作台续聊"),
              text: summary,
              sound: "stamp",
            });
          } catch {
            const guidance = t(
              "echoes.relay.standaloneGuidance",
              "{base}。当前为独立窗口，请切回主窗「聊天 → 多身份工作台」打开继续对话。",
              { base },
            );
            toast.push({
              tone: "ok",
              title: t("echoes.relay.standaloneTitle", "接力线程已创建，请在主窗打开"),
              text: guidance,
              sound: "stamp",
            });
          }
          return res;
        }}
        onCreateWorkspace={
          bridge && (catalog as EchoCatalogResponse & { relayAvailable?: boolean }).relayAvailable
            ? async (input: WorkspaceQuickCreateInput): Promise<WorkspaceQuickCreateResult> => {
                const created = await bridge.invoke<WorkspaceQuickCreateResult>("echoes.workspaces.quickCreate", {
                  name: input.name,
                  ...(input.rootPath?.trim() ? { rootPath: input.rootPath.trim() } : {}),
                  ...(input.id ? { id: input.id } : {}),
                  ...(input.targets?.length
                    ? { targets: input.targets, ...(input.targetMode ? { targetMode: input.targetMode } : {}) }
                    : {}),
                  ...(input.storageParentDir?.trim() ? { storageParentDir: input.storageParentDir.trim() } : {}),
                  ...(input.tags?.length ? { tags: input.tags } : {}),
                });
                void loadCatalog();
                return created;
              }
            : undefined
        }
        onInspectTargets={
          bridge && (catalog as EchoCatalogResponse & { relayAvailable?: boolean }).relayAvailable
            ? (input: { paths: string[]; mode: WorkspaceTargetMode; storageParentDir?: string }) =>
                bridge.invoke<WorkspaceInspectTargetsResult>("echoes.workspaces.inspectTargets", input)
            : undefined
        }
        onUnarchiveWorkspace={
          bridge && (catalog as EchoCatalogResponse & { relayAvailable?: boolean }).relayAvailable
            ? async (workspaceId: string) => {
                await bridge.invoke("echoes.workspaces.setArchived", { workspaceId, archived: false });
                void loadCatalog();
              }
            : undefined
        }
      />

      {historianEnabled && (surface === "embedded" ? (
        <EmbeddedDistillDrawer
          open={distillOpen}
          targets={distillTargets}
          tiers={embeddedDistillTiers}
          identities={distillIdentities}
          historianConfig={historianConfig}
          sharedWorkspaceId={sharedDistillWorkspace?.id}
          onClose={() => setDistillOpen(false)}
          onOpenPolicyConfig={handleOpenPolicyConfig}
          onSubmitEnqueue={handleEmbeddedEnqueue}
        />
      ) : (
        <HistorianDistillDrawer
          open={distillOpen}
          onClose={() => setDistillOpen(false)}
          title={t("echoes.enqueue.title", "入队知识提炼")}
          eyebrow={t("echoes.historian.l1Label", "全局知识库 (L1)")}
          identities={distillIdentities}
          defaultIdentityId={defaultDistillIdentityId}
          sources={distillSources}
          sourcePicker={
            <HistorianSessionPicker
              items={pickerItems}
              selectedIds={selectedDistillIds}
              onToggle={handleToggleDistillTarget}
              onClear={handleClearDistillTargets}
              maxSelect={MAX_DISTILL_SESSIONS}
              loading={pickerLoading}
              error={pickerError}
              disabled={activeDistillJob?.state === "running"}
              formatTime={shortTime}
              onRefresh={() => void loadPickerSessions()}
            />
          }
          tiers={standaloneKnowledgeTiers}
          defaultTier="global"
          existingEntries={distillExistingEntries}
          activeJob={activeDistillJob}
          onStartJob={handleStartDistill}
          onCancelJob={handleCancelDistill}
          onSave={async (params) => {
            const saved = await handleSaveKnowledge(params);
            void loadDistillExistingEntries();
            return { tier: saved.tier, repoId: saved.repoId, relativePath: saved.relativePath };
          }}
          onOpenSaved={(saved) => {
            setKnowledgeHighlight(saved);
            setDistillOpen(false);
            activeDistillJobIdRef.current = null;
            activeDistillScopeRef.current = null;
            setActiveDistillJobId(null);
            setActiveDistillJob(null);
            setActiveDistillTarget(null);
            setDistillTargets([]);
            if (activeTabRef.current !== "knowledge") {
              guardCurrentTabLeave(() => setActiveTab("knowledge"));
            }
            void loadKnowledge();
          }}
          savedActionLabel={t("echoes.guide.goKnowledge", "前往知识沉淀")}
        />
      ))}

      <IdentityQuickLaunchDialog
        mode="handoff"
        identity={resumeCliIdentity}
        targetId={resumeCliItem?.targetId}
        recordId={resumeCliItem?.recordId}
        nativeSessionId={resumeCliItem?.nativeSessionId}
        defaultCwd={resumeCliItem?.cwd}
        open={Boolean(resumeCliItem)}
        onClose={() => setResumeCliItem(null)}
        onLaunched={handleIdentityLaunched}
      />

      <ConfirmDialog
        open={pendingNoteConfirm !== null}
        title={pendingNoteConfirm?.title ?? t("echoes.detail.noteDiscardTitle", "放弃未保存的标签与备注？")}
        text={pendingNoteConfirm?.text ?? ""}
        confirmLabel={pendingNoteConfirm?.confirmLabel ?? t("echoes.detail.noteDiscardConfirm", "放弃并切换")}
        cancelLabel={t("echoes.enqueue.cancel", "取消")}
        danger
        onCancel={() => setPendingNoteConfirm(null)}
        onConfirm={() => {
          const next = pendingNoteConfirm;
          setPendingNoteConfirm(null);
          next?.onConfirm();
        }}
      />
    </main>
  );
}
