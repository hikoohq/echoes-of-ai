import { setImmediate as yieldImmediate, setTimeout as delay } from "node:timers/promises";
import { failedPrecondition } from "@hikoo-core/ai-law-contracts";
import type { EchoesArchive } from "./archive.js";
import { INDEX_TEXT_VERSION } from "./search.js";
import { compareIndexRetention, MAX_INDEX_ENTRIES } from "./store.js";
import type { EchoIndexEntry, EchoIndexState, EchoIndexSyncInput, EchoSessionItem, EchoWarning } from "./types.js";

const DEFAULTS = {
  initialDelayMs: 3_000,
  debounceMs: 2_000,
  intervalMs: 5 * 60_000,
  batchSize: 10,
  batchDelayMs: 250,
  manualBatchSize: 20,
  failedCooldownMs: 10 * 60_000,
};
const AUTO_BATCHES_PER_WRITE = 5;

export type EchoesAutoIndexOptions = Partial<typeof DEFAULTS>;
type IndexMode = NonNullable<EchoIndexState["mode"]>;
type IndexMutation = "clear" | "sources" | "migrate";
type IndexSyncResult = { synced: number; skipped: number; failed: number; warnings: EchoWarning[] };
type IndexChange = { indexState: EchoIndexState; indexChanged?: true; sourcesChanged?: true };
type IndexBatch = { entries: Array<{ entry: EchoIndexEntry; dirtyVersion?: number }>; warnings: EchoWarning[] };

export interface EchoesAutoIndexerContext {
  autoIndex?: EchoesAutoIndexOptions | false;
  write?: <T>(operation: () => Promise<T>) => Promise<T>;
  changed?: (event: IndexChange) => void;
  onError?: (error: unknown) => void;
}

function emptyResult(): IndexSyncResult {
  return { synced: 0, skipped: 0, failed: 0, warnings: [] };
}

function unchanged(item: EchoSessionItem, previous: EchoIndexEntry | undefined, nativeRefreshCutoff?: number): boolean {
  if (!previous || previous.sourceKind !== item.sourceKind || previous.textVersion !== INDEX_TEXT_VERSION) return false;
  if (item.updatedAt) return previous.updatedAt === item.updatedAt;
  if (item.sourceKind === "native" &&
      (nativeRefreshCutoff === undefined || !(Date.parse(previous.indexedAt ?? "") > nativeRefreshCutoff))) return false;
  return !item.active && previous.updatedAt === undefined && previous.createdAt === item.createdAt;
}

export class EchoesAutoIndexer {
  private readonly options: typeof DEFAULTS;
  private readonly write: NonNullable<EchoesAutoIndexerContext["write"]>;
  private readonly enabled: boolean;
  private initialTimer?: NodeJS.Timeout;
  private debounceTimer?: NodeJS.Timeout;
  private intervalTimer?: NodeJS.Timeout;
  private rerunRequested = false;
  private readonly dirtyVersions = new Map<string, number>();
  private dirtyVersion = 0;
  private readonly failedCooldown = new Map<string, { updatedAt?: string; until: number }>();
  private active?: { mode: IndexMode; controller: AbortController };
  private tail: Promise<void> = Promise.resolve();
  private manualRequests = 0;
  private mutations = 0;
  private mutationEpoch = 0;
  private disposal?: Promise<void>;
  private indexState: EchoIndexState = { running: false, processed: 0, total: 0, synced: 0, failed: 0 };

  constructor(private readonly archive: EchoesArchive, private readonly context: EchoesAutoIndexerContext = {}) {
    const { autoIndex = false, write = (operation) => operation() } = context;
    this.enabled = autoIndex !== false;
    this.options = { ...DEFAULTS, ...(autoIndex || {}) };
    this.write = write;
  }

  get state(): EchoIndexState { return this.indexState; }

  start(): void {
    if (!this.enabled || this.disposal) return;
    this.initialTimer ??= setTimeout(() => {
      this.initialTimer = undefined;
      this.runAuto();
    }, this.options.initialDelayMs).unref();
    this.schedule();
  }

  request(): void {
    if (!this.enabled || this.disposal) return;
    this.rerunRequested = true;
    this.schedule();
  }

  markDirty(echoKey: string): void {
    if (this.disposal) return;
    this.dirtyVersions.set(echoKey, ++this.dirtyVersion);
    this.failedCooldown.delete(echoKey);
    this.request();
  }

