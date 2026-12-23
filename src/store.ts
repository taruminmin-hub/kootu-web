import { create } from 'zustand';
import {
  FILE_NAME_JOIN_FORMATS, FILE_NAME_NUMBER_FORMATS, PAGE_NUMBER_FORMATS, PAGE_NUMBER_POSITIONS,
  STAMP_COLORS, STAMP_FORMATS, SYMBOLS,
} from './types';
import type { Annotation, FileEntry, Rotation, Settings } from './types';
import { rotateAnnotation } from './lib/annotations';
import { pageSize } from './lib/pdfjs';
import { displayName } from './lib/stamp';

const SETTINGS_KEY = 'kootu-settings';

const defaultSettings: Settings = {
  symbol: '甲',
  customSymbol: '',
  startNumber: 1,
  stampFormat: 'full-cert',
  fontSize: 14,
  color: 'red',
  marginTop: 20,
  marginRight: 20,
  whiteBackground: false,
  border: false,
  pageNumberEnabled: false,
  pageNumberFormat: 'n',
  pageNumberPosition: 'bottom-center',
  pageNumberFontSize: 10,
  pageNumberColor: 'black',
  fileNameNumberFormat: 'zero-padded',
  fileNameJoinFormat: 'space',
  customFileNameFormat: '{stamp} {name}.pdf',
  mergeBranches: false,
  autoRotateLandscape: false,
};

/** 選択肢のある設定の、とりうる値 */
const CHOICES: { [K in keyof Settings]?: readonly Settings[K][] } = {
  symbol: [...SYMBOLS, 'custom'],
  stampFormat: STAMP_FORMATS,
  color: STAMP_COLORS,
  pageNumberFormat: PAGE_NUMBER_FORMATS,
  pageNumberPosition: PAGE_NUMBER_POSITIONS,
  pageNumberColor: STAMP_COLORS,
  fileNameNumberFormat: FILE_NAME_NUMBER_FORMATS,
  fileNameJoinFormat: FILE_NAME_JOIN_FORMATS,
};

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    const merged = { ...defaultSettings } as Record<string, unknown>;
    // 既知のキーで、型と値が合うものだけを引き継ぐ（古い版の設定が残っていても壊れないように）
    for (const key of Object.keys(defaultSettings) as (keyof Settings)[]) {
      const value: unknown = saved[key];
      const choices: readonly unknown[] | undefined = CHOICES[key];
      if (typeof value === typeof merged[key] && (!choices || choices.includes(value))) merged[key] = value;
    }
    return merged as unknown as Settings;
  } catch {
    return defaultSettings;
  }
}

export const uid = () => crypto.randomUUID();

const HISTORY_LIMIT = 50;

/** その主番号グループの終わり（次の主番号の位置） */
function groupEnd(entries: FileEntry[], index: number): number {
  let end = index + 1;
  while (entries[end]?.isBranch) end++;
  return end;
}

/** 先頭は必ず主番号にする */
function normalize(entries: FileEntry[]): FileEntry[] {
  return entries[0]?.isBranch ? [{ ...entries[0], isBranch: false }, ...entries.slice(1)] : entries;
}

interface AppState {
  entries: FileEntry[];
  selectedId: string | null;
  settings: Settings;
  past: FileEntry[][];
  future: FileEntry[][];

  updateSettings: (partial: Partial<Settings>) => void;
  select: (id: string | null) => void;
  undo: () => void;
  redo: () => void;

  addEntries: (entries: FileEntry[]) => void;
  updateEntry: (id: string, patch: Partial<FileEntry>) => void;
  removeEntry: (id: string) => void;
  clearAll: () => void;
  /** ドラッグでの並び替え。主番号は枝番ごと動く */
  moveEntry: (activeId: string, overId: string) => void;
  setBranch: (id: string, isBranch: boolean) => void;

  rotatePages: (id: string, pageIds: string[]) => void;
  deletePages: (id: string, pageIds: string[]) => void;
  movePage: (id: string, from: number, to: number) => void;
  /** cutAfter に含まれるページの直後で切り分ける */
  splitEntry: (id: string, cutAfter: Set<string>, as: 'main' | 'branch') => void;
  /** 選んだページを抜き出して別ファイルにする */
  extractPages: (id: string, pageIds: string[]) => void;

