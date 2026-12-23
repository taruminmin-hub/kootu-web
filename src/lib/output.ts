import {
  BlendMode, LineCapStyle, LineJoinStyle, PDFDocument, degrees, popGraphicsState, pushGraphicsState, rgb, setLineJoin,
} from 'pdf-lib';
import type { PDFImage, PDFPage } from 'pdf-lib';
import JSZip from 'jszip';
import type { Annotation, FileEntry, PageRef, Settings, StampPosition } from '../types';
import { arrowHead } from './annotations';
import { pageSize, renderPage } from './pdfjs';
import {
  TEXT_ASCENT, TEXT_FONT, TEXT_LINE,
  buildFileName, createStampImage, createTextImage, displayName, fileNameNumber, numberEntries, symbolText,
} from './stamp';

/** 出力する1つのPDF。枝番を結合する場合は parts が複数になる */
export interface OutputPlan {
  name: string;
  parts: { entry: FileEntry; label: string }[];
}

export interface OutputFile {
  name: string;
  data: Uint8Array;
}

/** 並び順と設定から、出力されるPDFとその名前を決める */
export function planOutputs(entries: FileEntry[], settings: Settings): OutputPlan[] {
  const numbers = numberEntries(entries, settings);
  const sym = symbolText(settings);
  const plans: OutputPlan[] = [];
  const used = new Map<string, number>();
  let merging = false;

  for (const entry of entries) {
    const n = numbers.get(entry.id)!;
    const part = { entry, label: n.label };
    const startsGroup = n.branch === null || n.branch === 1;
    if (startsGroup) merging = n.hasBranches && (entry.mergeBranches ?? settings.mergeBranches);
    if (merging && !startsGroup) {
      plans.at(-1)!.parts.push(part);
      continue;
    }
    const number = fileNameNumber(sym, n.main, merging ? null : n.branch, settings.fileNameNumberFormat);
    let name = buildFileName(number, displayName(entry), settings.fileNameJoinFormat, settings.customFileNameFormat);
    // 同名になったら連番を付ける
    const count = used.get(name) ?? 0;
    used.set(name, count + 1);
    if (count) name = name.replace(/\.pdf$/, ` (${count + 1}).pdf`);
    plans.push({ name, parts: [part] });
  }
  return plans;
}

// ─── 「見たままの座標」で描くための変換 ─────────────────────────
// PDFのページは回転指定を持つことがあり、そのまま描くとスタンプが横倒しになる。
// 画面と同じ「表示された向きの左上原点」の座標を、PDF内部の座標へ変換して描く。

interface Frame {
  /** 表示上の幅・高さ (pt) */
  W: number;
  H: number;
  /** ページの回転（時計回り） */
  R: number;
  toUser: (vx: number, vy: number) => [number, number];
}

function frameOf(page: PDFPage): Frame {
  const { x, y, width: w, height: h } = page.getCropBox();
  const R = ((page.getRotation().angle % 360) + 360) % 360;
  const toUser = (vx: number, vy: number): [number, number] =>
    R === 90 ? [x + vy, y + vx]
    : R === 180 ? [x + w - vx, y + vy]
    : R === 270 ? [x + w - vy, y + h - vx]
    : [x + vx, y + h - vy];
  return R % 180 ? { W: h, H: w, R, toUser } : { W: w, H: h, R, toUser };
}

/** 画像を表示座標 (vx, vy) を左上にして置く。angle は表示上の時計回りの回転 */
function drawImageAt(page: PDFPage, f: Frame, image: PDFImage, vx: number, vy: number, w: number, h: number, angle = 0) {
  const rad = (angle * Math.PI) / 180;
  const [x, y] = f.toUser(vx - h * Math.sin(rad), vy + h * Math.cos(rad));
  page.drawImage(image, { x, y, width: w, height: h, rotate: degrees(f.R - angle) });
}

