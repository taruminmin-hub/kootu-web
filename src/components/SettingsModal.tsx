import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { createStampImage, stampText, symbolText } from '../lib/stamp';
import type {
  FileNameJoinFormat, FileNameNumberFormat, PageNumberFormat, PageNumberPosition, Settings, StampColor, StampFormat,
} from '../types';

const STAMP_FORMATS: [StampFormat, string][] = [
  ['full-cert', '甲第1号証 / 甲第1号証の2'],
  ['cert', '甲1号証 / 甲1号証の2'],
  ['simple', '甲1 / 甲1の2'],
];
const NUMBER_FORMATS: [FileNameNumberFormat, string][] = [
  ['zero-padded', '甲001 / 甲001-1'],
  ['simple-no', '甲1 / 甲1の2'],
  ['simple-dash', '甲1 / 甲1-2'],
  ['full-cert', '甲第1号証 / 甲第1号証の2'],
  ['cert', '甲1号証 / 甲1号証の2'],
];
const JOIN_FORMATS: [FileNameJoinFormat, string][] = [
  ['space', '甲001 書類名.pdf'],
  ['underscore', '甲001_書類名.pdf'],
  ['bracket', '【甲001】書類名.pdf'],
  ['paren-full', '（甲001）書類名.pdf'],
  ['paren-half', '(甲001)書類名.pdf'],
  ['custom', 'カスタム'],
];
const PAGE_FORMATS: [PageNumberFormat, string][] = [
  ['n', '1, 2, 3 …'],
  ['n/total', '1/3, 2/3, 3/3 …'],
  ['dash-n-dash', '- 1 -, - 2 -, - 3 - …'],
];
const PAGE_POSITIONS: [PageNumberPosition, string][] = [
  ['bottom-center', '下中央'],
  ['bottom-right', '下右'],
  ['bottom-left', '下左'],
];
const COLORS: [StampColor, string][] = [['red', '赤'], ['blue', '青'], ['black', '黒']];
const TABS = ['スタンプ', 'ファイル名', 'ページ番号', 'その他'] as const;

