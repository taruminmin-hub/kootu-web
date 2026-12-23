import { useRef, useState } from 'react';
import { annotationBox, arrowHead, translateAnnotation } from '../../lib/annotations';
import type { PageSize } from '../../lib/pdfjs';
import { TEXT_ASCENT, TEXT_FONT, TEXT_LINE } from '../../lib/stamp';
import { uid } from '../../store';
import type { Annotation, AnnotationType, Tool } from '../../types';

export interface DrawStyle {
  color: string;
  fill: boolean;
  lineWidth: number;
  fontSize: number;
}

const HIGHLIGHT_COLOR = '#ffe600';

const isBoxTool = (t: Tool) => t === 'rect' || t === 'ellipse' || t === 'highlight' || t === 'redaction';

const pairs = (pts: number[]) => {
  let s = '';
  for (let i = 0; i < pts.length; i += 2) s += `${pts[i]},${pts[i + 1]} `;
  return s;
};

/** 書き込み1つの見た目。出力（lib/output.ts の drawAnnotation・paintAnnotation）と揃えること */
function Shape({ a }: { a: Annotation }) {
  switch (a.type) {
    case 'rect':
      return <rect x={a.x} y={a.y} width={a.w} height={a.h} fill={a.fill ?? 'none'} stroke={a.color} strokeWidth={a.lineWidth} />;
    case 'ellipse':
      return <ellipse cx={a.x + a.w / 2} cy={a.y + a.h / 2} rx={a.w / 2} ry={a.h / 2}
        fill={a.fill ?? 'none'} stroke={a.color} strokeWidth={a.lineWidth} />;
    case 'highlight':
      return <rect x={a.x} y={a.y} width={a.w} height={a.h} fill={a.color} fillOpacity={0.5} style={{ mixBlendMode: 'multiply' }} />;
    case 'redaction':
      return <rect x={a.x} y={a.y} width={a.w} height={a.h} fill="#000" />;
    case 'line':
    case 'freehand':
      return <polyline points={pairs(a.points!)} fill="none" stroke={a.color} strokeWidth={a.lineWidth}
        strokeLinecap="round" strokeLinejoin="round" />;
    case 'arrow': {
      const head = arrowHead(a.points!, a.lineWidth);
      return (
        <>
          <line x1={a.points![0]} y1={a.points![1]} x2={head.lineEnd[0]} y2={head.lineEnd[1]}
            stroke={a.color} strokeWidth={a.lineWidth} />
          <polygon points={pairs(head.tri)} fill={a.color} />
        </>
      );
    }
    case 'text': {
      const size = a.fontSize ?? 12;
      return (
        <text fontSize={size} fontFamily={TEXT_FONT} fill={a.color} style={{ whiteSpace: 'pre', userSelect: 'none' }}
          transform={a.angle ? `rotate(${a.angle} ${a.x} ${a.y})` : undefined}>
          {(a.text ?? '').split('\n').map((line, i) => (
            <tspan key={i} x={a.x} y={a.y + (TEXT_ASCENT + TEXT_LINE * i) * size}>{line}</tspan>
          ))}
        </text>
      );
    }
  }
}

/** クリックを拾うための透明な当たり判定（細い線でも掴めるように太くする） */
function Hit({ a, width }: { a: Annotation; width: number }) {
  const stroke = { fill: 'none', stroke: 'transparent', strokeWidth: Math.max(width, a.lineWidth) };
  if (a.points) return <polyline points={pairs(a.points)} {...stroke} />;
  if (a.type === 'rect' && !a.fill) return <rect x={a.x} y={a.y} width={a.w} height={a.h} {...stroke} />;
  if (a.type === 'ellipse' && !a.fill) {
    return <ellipse cx={a.x + a.w / 2} cy={a.y + a.h / 2} rx={a.w / 2} ry={a.h / 2} {...stroke} />;
  }
  const b = annotationBox(a);
  return <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="transparent" />;
}

interface Props {
  pageId: string;
  size: PageSize;
  /** pt → 画面px */
  scale: number;
  annotations: Annotation[];
  tool: Tool;
  style: DrawStyle;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onAdd: (a: Annotation) => void;
  onUpdate: (a: Annotation) => void;
  onRemove: (id: string) => void;
}