function hex(color: string) {
  const n = parseInt(color.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** 表示座標の点列を drawSvgPath 用のパスにする（drawSvgPath は y 軸が下向き） */
function svgPath(f: Frame, pts: number[], close = false): string {
  let d = '';
  for (let i = 0; i < pts.length; i += 2) {
    const [x, y] = f.toUser(pts[i], pts[i + 1]);
    d += `${i ? 'L' : 'M'} ${x} ${-y} `;
  }
  return close ? `${d}Z` : d;
}

/** 書き込み1つを PDF に描く。見た目は画面（AnnotationLayer の Shape）と揃えること */
async function drawAnnotation(doc: PDFDocument, page: PDFPage, a: Annotation) {
  const f = frameOf(page);
  const color = hex(a.color);
  const box = () => {
    const [x1, y1] = f.toUser(a.x, a.y);
    const [x2, y2] = f.toUser(a.x + a.w, a.y + a.h);
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  };
  switch (a.type) {
    case 'rect':
      page.drawRectangle({ ...box(), borderColor: color, borderWidth: a.lineWidth, color: a.fill ? hex(a.fill) : undefined });
      break;
    case 'highlight':
      page.drawRectangle({ ...box(), color, opacity: 0.5, blendMode: BlendMode.Multiply });
      break;
    case 'ellipse': {
      const b = box();
      page.drawEllipse({
        x: b.x + b.width / 2, y: b.y + b.height / 2, xScale: b.width / 2, yScale: b.height / 2,
        borderColor: color, borderWidth: a.lineWidth, color: a.fill ? hex(a.fill) : undefined,
      });
      break;
    }
    case 'line':
    case 'freehand':
      // drawSvgPath では線の角の形を指定できないので、先に丸くしておく
      page.pushOperators(pushGraphicsState(), setLineJoin(LineJoinStyle.Round));
      page.drawSvgPath(svgPath(f, a.points!), {
        x: 0, y: 0, borderColor: color, borderWidth: a.lineWidth, borderLineCap: LineCapStyle.Round,
      });
      page.pushOperators(popGraphicsState());
      break;
    case 'arrow': {
      const head = arrowHead(a.points!, a.lineWidth);
      page.drawSvgPath(svgPath(f, [a.points![0], a.points![1], ...head.lineEnd]), {
        x: 0, y: 0, borderColor: color, borderWidth: a.lineWidth,
      });
      page.drawSvgPath(svgPath(f, head.tri, true), { x: 0, y: 0, color });
      break;
    }
    case 'text': {
      if (!a.text) break;
      const image = await createTextImage(a.text, a.fontSize ?? 12, a.color);
      drawImageAt(page, f, await doc.embedPng(image.png), a.x, a.y, image.w, image.h, a.angle ?? 0);
      break;
    }
  }
}

/**
 * 書き込み1つを canvas に描く（画像にするページへの焼き込み用）。ctx は pt 単位に合わせておくこと。
 * 見た目は画面（AnnotationLayer の Shape）・drawAnnotation と揃えること
 */
function paintAnnotation(ctx: CanvasRenderingContext2D, a: Annotation) {
  const trace = (pts: number[]) => {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) ctx[i ? 'lineTo' : 'moveTo'](pts[i], pts[i + 1]);
  };
  ctx.save();
  ctx.strokeStyle = a.color;
  ctx.fillStyle = a.color;
  ctx.lineWidth = a.lineWidth;
  switch (a.type) {
    case 'redaction':
      ctx.fillStyle = '#000';
      ctx.fillRect(a.x, a.y, a.w, a.h);
      break;
    case 'highlight':
      ctx.globalAlpha = 0.5;
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillRect(a.x, a.y, a.w, a.h);
      break;
    case 'rect':
    case 'ellipse':
      ctx.beginPath();
      if (a.type === 'rect') ctx.rect(a.x, a.y, a.w, a.h);
      else ctx.ellipse(a.x + a.w / 2, a.y + a.h / 2, a.w / 2, a.h / 2, 0, 0, Math.PI * 2);
      if (a.fill) {
        ctx.fillStyle = a.fill;
        ctx.fill();
      }
      ctx.stroke();
      break;
    case 'line':
    case 'freehand':
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      trace(a.points!);
      ctx.stroke();
      break;
    case 'arrow': {
      const head = arrowHead(a.points!, a.lineWidth);
      trace([a.points![0], a.points![1], ...head.lineEnd]);
      ctx.stroke();
      trace(head.tri);
      ctx.fill();
      break;
    }
    case 'text': {
      const size = a.fontSize ?? 12;
      ctx.translate(a.x, a.y);
      ctx.rotate(((a.angle ?? 0) * Math.PI) / 180);
      ctx.font = `${size}px ${TEXT_FONT}`;
      ctx.textBaseline = 'alphabetic';
      (a.text ?? '').split('\n').forEach((line, i) => ctx.fillText(line, 0, (TEXT_ASCENT + TEXT_LINE * i) * size));
      break;
    }
  }
  ctx.restore();
}

// ─── PDFの組み立て ─────────────────────────────────────────────

/** ページを画像にするときの解像度 */
const RASTER_DPI = 200;

/**
 * ページを画像にして追加する。burned の書き込みは画像に焼き込む。
 * 墨消しは、黒い四角を上に描くだけでは下の文字データが残ってコピーできてしまうので、
 * 隠したものごとページ全体を1枚の画像に置き換える。
 */
async function addRasterPage(out: PDFDocument, file: File, ref: PageRef, burned: Annotation[]): Promise<PDFPage> {
  const size = pageSize(file, ref);
  const scale = Math.min(RASTER_DPI / 72, Math.sqrt(16e6 / (size.w * size.h)));
  const canvas = await renderPage(file, ref, scale).promise;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  for (const a of burned) paintAnnotation(ctx, a);
  const jpeg = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('ページを画像にできませんでした'))), 'image/jpeg', 0.9));
  const page = out.addPage([size.w, size.h]);
  page.drawImage(await out.embedJpg(await jpeg.arrayBuffer()), { x: 0, y: 0, width: size.w, height: size.h });
  return page;
}

