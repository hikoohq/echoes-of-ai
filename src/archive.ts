import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  DETAIL_CODES,
  forbidden,
  invalidArgument,
  isVortexError,
  notFound,
  type IdentitiesListResult,
  type PluginHostBridge,
  type SerializedVortexError,
  type SessionsHistoryResult,
  type SessionsListRecordsResult,
} from "@hikoo-core/ai-law-contracts";
import { readCatalog, readGroup, readUserTagsFile, readWorkspaceFile, resolveResourceUserTags, resolveWorkspaceArchived, type Harness, type WorkspaceEntry } from "@hikoo-core/ai-scroll-spec";
import type { z } from "@hikoo-core/ai-tide-core";
import { EchoesAutoIndexer, type EchoesAutoIndexerContext } from "./auto-indexer.js";
import { createIndexText, INDEX_TEXT_VERSION, isRecordEnabled, matchesTagFilter, rankSearchHits } from "./search.js";
import { groupSessionGenerations } from "./session-generations.js";
import { compareIndexRetention, sessionMeta, type EchoesStore } from "./store.js";
import {
  buildEchoKey,
  matchesSourceKind,
  parseEchoKey,
  safeNativeSessionIdSchema,
  type EchoAdapterCapabilities,
  type EchoCatalogResponse,
  type EchoHistoryResponse,
  type EchoIndexEntry,
  type EchoIndexSyncInput,
  type EchoListResponse,
  type EchoMetaEntry,
  type EchoSearchResponse,
  type EchoSessionItem,
  type EchoSourcesConfig,
  type EchoSourcesStatusResponse,
  type EchoWarning,
  type SourceFilter,
  type historyInputSchema,
  type listInputSchema,
} from "./types.js";

function indexStats(entries: readonly EchoIndexEntry[]) {
  let lastIndexedAt: string | undefined;
  for (const { indexedAt } of entries) {
    if (!lastIndexedAt || indexedAt > lastIndexedAt) lastIndexedAt = indexedAt;
  }
  return { indexedCount: entries.length, ...(lastIndexedAt ? { lastIndexedAt } : {}) };
}

type ListInput = z.infer<typeof listInputSchema>;
const INDEX_HISTORY_PAGE_SIZE = 100;
const MAX_INDEX_HISTORY_PAGES = 20;
const MAX_INDEX_MESSAGES = INDEX_HISTORY_PAGE_SIZE * MAX_INDEX_HISTORY_PAGES;
export const RELAY_PLUGIN = "hikoo.as-ai-has-written";
export const RELAY_IMPORT = "relay.importHandoff";
export const RELAY_ENTRIES = "relay.importHandoffEntries";

interface LoadedListState extends EchoListResponse {
  records: SessionsListRecordsResult["items"];
  sources: EchoSourcesConfig;
  meta: Record<string, EchoMetaEntry>;
  index: Record<string, EchoIndexEntry>;
  timedOut: boolean;
}

export class EchoesArchive {
  readonly indexer: EchoesAutoIndexer;

  constructor(
    readonly homeDir: string,
    readonly host: PluginHostBridge,
    readonly store: EchoesStore,
    indexing?: EchoesAutoIndexerContext,
  ) {
    this.indexer = new EchoesAutoIndexer(this, indexing);
  }

  relayImportMethod() {
    const methods = this.host.listCapabilityProviders("groups").find(provider => provider.pluginId === RELAY_PLUGIN)?.capability.methods;
    return methods?.includes(RELAY_ENTRIES) ? RELAY_ENTRIES : methods?.includes(RELAY_IMPORT) ? RELAY_IMPORT : undefined;
  }

  async catalog(): Promise<EchoCatalogResponse> {
    const [catalog, adapters] = await Promise.all([
      this.catalogResources(),
      this.host.callCapability<Array<{ targetId: string; capabilities?: EchoAdapterCapabilities }>>(
        "harness.runtime", "harness.listAdapters", {},
      ).catch(() => []),
    ]);
    const adapterCapabilities = Object.fromEntries(adapters.map(({ targetId, capabilities = {} }) => {
      const { openTui, tuiResume, openDesktop, openDesktopDirectory } = capabilities;
      return [targetId, { openTui, tuiResume, openDesktop, openDesktopDirectory }];
    }));
    return { ...catalog, adapterCapabilities };
  }