  addAnnotation: (id: string, annotation: Annotation) => void;
  updateAnnotation: (id: string, annotation: Annotation) => void;
  removeAnnotation: (id: string, annotationId: string) => void;
}

export const useStore = create<AppState>((set) => {
  /** entries を変更し、元に戻せるよう履歴に積む */
  const mutate = (fn: (entries: FileEntry[]) => FileEntry[]) =>
    set((s) => {
      const next = normalize(fn(s.entries));
      if (next === s.entries) return s;
      const selectedId = next.some((e) => e.id === s.selectedId) ? s.selectedId : (next[0]?.id ?? null);
      return { entries: next, selectedId, past: [...s.past.slice(-HISTORY_LIMIT + 1), s.entries], future: [] };
    });

  const patch = (id: string, fn: (e: FileEntry) => FileEntry) =>
    mutate((entries) => {
      const i = entries.findIndex((e) => e.id === id);
      const changed = i < 0 ? undefined : fn(entries[i]);
      if (!changed || changed === entries[i]) return entries;
      return entries.with(i, changed);
    });

  const restore = (entries: FileEntry[], s: AppState) => ({
    entries,
    selectedId: entries.some((e) => e.id === s.selectedId) ? s.selectedId : (entries[0]?.id ?? null),
  });

  return {
    entries: [],
    selectedId: null,
    settings: loadSettings(),
    past: [],
    future: [],

    updateSettings: (partial) =>
      set((s) => {
        const settings = { ...s.settings, ...partial };
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
        } catch { /* 保存できなくても動作は続ける */ }
        return { settings };
      }),

    select: (id) => set({ selectedId: id }),

    undo: () =>
      set((s) => {
        const prev = s.past.at(-1);
        if (!prev) return s;
        return { ...restore(prev, s), past: s.past.slice(0, -1), future: [...s.future, s.entries] };
      }),

    redo: () =>
      set((s) => {
        const next = s.future.at(-1);
        if (!next) return s;
        return { ...restore(next, s), future: s.future.slice(0, -1), past: [...s.past, s.entries] };
      }),

    addEntries: (added) => {
      if (added.length) mutate((entries) => [...entries, ...added]);
    },

    updateEntry: (id, p) => patch(id, (e) => ({ ...e, ...p })),

    removeEntry: (id) =>
      mutate((entries) => {
        const i = entries.findIndex((e) => e.id === id);
        if (i < 0) return entries;
        const next = entries.filter((e) => e.id !== id);
        // 主番号を消したら、最初の枝番を主番号に繰り上げる
        if (!entries[i].isBranch && next[i]?.isBranch) {
          next[i] = { ...next[i], isBranch: false, mergeBranches: entries[i].mergeBranches };
        }
        return next;
      }),

    clearAll: () => mutate(() => []),

    moveEntry: (activeId, overId) =>
      mutate((entries) => {
        const from = entries.findIndex((e) => e.id === activeId);
        const over = entries.findIndex((e) => e.id === overId);
        if (from < 0 || over < 0) return entries;
        const active = entries[from];
        const end = active.isBranch ? from + 1 : groupEnd(entries, from);
        if (over >= from && over < end) return entries;
        const block = entries.slice(from, end);
        const rest = [...entries.slice(0, from), ...entries.slice(end)];
        let at = rest.findIndex((e) => e.id === overId);
        const down = over > from;
        if (active.isBranch) {
          if (down) at++;
        } else if (down) {
          at = groupEnd(rest, at); // 他のグループの途中には割り込まない
        } else {
          while (at > 0 && rest[at].isBranch) at--;
        }
        rest.splice(at, 0, ...block);
        return rest;
      }),

    setBranch: (id, isBranch) =>
      mutate((entries) => {
        const i = entries.findIndex((e) => e.id === id);
        if (i < 0 || entries[i].isBranch === isBranch || (isBranch && i === 0)) return entries;
        const next = [...entries];
        if (isBranch) {
          next[i] = { ...next[i], isBranch: true, mergeBranches: undefined };
        } else {
          // 主番号に戻すときは、元のグループの後ろへ出す（残りの枝番を連れて行かない）
          const [e] = next.splice(i, 1);
          next.splice(groupEnd(next, i - 1), 0, { ...e, isBranch: false });
        }
        return next;
      }),

    rotatePages: (id, pageIds) =>
      patch(id, (e) => {
        const ids = new Set(pageIds);
        // 書き込みはページと一緒に回す
        const heights = new Map(e.pages.filter((p) => ids.has(p.id)).map((p) => [p.id, pageSize(e.file, p).h]));
        return {
          ...e,
          pages: e.pages.map((p) => (ids.has(p.id) ? { ...p, rot: ((p.rot + 90) % 360) as Rotation } : p)),
          annotations: e.annotations.map((a) =>
            heights.has(a.pageId) ? rotateAnnotation(a, heights.get(a.pageId)!) : a),
        };
      }),

    deletePages: (id, pageIds) =>
      patch(id, (e) => {
        const ids = new Set(pageIds);
        const pages = e.pages.filter((p) => !ids.has(p.id));
        if (!pages.length || pages.length === e.pages.length) return e;
        return { ...e, pages, annotations: e.annotations.filter((a) => !ids.has(a.pageId)) };
      }),

    movePage: (id, from, to) =>
      patch(id, (e) => {
        if (from === to) return e;
        const pages = [...e.pages];
        pages.splice(to, 0, ...pages.splice(from, 1));
        return { ...e, pages };
      }),

    splitEntry: (id, cutAfter, as) =>
      mutate((entries) => {
        const i = entries.findIndex((e) => e.id === id);
        if (i < 0) return entries;
        const e = entries[i];
        const segments: FileEntry['pages'][] = [[]];
        e.pages.forEach((p, k) => {
          segments.at(-1)!.push(p);
          if (cutAfter.has(p.id) && k < e.pages.length - 1) segments.push([]);
        });
        if (segments.length < 2) return entries;
        const name = displayName(e);
        const parts = segments.map((pages, k): FileEntry => {
          const ids = new Set(pages.map((p) => p.id));
          return {
            ...e,
            id: k === 0 ? e.id : uid(),
            pages,
            name: `${name}_${k + 1}`,
            isBranch: k === 0 ? e.isBranch : as === 'branch',
            mergeBranches: k === 0 ? e.mergeBranches : undefined,
            annotations: e.annotations.filter((a) => ids.has(a.pageId)),
          };
        });
        const next = [...entries];
        next[i] = parts[0];
        // 枝番にするなら直後へ、別の番号にするなら今のグループの後ろへ
        next.splice(as === 'branch' ? i + 1 : groupEnd(next, i), 0, ...parts.slice(1));
        return next;
      }),

    extractPages: (id, pageIds) =>
      mutate((entries) => {
        const i = entries.findIndex((e) => e.id === id);
        if (i < 0) return entries;
        const e = entries[i];
        const ids = new Set(pageIds);
        const taken = e.pages.filter((p) => ids.has(p.id));
        if (!taken.length || taken.length === e.pages.length) return entries;
        const next = [...entries];
        next[i] = {
          ...e,
          pages: e.pages.filter((p) => !ids.has(p.id)),
          annotations: e.annotations.filter((a) => !ids.has(a.pageId)),
        };
        next.splice(groupEnd(next, i), 0, {
          id: uid(),
          file: e.file,
          pages: taken,
          isBranch: false,
          name: `${displayName(e)}_抜粋`,
          annotations: e.annotations.filter((a) => ids.has(a.pageId)),
        });
        return next;
      }),

    addAnnotation: (id, a) => patch(id, (e) => ({ ...e, annotations: [...e.annotations, a] })),
    updateAnnotation: (id, a) =>
      patch(id, (e) => ({ ...e, annotations: e.annotations.map((x) => (x.id === a.id ? a : x)) })),
    removeAnnotation: (id, annotationId) =>
      patch(id, (e) => ({ ...e, annotations: e.annotations.filter((x) => x.id !== annotationId) })),
  };
});
