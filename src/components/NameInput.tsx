import { useRef, useState } from 'react';
import { useStore } from '../store';
import { baseName, displayName } from '../lib/stamp';
import type { FileEntry } from '../types';

/** 出力ファイル名（番号を除いた部分）の入力欄。Enter またはフォーカスを外すと確定 */
export default function NameInput({ entry, className = '' }: { entry: FileEntry; className?: string }) {
  const updateEntry = useStore((s) => s.updateEntry);
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const current = displayName(entry);

  const commit = () => {
    const name = draft?.trim();
    setDraft(null);
    if (cancelled.current || name === undefined || name === current) return;
    // 空欄や元ファイル名と同じなら「未設定」に戻す
    updateEntry(entry.id, { name: !name || name === baseName(entry.file.name) ? undefined : name });
  };

  return (
    <input
      value={draft ?? current}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => { cancelled.current = false; e.target.select(); }}
      onBlur={commit}
      onKeyDown={(e) => {
        // 日本語変換の確定 Enter では閉じない（Safari は確定の Enter が isComposing=false・keyCode 229 で届く）
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { cancelled.current = true; e.currentTarget.blur(); }
      }}
      title={`出力ファイル名（元ファイル: ${entry.file.name}）`}
      aria-label="出力ファイル名"
      className={`min-w-0 rounded border border-transparent bg-transparent px-1 hover:border-gray-300 focus:border-blue-500 focus:bg-white focus:outline-none ${className}`}
    />
  );
}
