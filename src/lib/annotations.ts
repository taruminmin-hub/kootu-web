import type { Annotation, Rotation } from '../types';
import { measureText } from './stamp';

export interface Box { x: number; y: number; w: number; h: number }

const mapPoints = (pts: number[], f: (x: number, y: number) => [number, number]) => {
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += 2) out.push(...f(pts[i], pts[i + 1]));
  return out;
};

export function translateAnnotation(a: Annotation, dx: number, dy: number): Annotation {
  return {
    ...a,
    x: a.x + dx,
    y: a.y + dy,
    points: a.points && mapPoints(a.points, (x, y) => [x + dx, y + dy]),
  };
}

/** ページを時計回りに90°回したとき、書き込みも一緒に回す。pageH は回転前のページ高さ */
export function rotateAnnotation(a: Annotation, pageH: number): Annotation {
  const turn = (x: number, y: number): [number, number] => [pageH - y, x];
  if (a.points) return { ...a, points: mapPoints(a.points, turn) };
  if (a.type === 'text') {
    const [x, y] = turn(a.x, a.y);
    return { ...a, x, y, angle: (((a.angle ?? 0) + 90) % 360) as Rotation };
  }
  return { ...a, x: pageH - a.y - a.h, y: a.x, w: a.h, h: a.w };
}

/** 選択枠用の外接矩形 */
export function annotationBox(a: Annotation): Box {
  if (a.points) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < a.points.length; i += 2) {
      x0 = Math.min(x0, a.points[i]); x1 = Math.max(x1, a.points[i]);
      y0 = Math.min(y0, a.points[i + 1]); y1 = Math.max(y1, a.points[i + 1]);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  if (a.type === 'text') {
    const { w, h } = measureText(a.text ?? '', a.fontSize ?? 12);
    switch (a.angle ?? 0) {
      case 90:  return { x: a.x - h, y: a.y, w: h, h: w };
      case 180: return { x: a.x - w, y: a.y - h, w, h };
      case 270: return { x: a.x, y: a.y - w, w: h, h: w };
      default:  return { x: a.x, y: a.y, w, h };
    }
  }
  return { x: a.x, y: a.y, w: a.w, h: a.h };
}

/** 矢印の先端の三角形 [先端, 左, 右]（表示座標） */
export function arrowHead(pts: number[], lineWidth: number): { tri: number[]; lineEnd: [number, number] } {
  const [x1, y1, x2, y2] = pts;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const len = Math.max(lineWidth * 4, 8);
  const wing = (d: number) => [x2 + len * Math.cos(angle + d), y2 + len * Math.sin(angle + d)];
  return {
    tri: [x2, y2, ...wing(Math.PI * 0.85), ...wing(-Math.PI * 0.85)],
    // 太い線が先端からはみ出さないよう、線は三角形の中で止める
    lineEnd: [x2 - len * 0.6 * Math.cos(angle), y2 - len * 0.6 * Math.sin(angle)],
  };
}