  private async catalogResources(): Promise<EchoCatalogResponse> {
    const [cat, core, tagStore] = await Promise.all([
      readCatalog(this.homeDir, ["workspace", "harness"]),
      this.host.callCapability<IdentitiesListResult>("hikoo.core", "identities.list", { includeDefault: true }, { pluginId: "vortex.core" }),
      readUserTagsFile(this.homeDir),
    ]);
    const workspaces = await Promise.all(cat.resources
      .filter((r): r is WorkspaceEntry => r.kind === "workspace")
      .map(async ({ id, name, rootPath }) => {
        const [doc, group] = await Promise.all([
          readWorkspaceFile(rootPath).catch(() => undefined),
          readGroup(rootPath).catch(() => undefined),
        ]);
        const validDoc = doc?.id === id ? doc : undefined;
        const groupLifecycle: "active" | "paused" | "completed" | undefined =
          group?.lifecycle === "active" || group?.lifecycle === "paused" || group?.lifecycle === "completed"
            ? group.lifecycle
            : undefined;
        const userTags = resolveResourceUserTags(tagStore, "workspace", id);
        const archived = resolveWorkspaceArchived(validDoc, groupLifecycle);
        return {
          id,
          name: validDoc?.name ?? name,
          rootPath,
          ...(validDoc?.description ? { description: validDoc.description } : {}),
          ...(validDoc ? { repos: validDoc.repos.map(({ id, path }) => ({ id, path })) } : {}),
          ...(group?.members?.length
            ? { members: group.members.map(({ id: memberId, name: memberName }) => ({ id: memberId, name: memberName })).filter((m) => m.name.trim()) }
            : {}),
          userTags,
          archived,
          hasGroup: Boolean(group),
          ...(group?.name ? { groupName: group.name } : {}),
          ...(groupLifecycle ? { groupLifecycle } : {}),
        };
      }));
    const harnesses = cat.resources
      .filter((r): r is Harness => r.kind === "harness")
      .map((h) => ({ id: h.id, name: h.name, targetId: h.targetId }));
    const identities = core.identities.map(({ id, ref, default: isDefault, name, harnessId, avatar, description, model, userTags }) =>
      ({ id, ref, default: isDefault, name, harness: harnessId ?? "", avatar, description, model, userTags }));
    return { workspaces, harnesses, identities, relayAvailable: Boolean(this.relayImportMethod()) };
  }

  async sourcesStatus(): Promise<EchoSourcesStatusResponse> {
    const [sources, { entries, warning }, catalog] = await Promise.all([
      this.store.readSources(), this.store.readIndexSafe(), this.catalogResources(),
    ]);
    const indexed = Object.values(entries);
    const native = indexed.filter((entry) => entry.sourceKind === "native");
    const harnessNames = new Map<string, Set<string>>();
    for (const { targetId, name } of catalog.harnesses) {
      const names = harnessNames.get(targetId) ?? new Set<string>();
      names.add(name);
      harnessNames.set(targetId, names);
    }
    for (const { targetId } of native) {
      if (!harnessNames.has(targetId)) harnessNames.set(targetId, new Set());
    }
    const { indexedCount: totalEntries, ...indexDates } = indexStats(indexed);
    return {
      indexState: this.indexer.state,
      sources,
      index: { totalEntries, ...indexDates, ...(warning ? { corruptWarning: warning } : {}) },
      workspaces: catalog.workspaces.map((workspace) => ({
        ...workspace,
        enabled: !sources.disabledWorkspaces.includes(workspace.id),
        ...indexStats(indexed.filter((entry) => entry.sourceKind === "workspace" && entry.workspaceId === workspace.id)),
      })),
      targets: [...harnessNames].sort(([a], [b]) => a.localeCompare(b)).map(([targetId, names]) => ({
        targetId,
        harnessNames: [...names].sort(),
        enabled: !sources.disabledTargets.includes(targetId),
        ...indexStats(native.filter((entry) => entry.targetId === targetId)),
      })),
      standalone: {
        enabled: sources.includeStandalone,
        ...indexStats(indexed.filter((entry) => entry.sourceKind === "standalone" || entry.sourceKind === "relay")),
      },
    };
  }

