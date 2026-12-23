import { Fragment, useEffect, useEffectEvent, useRef, useState } from 'react';
import { pageSize } from '../../lib/pdfjs';
import { useStore } from '../../store';
import type { FileEntry, Tool } from '../../types';
import NameInput from '../NameInput';
import Thumb from '../Thumb';
import type { DrawStyle } from './AnnotationLayer';
import PageGrid, { CutToggle } from './PageGrid';
import PageView from './PageView';

const TOOLS: { id: Tool; icon: React.ReactNode; label: string }[] = [
  { id: 'select', icon: '↖', label: '選択・移動（スタンプや書き込みをドラッグ）' },
  { id: 'text', icon: 'T', label: 'テキスト' },
  { id: 'rect', icon: '□', label: '四角' },
  { id: 'ellipse', icon: '○', label: '丸' },
  { id: 'arrow', icon: '→', label: '矢印' },
  { id: 'line', icon: '／', label: '直線' },
  { id: 'freehand', icon: '✎', label: 'ペン' },
  { id: 'highlight', icon: <span className="h-3 w-4 rounded-sm bg-yellow-300" />, label: '蛍光ペン' },
  { id: 'redaction', icon: <span className="h-3 w-4 bg-black" />, label: '墨消し' },
];

const COLORS = ['#e11d48', '#2563eb', '#000000', '#16a34a'];

/** 100% = 実寸（96dpi）としたときの、pt → px の倍率 */
const ACTUAL_SIZE = 96 / 72;
type Zoom = 'fit' | 'width' | number;

interface Props {
  entry: FileEntry;
  /** スタンプ文字列 */
  label: string;
  /** 出力されるファイル名 */
  outputName: string;
  /** false の間はキーボード操作を受け付けない（ダイアログの表示中など） */
  active: boolean;
  onBack: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onPrint: () => void;
}