  sync(input: EchoIndexSyncInput): Promise<IndexSyncResult> {
    if (this.disposal) return Promise.resolve(emptyResult());
    const requestedEpoch = this.mutationEpoch;
    this.manualRequests++;
    const preemptedAuto = this.interruptAuto("manual");
    const result = this.tail.then(async () => {
      if (!this.current(requestedEpoch)) return emptyResult();
      // Wait behind mutations already in the archive queue before taking a source snapshot.
      if (this.mutations) await this.write(async () => {});
      if (!this.current(requestedEpoch)) return emptyResult();
      this.failedCooldown.clear();
      return this.run("manual", input, requestedEpoch);
    });
    const settled = () => {
      this.manualRequests--;
      if (preemptedAuto && this.current(requestedEpoch)) this.rerunRequested = true;
      this.schedule();
    };
    this.tail = result.then(settled, settled);
    return result;
  }

  async mutate<T>(kind: IndexMutation, operation: () => Promise<T>, shouldFence?: (result: T) => boolean): Promise<T> {
    if (this.disposal) throw failedPrecondition("回响已停止。");
    this.mutations++;
    // File notifications must establish a change before interrupting a live scan.
    if (!shouldFence) this.interruptAuto();
    if (kind === "clear") this.resetAutomaticWork();
    try {
      return await this.write(async () => {
        if (this.disposal) throw failedPrecondition("回响已停止。");
        const result = await operation();
        if (this.disposal || (shouldFence && !shouldFence(result))) return result;
        this.mutationEpoch++;
        this.active?.controller.abort();
        const wasRunning = this.stopProgress();
        if (kind === "clear") {
          // A source mutation ahead of this clear can have requested another scan.
          this.resetAutomaticWork();
          this.context.changed?.({ indexChanged: true, indexState: this.state });
        }
        if (kind === "sources") {
          this.cancelDebounce();
          this.failedCooldown.clear();
          this.request();
          this.context.changed?.({ sourcesChanged: true, indexState: this.state });
        }
        if (kind === "migrate") {
          this.cancelDebounce();
          if (wasRunning) this.context.changed?.({ indexState: this.state });
        }
        return result;
      });
    } finally {
      this.mutations--;
      this.schedule();
    }
  }

  dispose(): Promise<void> {
    if (this.disposal) return this.disposal;
    this.mutationEpoch++;
    this.resetAutomaticWork();
    clearTimeout(this.intervalTimer);
    this.intervalTimer = undefined;
    this.disposal = this.tail.then(() => this.write(async () => {}));
    this.active?.controller.abort();
    if (this.stopProgress()) this.context.changed?.({ indexState: this.state });
    return this.disposal;
  }

  private current(epoch: number): boolean {
    return this.mutationEpoch === epoch && !this.disposal;
  }

  private interruptAuto(reason?: "manual"): boolean {
    if (this.active?.mode !== "auto" || this.active.controller.signal.aborted) return false;
    this.active.controller.abort(reason);
    return true;
  }

  private cancelDebounce(): void {
    clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
    this.rerunRequested = false;
  }

  private resetAutomaticWork(): void {
    clearTimeout(this.initialTimer);
    this.initialTimer = undefined;
    this.cancelDebounce();
    this.dirtyVersions.clear();
    this.failedCooldown.clear();
  }

  private get busy(): boolean {
    return Boolean(this.active || this.manualRequests || this.mutations);
  }