  private async fetchRuntimeRecords(params: {
    workspaceId?: string;
    targetId?: string;
    includeNative?: boolean;
    limit?: number;
  }): Promise<SessionsListRecordsResult & { timedOut: boolean }> {
    try {
      const res = await this.host.callCapability<SessionsListRecordsResult>("harness.runtime", "sessions.listRecords", {
        ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
        ...(params.targetId ? { targetId: params.targetId } : {}),
        ...(params.includeNative !== undefined ? { includeNative: params.includeNative } : {}),
        ...(params.limit !== undefined ? { limit: params.limit } : {}),
      });
      return {
        items: Array.isArray(res?.items) ? res.items : [],
        warnings: Array.isArray(res?.warnings) ? res.warnings : [],
        timedOut: false,
      };
    } catch (error) {
      if ((error as Partial<SerializedVortexError> | undefined)?.code !== "TIMEOUT") throw error;
      return {
        items: [],
        warnings: [{ code: "LIST_RECORDS_TIMEOUT", message: "枚举会话超时，会话列表暂不可用；已索引缓存仍可全文检索，可稍后重试。" }],
        timedOut: true,
      };
    }
  }

  private async loadListState(
    params: ListInput,
    options: { groupAware?: boolean; nativeLimit?: number; compareItems?: typeof compareIndexRetention } = {},
  ): Promise<LoadedListState> {
    const groupAware = options.groupAware !== false;
    const [sources, notes, indexRead, cat, tagStore] = await Promise.all([
      this.store.readSources(),
      this.store.readMeta(),
      this.store.readIndexSafe(),
      readCatalog(this.homeDir, ["workspace"]),
      readUserTagsFile(this.homeDir),
    ]);
    const index = indexRead.entries;
    const workspaceNames = new Map(cat.resources.map((w) => [w.id, w.name]));
    const meta: Record<string, EchoMetaEntry> = {};
    for (const key of Object.keys(index)) {
      const entry = sessionMeta(tagStore, key, notes[key]);
      if (entry) meta[key] = entry;
    }
    const includeNative = params.includeNative ?? (sources.includeNative && matchesSourceKind("native", params));
    // For group-aware listing, only scope runtime fetch by targetId for native-only/targeted lookups
    // so multi-generation chains spanning different engines stay intact; for strict single-record indexing
    // (`groupAware: false`), pass targetId directly to keep index writes strictly within the requested scope.
    const scopeRuntimeByTarget = Boolean(
      params.targetId &&
        (!groupAware ||
          params.sourceKind === "native" ||
          params.sourceKinds?.every(kind => kind === "native") ||
          (params.includeNative === true && params.limit !== undefined)),
    );
    const runtime = await this.fetchRuntimeRecords({
      workspaceId: params.workspaceId,
      ...(scopeRuntimeByTarget ? { targetId: params.targetId } : {}),
      includeNative,
      limit: params.limit ?? (includeNative ? options.nativeLimit : undefined),
    });

    const warnings: EchoWarning[] = [...runtime.warnings];
    if (indexRead.warning) warnings.push(indexRead.warning);

    const allTags = new Set<string>();
    const q = params.query?.trim().toLowerCase() ?? "";
    const enabledItems: EchoSessionItem[] = [];
    for (const raw of runtime.items) {
      if (!isRecordEnabled(raw, sources)) continue;
      const echoKey = buildEchoKey(raw);
      const entry = meta[echoKey] ?? sessionMeta(tagStore, echoKey, notes[echoKey]);
      const indexed = index[echoKey];
      const tags = entry?.tags ?? [];
      for (const t of tags) allTags.add(t);
      const workspaceName = raw.workspaceId ? workspaceNames.get(raw.workspaceId) : undefined;
      enabledItems.push({
        ...raw,
        echoKey,
        ...(workspaceName ? { workspaceName } : {}),
        active: Boolean(raw.active),
        nodeId: raw.nodeId ?? "local",
        tags,
        ...(entry?.note ? { note: entry.note } : {}),
        indexed: Boolean(indexed),
        ...(indexed?.snippet ? { snippet: indexed.snippet } : {}),
        ...(indexed?.truncated === true ? { indexTruncated: true } : {}),
      });
    }

    const hasListFilter = Boolean(
      params.sourceKind || params.sourceKinds || params.workspaceId || params.targetId || params.tag || params.tags?.length || q,
    );
    const matchesQuery = (item: EchoSessionItem): boolean => {
      if (!q) return true;
      const hay = [item.title, item.nativeSessionId, item.memberId, item.workspaceName, item.note, ...item.tags]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    };

    const items: EchoSessionItem[] = [];
    if (hasListFilter && groupAware) {
      const groups = groupSessionGenerations(enabledItems, (item) => item.echoKey);
      for (const group of groups) {
        if (!group.generations.some((g) => matchesSourceKind(g.sourceKind, params))) continue;
        if (params.workspaceId && !group.generations.some((g) => g.workspaceId === params.workspaceId)) continue;
        if (params.targetId && !group.generations.some((g) => g.targetId === params.targetId)) continue;
        if ((params.tag || params.tags?.length) && !group.generations.some((g) => matchesTagFilter(g.tags, params))) {
          continue;
        }
        if (q && !group.generations.some(matchesQuery)) continue;
        items.push(...group.generations);
      }
    } else if (hasListFilter) {
      for (const item of enabledItems) {
        if (!matchesSourceKind(item.sourceKind, params)) continue;
        if (params.workspaceId && item.workspaceId !== params.workspaceId) continue;
        if (params.targetId && item.targetId !== params.targetId) continue;
        if ((params.tag || params.tags?.length) && !matchesTagFilter(item.tags, params)) continue;
        if (q && !matchesQuery(item)) continue;
        items.push(item);
      }
    } else {
      items.push(...enabledItems);
    }
    items.sort(options.compareItems ?? ((a, b) =>
      (b.updatedAt ?? b.createdAt ?? "").localeCompare(a.updatedAt ?? a.createdAt ?? "")));
    return {
      items,
      tags: [...allTags].sort(),
      warnings,
      sources,
      records: runtime.items,
      meta,
      index,
      timedOut: runtime.timedOut,
    };
  }

