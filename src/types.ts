export type SymbolType =
  | '甲' | '乙' | '丙' | '丁' | '戊'
  | '疎甲' | '疎乙' | '弁' | '資料' | '別紙'
  | 'custom';

/** スタンプの番号形式: 甲第1号証 / 甲1号証 / 甲1 */
export type StampFormat = 'full-cert' | 'cert' | 'simple';

/** 出力ファイル名の番号部分の形式 */
export type FileNameNumberFormat =
  | 'zero-padded'   // 甲001 / 甲001-1
  | 'simple-no'     // 甲1   / 甲1の2
  | 'simple-dash'   // 甲1   / 甲1-2
  | 'full-cert'     // 甲第1号証 / 甲第1号証の2
  | 'cert';         // 甲1号証   / 甲1号証の2

/** ファイル名の組み立て形式 */
export type FileNameJoinFormat =
  | 'space'        // 甲001 書類名.pdf
  | 'underscore'   // 甲001_書類名.pdf
  | 'bracket'      // 【甲001】書類名.pdf
  | 'paren-full'   // （甲001）書類名.pdf
  | 'paren-half'   // (甲001)書類名.pdf
  | 'custom';

export type StampColor = 'red' | 'blue' | 'black';
export type PageNumberFormat = 'n' | 'n/total' | 'dash-n-dash';
export type PageNumberPosition = 'bottom-center' | 'bottom-right' | 'bottom-left';
export type Rotation = 0 | 90 | 180 | 270;

/** スタンプ位置（ページ右上からの余白、pt） */
export interface StampPosition {
  marginRight: number;
  marginTop: number;
}

/** 元PDFの1ページへの参照。並び替え・回転・削除・切り分けはこの配列の操作だけで行う */
export interface PageRef {
  id: string;
  /** 元PDF内のページ番号（0始まり） */
  src: number;
  /** 元PDFの向きに追加する回転（時計回り） */
  rot: Rotation;
}

export type AnnotationType =
  | 'rect' | 'ellipse' | 'line' | 'arrow' | 'freehand' | 'highlight' | 'text' | 'redaction';
export type Tool = 'select' | AnnotationType;

/**
 * ページへの書き込み。座標は「表示されている向きのページ」の左上原点・pt単位。
 * 出力時にPDFへ焼き込む（それまでは移動・削除できる）。
 */
export interface Annotation {
  id: string;
  pageId: string;
  type: AnnotationType;
  /** rect / ellipse / highlight / redaction の矩形、text の左上 */
  x: number;
  y: number;
  w: number;
  h: number;
  /** line / arrow は [x1,y1,x2,y2]、freehand は [x,y,x,y,...] */
  points?: number[];
  text?: string;
  fontSize?: number;
  /** text の向き（ページ回転に追従させるため） */
  angle?: Rotation;
  color: string;
  /** rect / ellipse の塗り色 */
  fill?: string;
  lineWidth: number;
}

export interface FileEntry {
  id: string;
  /** 元ファイル（PDF、または画像から変換したPDF）。切り分けても共有される */
  file: File;
  pages: PageRef[];
  /** 直前の主番号の枝番かどうか */
  isBranch: boolean;
  /** 出力ファイル名（拡張子なし）。未設定なら元ファイル名 */
  name?: string;
  /** このファイルだけのスタンプ位置。未設定なら設定値 */
  stampPosition?: StampPosition;
  /** 主番号のみ: 枝番を1つのPDFに結合して出力するか。未設定なら設定値 */
  mergeBranches?: boolean;
  annotations: Annotation[];
}

export interface Settings {
  symbol: SymbolType;
  customSymbol: string;
  startNumber: number;

  stampFormat: StampFormat;
  fontSize: number;
  color: StampColor;
  marginTop: number;
  marginRight: number;
  whiteBackground: boolean;
  border: boolean;

  pageNumberEnabled: boolean;
  pageNumberFormat: PageNumberFormat;
  pageNumberPosition: PageNumberPosition;
  pageNumberFontSize: number;
  pageNumberColor: StampColor;

  fileNameNumberFormat: FileNameNumberFormat;
  fileNameJoinFormat: FileNameJoinFormat;
  customFileNameFormat: string;

  mergeBranches: boolean;
  /** 追加時に横向きのページを縦向きへ回転する */
  autoRotateLandscape: boolean;
}
