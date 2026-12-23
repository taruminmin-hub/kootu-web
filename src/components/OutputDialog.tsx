import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { buildOutputs, canSaveToFolder, downloadFile, downloadZip, planOutputs, saveToFolder } from '../lib/output';
import type { OutputFile } from '../lib/output';

type Phase =
  | { step: 'confirm' }
  | { step: 'running'; done: number; total: number }
  | { step: 'done'; files: OutputFile[]; warnings: string[] };

/** 出力するファイル名の確認 → 作成 → 保存 */
export default function OutputDialog({ onClose }: { onClose: () => void }) {
  const entries = useStore((s) => s.entries);
  const settings = useStore((s) => s.settings);
  const plans = useMemo(() => planOutputs(entries, settings), [entries, settings]);
  const [phase, setPhase] = useState<Phase>({ step: 'confirm' });
  /** まとめて保存した結果のお知らせ */
  const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async () => {
    setPhase({ step: 'running', done: 0, total: plans.length });
    const result = await buildOutputs(plans, settings, (done, total) => setPhase({ step: 'running', done, total }));
    setPhase({ step: 'done', ...result });
  };

  /** まとめて保存する。action は成功時のお知らせ（なければ null）を返す */
  const save = async (action: () => Promise<string | null>) => {
    setSaved(null);
    try {
      const text = await action();
      if (text) setSaved({ ok: true, text });
    } catch (e) {
      setSaved({ ok: false, text: e instanceof Error && e.message ? e.message : '保存できませんでした。' });
    }
  };

  const names = phase.step === 'done' ? phase.files.map((f) => f.name) : plans.map((p) => p.name);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="PDFを出力">
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl bg-white shadow-2xl">
        <div className="flex shrink-0 items-center border-b px-5 py-3">
          <h2 className="flex-1 text-sm font-bold text-gray-800">
            {phase.step === 'done' ? `${phase.files.length} 件のPDFを作成しました` : `${plans.length} 件のPDFを出力します`}
          </h2>
          {phase.step !== 'running' && <button onClick={onClose} className="btn" aria-label="閉じる">✕</button>}
        </div>

        {phase.step === 'running' && (
          <div className="shrink-0 px-5 pt-4">
            <div className="h-2 overflow-hidden rounded-full bg-gray-200">
              <div className="h-full bg-blue-600 transition-all" style={{ width: `${(phase.done / Math.max(1, phase.total)) * 100}%` }} />
            </div>
            <p className="mt-1 text-xs text-gray-500" aria-live="polite">スタンプを付けています… {phase.done} / {phase.total}</p>
          </div>
        )}
        {phase.step === 'done' && phase.warnings.length > 0 && (
          <ul className="mx-5 mt-3 shrink-0 space-y-1 rounded-lg border border-yellow-200 bg-yellow-50 p-3 text-xs text-yellow-800">
            {phase.warnings.map((w, i) => <li key={i}>⚠ {w}</li>)}
          </ul>
        )}

        <ol className="min-h-0 flex-1 overflow-y-auto px-5 py-2">
          {names.map((name, i) => (
            <li key={i} className="flex items-center gap-2 border-b border-gray-100 py-1.5 text-sm text-gray-700 last:border-0">
              <span className="w-6 shrink-0 text-right text-xs text-gray-400">{i + 1}.</span>
              <span className="min-w-0 flex-1 break-all">{name}</span>
              {phase.step === 'done' && (
                <button onClick={() => downloadFile(phase.files[i])} className="btn shrink-0">保存</button>
              )}
            </li>
          ))}
        </ol>

        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t px-5 py-3">
          {phase.step === 'confirm' && (
            <>
              <button onClick={onClose} className="btn h-9 px-4 text-sm">キャンセル</button>
              <button onClick={run} disabled={!plans.length} className="btn btn-primary h-9 px-4 text-sm">この内容で作成</button>
            </>
          )}
          {phase.step === 'done' && (
            <>
              {saved && (
                <p className={`w-full text-xs ${saved.ok ? 'text-green-700' : 'text-red-700'}`} role="status">{saved.text}</p>
              )}
              <button onClick={onClose} className="btn h-9 px-4 text-sm">閉じる</button>
              {canSaveToFolder && (
                <button
                  onClick={() => save(async () => ((await saveToFolder(phase.files)) ? 'フォルダに保存しました' : null))}
                  disabled={!phase.files.length}
                  className="btn h-9 px-4 text-sm"
                >
                  フォルダを選んで保存
                </button>
              )}
              <button
                onClick={() => save(async () => { await downloadZip(phase.files); return null; })}
                disabled={!phase.files.length}
                className="btn btn-primary h-9 px-4 text-sm"
              >
                ZIPでまとめて保存
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