  async list(params: ListInput = {}): Promise<EchoListResponse> {
    const { items, tags, warnings } = await this.loadListState(params, { nativeLimit: 200 });
    return { items, tags, warnings, indexState: this.indexer.state };
  }

  async resolveRecord(
    echoKey: string, { workspaceId, memberId }: Pick<EchoSessionItem, "workspaceId" | "memberId"> = {},
  ): Promise<EchoSessionItem> {
    const parsed = parseEchoKey(echoKey);
    const { items } = await this.list(parsed.kind === "nat"
      ? { workspaceId, targetId: parsed.targetId, includeNative: true, limit: 200 }
      : { workspaceId, includeNative: false });
    const found = items.find((item) => item.echoKey === echoKey && (!memberId || item.memberId === memberId));
    if (found) return found;
    throw notFound("这条会话的原始记录已经找不到了（可能已被移动或清理）。请先刷新「历史会话」列表，或到原 AI 应用里确认。", {
      code: "RECORD_NOT_FOUND",
      echoKey,
    });
  }

  private buildPayloadForItem(
    item: Pick<EchoSessionItem, "recordId" | "targetId" | "nativeSessionId" | "harnessId" | "cwd">,
  ): Record<string, unknown> {
    if (item.recordId) return { recordId: item.recordId };
    return {
      targetId: item.targetId,
      nativeSessionId: item.nativeSessionId,
      ...(item.harnessId ? { harnessId: item.harnessId } : {}),
      ...(item.cwd && isAbsolute(item.cwd) ? { cwd: item.cwd } : {}),
    };
  }