interface BuildContext {
  /** 元ファイルごとの読み込み結果。ページをそのままコピーできない元ファイルは null */
  sources: Map<File, Promise<PDFDocument | null>>;
  warnings: string[];
}

function loadSource(file: File, ctx: BuildContext): Promise<PDFDocument | null> {
  let doc = ctx.sources.get(file);
  if (!doc) {
    doc = (async () => {
      const bytes = await file.arrayBuffer();
      try {
        return await PDFDocument.load(bytes);
      } catch {
        // 暗号化された（編集などが制限された）PDF は、ページをコピーすると中身が壊れて白紙になる。
        // 代わりに、画面と同じ描画結果を画像にして出力する
        ctx.warnings.push(`「${file.name}」は暗号化などでページをそのまま取り込めないため、各ページを画像に変換して出力しました。`);
        return null;
      }
    })();
    ctx.sources.set(file, doc);
  }
  return doc;
}

/** ファイル1つ分のページ（並び替え・回転・書き込みを反映）を out の末尾に追加する */
async function appendEntry(out: PDFDocument, entry: FileEntry, ctx: BuildContext): Promise<PDFPage[]> {
  const byPage = new Map<string, Annotation[]>();
  for (const a of entry.annotations) byPage.set(a.pageId, [...(byPage.get(a.pageId) ?? []), a]);
  const source = await loadSource(entry.file, ctx);
  /** 画像にするページ: 墨消しのあるページと、コピーできない元ファイルの全ページ */
  const isRaster = (p: PageRef) => !source || !!byPage.get(p.id)?.some((a) => a.type === 'redaction');
  const copied = source ? await out.copyPages(source, entry.pages.filter((p) => !isRaster(p)).map((p) => p.src)) : [];
  const pages: PDFPage[] = [];
  for (const ref of entry.pages) {
    const annotations = byPage.get(ref.id) ?? [];
    // 最後の墨消しまでは画像に焼き込む（墨消しで隠した書き込みを残さない）。それより後の書き込みは上に描く
    const burned = annotations.findLastIndex((a) => a.type === 'redaction') + 1;
    let page: PDFPage;
    if (isRaster(ref)) {
      page = await addRasterPage(out, entry.file, ref, annotations.slice(0, burned));
    } else {
      page = out.addPage(copied.shift()!);
      if (ref.rot) page.setRotation(degrees((page.getRotation().angle + ref.rot) % 360));
    }
    for (const a of annotations.slice(burned)) await drawAnnotation(out, page, a);
    pages.push(page);
  }
  return pages;
}

async function drawStamp(out: PDFDocument, page: PDFPage, label: string, pos: StampPosition, s: Settings) {
  const stamp = await createStampImage(label, s.fontSize, s.color, s.whiteBackground, s.border);
  const f = frameOf(page);
  drawImageAt(page, f, await out.embedPng(stamp.png), f.W - stamp.w - pos.marginRight, pos.marginTop, stamp.w, stamp.h);
}

