import { rm } from "node:fs/promises";
import { join } from "node:path";
import { isVortexError, type PluginLogger, type UserTagsStoreFile } from "@hikoo-core/ai-law-contracts";
import { normalizeUserTags, readUserTagsFile, resolveResourceUserTags, userTagKey, userTagsPath } from "@hikoo-core/ai-scroll-spec";
import { readJsonValidated, hikooIdSchema, writeJsonAtomic, writeJsonValidated, z } from "@hikoo-core/ai-tide-core";
import {
  SOURCE_KINDS,
  SPEC_VERSION_RE,
  matchesSourceKind,
  type EchoIndexEntry,
  type EchoMetaEntry,
  type EchoSourcesConfig,
  type EchoWarning,
  type indexClearInputSchema,
} from "./types.js";

export const MAX_INDEX_ENTRIES = 500;
export const MAX_INDEX_TEXT_CHARS = 65_536;

type RetentionEntry = Pick<EchoIndexEntry, "echoKey" | "updatedAt" | "createdAt"> & { indexedAt?: string };

function indexRetentionTime(entry: RetentionEntry): string {
  return entry.updatedAt ?? entry.createdAt ?? entry.indexedAt ?? "";
}

export function compareIndexRetention(a: RetentionEntry, b: RetentionEntry): number {
  const byTime = indexRetentionTime(b).localeCompare(indexRetentionTime(a));
  if (byTime || a.echoKey === b.echoKey) return byTime;
  return a.echoKey < b.echoKey ? -1 : 1;
}

const storedSourcesSchema = z.looseObject({
  specVersion: z.string().regex(SPEC_VERSION_RE, "Unsupported specVersion."),
  includeStandalone: z.boolean().default(true),
  includeNative: z.boolean().default(true),
  disabledWorkspaces: z.array(hikooIdSchema).default([]),
  disabledTargets: z.array(hikooIdSchema).default([]),
});

const storedMetaEntrySchema = z.looseObject({
  note: z.string().optional(),
  updatedAt: z.string().optional(),
});
type NoteEntry = { note: string; updatedAt: string };

const storedMetaSchema = z.looseObject({
  specVersion: z.string().regex(SPEC_VERSION_RE, "Unsupported specVersion."),
  entries: z.record(z.string(), storedMetaEntrySchema).default({}),
});

const storedIndexEntrySchema = z.object({
  echoKey: z.string().min(1),
  sourceKind: z.enum(SOURCE_KINDS),
  recordId: z.string().optional(),
  predecessorRecordId: z.string().optional(),
  workspaceId: z.string().optional(),
  memberId: z.string().optional(),
  relayThreadId: z.string().optional(),
  targetId: z.string().min(1),
  nativeSessionId: z.string().min(1),
  title: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  indexedAt: z.string().min(1),
  textVersion: z.number().int().positive().optional(),
  truncated: z.boolean().optional(),
  snippet: z.string().default(""),
  text: z.string().default(""),
});

const storedIndexSchema = z.object({
  specVersion: z.string().regex(SPEC_VERSION_RE, "Unsupported specVersion."),
  entries: z.record(z.string(), storedIndexEntrySchema).default({}),
});

const DEFAULT_SOURCES: EchoSourcesConfig = {
  specVersion: "1",
  includeStandalone: true,
  includeNative: true,
  disabledWorkspaces: [],
  disabledTargets: [],
};

function dedupeSorted(items: readonly string[]): string[] {
  return [...new Set(items.map((v) => v.trim()).filter(Boolean))].sort();
}

function hasTags(store: UserTagsStoreFile, echoKey: string): boolean {
  const key = userTagKey("session", echoKey);
  return Object.hasOwn(store.items, key) || Object.hasOwn(store.categories ?? {}, key);
}

export function sessionMeta(store: UserTagsStoreFile, echoKey: string, noteEntry?: NoteEntry): EchoMetaEntry | undefined {
  if (noteEntry || hasTags(store, echoKey))
    return { updatedAt: "", ...noteEntry, tags: resolveResourceUserTags(store, "session", echoKey) };
}

export class EchoesStore {
  readonly dir: string;
  private readonly sourcesFile: string;
  private readonly metaFile: string;
  private readonly indexFile: string;