  private async invokeRuntimeHistory(payload: Record<string, unknown>): Promise<SessionsHistoryResult> {
    try {
      const res = await this.host.callCapability<SessionsHistoryResult>("harness.runtime", "sessions.history", payload);
      return {
        messages: Array.isArray(res?.messages) ? res.messages : [],
        truncated: Boolean(res?.truncated),
        ...(res?.oldestId ? { oldestId: res.oldestId } : {}),
        source: res?.source === "live" ? "live" : "offline",
        nodeId: res?.nodeId ?? "local",
      };
    } catch (error) {
      const err = error as Partial<SerializedVortexError> & { details?: Record<string, unknown>; message?: string };
      const msg = typeof err?.message === "string" ? err.message : String(error ?? "");
      const detailCode = typeof err?.details?.code === "string" ? err.details.code : undefined;
      const causeCode = typeof err?.details?.causeCode === "string" ? err.details.causeCode : undefined;
      if (
        err?.code === "FORBIDDEN" ||
        detailCode === "PERMISSION_DENIED" ||
        detailCode === "EACCES" ||
        detailCode === "EPERM" ||
        causeCode === "EACCES" ||
        causeCode === "EPERM" ||
        /\b(EACCES|EPERM)\b|permission denied/i.test(msg)
      ) {
        throw forbidden("暂时读不到这条会话的正文，Hikoo 没有权限访问该引擎的历史记录目录。请检查目录权限后重试。", {
          code: "PERMISSION_DENIED",
        });
      }
      if (
        err?.code === "NOT_FOUND" ||
        detailCode === "RECORD_NOT_FOUND" ||
        detailCode === "ENOENT" ||
        causeCode === "ENOENT" ||
        /has no readable log|\bENOENT\b|not found/i.test(msg)
      ) {
        throw notFound("这条会话的原始记录已经找不到了（可能已被移动或清理）。请先刷新「历史会话」列表，或到原 AI 应用里确认。", {
          code: "RECORD_NOT_FOUND",
        });
      }
      throw error;
    }
  }

  private async historyLocator(echoKey: string): Promise<Record<string, unknown>> {
    const parsed = parseEchoKey(echoKey);
    if (parsed.kind === "rec") return { recordId: parsed.recordId };
    const { items } = await this.list({ targetId: parsed.targetId, includeNative: true, limit: 200 });
    const record = items.find(item => item.echoKey === echoKey);
    return record ? this.buildPayloadForItem(record) : {
      targetId: parsed.targetId, nativeSessionId: safeNativeSessionIdSchema.parse(parsed.nativeSessionId),
    };
  }

