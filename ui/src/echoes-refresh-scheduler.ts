export const REFRESH_COALESCE_MS = 80;
export const BACKGROUND_INDEX_REFRESH_MS = 1500;

export type EchoesRefreshFlags = {
  catalog?: boolean;
  list?: boolean;
  sources?: boolean;
  knowledge?: boolean;
  historian?: boolean;
  search?: boolean;
  quiet?: boolean;
  throttleMs?: number;
};

export type EchoesPendingRefresh = {
  catalog: boolean;
  list: boolean;
  sources: boolean;
  knowledge: boolean;
  historian: boolean;
  search: boolean;
  quiet: boolean;
};

export interface EchoesRefreshSchedulerDeps {
  isVisible: () => boolean;
  onFlush: (pending: EchoesPendingRefresh) => void;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
}

export interface EchoesRefreshScheduler {
  schedule(flags: EchoesRefreshFlags): void;
  flushIfPending(): boolean;
  onVisibilityChange(visible: boolean, forceFlush?: boolean): void;
  cancelAndClear(): void;
  dispose(): void;
  hasPending(): boolean;
}

function emptyPending(): EchoesPendingRefresh {
  return { catalog: false, list: false, sources: false, knowledge: false, historian: false, search: false, quiet: true };
}

function anyPending(pending: EchoesPendingRefresh): boolean {
  return pending.catalog || pending.list || pending.sources || pending.knowledge || pending.historian || pending.search;
}

export function createEchoesRefreshScheduler(deps: EchoesRefreshSchedulerDeps): EchoesRefreshScheduler {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id));
  let pending = emptyPending();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timerDelayMs: number | null = null;

  const stopTimer = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
      timerDelayMs = null;
    }
  };

  const flush = (): boolean => {
    stopTimer();
    if (!anyPending(pending)) return false;
    const snapshot = pending;
    pending = emptyPending();
    deps.onFlush(snapshot);
    return true;
  };

  return {
    schedule(flags: EchoesRefreshFlags) {
      const hadAny = anyPending(pending);
      if (flags.catalog) pending.catalog = true;
      if (flags.list) pending.list = true;
      if (flags.sources) pending.sources = true;
      if (flags.knowledge) pending.knowledge = true;
      if (flags.historian) pending.historian = true;
      if (flags.search) pending.search = true;
      if (!anyPending(pending)) return;
      if (!hadAny) pending.quiet = Boolean(flags.quiet);
      else if (!flags.quiet) pending.quiet = false;

      if (!deps.isVisible()) {
        stopTimer();
        return;
      }
      const requestedDelay = flags.throttleMs ?? REFRESH_COALESCE_MS;
      if (timer !== null) {
        // Urgent/shorter refresh preempts a longer background auto-index throttle window.
        if (timerDelayMs !== null && requestedDelay < timerDelayMs) {
          stopTimer();
        } else {
          return;
        }
      }
      timerDelayMs = requestedDelay;
      timer = setTimer(() => {
        timer = null;
        timerDelayMs = null;
        if (!deps.isVisible()) return;
        flush();
      }, requestedDelay);
    },

    flushIfPending(): boolean {
      if (!deps.isVisible()) return false;
      return flush();
    },

    onVisibilityChange(visible: boolean, forceFlush = false) {
      if (!visible) {
        stopTimer();
        return;
      }
      if (forceFlush || deps.isVisible()) {
        flush();
      }
    },

    cancelAndClear() {
      stopTimer();
      pending = emptyPending();
    },

    dispose() {
      stopTimer();
    },

    hasPending() {
      return anyPending(pending);
    },
  };
}