  constructor(
    private readonly homeDir: string,
    private readonly writeTags: (echoKey: string, tags: string[]) => Promise<string[]>,
    private readonly logger: Pick<PluginLogger, "warn"> = console,
  ) {
    this.dir = join(homeDir, "echoes");
    this.sourcesFile = join(this.dir, "sources.json");
    this.metaFile = join(this.dir, "meta.json");
    this.indexFile = join(this.dir, "index.json");
  }

  async readSources(): Promise<EchoSourcesConfig> {
    const doc = await readJsonValidated(this.sourcesFile, storedSourcesSchema, DEFAULT_SOURCES);
    return {
      specVersion: doc.specVersion,
      includeStandalone: doc.includeStandalone,
      includeNative: doc.includeNative,
      disabledWorkspaces: dedupeSorted(doc.disabledWorkspaces),
      disabledTargets: dedupeSorted(doc.disabledTargets),
    };
  }

  async writeSources(patch: Partial<Omit<EchoSourcesConfig, "specVersion">>): Promise<EchoSourcesConfig> {
    const current = await readJsonValidated(this.sourcesFile, storedSourcesSchema, DEFAULT_SOURCES);
    const next: EchoSourcesConfig = {
      specVersion: current.specVersion,
      includeStandalone: patch.includeStandalone ?? current.includeStandalone,
      includeNative: patch.includeNative ?? current.includeNative,
      disabledWorkspaces: dedupeSorted(patch.disabledWorkspaces ?? current.disabledWorkspaces),
      disabledTargets: dedupeSorted(patch.disabledTargets ?? current.disabledTargets),
    };
    await writeJsonValidated(this.sourcesFile, storedSourcesSchema, { ...current, ...next });
    return next;
  }

  private readMetaDocument() {
    return readJsonValidated(this.metaFile, storedMetaSchema, { specVersion: "1", entries: {} });
  }

  async readMeta(): Promise<Record<string, NoteEntry>> {
    const doc = await this.readMetaDocument();
    const out: Record<string, NoteEntry> = {};
    for (const [key, entry] of Object.entries(doc.entries)) {
      const note = entry.note?.trim();
      if (note) out[key] = { note, updatedAt: entry.updatedAt || new Date().toISOString() };
    }
    return out;
  }

  async updateMeta(echoKey: string, patch: { tags?: string[]; note?: string }): Promise<EchoMetaEntry> {
    userTagKey("session", echoKey);
    const tags = patch.tags === undefined ? resolveResourceUserTags(await readUserTagsFile(this.homeDir), "session", echoKey)
      : normalizeUserTags(patch.tags);
    const previous = await readJsonValidated(this.metaFile, storedMetaSchema);
    const doc = previous ?? { specVersion: "1", entries: {} };
    const entries = { ...doc.entries };
    const prev = entries[echoKey];
    const note = (patch.note ?? prev?.note)?.trim() || undefined;
    const updatedAt = new Date().toISOString();
    if (patch.note !== undefined) {
      const { note: _note, updatedAt: _updatedAt, ...extensions } = prev ?? {};
      if (note) entries[echoKey] = { ...extensions, note, updatedAt };
      else if (Object.keys(extensions).length) entries[echoKey] = { ...extensions, updatedAt };
      else delete entries[echoKey];
      await writeJsonValidated(this.metaFile, storedMetaSchema, { ...doc, entries });
    }
    const meta = { tags, ...(note ? { note } : {}), updatedAt };
    if (patch.tags === undefined) return meta;
    try {
      return { ...meta, tags: await this.writeTags(echoKey, tags) };
    } catch (error) {
      if (patch.note !== undefined) {
        try {
          if (previous) await writeJsonValidated(this.metaFile, storedMetaSchema, previous);
          else await rm(this.metaFile, { force: true });
        } catch (rollback) {
          this.logger.warn("Could not restore the session note after a failed save.", { echoKey, error: String(rollback) });
        }
      }
      throw error;
    }
  }

  async readIndex(): Promise<Record<string, EchoIndexEntry>> {
    const { entries } = await this.readIndexSafe();
    return entries;
  }