/** ページ上の書き込みの表示と、描画・選択・移動の操作 */
export default function AnnotationLayer({
  pageId, size, scale, annotations, tool, style, selectedId, onSelect, onAdd, onUpdate, onRemove,
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [move, setMove] = useState<{ id: string; x: number; y: number; dx: number; dy: number } | null>(null);
  const [textAt, setTextAt] = useState<{ x: number; y: number } | null>(null);
  const drawing = tool !== 'select';

  /** ポインタ位置をページ上の pt に直す */
  const toPt = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    return {
      x: Math.min(size.w, Math.max(0, ((e.clientX - r.left) / r.width) * size.w)),
      y: Math.min(size.h, Math.max(0, ((e.clientY - r.top) / r.height) * size.h)),
    };
  };

  const startDraw = (e: React.PointerEvent) => {
    if (!drawing || e.button !== 0) return;
    const p = toPt(e);
    if (tool === 'text') {
      // 入力中に別の場所をクリックしたら、まず今の入力を確定させる（blur で確定）
      if (!textAt) { e.preventDefault(); setTextAt(p); }
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraft({
      id: uid(), pageId, type: tool as AnnotationType,
      x: p.x, y: p.y, w: 0, h: 0,
      points: isBoxTool(tool) ? undefined : [p.x, p.y, p.x, p.y],
      color: tool === 'highlight' ? HIGHLIGHT_COLOR : tool === 'redaction' ? '#000000' : style.color,
      fill: style.fill && (tool === 'rect' || tool === 'ellipse') ? style.color : undefined,
      lineWidth: style.lineWidth,
    });
  };

  /** ドラッグ開始点。矩形は draft.x/y が左上に動くので別に覚えておく */
  const origin = useRef({ x: 0, y: 0 });

  const continueDraw = (e: React.PointerEvent) => {
    if (!draft) return;
    const p = toPt(e);
    if (draft.type === 'freehand') {
      const pts = draft.points!;
      if (Math.hypot(p.x - pts.at(-2)!, p.y - pts.at(-1)!) >= 1) setDraft({ ...draft, points: [...pts, p.x, p.y] });
    } else if (draft.points) {
      setDraft({ ...draft, points: [draft.points[0], draft.points[1], p.x, p.y] });
    } else {
      const o = origin.current;
      setDraft({ ...draft, x: Math.min(o.x, p.x), y: Math.min(o.y, p.y), w: Math.abs(p.x - o.x), h: Math.abs(p.y - o.y) });
    }
  };

  const finishDraw = () => {
    if (!draft) return;
    setDraft(null);
    const b = annotationBox(draft);
    // クリックしただけの極小の図形は作らない
    if (draft.points ? Math.hypot(b.w, b.h) < 4 : b.w < 3 || b.h < 3) return;
    onAdd(draft);
  };

  const commitText = (text: string) => {
    if (textAt && text.trim()) {
      onAdd({
        id: uid(), pageId, type: 'text', x: textAt.x, y: textAt.y, w: 0, h: 0,
        text: text.replace(/\s+$/, ''), fontSize: style.fontSize, color: style.color, lineWidth: 0,
      });
    }
    setTextAt(null);
  };

  const selected = annotations.find((a) => a.id === selectedId);
  const selectedBox = selected && annotationBox(selected);
  const px = 1 / scale; // 画面上の 1px に相当する pt

  return (
    <>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${size.w} ${size.h}`}
        className="absolute inset-0 h-full w-full"
        style={{
          pointerEvents: drawing ? 'auto' : 'none',
          touchAction: drawing ? 'none' : undefined,
          cursor: tool === 'text' ? 'text' : drawing ? 'crosshair' : undefined,
        }}
        onPointerDown={(e) => { origin.current = toPt(e); startDraw(e); }}
        onPointerMove={continueDraw}
        onPointerUp={finishDraw}
        onPointerCancel={() => setDraft(null)}
      >
        {annotations.map((a) => {
          const moving = move?.id === a.id ? move : null;
          return (
            <g
              key={a.id}
              transform={moving ? `translate(${moving.dx} ${moving.dy})` : undefined}
              style={{ pointerEvents: drawing ? 'none' : 'auto', cursor: drawing ? undefined : 'move' }}
              onPointerDown={(e) => {
                if (drawing || e.button !== 0) return;
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                onSelect(a.id);
                setMove({ id: a.id, ...toPt(e), dx: 0, dy: 0 });
              }}
              onPointerMove={(e) => {
                if (!moving) return;
                const p = toPt(e);
                setMove({ ...moving, dx: p.x - moving.x, dy: p.y - moving.y });
              }}
              onPointerUp={() => {
                if (!moving) return;
                setMove(null);
                if (Math.hypot(moving.dx, moving.dy) > 0.5) onUpdate(translateAnnotation(a, moving.dx, moving.dy));
              }}
              onPointerCancel={() => setMove(null)}
            >
              <Shape a={a} />
              <Hit a={a} width={10 * px} />
            </g>
          );
        })}
        {draft && <Shape a={draft} />}

        {selectedBox && !move && (
          <g>
            <rect
              x={selectedBox.x - 3 * px} y={selectedBox.y - 3 * px}
              width={selectedBox.w + 6 * px} height={selectedBox.h + 6 * px}
              fill="none" stroke="#2563eb" strokeWidth={px} strokeDasharray={`${4 * px} ${3 * px}`} pointerEvents="none"
            />
            <g
              transform={`translate(${selectedBox.x + selectedBox.w + 3 * px} ${selectedBox.y - 3 * px}) scale(${px})`}
              style={{ pointerEvents: 'auto', cursor: 'pointer' }}
              onPointerDown={(e) => { e.stopPropagation(); onRemove(selected.id); }}
            >
              <title>この書き込みを削除（Delete キー）</title>
              <circle r={9} fill="#ef4444" />
              <path d="M-3.5 -3.5 L3.5 3.5 M3.5 -3.5 L-3.5 3.5" stroke="#fff" strokeWidth={1.8} strokeLinecap="round" />
            </g>
          </g>
        )}
      </svg>

      {textAt && (
        <textarea
          autoFocus
          rows={1}
          placeholder="テキスト（Enterで確定）"
          className="absolute z-10 resize-none overflow-hidden whitespace-pre border-0 bg-white/80 p-0 outline-dashed outline-1 outline-blue-500"
          style={{
            left: textAt.x * scale,
            // 確定後の表示（ベースライン基準）と行の位置が合うように少し上げる
            top: (textAt.y - ((TEXT_LINE - 1) / 2 + 0.92 - TEXT_ASCENT) * style.fontSize) * scale,
            fontSize: style.fontSize * scale,
            lineHeight: TEXT_LINE,
            fontFamily: TEXT_FONT,
            color: style.color,
            minWidth: 160,
            fieldSizing: 'content',
          } as React.CSSProperties}
          onPointerDown={(e) => e.stopPropagation()}
          onBlur={(e) => commitText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            // 日本語変換の確定 Enter では閉じない（Safari は確定の Enter が isComposing=false・keyCode 229 で届く）
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); }
            if (e.key === 'Escape') { e.currentTarget.value = ''; e.currentTarget.blur(); }
          }}
        />
      )}
    </>
  );
}