  async history(params: z.infer<typeof historyInputSchema>): Promise<EchoHistoryResponse> {
    const { echoKey, workspaceId, memberId, recordId, targetId, nativeSessionId, harnessId, cwd, limit, beforeId, preferOffline } = params;
    const parsed = echoKey ? parseEchoKey(echoKey) : undefined;
    const memberScope = workspaceId && memberId ? { workspaceId, memberId } : undefined;
    const registered = Boolean(recordId || memberScope);
    const native = !registered && Boolean(targetId && nativeSessionId);
    if (!echoKey && !native && !registered) throw notFound("Session selector is required.");
    if (parsed && (registered && (parsed.kind !== "rec" || recordId !== undefined && parsed.recordId !== recordId) ||
      native && (parsed.kind !== "nat" || parsed.targetId !== targetId || parsed.nativeSessionId !== nativeSessionId)))
      throw invalidArgument("Session locator does not match echoKey.");
    const currentSeatKey = memberScope ? `${workspaceId}:${memberId}` : undefined;
    const selectedRecordId = recordId ?? (parsed?.kind === "rec" && parsed.recordId !== currentSeatKey ? parsed.recordId : undefined);
    const payload = native ? this.buildPayloadForItem({ targetId: targetId!, nativeSessionId: safeNativeSessionIdSchema.parse(nativeSessionId), harnessId, cwd })
      : registered ? {
        ...memberScope,
        ...(selectedRecordId && { recordId: selectedRecordId }),
      } : undefined;
    const resolvedKey = echoKey ?? (native ? `nat:${targetId}:${nativeSessionId}` : `rec:${recordId ?? `${workspaceId}:${memberId}`}`);
    const page = (locator: Record<string, unknown>) => this.invokeRuntimeHistory({ ...locator,
      ...(limit !== undefined && { limit }), ...(beforeId !== undefined && { beforeId }), ...(preferOffline === true && { preferOffline }),
    });
    const history = async () => {
      if (!payload) return page(await this.historyLocator(resolvedKey));
      try { return await page(payload); }
      catch (error) {
        if (!echoKey || !isVortexError(error) || !(error.code === "NOT_FOUND" ||
          error.details?.code === DETAIL_CODES.LOCATION_REMOVED ||
          error.code === "INVALID_ARGUMENT" && error.message === "Harness does not match the session record.")) throw error;
        const fallback = await this.historyLocator(echoKey);
        if (isDeepStrictEqual(payload, fallback)) throw error;
        return page(fallback);
      }
    };

    const [hist, notes, tagStore] = await Promise.all([
      history(), this.store.readMeta(), readUserTagsFile(this.homeDir),
    ]);
    const meta = sessionMeta(tagStore, resolvedKey, notes[resolvedKey]);
    return { echoKey: resolvedKey, ...hist, ...(meta ? { meta } : {}) };
  }

  async search(params: SourceFilter & {
    query: string;
    workspaceId?: string;
    memberId?: string;
    targetId?: string;
    tag?: string;
    tags?: string[];
    limit?: number;
  }): Promise<EchoSearchResponse> {
    // Load full enabled records within invariant sourceKind/workspaceId scope;
    // rankSearchHits merges live + cached generations into complete chains before filtering by targetId/tags & limiting.
    const state = await this.loadListState({
      sourceKind: params.sourceKind,
      sourceKinds: params.sourceKinds ? [...params.sourceKinds] : undefined,
      ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
    }, { nativeLimit: 200 });
    const hits = rankSearchHits({
      query: params.query,
      items: state.items,
      records: state.records,
      index: state.index,
      meta: state.meta,
      sources: state.sources,
      sourceKind: params.sourceKind,
      sourceKinds: params.sourceKinds,
      workspaceId: params.workspaceId,
      memberId: params.memberId,
      targetId: params.targetId,
      tag: params.tag,
      tags: params.tags,
      limit: params.limit ?? 50,
    });
    return { hits, warnings: state.warnings };
  }

  syncIndex(input: EchoIndexSyncInput = {}) {
    return this.indexer.sync(input);
  }

  async indexCandidates({ workspaceId, targetId, sourceKind, sourceKinds }: EchoIndexSyncInput) {
    const { items, index, warnings, timedOut } = await this.loadListState(
      { workspaceId, targetId, sourceKind, sourceKinds },
      { groupAware: false, nativeLimit: 200, compareItems: compareIndexRetention },
    );
    return { items, index, warnings, timedOut };
  }

