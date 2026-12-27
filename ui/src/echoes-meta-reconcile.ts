import type { EchoSessionItem } from "./echoes-types.js";

export interface ConfirmedEchoMetaEntry {
  noteSeq?: number;
  note?: string | null;
  tagsSeq?: number;
  tags?: string[];
}

export interface ConfirmedEchoMetaPatch {
  note?: string | null;
  tags?: string[];
}

export function recordConfirmedEchoMeta(
  store: Map<string, ConfirmedEchoMetaEntry>,
  echoKey: string,
  writeSeq: number,
  patch: ConfirmedEchoMetaPatch,
): void {
  const existing = store.get(echoKey) ?? {};
  const next: ConfirmedEchoMetaEntry = { ...existing };
  if (patch.note !== undefined) {
    next.noteSeq = writeSeq;
    next.note = patch.note;
  }
  if (patch.tags !== undefined) {
    next.tagsSeq = writeSeq;
    next.tags = [...patch.tags];
  }
  store.set(echoKey, next);
}

export function applyConfirmedMetaToItem(
  item: EchoSessionItem,
  confirmed: ConfirmedEchoMetaEntry | undefined,
  requestStartSeq: number,
): { item: EchoSessionItem; tagsOverridden: boolean } {
  if (!confirmed) return { item, tagsOverridden: false };
  const overrideNote = confirmed.noteSeq !== undefined && confirmed.noteSeq > requestStartSeq;
  const overrideTags = confirmed.tagsSeq !== undefined && confirmed.tagsSeq > requestStartSeq;
  if (!overrideNote && !overrideTags) return { item, tagsOverridden: false };

  const merged: EchoSessionItem = {
    ...item,
    ...(overrideTags && confirmed.tags !== undefined ? { tags: [...confirmed.tags] } : {}),
  };
  if (overrideNote) {
    if (confirmed.note) merged.note = confirmed.note;
    else delete merged.note;
  }
  return { item: merged, tagsOverridden: overrideTags };
}

export function reconcileEchoListWithConfirmedMeta(params: {
  items: readonly EchoSessionItem[];
  listTags: readonly string[];
  confirmedMeta: Map<string, ConfirmedEchoMetaEntry>;
  requestStartSeq: number;
  pruneSatisfied?: boolean;
}): { items: EchoSessionItem[]; tags: string[] } {
  const { items, listTags, confirmedMeta, requestStartSeq, pruneSatisfied = true } = params;
  let anyTagsOverridden = false;
  const mergedItems = items.map((item) => {
    const { item: nextItem, tagsOverridden } = applyConfirmedMetaToItem(
      item,
      confirmedMeta.get(item.echoKey),
      requestStartSeq,
    );
    if (tagsOverridden) anyTagsOverridden = true;
    return nextItem;
  });

  if (pruneSatisfied && confirmedMeta.size > 0) {
    for (const [key, entry] of confirmedMeta.entries()) {
      const keepNote = entry.noteSeq !== undefined && entry.noteSeq > requestStartSeq;
      const keepTags = entry.tagsSeq !== undefined && entry.tagsSeq > requestStartSeq;
      if (!keepNote && !keepTags) {
        confirmedMeta.delete(key);
      } else if (!keepNote || !keepTags) {
        confirmedMeta.set(key, {
          ...(keepNote ? { noteSeq: entry.noteSeq, note: entry.note } : {}),
          ...(keepTags ? { tagsSeq: entry.tagsSeq, tags: entry.tags } : {}),
        });
      }
    }
  }

  const nextTags = anyTagsOverridden
    ? [...new Set(mergedItems.flatMap((item) => item.tags))].sort()
    : [...listTags];
  return { items: mergedItems, tags: nextTags };
}