const PAGE_NUMBER_MARGIN = 20;

async function drawPageNumbers(out: PDFDocument, s: Settings) {
  const pages = out.getPages();
  for (const [i, page] of pages.entries()) {
    const text = s.pageNumberFormat === 'n/total' ? `${i + 1}/${pages.length}`
      : s.pageNumberFormat === 'dash-n-dash' ? `- ${i + 1} -`
      : String(i + 1);
    const image = await createStampImage(text, s.pageNumberFontSize, s.pageNumberColor);
    const f = frameOf(page);
    const x = s.pageNumberPosition === 'bottom-right' ? f.W - image.w - PAGE_NUMBER_MARGIN
      : s.pageNumberPosition === 'bottom-left' ? PAGE_NUMBER_MARGIN
      : (f.W - image.w) / 2;
    drawImageAt(page, f, await out.embedPng(image.png), x, f.H - image.h - PAGE_NUMBER_MARGIN, image.w, image.h);
  }
}

/** スタンプ・ページ番号・書き込みを反映したPDFを作る */
export async function buildOutputs(
  plans: OutputPlan[],
  settings: Settings,
  onProgress?: (done: number, total: number) => void,
): Promise<{ files: OutputFile[]; warnings: string[] }> {
  const ctx: BuildContext = { sources: new Map(), warnings: [] };
  const files: OutputFile[] = [];
  for (const [i, plan] of plans.entries()) {
    onProgress?.(i, plans.length);
    try {
      const out = await PDFDocument.create();
      for (const { entry, label } of plan.parts) {
        const [first] = await appendEntry(out, entry, ctx);
        await drawStamp(out, first, label, entry.stampPosition ?? settings, settings);
      }
      if (settings.pageNumberEnabled) await drawPageNumbers(out, settings);
      files.push({ name: plan.name, data: await out.save() });
    } catch (e) {
      ctx.warnings.push(`「${plan.name}」を作成できませんでした: ${e instanceof Error ? e.message : '不明なエラー'}`);
    }
  }
  onProgress?.(plans.length, plans.length);
  return { files, warnings: ctx.warnings };
}

/** 印刷用に1つのPDFへまとめる */
export async function mergeOutputs(files: OutputFile[]): Promise<Uint8Array> {
  const merged = await PDFDocument.create();
  for (const file of files) {
    const doc = await PDFDocument.load(file.data);
    for (const page of await merged.copyPages(doc, doc.getPageIndices())) merged.addPage(page);
  }
  return merged.save();
}

// ─── 保存 ─────────────────────────────────────────────────────

const pdfBlob = (data: Uint8Array) => new Blob([data as BlobPart], { type: 'application/pdf' });

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const downloadFile = (file: OutputFile) => download(pdfBlob(file.data), file.name);

export async function downloadZip(files: OutputFile[]) {
  const zip = new JSZip();
  for (const f of files) zip.file(f.name, f.data);
  download(await zip.generateAsync({ type: 'blob' }), '証拠番号付きPDF.zip');
}

type DirectoryPicker = (options?: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
const directoryPicker = (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
/** フォルダへ直接保存できるブラウザか（Chrome / Edge） */
export const canSaveToFolder = !!directoryPicker;

/** 選んだフォルダに全ファイルを書き出す。キャンセルされたら false。書き込めなかったら例外 */
export async function saveToFolder(files: OutputFile[]): Promise<boolean> {
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await directoryPicker!.call(window, { mode: 'readwrite' });
  } catch {
    return false;
  }
  for (const f of files) {
    try {
      const writable = await (await dir.getFileHandle(f.name, { create: true })).createWritable();
      await writable.write(pdfBlob(f.data));
      await writable.close();
    } catch {
      throw new Error(`「${f.name}」を保存できませんでした。同じ名前のファイルを開いている場合は閉じてから、もう一度お試しください。`);
    }
  }
  return true;
}

/** PDFを新しいタブで開く（そこから印刷する）。ポップアップ対策で、タブはクリック直後に開いておく */
export function openPrintTab(): { show: (data: Uint8Array) => void; close: () => void } | null {
  const tab = window.open('', '_blank');
  if (!tab) return null;
  tab.document.title = '印刷用PDFを作成中…';
  return {
    show: (data) => {
      const url = URL.createObjectURL(pdfBlob(data));
      tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    close: () => tab.close(),
  };
}