  private schedule(): void {
    if (!this.enabled || this.disposal || this.busy) return;
    if (this.rerunRequested) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = undefined;
        this.runAuto();
      }, this.options.debounceMs).unref();
    }
    this.intervalTimer ??= setTimeout(() => {
      this.intervalTimer = undefined;
      this.runAuto();
    }, this.options.intervalMs).unref();
  }

  private runAuto(): void {
    if (this.disposal || this.busy) return;
    this.cancelDebounce();
    this.tail = this.run("auto", {}, this.mutationEpoch)
      .then(() => undefined, (error) => this.context.onError?.(error))
      .finally(() => this.schedule());
  }

  private stopProgress(completed = false): boolean {
    if (!this.indexState.running) return false;
    this.indexState = {
      ...this.indexState,
      running: false,
      ...(completed && { lastCompletedAt: new Date().toISOString() }),
    };
    return true;
  }

  private async run(mode: IndexMode, input: EchoIndexSyncInput, epoch: number): Promise<IndexSyncResult> {
    const controller = new AbortController();
    this.active = { mode, controller };
    const { signal } = controller;
    const current = () => !signal.aborted && this.current(epoch);
    const canWrite = () => this.current(epoch) && (!signal.aborted || signal.reason === "manual");
    const result = emptyResult();
    let completed = false;
    try {
      const state = await this.archive.indexCandidates(input);
      if (!current()) return result;
      result.warnings.push(...state.warnings);
      if (state.timedOut) return result;
      const automatic = mode === "auto";
      const now = Date.now();
      const nativeRefreshCutoff = automatic ? now - this.options.intervalMs : undefined;
      const retained = Object.values(state.index);
      const cutoff = automatic && retained.length >= MAX_INDEX_ENTRIES
        ? retained.sort(compareIndexRetention)[MAX_INDEX_ENTRIES - 1]
        : undefined;
      for (const [key, failure] of this.failedCooldown) {
        if (failure.until <= now) this.failedCooldown.delete(key);
      }
      const pending = state.items.slice(0, MAX_INDEX_ENTRIES).filter((item) => {
        const prev = state.index[item.echoKey];
        const failure = this.failedCooldown.get(item.echoKey);
        if (!input.force && !this.dirtyVersions.has(item.echoKey) && unchanged(item, prev, nativeRefreshCutoff)) {
          result.skipped++;
          return false;
        }
        if (automatic && failure && failure.updatedAt === item.updatedAt) return false;
        // Cache-only entries occupy the same window. Undated records get indexedAt when saved.
        return !cutoff || Boolean(prev) || (item.updatedAt ?? item.createdAt) === undefined || compareIndexRetention(item, cutoff) < 0;
      }).slice(0, input.limit ?? MAX_INDEX_ENTRIES);
      if (!pending.length) return result;

      this.indexState = { ...this.indexState, running: true, mode, total: pending.length, processed: 0, synced: 0, failed: 0 };
      this.context.changed?.({ indexState: this.state });
      const batchSize = automatic ? this.options.batchSize : this.options.manualBatchSize;
      const buffered: IndexBatch["entries"] = [];
      const flush = async (warnings: EchoWarning[] = []) => {
        if (!buffered.length) {
          this.recordBatch(result, 0, 0, warnings);
          return;
        }
        await this.write(async () => {
          if (!canWrite()) return;
          const retained = await this.archive.store.upsertIndexEntries(buffered.map(({ entry }) => entry));
          let synced = 0;
          for (const { entry, dirtyVersion } of buffered) {
            if (!Object.hasOwn(retained, entry.echoKey)) continue;
            synced++;
            if (this.dirtyVersions.get(entry.echoKey) === dirtyVersion) {
              this.dirtyVersions.delete(entry.echoKey);
              this.failedCooldown.delete(entry.echoKey);
            }
          }
          this.recordBatch(result, synced, buffered.length - synced, warnings);
        });
        buffered.length = 0;
      };
      for (let i = 0; i < pending.length && current(); i += batchSize) {
        const { entries, warnings } = await this.readBatch(pending.slice(i, i + batchSize), current, automatic);
        if (!canWrite()) break;
        buffered.push(...entries);
        const hasMore = i + batchSize < pending.length;
        if (!automatic || !hasMore || signal.aborted || (i / batchSize + 1) % AUTO_BATCHES_PER_WRITE === 0 || this.options.batchDelayMs >= 1_000) {
          await flush(warnings);
        } else {
          this.recordBatch(result, 0, 0, warnings, buffered.length);
        }

        if (hasMore && current()) {
          try {
            if (automatic) await delay(this.options.batchDelayMs, undefined, { ref: false, signal });
            else await yieldImmediate(undefined, { signal });
          } catch (error) {
            if (!signal.aborted) throw error;
          }
        }
      }
      if (buffered.length && canWrite()) await flush();
      completed = current();
      return result;
    } finally {
      this.active = undefined;
      if (this.stopProgress(completed)) this.context.changed?.({ indexState: this.state });
    }
  }

  private async readBatch(items: EchoSessionItem[], current: () => boolean, automatic: boolean): Promise<IndexBatch> {
    const batch: IndexBatch = { entries: [], warnings: [] };
    for (const item of items) {
      if (!current()) break;
      const dirtyVersion = this.dirtyVersions.get(item.echoKey);
      try {
        const entry = await this.archive.readIndexEntry(item);
        if (!current()) break;
        batch.entries.push({ entry, dirtyVersion });
      } catch {
        if (!current()) break;
        const label = item.title?.trim() || item.nativeSessionId;
        batch.warnings.push({ code: "INDEX_SYNC_PARTIAL", message: `「${label}」暂时读不到正文`, sessionTitle: label, targetId: item.targetId });
        if (automatic && this.dirtyVersions.get(item.echoKey) === dirtyVersion) {
          this.failedCooldown.set(item.echoKey, { updatedAt: item.updatedAt, until: Date.now() + this.options.failedCooldownMs });
        }
      }
    }
    return batch;
  }

  private recordBatch(result: IndexSyncResult, synced: number, discarded: number, warnings: EchoWarning[], buffered = 0): void {
    result.synced += synced;
    result.skipped += discarded;
    result.failed += warnings.length;
    result.warnings.push(...warnings);
    if (!this.indexState.running) return;
    this.indexState = {
      ...this.indexState,
      total: this.indexState.total - discarded,
      processed: result.synced + result.failed + buffered,
      synced: result.synced,
      failed: result.failed,
    };
    this.context.changed?.({ ...(synced > 0 && { indexChanged: true }), indexState: this.state });
  }
}
