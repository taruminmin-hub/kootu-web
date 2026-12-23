import { useRef } from 'react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useStore } from '../../store';
import type { FileEntry, PageRef } from '../../types';
import Thumb from '../Thumb';

/** 切り分け後のファイルごとの色 */
const SEGMENT_COLORS = ['#2563eb', '#d97706', '#059669', '#db2777', '#7c3aed', '#0891b2'];

/** 切れ目のトグル。ページとページの間に置く */
export function CutToggle({ cut, onToggle, vertical }: { cut: boolean; onToggle: () => void; vertical: boolean }) {
  return (
    <button
      onClick={onToggle}
      title={cut ? '切れ目を取り消す' : 'ここで切り分ける'}
      aria-label={cut ? '切れ目を取り消す' : 'ここで切り分ける'}
      aria-pressed={cut}
      className={`group/cut relative flex shrink-0 items-center justify-center ${vertical ? 'w-6 self-stretch' : 'h-5 w-full'}`}
    >
      <span className={`absolute ${vertical ? 'inset-y-1 left-1/2 border-l-2' : 'inset-x-1 top-1/2 border-t-2'} border-dashed ${
        cut ? 'border-red-500' : 'border-transparent group-hover/cut:border-gray-400'
      }`} />
      <span className={`relative rounded-full px-0.5 text-xs leading-none ${
        cut ? 'bg-red-500 text-white' : 'bg-gray-200 text-gray-500 opacity-0 group-hover/cut:opacity-100'
      }`}>
        ✂
      </span>
    </button>
  );
}

function Cell({ entry, page, index, width, selected, segment, isLast, cut, onClick, onOpen, onToggleCut }: {
  entry: FileEntry;
  page: PageRef;
  index: number;
  width: number;
  selected: boolean;
  /** 切れ目があるときの、切り分け後の何番目か */
  segment: number | null;
  isLast: boolean;
  cut: boolean;
  onClick: (e: React.MouseEvent) => void;
  onOpen: () => void;
  onToggleCut: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id });
  const color = segment === null ? undefined : SEGMENT_COLORS[segment % SEGMENT_COLORS.length];
  const hasNotes = entry.annotations.some((a) => a.pageId === page.id);
  return (
    <div
      ref={setNodeRef}
      className="flex"
      style={{ transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 10 : undefined }}
    >
      <div
        {...attributes}
        {...listeners}
        onClick={onClick}
        onDoubleClick={onOpen}
        className={`cursor-pointer select-none rounded border-2 bg-white ${
          selected ? 'border-blue-600 shadow-[0_0_0_2px_#93c5fd]' : 'border-transparent hover:border-blue-300'
        } ${isDragging ? 'opacity-70 shadow-xl' : 'shadow'}`}
        style={{ width }}
        title="クリックで選択、ダブルクリックで大きく表示、ドラッグで並び替え"
      >
        <div style={{ borderTop: `4px solid ${color ?? 'transparent'}` }}>
          <Thumb file={entry.file} page={page} />
        </div>
        <div className="flex items-center justify-between px-1.5 py-0.5 text-[11px] text-gray-600">
          <span>{index + 1}</span>
          {hasNotes && <span className="text-orange-500" title="書き込みあり">✎</span>}
          {segment !== null && (
            <span className="rounded px-1 font-bold text-white" style={{ background: color }}>{segment + 1}</span>
          )}
        </div>
      </div>
      {isLast ? <div className="w-6" /> : <CutToggle cut={cut} onToggle={onToggleCut} vertical />}
    </div>
  );
}

interface Props {
  entry: FileEntry;
  thumbWidth: number;
  selected: Set<string>;
  onSelect: (ids: Set<string>) => void;
  cuts: Set<string>;
  onToggleCut: (pageId: string) => void;
  /** ダブルクリックで1ページ表示へ */
  onOpen: (index: number) => void;
}

/** 全ページの一覧。並び替え・複数選択・切れ目の指定を行う */
export default function PageGrid({ entry, thumbWidth, selected, onSelect, cuts, onToggleCut, onOpen }: Props) {
  const { pages } = entry;
  const anchor = useRef(0);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    useStore.getState().movePage(
      entry.id,
      pages.findIndex((p) => p.id === active.id),
      pages.findIndex((p) => p.id === over.id),
    );
  };

  const click = (index: number, e: React.MouseEvent) => {
    const id = pages[index].id;
    if (e.shiftKey) {
      const [from, to] = [anchor.current, index].sort((a, b) => a - b);
      onSelect(new Set(pages.slice(from, to + 1).map((p) => p.id)));
      return;
    }
    anchor.current = index;
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selected);
      if (!next.delete(id)) next.add(id);
      onSelect(next);
    } else {
      onSelect(selected.size === 1 && selected.has(id) ? new Set() : new Set([id]));
    }
  };

  // 最後のページの後ろの切れ目は意味を持たない（並び替えや削除で最後に来た場合）
  const hasCuts = pages.slice(0, -1).some((p) => cuts.has(p.id));
  let segment = 0;
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={pages.map((p) => p.id)} strategy={rectSortingStrategy}>
        <div className="flex flex-wrap content-start gap-y-4 p-4">
          {pages.map((page, i) => {
            const cell = (
              <Cell
                key={page.id}
                entry={entry}
                page={page}
                index={i}
                width={thumbWidth}
                selected={selected.has(page.id)}
                segment={hasCuts ? segment : null}
                isLast={i === pages.length - 1}
                cut={cuts.has(page.id)}
                onClick={(e) => click(i, e)}
                onOpen={() => onOpen(i)}
                onToggleCut={() => onToggleCut(page.id)}
              />
            );
            if (cuts.has(page.id)) segment++;
            return cell;
          })}
        </div>
      </SortableContext>
    </DndContext>
  );
}
