import type {
  FileEntry, FileNameJoinFormat, FileNameNumberFormat, Settings, StampColor, StampFormat,
} from '../types';

// ─── 番号・ファイル名 ─────────────────────────────────────────

export function symbolText(s: Pick<Settings, 'symbol' | 'customSymbol'>): string {
  return s.symbol === 'custom' ? s.customSymbol.trim() : s.symbol;
}

/** @param branch null=枝番なし、1=枝番グループの先頭、2以上=枝番 */
export function stampText(sym: string, main: number, branch: number | null, format: StampFormat): string {
  if (sym === '別紙') return branch === null ? `別紙${main}` : `別紙${main}-${branch}`;
  const tail = branch === null ? '' : `の${branch}`;
  switch (format) {
    case 'full-cert': return `${sym}第${main}号証${tail}`;
    case 'cert':      return `${sym}${main}号証${tail}`;
    case 'simple':    return `${sym}${main}${tail}`;
  }
}

export function fileNameNumber(sym: string, main: number, branch: number | null, format: FileNameNumberFormat): string {
  if (sym === '別紙') return branch === null ? `別紙${main}` : `別紙${main}-${branch}`;
  const no = branch === null ? '' : `の${branch}`;
  const dash = branch === null ? '' : `-${branch}`;
  switch (format) {
    case 'zero-padded': return `${sym}${String(main).padStart(3, '0')}${dash}`;
    case 'simple-no':   return `${sym}${main}${no}`;
    case 'simple-dash': return `${sym}${main}${dash}`;
    case 'full-cert':   return `${sym}第${main}号証${no}`;
    case 'cert':        return `${sym}${main}号証${no}`;
  }
}

export function buildFileName(number: string, name: string, format: FileNameJoinFormat, custom: string): string {
  // 名前に「.pdf」まで入力されていても、拡張子が二重にならないようにする
  const body = name.replace(/\.pdf$/i, '');
  const raw = (() => {
    switch (format) {
      case 'space':      return `${number} ${body}`;
      case 'underscore': return `${number}_${body}`;
      case 'bracket':    return `【${number}】${body}`;
      case 'paren-full': return `（${number}）${body}`;
      case 'paren-half': return `(${number})${body}`;
      case 'custom':
        // 置換は関数で行う（名前に含まれる「$&」などを、置換用の特殊な記号として扱わせない）
        return (custom.replace(/\.pdf$/i, '').trim() || '{stamp} {name}')
          .replace(/\{(stamp|name)\}/g, (_, key) => (key === 'stamp' ? number : body));
    }
  })();
  // ファイル名に使えない文字を除去
  return `${raw.replace(/[\\/:*?"<>|]/g, '_').trim()}.pdf`;
}

export const baseName = (fileName: string) => fileName.replace(/\.[^.]+$/, '');

/** 出力ファイル名の本体（番号を除いた部分） */
export const displayName = (e: FileEntry) => e.name?.trim() || baseName(e.file.name);

export interface Numbering {
  main: number;
  branch: number | null;
  /** スタンプ文字列（甲第1号証の2 など） */
  label: string;
  /** この主番号に枝番があるか */
  hasBranches: boolean;
}

/** 並び順から各ファイルの証拠番号を決める */
export function numberEntries(entries: FileEntry[], settings: Settings): Map<string, Numbering> {
  const sym = symbolText(settings);
  const result = new Map<string, Numbering>();
  let main = settings.startNumber - 1;
  let branch = 0;
  let hasBranches = false;
  entries.forEach((e, i) => {
    if (e.isBranch && i > 0) {
      branch++;
    } else {
      main++;
      hasBranches = !!entries[i + 1]?.isBranch;
      branch = hasBranches ? 1 : 0;
    }
    const b = branch || null;
    result.set(e.id, { main, branch: b, hasBranches, label: stampText(sym, main, b, settings.stampFormat) });
  });
  return result;
}

// ─── 文字画像（スタンプ・ページ番号・テキスト注釈） ─────────────

const COLOR_HEX: Record<StampColor, string> = { red: '#CC0000', blue: '#0055CC', black: '#000000' };