  async readIndexEntry(item: EchoSessionItem): Promise<EchoIndexEntry> {
    const basePayload = this.buildPayloadForItem(item);
    const seenMessageIds = new Set<string>();
    const seenCursors = new Set<string>();
    const index = createIndexText();
    let beforeId: string | undefined;
    let truncated = false;
    historyPages: for (let page = 0; page < MAX_INDEX_HISTORY_PAGES; page++) {
      const hist = await this.invokeRuntimeHistory({
        ...basePayload, preferOffline: true, limit: INDEX_HISTORY_PAGE_SIZE, ...(beforeId !== undefined ? { beforeId } : {}),
      });
      const seenBefore = seenMessageIds.size;
      for (let i = hist.messages.length - 1; i >= 0; i--) {
        const message = hist.messages[i];
        if (seenMessageIds.has(message.id)) continue;
        if (seenMessageIds.size === MAX_INDEX_MESSAGES || !index.prepend(message)) {
          truncated = true;
          break historyPages;
        }
        seenMessageIds.add(message.id);
      }
      const noNewMessages = seenMessageIds.size === seenBefore;
      truncated = hist.truncated || (page > 0 && noNewMessages);
      if (!truncated || noNewMessages || index.full || seenMessageIds.size === MAX_INDEX_MESSAGES) break;
      const { oldestId } = hist;
      if (!oldestId || seenCursors.has(oldestId)) break;
      seenCursors.add(oldestId);
      beforeId = oldestId;
    }
    const { text, snippet } = index.finish();
    return {
      echoKey: item.echoKey,
      sourceKind: item.sourceKind,
      ...(item.recordId ? { recordId: item.recordId } : {}),
      ...(item.predecessorRecordId ? { predecessorRecordId: item.predecessorRecordId } : {}),
      ...(item.workspaceId ? { workspaceId: item.workspaceId } : {}),
      ...(item.memberId ? { memberId: item.memberId } : {}),
      ...(item.relayThreadId ? { relayThreadId: item.relayThreadId } : {}),
      targetId: item.targetId,
      nativeSessionId: item.nativeSessionId,
      ...(item.title ? { title: item.title } : {}),
      ...(item.createdAt ? { createdAt: item.createdAt } : {}),
      ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
      indexedAt: new Date().toISOString(),
      textVersion: INDEX_TEXT_VERSION,
      truncated,
      snippet,
      text,
    };
  }

  // I-5: strictly scoped to workspaceId so neither group lead nor secretary can read cross-workspace records.
  async readMemberContext(params: {
    workspaceId: string;
    memberId?: string;
    recordId?: string;
    nativeSessionId?: string;
    limit?: number;
    beforeId?: string;
    preferOffline?: boolean;
  }): Promise<EchoHistoryResponse> {
    if (params.recordId || params.nativeSessionId) {
      const runtime = await this.fetchRuntimeRecords({ workspaceId: params.workspaceId, includeNative: false });
      const match = runtime.items.find(
        (item) =>
          item.sourceKind === "workspace" &&
          item.workspaceId === params.workspaceId &&
          Boolean(item.recordId) &&
          (!params.memberId || item.memberId === params.memberId) &&
          (!params.recordId || item.recordId === params.recordId) &&
          (!params.nativeSessionId || item.nativeSessionId === params.nativeSessionId),
      );
      if (!match) {
        throw notFound("这条会话的原始记录已经找不到了（可能已被移动或清理）。请先刷新「历史会话」列表，或到原 AI 应用里确认。", {
          code: "RECORD_NOT_FOUND",
          workspaceId: params.workspaceId,
          ...(params.recordId ? { recordId: params.recordId } : {}),
          ...(params.nativeSessionId ? { nativeSessionId: params.nativeSessionId } : {}),
        });
      }
      return this.history({
        workspaceId: params.workspaceId,
        memberId: match.memberId ?? params.memberId,
        recordId: match.recordId,
        limit: params.limit,
        beforeId: params.beforeId,
        preferOffline: params.preferOffline,
      });
    }
    return this.history({
      workspaceId: params.workspaceId,
      memberId: params.memberId,
      limit: params.limit,
      beforeId: params.beforeId,
      preferOffline: params.preferOffline,
    });
  }

  async searchWorkspace(params: { workspaceId: string; query: string; memberId?: string; limit?: number }) {
    return this.search({
      query: params.query,
      sourceKind: "workspace",
      workspaceId: params.workspaceId,
      memberId: params.memberId,
      limit: params.limit ?? 30,
    });
  }
}