/** 選択中のファイルを大きく表示して編集する画面 */
export default function Editor({ entry, label, outputName, active, onBack, onPrev, onNext, onPrint }: Props) {
  const store = useStore.getState();
  const { pages } = entry;

  const [view, setView] = useState<'page' | 'grid'>('page');
  const [current, setCurrent] = useState(0);
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [tool, setTool] = useState<Tool>('select');
  const [style, setStyle] = useState<DrawStyle>({ color: COLORS[0], fill: false, lineWidth: 2, fontSize: 12 });
  const [selectedAnnotation, setSelectedAnnotation] = useState<string | null>(null);
  const [selectedPages, setSelectedPages] = useState<Set<string>>(new Set());
  const [cuts, setCuts] = useState<Set<string>>(new Set());
  const [thumbWidth, setThumbWidth] = useState(170);

  const index = Math.min(current, pages.length - 1);
  const page = pages[index];
  const size = pageSize(entry.file, page);

  // ── 表示倍率 ──
  const viewportRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, [view]);

  const fitScale = Math.min(box.w / size.w, box.h / size.h);
  const scale = zoom === 'fit' ? fitScale : zoom === 'width' ? box.w / size.w : zoom;
  const zoomBy = (factor: number) => setZoom(Math.min(8, Math.max(0.1, scale * factor)));

  // ── ページ送り ──
  /** 前のページへ戻ったときは、ページの下端から読めるようにする */
  const landAtBottom = useRef(false);
  const go = (to: number, fromBelow = false) => {
    const next = Math.min(pages.length - 1, Math.max(0, to));
    if (next === index) return;
    landAtBottom.current = fromBelow;
    setCurrent(next);
    setSelectedAnnotation(null);
  };
  useEffect(() => {
    const el = viewportRef.current;
    if (el) el.scrollTop = landAtBottom.current ? el.scrollHeight : 0;
    landAtBottom.current = false;
  }, [page.id]);

  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    stripRef.current?.querySelector('[data-current]')?.scrollIntoView({ block: 'nearest' });
  }, [index, view]);

  // ホイール: Ctrl+ホイールで拡大縮小。ページの端まで来たら前後のページへ
  const wheel = useRef({ last: 0, flipped: 0 });
  const onWheel = useEffectEvent((e: WheelEvent) => {
    const el = viewportRef.current!;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * 0.002));
      return;
    }
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    const now = performance.now();
    const newGesture = now - wheel.current.last > 200;
    wheel.current.last = now;
    const fits = el.scrollHeight <= el.clientHeight + 1;
    const atEdge = e.deltaY > 0 ? el.scrollTop + el.clientHeight >= el.scrollHeight - 1 : el.scrollTop <= 0;
    if (!atEdge) return;
    e.preventDefault();
    // 全体表示中は回し続ければ次々めくれる。拡大中は、端で一度止まってから次の操作でめくる
    if (fits ? now - wheel.current.flipped > 180 : newGesture) {
      wheel.current.flipped = now;
      go(index + Math.sign(e.deltaY), e.deltaY < 0);
    }
  });
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => onWheel(e);
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, [view]);

  // ── ページ操作 ──
  /** 操作対象: 1ページ表示なら今のページ、一覧なら選択中のページ */
  const targets = view === 'page' ? [page.id] : pages.filter((p) => selectedPages.has(p.id)).map((p) => p.id);
  const canRemove = targets.length > 0 && targets.length < pages.length;
  const rotate = () => store.rotatePages(entry.id, targets);
  const remove = () => {
    if (!canRemove) return;
    store.deletePages(entry.id, targets);
    setSelectedPages(new Set());
  };
  const extract = () => {
    store.extractPages(entry.id, targets);
    setSelectedPages(new Set());
  };

  // ── 切り分け ──
  const toggleCut = (pageId: string) => {
    const next = new Set(cuts);
    if (!next.delete(pageId)) next.add(pageId);
    setCuts(next);
  };
  const cutCount = pages.slice(0, -1).filter((p) => cuts.has(p.id)).length;
  const split = (as: 'main' | 'branch') => {
    store.splitEntry(entry.id, cuts, as);
    setCuts(new Set());
    setSelectedPages(new Set());
    setCurrent(0);
  };

  // ── キーボード ──
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!active || (e.target as HTMLElement).closest('input, textarea, select')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.key === 'a' && view === 'grid' && !e.altKey) {
        e.preventDefault();
        setSelectedPages(new Set(pages.map((p) => p.id)));
      }
      return;
    }
    const scrollable = !!viewportRef.current && viewportRef.current.scrollHeight > viewportRef.current.clientHeight + 1;
    switch (e.key) {
      case 'Escape':
        setTool('select');
        setSelectedAnnotation(null);
        setSelectedPages(new Set());
        break;
      case 'Delete':
      case 'Backspace':
        if (selectedAnnotation) {
          store.removeAnnotation(entry.id, selectedAnnotation);
          setSelectedAnnotation(null);
        } else if (view === 'grid') {
          remove();
        }
        break;
      case 'ArrowUp':
      case 'ArrowDown':
        if (view !== 'page' || scrollable) break;
        e.preventDefault();
        go(index + (e.key === 'ArrowDown' ? 1 : -1));
        break;
      case 'ArrowLeft':
      case 'PageUp':
        if (view === 'page') { e.preventDefault(); go(index - 1); }
        break;
      case 'ArrowRight':
      case 'PageDown':
        if (view === 'page') { e.preventDefault(); go(index + 1); }
        break;
      case 'Home':
        if (view === 'page') go(0);
        break;
      case 'End':
        if (view === 'page') go(pages.length - 1);
        break;
    }
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const drawing = tool !== 'select';
  const hasStyle = drawing && tool !== 'highlight' && tool !== 'redaction';

  return (
    <div className="flex h-full min-w-0 flex-col bg-white">
      {/* ── ファイル名の行 ── */}
      <div className="flex shrink-0 items-center gap-2 border-b border-gray-200 px-2 py-1">
        <button onClick={onBack} className="btn md:hidden">← 一覧</button>
        <span className="shrink-0 rounded bg-red-600 px-2 py-1 text-xs font-bold leading-none text-white">{label}</span>
        <div className="min-w-0 flex-1">
          <NameInput entry={entry} className="w-full text-sm font-medium text-gray-800" />
          <div className="truncate px-1 text-[10px] leading-tight text-gray-400" title={outputName}>
            出力名: {outputName}
          </div>
        </div>
        <button onClick={onPrev} disabled={!onPrev} className="btn" title="前のファイル">▲</button>
        <button onClick={onNext} disabled={!onNext} className="btn" title="次のファイル">▼</button>
        <button onClick={onPrint} className="btn max-md:hidden" title="このファイルをスタンプ付きで印刷">印刷</button>
      </div>

      {/* ── ツールバー ── */}
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-gray-200 bg-gray-50 px-2 py-1">
        <div className="flex">
          <button onClick={() => setView('page')} className={`btn rounded-r-none ${view === 'page' ? 'btn-on' : ''}`}>
            1ページ
          </button>
          <button
            onClick={() => { setView('grid'); setTool('select'); setSelectedAnnotation(null); }}
            className={`btn -ml-px rounded-l-none ${view === 'grid' ? 'btn-on' : ''}`}
            title="全ページを並べて、並び替え・切り分けをする"
          >
            一覧・切り分け
          </button>
        </div>
        <span className="sep" />

        {view === 'page' ? (
          <>
            <button onClick={() => go(index - 1)} disabled={index === 0} className="btn" title="前のページ（←）">‹</button>
            <span className="min-w-[52px] text-center text-xs tabular-nums text-gray-700">{index + 1} / {pages.length}</span>
            <button onClick={() => go(index + 1)} disabled={index === pages.length - 1} className="btn" title="次のページ（→）">›</button>
            <span className="sep" />

            <button onClick={() => setZoom('fit')} className={`btn ${zoom === 'fit' ? 'btn-on' : ''}`} title="ページ全体を表示">全体</button>
            <button onClick={() => setZoom('width')} className={`btn ${zoom === 'width' ? 'btn-on' : ''}`} title="幅に合わせて表示">幅</button>
            <button onClick={() => zoomBy(1 / 1.25)} className="btn w-7 px-0" title="縮小（Ctrl+ホイール）">−</button>
            <button onClick={() => setZoom(ACTUAL_SIZE)} className="btn min-w-[46px] px-1 tabular-nums" title="実寸（100%）で表示">
              {Math.round((scale / ACTUAL_SIZE) * 100) || 0}%
            </button>
            <button onClick={() => zoomBy(1.25)} className="btn w-7 px-0" title="拡大（Ctrl+ホイール）">＋</button>
            <span className="sep" />

            {TOOLS.map((t) => (
              <button
                key={t.id}
                onClick={() => { setTool(t.id); setSelectedAnnotation(null); }}
                className={`btn w-7 px-0 text-sm ${tool === t.id ? 'btn-on' : ''}`}
                title={t.label}
                aria-label={t.label}
                aria-pressed={tool === t.id}
              >
                {t.icon}
              </button>
            ))}
            {hasStyle && (
              <>
                <span className="sep" />
                {COLORS.map((c) => (
                  <button
                    key={c}
                    onClick={() => setStyle({ ...style, color: c })}
                    className={`h-5 w-5 rounded-full border-2 ${style.color === c ? 'border-gray-800' : 'border-white'}`}
                    style={{ background: c }}
                    aria-label={`色 ${c}`}
                  />
                ))}
                <input type="color" value={style.color} onChange={(e) => setStyle({ ...style, color: e.target.value })}
                  className="h-6 w-6 cursor-pointer border-0 bg-transparent p-0" title="その他の色" />
                {tool === 'text' ? (
                  <select value={style.fontSize} onChange={(e) => setStyle({ ...style, fontSize: Number(e.target.value) })}
                    className="field" title="文字の大きさ">
                    {[9, 10.5, 12, 14, 18, 24, 36].map((n) => <option key={n} value={n}>{n}pt</option>)}
                  </select>
                ) : (
                  <select value={style.lineWidth} onChange={(e) => setStyle({ ...style, lineWidth: Number(e.target.value) })}
                    className="field" title="線の太さ">
                    <option value={1}>細</option>
                    <option value={2}>中</option>
                    <option value={4}>太</option>
                  </select>
                )}
                {(tool === 'rect' || tool === 'ellipse') && (
                  <button onClick={() => setStyle({ ...style, fill: !style.fill })} className={`btn ${style.fill ? 'btn-on' : ''}`}>
                    塗りつぶす
                  </button>
                )}
              </>
            )}
            <span className="sep" />
            <button onClick={rotate} className="btn" title="このページを右に90°回す">↻ 回転</button>
            <button onClick={remove} disabled={!canRemove} className="btn" title="このページを削除">ページ削除</button>
            <button
              onClick={() => toggleCut(page.id)}
              disabled={index === pages.length - 1}
              className={`btn ${cuts.has(page.id) ? 'border-red-500 bg-red-50 text-red-700' : ''}`}
              title="このページの後ろに切れ目を入れる（切り分けの実行は下のバーから）"
            >
              ✂ この後ろで切る
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => setSelectedPages(selectedPages.size === pages.length ? new Set() : new Set(pages.map((p) => p.id)))}
              className="btn"
            >
              {selectedPages.size === pages.length ? '選択解除' : 'すべて選択'}
            </button>
            <span className="text-xs text-gray-500">{targets.length ? `${targets.length}ページ選択中` : 'ページを選択'}</span>
            <button onClick={rotate} disabled={!targets.length} className="btn">↻ 回転</button>
            <button onClick={remove} disabled={!canRemove} className="btn">削除</button>
            <button onClick={extract} disabled={!canRemove} className="btn" title="選んだページを抜き出して別の証拠にする">
              別ファイルに抜き出す
            </button>
            <span className="sep" />
            <button
              onClick={() => setCuts(new Set(pages.slice(0, -1).map((p) => p.id)))}
              disabled={pages.length < 2}
              className="btn"
              title="すべてのページの間に切れ目を入れる"
            >
              ✂ 1ページずつに切る
            </button>
            <label className="ml-auto flex items-center gap-1 text-xs text-gray-500">
              大きさ
              <input type="range" min={90} max={420} value={thumbWidth} onChange={(e) => setThumbWidth(Number(e.target.value))} />
            </label>
          </>
        )}
      </div>

      {/* ── 補足の行 ── */}
      {view === 'page' && tool === 'redaction' && (
        <div className="shrink-0 border-b border-gray-200 bg-gray-800 px-3 py-1 text-xs text-white">
          墨消しを入れたページは、出力時にページ全体を画像に置き換えます（下に隠れた文字データは残りません）。
        </div>
      )}
      {view === 'page' && index === 0 && entry.stampPosition && (
        <div className="flex shrink-0 items-center gap-2 border-b border-orange-200 bg-orange-50 px-3 py-1 text-xs text-orange-800">
          このファイルだけスタンプ位置を変えています。
          <button onClick={() => store.updateEntry(entry.id, { stampPosition: undefined })} className="btn h-6">元の位置に戻す</button>
          <button
            onClick={() => {
              store.updateSettings(entry.stampPosition!);
              store.updateEntry(entry.id, { stampPosition: undefined });
            }}
            className="btn h-6"
            title="設定の「スタンプ位置」をこの位置に変更します"
          >
            全ファイルの標準位置にする
          </button>
        </div>
      )}

      {/* ── 本体 ── */}
      {view === 'page' ? (
        <div className="flex min-h-0 flex-1">
          {pages.length > 1 && (
            <div ref={stripRef} className="w-[112px] shrink-0 overflow-y-auto border-r border-gray-200 bg-gray-100 py-2 max-md:hidden">
              {pages.map((p, i) => (
                <Fragment key={p.id}>
                  <button
                    onClick={() => go(i)}
                    data-current={i === index ? '' : undefined}
                    className={`mx-auto block w-[84px] border-2 ${i === index ? 'border-blue-600' : 'border-transparent hover:border-blue-300'}`}
                  >
                    <Thumb file={entry.file} page={p} />
                    <span className={`block text-[10px] leading-4 ${i === index ? 'bg-blue-600 text-white' : 'text-gray-500'}`}>{i + 1}</span>
                  </button>
                  {i < pages.length - 1 && <CutToggle cut={cuts.has(p.id)} onToggle={() => toggleCut(p.id)} vertical={false} />}
                </Fragment>
              ))}
            </div>
          )}
          {/* 幅合わせでは縦スクロールバーを出したままにする（出たり消えたりすると幅が変わり、表示が振動する） */}
          <div
            ref={viewportRef}
            className={`flex min-w-0 flex-1 overflow-auto bg-gray-300 p-3 ${zoom === 'width' ? 'overflow-y-scroll' : ''}`}
          >
            {box.w > 0 && (
              <PageView
                entry={entry}
                page={page}
                isFirst={index === 0}
                label={label}
                scale={scale}
                tool={tool}
                style={style}
                selectedAnnotation={selectedAnnotation}
                onSelectAnnotation={setSelectedAnnotation}
              />
            )}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto bg-gray-300">
          <PageGrid
            entry={entry}
            thumbWidth={thumbWidth}
            selected={selectedPages}
            onSelect={setSelectedPages}
            cuts={cuts}
            onToggleCut={toggleCut}
            onOpen={(i) => { setCurrent(i); setView('page'); }}
          />
        </div>
      )}

      {/* ── 切り分けの実行 ── */}
      {cutCount > 0 ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-900">
          <span className="font-bold">✂ {cutCount}か所で切って {cutCount + 1} ファイルに分けます</span>
          <button onClick={() => split('main')} className="btn btn-primary">別々の証拠番号にする</button>
          <button onClick={() => split('branch')} className="btn">枝番にする</button>
          <button onClick={() => setCuts(new Set())} className="btn ml-auto">切れ目を取り消す</button>
        </div>
      ) : view === 'grid' && (
        <div className="shrink-0 border-t border-gray-200 bg-gray-50 px-3 py-1 text-[11px] text-gray-500">
          ページの間をクリックすると切れ目（✂）が入ります。ドラッグで並び替え、Shift / Ctrl+クリックで複数選択、ダブルクリックで大きく表示。
        </div>
      )}
    </div>
  );
}
