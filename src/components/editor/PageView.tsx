import { useEffect, useRef, useState } from 'react';
import { pageSize, renderPage } from '../../lib/pdfjs';
import { createStampImage } from '../../lib/stamp';
import type { StampImage } from '../../lib/stamp';
import { useStore } from '../../store';
import type { Annotation, FileEntry, PageRef, StampPosition, Tool } from '../../types';
import Thumb from '../Thumb';
import AnnotationLayer from './AnnotationLayer';
import type { DrawStyle } from './AnnotationLayer';

/** 描画する canvas の上限ピクセル数（拡大しすぎてメモリを食わないように） */
const MAX_PIXELS = 24e6;

/** ページ本体。表示サイズちょうどの解像度で描き直すので、拡大してもぼやけない */
function PageCanvas({ file, page, width }: { file: File; page: PageRef; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const size = pageSize(file, page);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const scale = Math.min((width / size.w) * dpr, Math.sqrt(MAX_PIXELS / (size.w * size.h)));
    const task = renderPage(file, page, scale);
    task.promise.then((rendered) => {
      const canvas = ref.current;
      if (!canvas) return;
      canvas.width = rendered.width;
      canvas.height = rendered.height;
      canvas.getContext('2d')!.drawImage(rendered, 0, 0);
    }).catch(() => { /* 取り消し・描画失敗時はサムネイルのまま */ });
    return () => task.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, page.src, page.rot, Math.round(width)]);
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}

/** 1ページ目に重ねるスタンプ。ドラッグでこのファイルだけの位置を決められる */
function StampOverlay({ entry, label, scale, draggable }: {
  entry: FileEntry;
  label: string;
  scale: number;
  draggable: boolean;
}) {
  const settings = useStore((s) => s.settings);
  const [image, setImage] = useState<StampImage | null>(null);
  const [drag, setDrag] = useState<StampPosition | null>(null);
  const start = useRef<{ x: number; y: number; pos: StampPosition } | null>(null);
  const size = pageSize(entry.file, entry.pages[0]);

  useEffect(() => {
    let cancelled = false;
    createStampImage(label, settings.fontSize, settings.color, settings.whiteBackground, settings.border)
      .then((img) => { if (!cancelled) setImage(img); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [label, settings.fontSize, settings.color, settings.whiteBackground, settings.border]);

  if (!image) return null;
  const pos = drag ?? entry.stampPosition ?? settings;
  const clamp = (v: number, max: number) => Math.round(Math.min(Math.max(0, max), Math.max(0, v)));

  return (
    <img
      src={image.url}
      alt={label}
      draggable={false}
      title={draggable ? 'ドラッグでスタンプの位置を調整' : undefined}
      className={`absolute touch-none select-none ${
        draggable ? 'cursor-move hover:outline-dashed hover:outline-1 hover:outline-orange-500' : 'pointer-events-none'
      } ${drag ? 'outline-dashed outline-1 outline-orange-500' : ''}`}
      style={{
        left: (size.w - pos.marginRight - image.w) * scale,
        top: pos.marginTop * scale,
        width: image.w * scale,
        height: image.h * scale,
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, y: e.clientY, pos: { marginRight: pos.marginRight, marginTop: pos.marginTop } };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) return;
        setDrag({
          marginRight: clamp(s.pos.marginRight - (e.clientX - s.x) / scale, size.w - image.w),
          marginTop: clamp(s.pos.marginTop + (e.clientY - s.y) / scale, size.h - image.h),
        });
      }}
      onPointerUp={() => {
        start.current = null;
        if (drag) useStore.getState().updateEntry(entry.id, { stampPosition: drag });
        setDrag(null);
      }}
      onPointerCancel={() => {
        start.current = null;
        setDrag(null);
      }}
    />
  );
}

interface Props {
  entry: FileEntry;
  page: PageRef;
  isFirst: boolean;
  label: string;
  /** pt → 画面px */
  scale: number;
  tool: Tool;
  style: DrawStyle;
  selectedAnnotation: string | null;
  onSelectAnnotation: (id: string | null) => void;
}

/** 1ページを大きく表示し、その上でスタンプ位置の調整と書き込みを行う */
export default function PageView({
  entry, page, isFirst, label, scale, tool, style, selectedAnnotation, onSelectAnnotation,
}: Props) {
  const { addAnnotation, updateAnnotation, removeAnnotation } = useStore.getState();
  const size = pageSize(entry.file, page);
  const width = size.w * scale;
  return (
    <div
      className="relative m-auto shrink-0 bg-white shadow-lg"
      style={{ width, height: size.h * scale }}
      onPointerDown={() => onSelectAnnotation(null)}
    >
      {/* 高解像度の描画が終わるまではサムネイルを引き伸ばして見せる */}
      <Thumb key={page.id} file={entry.file} page={page} className="absolute inset-0 !aspect-auto h-full w-full" />
      <PageCanvas key={`${page.id}:${page.rot}`} file={entry.file} page={page} width={width} />
      <AnnotationLayer
        pageId={page.id}
        size={size}
        scale={scale}
        annotations={entry.annotations.filter((a) => a.pageId === page.id)}
        tool={tool}
        style={style}
        selectedId={selectedAnnotation}
        onSelect={onSelectAnnotation}
        onAdd={(a: Annotation) => addAnnotation(entry.id, a)}
        onUpdate={(a: Annotation) => updateAnnotation(entry.id, a)}
        onRemove={(id: string) => removeAnnotation(entry.id, id)}
      />
      {isFirst && <StampOverlay entry={entry} label={label} scale={scale} draggable={tool === 'select'} />}
    </div>
  );
}