  async migrateNativeEntry(fromKey: string, toKey: string): Promise<void> {
    const [meta, tagStore] = await Promise.all([this.readMetaDocument(), readUserTagsFile(this.homeDir)]);
    const from = meta.entries[fromKey];
    if (hasTags(tagStore, fromKey)) {
      const fromTags = resolveResourceUserTags(tagStore, "session", fromKey);
      const toTags = resolveResourceUserTags(tagStore, "session", toKey);
      const merged = dedupeSorted([...fromTags, ...toTags]);
      if (merged.length > 32 || merged.some(tag => tag.length > 40)) {
        const tagsFile = userTagsPath(this.homeDir);
        const fresh = await readJsonValidated(tagsFile, z.looseObject({
          specVersion: z.literal("1"),
          items: z.record(z.string(), z.unknown()),
          categories: z.record(z.string(), z.unknown()).optional(),
        }), { ...tagStore });
        const fromTagKey = userTagKey("session", fromKey), toTagKey = userTagKey("session", toKey);
        fresh.items[toTagKey] = merged;
        delete fresh.items[fromTagKey];
        if (fresh.categories) {
          delete fresh.categories[fromTagKey];
          delete fresh.categories[toTagKey];
          if (!Object.keys(fresh.categories).length) delete fresh.categories;
        }
        await writeJsonAtomic(tagsFile, fresh);
      } else {
        await this.writeTags(toKey, merged);
        await this.writeTags(fromKey, []);
      }
    }
    if (from) {
      const to = meta.entries[toKey];
      const preferred = to?.note?.trim() ? to : from;
      const note = preferred.note?.trim() || undefined;
      meta.entries[toKey] = {
        ...from, ...to, note,
        updatedAt: note ? preferred.updatedAt || new Date().toISOString() : to?.updatedAt ?? from.updatedAt,
      };
      delete meta.entries[fromKey];
      await writeJsonValidated(this.metaFile, storedMetaSchema, meta);
    }

    const index = await this.readIndex();
    if (Object.hasOwn(index, fromKey)) {
      delete index[fromKey];
      await writeJsonValidated(this.indexFile, storedIndexSchema, { specVersion: "1", entries: index });
    }
  }

  async readIndexSafe(): Promise<{ entries: Record<string, EchoIndexEntry>; warning?: EchoWarning }> {
    try {
      const doc = await readJsonValidated(this.indexFile, storedIndexSchema, { specVersion: "1", entries: {} });
      return { entries: doc.entries };
    } catch (error) {
      if (isVortexError(error) && error.code === "INVALID_ARGUMENT") {
        return {
          entries: {},
          warning: {
            code: "INDEX_CORRUPT",
            message: "全文索引缓存已损坏，已按空索引降级；点击「同步索引」可重建。",
          },
        };
      }
      throw error;
    }
  }

  async clearIndex({ workspaceId, targetId, sourceKind, sourceKinds, echoKey }: z.infer<typeof indexClearInputSchema> = {}) {
    const entries = await this.readIndex();
    let cleared = 0;
    for (const [key, entry] of Object.entries(entries)) {
      if (workspaceId !== undefined && entry.workspaceId !== workspaceId) continue;
      if (targetId !== undefined && entry.targetId !== targetId) continue;
      if (!matchesSourceKind(entry.sourceKind, { sourceKind, sourceKinds })) continue;
      if (echoKey !== undefined && entry.echoKey !== echoKey) continue;
      delete entries[key];
      cleared += 1;
    }
    const scoped = [workspaceId, targetId, sourceKind, sourceKinds, echoKey].some((value) => value !== undefined);
    if (cleared > 0 || !scoped) {
      await writeJsonValidated(this.indexFile, storedIndexSchema, { specVersion: "1", entries });
    }
    return { cleared, remaining: Object.keys(entries).length };
  }

  async upsertIndexEntries(
    batch: readonly EchoIndexEntry[],
    options?: { replace?: boolean },
  ): Promise<Record<string, EchoIndexEntry>> {
    const entries = options?.replace ? {} : (await this.readIndexSafe()).entries;
    for (const item of batch) {
      const text = item.text.length > MAX_INDEX_TEXT_CHARS ? item.text.slice(0, MAX_INDEX_TEXT_CHARS) : item.text;
      entries[item.echoKey] = {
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
        indexedAt: item.indexedAt,
        ...(item.textVersion !== undefined ? { textVersion: item.textVersion } : {}),
        ...(item.truncated !== undefined ? { truncated: item.truncated } : {}),
        snippet: item.snippet.slice(0, 280),
        text,
      };
    }
    const keys = Object.keys(entries);
    if (keys.length > MAX_INDEX_ENTRIES) {
      keys.sort((a, b) => compareIndexRetention(entries[a], entries[b]));
      for (const stale of keys.slice(MAX_INDEX_ENTRIES)) delete entries[stale];
    }
    await writeJsonValidated(this.indexFile, storedIndexSchema, { specVersion: "1", entries });
    return entries;
  }
}