/** 高解像度で描いて PDF には 1/SCALE で埋め込む */
const SCALE = 4;
const STAMP_FONT = '"Noto Serif JP", serif';
export const TEXT_FONT = '"Hiragino Sans", "Yu Gothic", "Meiryo", "Noto Sans JP", sans-serif';
/** テキスト注釈のベースライン位置と行送り（フォントサイズ比）。画面表示と出力で共通 */
export const TEXT_ASCENT = 0.88;
export const TEXT_LINE = 1.3;

export interface TextImage {
  png: Uint8Array;
  /** PDF 上のサイズ (pt) */
  w: number;
  h: number;
}
export interface StampImage extends TextImage {
  /** 画面表示用の blob URL */
  url: string;
}

const toPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('画像の生成に失敗しました'))), 'image/png'));

async function finish(canvas: HTMLCanvasElement): Promise<StampImage> {
  const blob = await toPng(canvas);
  return {
    png: new Uint8Array(await blob.arrayBuffer()),
    url: URL.createObjectURL(blob),
    w: canvas.width / SCALE,
    h: canvas.height / SCALE,
  };
}

const stampCache = new Map<string, Promise<StampImage>>();

/** スタンプ画像を作る。画面のプレビューと PDF 出力で同じ画像を使う */
export function createStampImage(
  text: string, fontSize: number, color: StampColor, background = false, border = false,
): Promise<StampImage> {
  const key = [text, fontSize, color, background, border].join('|');
  let cached = stampCache.get(key);
  if (!cached) {
    cached = (async () => {
      const font = `bold ${fontSize * SCALE}px ${STAMP_FONT}`;
      // 日本語Webフォントは文字ごとに分割配信されるため、使う文字を指定して読み込む
      await document.fonts.load(font, text).catch(() => {});
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      ctx.font = font;
      const pad = 4 * SCALE;
      canvas.width = Math.ceil(ctx.measureText(text).width) + pad * 2;
      canvas.height = Math.ceil(fontSize * SCALE * 1.3) + pad * 2;
      if (background) {
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      if (border) {
        ctx.strokeStyle = COLOR_HEX[color];
        ctx.lineWidth = SCALE * 0.8;
        ctx.strokeRect(SCALE * 0.5, SCALE * 0.5, canvas.width - SCALE, canvas.height - SCALE);
      }
      ctx.font = font;
      ctx.fillStyle = COLOR_HEX[color];
      ctx.textBaseline = 'top';
      ctx.fillText(text, pad, pad);
      return finish(canvas);
    })();
    stampCache.set(key, cached);
    cached.catch(() => stampCache.delete(key));
  }
  return cached;
}

let measureCtx: CanvasRenderingContext2D | null = null;

/** テキスト注釈のサイズ (pt) */
export function measureText(text: string, fontSize: number): { w: number; h: number } {
  measureCtx ??= document.createElement('canvas').getContext('2d')!;
  measureCtx.font = `${fontSize}px ${TEXT_FONT}`;
  const lines = text.split('\n');
  return {
    w: Math.max(...lines.map((l) => measureCtx!.measureText(l).width)),
    h: lines.length * fontSize * TEXT_LINE,
  };
}

/** テキスト注釈を画像化する（日本語を PDF に確実に書き込むため） */
export async function createTextImage(text: string, fontSize: number, color: string): Promise<TextImage> {
  const { w, h } = measureText(text, fontSize);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(w * SCALE));
  canvas.height = Math.max(1, Math.ceil(h * SCALE));
  const ctx = canvas.getContext('2d')!;
  ctx.font = `${fontSize * SCALE}px ${TEXT_FONT}`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'alphabetic';
  text.split('\n').forEach((line, i) =>
    ctx.fillText(line, 0, (TEXT_ASCENT + TEXT_LINE * i) * fontSize * SCALE));
  const blob = await toPng(canvas);
  return { png: new Uint8Array(await blob.arrayBuffer()), w: canvas.width / SCALE, h: canvas.height / SCALE };
}