function Radios<T extends string>({ value, options, onChange }: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="space-y-1">
      {options.map(([v, label]) => (
        <label key={v} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${
          value === v ? 'border-blue-300 bg-blue-50' : 'border-transparent hover:bg-gray-50'
        }`}>
          <input type="radio" checked={value === v} onChange={() => onChange(v)} className="accent-blue-600" />
          {label}
        </label>
      ))}
    </div>
  );
}

function ColorButtons({ value, onChange }: { value: StampColor; onChange: (c: StampColor) => void }) {
  return (
    <div className="flex gap-2">
      {COLORS.map(([c, label]) => (
        <button key={c} onClick={() => onChange(c)} className={`btn h-8 px-4 text-sm ${value === c ? 'btn-on' : ''}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm text-gray-700">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 accent-blue-600" />
      <span>{children}</span>
    </label>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-xs text-gray-500">{title}</p>
      {children}
    </div>
  );
}

/** 実際に押されるスタンプと同じ画像を見せる */
function StampPreview({ s }: { s: Settings }) {
  const text = stampText(symbolText(s) || '甲', s.startNumber, null, s.stampFormat);
  const [url, setUrl] = useState<{ src: string; w: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    createStampImage(text, s.fontSize, s.color, s.whiteBackground, s.border)
      .then((img) => { if (!cancelled) setUrl({ src: img.url, w: img.w }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [text, s.fontSize, s.color, s.whiteBackground, s.border]);
  return (
    <div className="flex h-16 items-start justify-end rounded border border-gray-200 bg-[repeating-linear-gradient(#fff,#fff_9px,#e5e7eb_10px)] p-2">
      {url && <img src={url.src} alt={text} style={{ width: url.w * (96 / 72) }} />}
    </div>
  );
}

export default function SettingsModal({ onClose }: { onClose: () => void }) {
  const s = useStore((st) => st.settings);
  const set = useStore((st) => st.updateSettings);
  const [tab, setTab] = useState<(typeof TABS)[number]>('スタンプ');
  const mm = (pt: number) => (pt * 0.3528).toFixed(1);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="設定"
      onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex shrink-0 items-center border-b px-5 py-3">
          <h2 className="flex-1 text-base font-bold text-gray-800">設定</h2>
          <button onClick={onClose} className="btn" aria-label="閉じる">✕</button>
        </div>
        <div className="flex shrink-0 border-b" role="tablist">
          {TABS.map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={`flex-1 border-b-2 py-2 text-xs font-medium ${
                tab === t ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}>
              {t}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {tab === 'スタンプ' && (
            <>
              <StampPreview s={s} />
              <Section title="番号形式">
                <Radios value={s.stampFormat} options={STAMP_FORMATS} onChange={(v) => set({ stampFormat: v })} />
              </Section>
              <Section title={`文字の大きさ: ${s.fontSize}pt`}>
                <input type="range" min={8} max={36} value={s.fontSize} onChange={(e) => set({ fontSize: Number(e.target.value) })}
                  className="w-full accent-blue-600" />
              </Section>
              <Section title="色">
                <ColorButtons value={s.color} onChange={(c) => set({ color: c })} />
              </Section>
              <Section title="標準の位置（ページ右上からの余白・pt）">
                <div className="flex gap-4 text-xs text-gray-500">
                  {([['marginTop', '上から'], ['marginRight', '右から']] as const).map(([key, label]) => (
                    <label key={key}>
                      {label}
                      <input type="number" min={0} max={400} value={s[key]}
                        onChange={(e) => set({ [key]: Math.max(0, Number(e.target.value) || 0) })}
                        className="field ml-1 w-16 text-center" />
                      <span className="ml-1 text-gray-400">{mm(s[key])}mm</span>
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-gray-400">ファイルごとの位置は、プレビュー上でスタンプをドラッグして調整できます。</p>
              </Section>
              <div className="space-y-2">
                <Check checked={s.whiteBackground} onChange={(v) => set({ whiteBackground: v })}>
                  スタンプの背景を白にする（文字との重なり防止）
                </Check>
                <Check checked={s.border} onChange={(v) => set({ border: v })}>枠線を付ける</Check>
              </div>
            </>
          )}

          {tab === 'ファイル名' && (
            <>
              <Section title="番号の形式">
                <Radios value={s.fileNameNumberFormat} options={NUMBER_FORMATS} onChange={(v) => set({ fileNameNumberFormat: v })} />
              </Section>
              <Section title="ファイル名の形式">
                <Radios value={s.fileNameJoinFormat} options={JOIN_FORMATS} onChange={(v) => set({ fileNameJoinFormat: v })} />
                {s.fileNameJoinFormat === 'custom' && (
                  <label className="mt-2 block text-xs text-gray-400">
                    {'{stamp}'} = 番号、{'{name}'} = ファイル名
                    <input type="text" value={s.customFileNameFormat} onChange={(e) => set({ customFileNameFormat: e.target.value })}
                      className="field mt-1 h-8 w-full text-sm" placeholder="{stamp} {name}.pdf" />
                  </label>
                )}
              </Section>
            </>
          )}

          {tab === 'ページ番号' && (
            <>
              <Check checked={s.pageNumberEnabled} onChange={(v) => set({ pageNumberEnabled: v })}>
                出力するPDFの全ページにページ番号を付ける
              </Check>
              <div className={`space-y-4 ${s.pageNumberEnabled ? '' : 'pointer-events-none opacity-40'}`}>
                <Section title="形式">
                  <Radios value={s.pageNumberFormat} options={PAGE_FORMATS} onChange={(v) => set({ pageNumberFormat: v })} />
                </Section>
                <Section title="位置">
                  <Radios value={s.pageNumberPosition} options={PAGE_POSITIONS} onChange={(v) => set({ pageNumberPosition: v })} />
                </Section>
                <Section title={`文字の大きさ: ${s.pageNumberFontSize}pt`}>
                  <input type="range" min={8} max={16} value={s.pageNumberFontSize}
                    onChange={(e) => set({ pageNumberFontSize: Number(e.target.value) })} className="w-full accent-blue-600" />
                </Section>
                <Section title="色">
                  <ColorButtons value={s.pageNumberColor} onChange={(c) => set({ pageNumberColor: c })} />
                </Section>
              </div>
            </>
          )}

          {tab === 'その他' && (
            <div className="space-y-3">
              <Check checked={s.mergeBranches} onChange={(v) => set({ mergeBranches: v })}>
                枝番のファイルを結合して1つのPDFで出力する
                <span className="block text-[11px] text-gray-400">一覧の「結合」ボタンで、証拠ごとに切り替えることもできます。</span>
              </Check>
              <Check checked={s.autoRotateLandscape} onChange={(v) => set({ autoRotateLandscape: v })}>
                追加するとき、横向きのページを縦向きに回転する
                <span className="block text-[11px] text-gray-400">これから追加するファイルに適用されます。追加後もプレビューで回転できます。</span>
              </Check>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
