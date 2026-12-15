import { isAbsolute } from "node:path";
import {
  forbidden,
  notFound,
  type IdentitiesListResult,
  type PluginHostBridge,
  type SerializedVortexError,
  type SessionsHistoryResult,
  type SessionsListRecordsResult,
} from "@hikoo-core/ai-law-contracts";
import { readCatalog, readGroup, readUserTagsFile, readWorkspaceFile, resolveResourceUserTags, resolveWorkspaceArchived, type Harness, type WorkspaceEntry } from "@hikoo-core/ai-scroll-spec";
import type { z } from "@hikoo-core/ai-tide-core";
import { extractPlainText, isRecordEnabled, matchesTagFilter, rankSearchHits } from "./search.js";
import { groupSessionGenerations } from "./session-generations.js";
import { sessionMeta, type EchoesStore } from "./store.js";
import {
  buildEchoKey,
  parseEchoKey,
  safeNativeSessionIdSchema,
  type EchoAdapterCapabilities,
  type EchoCatalogResponse,
  type EchoHistoryResponse,
  type EchoIndexEntry,
  type EchoListResponse,
  type EchoMetaEntry,
  type EchoSearchResponse,
  type EchoSessionItem,
  type EchoSourcesConfig,
  type EchoSourcesStatusResponse,
  type EchoWarning,
  type SourceKind,
  type indexSyncInputSchema,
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
export const RELAY_PLUGIN = "hikoo.as-ai-has-written";
export const RELAY_IMPORT = "relay.importHandoff";

interface LoadedListState extends EchoListResponse {
  records: SessionsListRecordsResult["items"];
  sources: EchoSourcesConfig;
  meta: Record<string, EchoMetaEntry>;
  index: Record<string, EchoIndexEntry>;
  timedOut: boolean;
}

export class EchoesArchive {
  constructor(
    readonly homeDir: string,
    readonly host: PluginHostBridge,
    readonly store: EchoesStore,
  ) {}

  relayAvailable(): boolean {
    return this.host.listCapabilityProviders("groups").some(provider =>
      provider.pluginId === RELAY_PLUGIN && provider.capability.methods?.includes(RELAY_IMPORT));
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
          ...(validDoc ? { repos: validDoc.repos.map(({ id }) => ({ id })) } : {}),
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
    return { workspaces, harnesses, identities, relayAvailable: this.relayAvailable() };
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
    options: { groupAware?: boolean } = {},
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
    const includeNative = params.includeNative ?? (sources.includeNative && (!params.sourceKind || params.sourceKind === "native"));
    // For group-aware listing, only scope runtime fetch by targetId for native-only/targeted lookups
    // so multi-generation chains spanning different engines stay intact; for strict single-record indexing
    // (`groupAware: false`), pass targetId directly to keep index writes strictly within the requested scope.
    const scopeRuntimeByTarget = Boolean(
      params.targetId &&
        (!groupAware ||
          params.sourceKind === "native" ||
          (params.includeNative === true && params.limit !== undefined)),
    );
    const runtime = await this.fetchRuntimeRecords({
      workspaceId: params.workspaceId,
      ...(scopeRuntimeByTarget ? { targetId: params.targetId } : {}),
      includeNative,
      limit: params.limit,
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
      });
    }

    const hasListFilter = Boolean(
      params.sourceKind || params.workspaceId || params.targetId || params.tag || params.tags?.length || q,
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
        if (params.sourceKind && !group.generations.some((g) => g.sourceKind === params.sourceKind)) continue;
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
        if (params.sourceKind && item.sourceKind !== params.sourceKind) continue;
        if (params.workspaceId && item.workspaceId !== params.workspaceId) continue;
        if (params.targetId && item.targetId !== params.targetId) continue;
        if ((params.tag || params.tags?.length) && !matchesTagFilter(item.tags, params)) continue;
        if (q && !matchesQuery(item)) continue;
        items.push(item);
      }
    } else {
      items.push(...enabledItems);
    }
    items.sort((a, b) => (b.updatedAt ?? b.createdAt ?? "").localeCompare(a.updatedAt ?? a.createdAt ?? ""));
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
    const { items, tags, warnings } = await this.loadListState(params);
    return { items, tags, warnings };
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
    throw notFound("这条会话的原始记录已经找不到了（可能已被移动或清理）。请先刷新「AI的回响」列表，或到原 AI 应用里确认。", {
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
        throw notFound("这条会话的原始记录已经找不到了（可能已被移动或清理）。请先刷新「AI的回响」列表，或到原 AI 应用里确认。", {
          code: "RECORD_NOT_FOUND",
        });
      }
      throw error;
    }
  }

  async history(params: {
    echoKey?: string;
    workspaceId?: string;
    memberId?: string;
    recordId?: string;
    targetId?: string;
    nativeSessionId?: string;
    harnessId?: string;
    cwd?: string;
    limit?: number;
    beforeId?: string;
    preferOffline?: boolean;
  }): Promise<EchoHistoryResponse> {
    let payload: Record<string, unknown>;
    let resolvedKey = params.echoKey;
    if (params.workspaceId && params.memberId && params.recordId) {
      payload = { workspaceId: params.workspaceId, memberId: params.memberId, recordId: params.recordId };
      resolvedKey ??= `rec:${params.recordId}`;
    } else if (params.recordId) {
      payload = { recordId: params.recordId };
      resolvedKey ??= `rec:${params.recordId}`;
    } else if (params.workspaceId && params.memberId) {
      payload = { workspaceId: params.workspaceId, memberId: params.memberId };
      resolvedKey ??= `rec:${params.workspaceId}:${params.memberId}`;
    } else if (params.targetId && params.nativeSessionId) {
      payload = this.buildPayloadForItem({
        targetId: params.targetId,
        nativeSessionId: safeNativeSessionIdSchema.parse(params.nativeSessionId),
        harnessId: params.harnessId,
        cwd: params.cwd,
      });
      resolvedKey ??= `nat:${params.targetId}:${params.nativeSessionId}`;
    } else if (params.echoKey) {
      const parsed = parseEchoKey(params.echoKey);
      if (parsed.kind === "rec") {
        payload = { recordId: parsed.recordId };
      } else {
        const { items } = await this.list({ targetId: parsed.targetId, includeNative: true, limit: 200 });
        const record = items.find((item) => item.echoKey === params.echoKey);
        payload = record ? this.buildPayloadForItem(record) : {
          targetId: parsed.targetId,
          nativeSessionId: safeNativeSessionIdSchema.parse(parsed.nativeSessionId),
        };
      }
    } else {
      throw notFound("Session selector is required.");
    }
    if (params.limit !== undefined) payload.limit = params.limit;
    if (params.beforeId !== undefined) payload.beforeId = params.beforeId;
    if (params.preferOffline === true) payload.preferOffline = true;

    const [hist, notes, tagStore] = await Promise.all([
      this.invokeRuntimeHistory(payload), this.store.readMeta(), readUserTagsFile(this.homeDir),
    ]);
    const meta = sessionMeta(tagStore, resolvedKey!, notes[resolvedKey!]);
    return { echoKey: resolvedKey!, ...hist, ...(meta ? { meta } : {}) };
  }

  async search(params: {
    query: string;
    sourceKind?: SourceKind;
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
      ...(params.sourceKind ? { sourceKind: params.sourceKind } : {}),
      ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
    });
    const hits = rankSearchHits({
      query: params.query,
      items: state.items,
      records: state.records,
      index: state.index,
      meta: state.meta,
      sources: state.sources,
      sourceKind: params.sourceKind,
      workspaceId: params.workspaceId,
      memberId: params.memberId,
      targetId: params.targetId,
      tag: params.tag,
      tags: params.tags,
      limit: params.limit ?? 50,
    });
    return { hits, warnings: state.warnings };
  }

  async syncIndex({ workspaceId, targetId, sourceKind, force, limit }: z.infer<typeof indexSyncInputSchema> = {}) {
    const cap = limit ?? 50;
    const state = await this.loadListState(
      {
        workspaceId,
        targetId,
        sourceKind,
        ...(sourceKind === "native" ? { limit: cap } : {}),
      },
      { groupAware: false },
    );
    if (state.timedOut) {
      return { synced: 0, skipped: 0, failed: 0, warnings: state.warnings };
    }
    const updated: EchoIndexEntry[] = [];
    let skipped = 0;
    let failed = 0;
    const syncWarnings: EchoWarning[] = [...state.warnings];

    for (const item of state.items.slice(0, cap)) {
      const prev = state.index[item.echoKey];
      if (!force && prev && item.updatedAt && prev.updatedAt === item.updatedAt && prev.sourceKind === item.sourceKind) {
        skipped += 1;
        continue;
      }
      try {
        const hist = await this.invokeRuntimeHistory({ ...this.buildPayloadForItem(item), limit: 40 });
        const { text, snippet } = extractPlainText(hist.messages);
        updated.push({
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
          snippet,
          text,
        });
      } catch {
        failed += 1;
        const label = item.title?.trim() || item.nativeSessionId;
        syncWarnings.push({
          code: "INDEX_SYNC_PARTIAL",
          message: `「${label}」暂时读不到正文`,
          sessionTitle: label,
          targetId: item.targetId,
        });
      }
    }
    if (updated.length > 0) await this.store.upsertIndexEntries(updated);
    return { synced: updated.length, skipped, failed, warnings: syncWarnings };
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
        throw notFound("这条会话的原始记录已经找不到了（可能已被移动或清理）。请先刷新「AI的回响」列表，或到原 AI 应用里确认。", {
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
