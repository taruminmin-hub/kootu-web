import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import Editor from './components/editor/Editor';
import FileList from './components/FileList';
import OutputDialog from './components/OutputDialog';
import SettingsModal from './components/SettingsModal';
import { ACCEPT, importFiles } from './lib/importFiles';
import { buildOutputs, mergeOutputs, openPrintTab, planOutputs } from './lib/output';
import { pruneDocs } from './lib/pdfjs';
import { numberEntries } from './lib/stamp';
import { useStore } from './store';
import { SYMBOLS } from './types';
import type { StampFormat, SymbolType } from './types';

const LIST_WIDTH_KEY = 'kootu-list-width';

// 保存領域（localStorage）を使えないブラウザ設定でも動くようにする
function loadListWidth(): number {
  try {
    return Number(localStorage.getItem(LIST_WIDTH_KEY)) || 320;
  } catch {
    return 320;
  }
}
function saveListWidth(width: number) {
  try {
    localStorage.setItem(LIST_WIDTH_KEY, String(width));
  } catch { /* 保存できなくても動作は続ける */ }
}

export default function App() {
  const entries = useStore((s) => s.entries);
  const selectedId = useStore((s) => s.selectedId);
  const settings = useStore((s) => s.settings);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const { updateSettings, select, undo, redo, addEntries, clearAll } = useStore.getState();

  const [dialog, setDialog] = useState<'settings' | 'output' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [listOpen, setListOpen] = useState(true);
  const [listWidth, setListWidth] = useState(loadListWidth);
  /** スマホ幅では一覧とプレビューを切り替えて表示する */
  const [mobilePane, setMobilePane] = useState<'list' | 'editor'>('list');
  const fileInput = useRef<HTMLInputElement>(null);
  /** 時間のかかる処理（取り込み・印刷）の待ち行列と、終わっていない処理の数 */
  const jobs = useRef({ queue: Promise.resolve(), count: 0 });

  const numbers = useMemo(() => numberEntries(entries, settings), [entries, settings]);
  const plans = useMemo(() => planOutputs(entries, settings), [entries, settings]);
  const selectedIndex = entries.findIndex((e) => e.id === selectedId);
  const selected = entries[selectedIndex];
  const symbolMissing = settings.symbol === 'custom' && !settings.customSymbol.trim();
  const notify = (...messages: string[]) => setNotices((n) => [...n, ...messages]);

  /**
   * 時間のかかる処理を、前の処理が終わってから実行する。全部終わるまで画面を「処理中」にする。
   * （取り込みの途中でさらにファイルを追加されても、順番どおりに1つずつ処理するため）
   */
  const runBusy = (message: string, task: () => Promise<void>) => {
    const j = jobs.current;
    j.count++;
    setBusy((current) => current ?? message);
    j.queue = j.queue.then(async () => {
      setBusy(message);
      try {
        await task();
      } catch (e) {
        notify(e instanceof Error && e.message ? e.message : '処理に失敗しました。');
      } finally {
        if (--j.count === 0) setBusy(null);
      }
    });
  };

  const addFiles = (files: File[]) =>
    runBusy('ファイルを読み込んでいます…', async () => {
      const result = await importFiles(files, useStore.getState().settings.autoRotateLandscape);
      addEntries(result.entries);
      if (result.errors.length) notify(...result.errors);
    });

  const print = (entryId?: string) => {
    // ポップアップとして止められないよう、タブはクリックの直後に開く
    const tab = openPrintTab();
    if (!tab) {
      notify('ポップアップがブロックされました。ブラウザの設定で許可してください。');
      return;
    }
    const targets = entryId ? plans.filter((p) => p.parts.some((part) => part.entry.id === entryId)) : plans;
    runBusy('印刷用のPDFを作成しています…', async () => {
      try {
        const { files, warnings } = await buildOutputs(targets, settings);
        if (!files.length) throw new Error(warnings[0]);
        tab.show(files.length === 1 ? files[0].data : await mergeOutputs(files));
        if (warnings.length) notify(...warnings);
      } catch (e) {
        tab.close();
        notify(e instanceof Error && e.message ? e.message : '印刷用PDFの作成に失敗しました。');
      }
    });
  };

  // 一覧から消えた元ファイルのメモリを解放する（取り込み・印刷の途中では触らない）
  useEffect(() => {
    if (!busy) pruneDocs(new Set(entries.map((e) => e.file)));
  }, [entries, busy]);

  // 作業中にうっかり閉じないよう確認する
  useEffect(() => {
    if (!entries.length) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [entries.length]);

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    // ダイアログや「処理中」の表示の裏で、一覧が書き換わらないようにする
    if (dialog || busy) return;
    // 文字の入力欄では、ブラウザ本来の「元に戻す」に任せる（スライダーには無いので、こちらで受ける）
    if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).closest('input:not([type="range"]), textarea')) return;
    const key = e.key.toLowerCase();
    if (key === 'z' || key === 'y') {
      e.preventDefault();
      if (key === 'y' || e.shiftKey) redo(); else undo();
    }
  });
  const onDrop = useEffectEvent((e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer?.files.length) addFiles(Array.from(e.dataTransfer.files));
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey(e);
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      setDragOver(true);
    };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragOver(false); };
    const drop = (e: DragEvent) => onDrop(e);
    window.addEventListener('keydown', key);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  /** 一覧の幅をドラッグで変える */
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const from = { x: e.clientX, width: listWidth };
    let width = listWidth;
    const move = (ev: PointerEvent) => {
      width = Math.min(640, Math.max(220, from.width + ev.clientX - from.x));
      setListWidth(width);
    };
    el.addEventListener('pointermove', move);
    // ボタンを離したときも、操作が中断されたときも、ここで終わる
    el.addEventListener('lostpointercapture', () => {
      el.removeEventListener('pointermove', move);
      saveListWidth(width);
    }, { once: true });
  };

  const openPicker = () => fileInput.current?.click();

  return (
    <div className="flex h-full flex-col bg-gray-100 text-gray-800">
      <input
        ref={fileInput}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = ''; // 同じファイルをもう一度選べるようにする
          if (files.length) addFiles(files);
        }}
      />
      {/* ── ヘッダー ── */}
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-gray-200 bg-white px-3 py-1.5">
        <button onClick={() => setListOpen(!listOpen)} className="btn max-md:hidden" title="ファイル一覧を表示／隠す（プレビューを広く使う）"
          aria-pressed={listOpen}>
          ☰
        </button>
        <h1 className="text-sm font-bold">証拠番号付与</h1>
        <span className="sep" />
        <label className="flex items-center gap-1 text-xs text-gray-600">
          符号
          <select value={settings.symbol} onChange={(e) => updateSettings({ symbol: e.target.value as SymbolType })} className="field">
            {SYMBOLS.map((s) => <option key={s}>{s}</option>)}
            <option value="custom">その他…</option>
          </select>
        </label>
        {settings.symbol === 'custom' && (
          <input value={settings.customSymbol} onChange={(e) => updateSettings({ customSymbol: e.target.value })}
            placeholder="例: 参" aria-label="符号を入力" className={`field w-16 ${symbolMissing ? 'border-red-500' : ''}`} />
        )}
        <label className="flex items-center gap-1 text-xs text-gray-600">
          開始番号
          <input type="number" min={1} value={settings.startNumber}
            onChange={(e) => updateSettings({ startNumber: Math.max(1, parseInt(e.target.value) || 1) })}
            className="field w-14 text-center" />
        </label>
        <select value={settings.stampFormat} onChange={(e) => updateSettings({ stampFormat: e.target.value as StampFormat })}
          className="field" aria-label="スタンプの形式">
          <option value="full-cert">甲第1号証</option>
          <option value="cert">甲1号証</option>
          <option value="simple">甲1</option>
        </select>
        <button onClick={() => setDialog('settings')} className="btn">⚙ 設定</button>
        <span className="sep" />
        <button onClick={undo} disabled={!canUndo} className="btn" title="元に戻す（Ctrl+Z）">↶</button>
        <button onClick={redo} disabled={!canRedo} className="btn" title="やり直す（Ctrl+Shift+Z）">↷</button>

        <div className="ml-auto flex items-center gap-2">
          <button onClick={openPicker} className="btn h-8 px-3">＋ ファイル追加</button>
          <button onClick={() => print()} disabled={!entries.length || symbolMissing} className="btn h-8 px-3 max-md:hidden"
            title="スタンプを付けた全ファイルを1つにまとめて開きます">
            まとめて印刷
          </button>
          <button onClick={() => setDialog('output')} disabled={!entries.length || symbolMissing}
            className="btn btn-primary h-8 px-4 text-sm" title={symbolMissing ? '符号を入力してください' : undefined}>
            PDFを出力
          </button>
        </div>
      </header>

      {entries.length === 0 ? (
        <main className="flex min-h-0 flex-1 p-6">
          <button onClick={openPicker}
            className="flex flex-1 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gray-300 bg-white text-gray-500 hover:border-blue-400 hover:bg-blue-50">
            <span className="text-5xl text-gray-300">⬆</span>
            <span className="text-base font-medium">PDF・画像をここにドラッグ＆ドロップ</span>
            <span className="text-sm">またはクリックして選択（PDF / JPEG / PNG / HEIC / WebP）</span>
            <span className="mt-3 text-xs text-gray-400">ファイルはこのブラウザの中だけで処理され、外部には送信されません。</span>
          </button>
        </main>
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* ── ファイル一覧 ── */}
          <aside
            style={{ width: listWidth }}
            className={`flex shrink-0 flex-col bg-white max-md:!w-full ${listOpen ? '' : 'md:hidden'} ${
              mobilePane === 'editor' ? 'max-md:hidden' : ''
            }`}
          >
            <div className="min-h-0 flex-1 overflow-y-auto">
              <FileList onOpen={() => setMobilePane('editor')} />
              <p className="p-3 text-[11px] leading-relaxed text-gray-400">
                ⠿ をドラッグして並び替え。「枝番に」で1つ上の証拠の枝番になります。名前をクリックすると出力ファイル名を変更できます。
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2 border-t border-gray-200 px-2 py-1 text-xs text-gray-500">
              {entries.length} ファイル ／ {plans.length} 件出力
              <button onClick={clearAll} className="btn ml-auto h-6" title="一覧を空にします（元に戻せます）">すべて削除</button>
            </div>
          </aside>
          {listOpen && (
            <div onPointerDown={startResize} title="ドラッグで幅を変更"
              className="w-1 shrink-0 cursor-col-resize touch-none bg-gray-200 hover:bg-blue-400 max-md:hidden" />
          )}

          {/* ── プレビュー・編集 ── */}
          <main className={`min-w-0 flex-1 ${mobilePane === 'list' ? 'max-md:hidden' : ''}`}>
            {selected && (
              <Editor
                key={selected.id}
                entry={selected}
                label={numbers.get(selected.id)!.label}
                outputName={plans.find((p) => p.parts.some((part) => part.entry.id === selected.id))?.name ?? ''}
                active={!dialog && !busy}
                onBack={() => setMobilePane('list')}
                onPrev={selectedIndex > 0 ? () => select(entries[selectedIndex - 1].id) : undefined}
                onNext={selectedIndex < entries.length - 1 ? () => select(entries[selectedIndex + 1].id) : undefined}
                onPrint={() => print(selected.id)}
              />
            )}
          </main>
        </div>
      )}

      {dialog === 'settings' && <SettingsModal onClose={() => setDialog(null)} />}
      {dialog === 'output' && <OutputDialog onClose={() => setDialog(null)} />}

      {dragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center border-4 border-dashed border-blue-500 bg-blue-100/70">
          <p className="rounded-xl bg-white px-6 py-3 text-lg font-bold text-blue-700 shadow">ドロップしてファイルを追加</p>
        </div>
      )}
      {busy && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" role="status">
          <div className="flex items-center gap-3 rounded-xl bg-white px-6 py-4 shadow-2xl">
            <div className="h-6 w-6 animate-spin rounded-full border-4 border-blue-600 border-t-transparent" />
            <p className="text-sm font-medium text-gray-700">{busy}</p>
          </div>
        </div>
      )}
      {notices.length > 0 && (
        <div className="fixed bottom-4 left-4 z-50 max-w-md rounded-lg border border-red-200 bg-white p-3 shadow-xl" role="alert">
          <ul className="space-y-1 text-xs text-red-700">
            {notices.map((n, i) => <li key={i}>⚠ {n}</li>)}
          </ul>
          <button onClick={() => setNotices([])} className="btn mt-2 h-6">閉じる</button>
        </div>
      )}
    </div>
  );
}
