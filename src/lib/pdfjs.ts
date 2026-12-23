import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PageRef } from '../types';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;

export interface PageSize { w: number; h: number }

// ─── ドキュメントのキャッシュ（元ファイルごとに1つ） ────────────

const docs = new Map<File, Promise<PDFDocumentProxy>>();
/** 元PDFの各ページの表示サイズ (pt)。PDF自身の回転指定は反映済み */
const sizes = new WeakMap<File, PageSize[]>();
const thumbs = new Map<File, Map<string, Promise<string>>>();

function getDoc(file: File): Promise<PDFDocumentProxy> {
  let doc = docs.get(file);
  if (!doc) {
    doc = file.arrayBuffer().then((data) => pdfjs.getDocument({
      data,
      cMapUrl: `${ASSETS}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${ASSETS}standard_fonts/`,
      wasmUrl: `${ASSETS}wasm/`,
    }).promise);
    docs.set(file, doc);
    doc.catch(() => docs.delete(file));
  }
  return doc;
}

/** PDFを開いて全ページのサイズを読む。追加時に1回呼ぶ（開けないPDFはここで例外になる） */
export async function loadPageSizes(file: File): Promise<PageSize[]> {
  const doc = await getDoc(file);
  const result: PageSize[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
    result.push({ w: vp.width, h: vp.height });
  }
  sizes.set(file, result);
  return result;
}

/** 追加回転を反映したページの表示サイズ (pt) */
export function pageSize(file: File, page: PageRef): PageSize {
  const s = sizes.get(file)?.[page.src] ?? { w: 595, h: 842 };
  return page.rot % 180 ? { w: s.h, h: s.w } : s;
}

/** 使われなくなった元ファイルのドキュメントとサムネイルを解放する */
export function pruneDocs(live: Set<File>): void {
  for (const file of new Set([...docs.keys(), ...thumbs.keys()])) {
    if (live.has(file)) continue;
    docs.get(file)?.then((d) => d.destroy()).catch(() => {});
    docs.delete(file);
    thumbs.get(file)?.forEach((p) => p.then(URL.revokeObjectURL).catch(() => {}));
    thumbs.delete(file);
  }
}

// ─── 描画 ─────────────────────────────────────────────────────

/** 1ページを新しい canvas に描く。scale は pt→px の倍率 */
export function renderPage(file: File, page: PageRef, scale: number): {
  promise: Promise<HTMLCanvasElement>;
  cancel: () => void;
} {
  let cancelled = false;
  let task: RenderTask | undefined;
  const promise = (async () => {
    const doc = await getDoc(file);
    const pdfPage = await doc.getPage(page.src + 1);
    if (cancelled) throw new Error('cancelled');
    const viewport = pdfPage.getViewport({ scale, rotation: (pdfPage.rotate + page.rot) % 360 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    task = pdfPage.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport });
    await task.promise;
    return canvas;
  })();
  return { promise, cancel: () => { cancelled = true; task?.cancel(); } };
}

const THUMB_WIDTH = 260;
/** サムネイルは1枚ずつ、最後に要求されたものから描く（スクロール中の表示を優先） */
const thumbQueue: (() => Promise<void>)[] = [];
let thumbBusy = false;

async function drainThumbQueue() {
  if (thumbBusy) return;
  thumbBusy = true;
  for (let job = thumbQueue.pop(); job; job = thumbQueue.pop()) await job();
  thumbBusy = false;
}

/** サムネイル画像の URL を返す（キャッシュ付き） */
export function getThumb(file: File, page: PageRef): Promise<string> {
  let cache = thumbs.get(file);
  if (!cache) thumbs.set(file, (cache = new Map()));
  const key = `${page.src}:${page.rot}`;
  let thumb = cache.get(key);
  if (!thumb) {
    // 順番を待っている間に元ファイルが一覧から消えたら、描かずにやめる
    const check = () => {
      if (thumbs.get(file) !== cache) throw new Error('pruned');
    };
    const render = async () => {
      check();
      const canvas = await renderPage(file, page, THUMB_WIDTH / pageSize(file, page).w).promise;
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
      check();
      if (!blob) throw new Error('thumb');
      return URL.createObjectURL(blob);
    };
    thumb = new Promise<string>((resolve, reject) => {
      thumbQueue.push(() => render().then(resolve, reject));
      void drainThumbQueue();
    });
    cache.set(key, thumb);
    thumb.catch(() => cache.delete(key));
  }
  return thumb;
}
