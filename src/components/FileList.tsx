import { useMemo } from 'react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useStore } from '../store';
import { numberEntries } from '../lib/stamp';
import type { Numbering } from '../lib/stamp';
import type { FileEntry } from '../types';
import NameInput from './NameInput';
import Thumb from './Thumb';

function FileRow({ entry, number, selected, isFirst, onSelect, onOpen }: {
  entry: FileEntry;
  number: Numbering;
  selected: boolean;
  isFirst: boolean;
  onSelect: () => void;
  onOpen: () => void;
}) {
  const { setBranch, removeEntry, updateEntry } = useStore.getState();
  const mergeDefault = useStore((s) => s.settings.mergeBranches);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: entry.id });
  const isMainWithBranches = number.branch === 1;
  const merge = entry.mergeBranches ?? mergeDefault;

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 10 : undefined }}
      onClick={onOpen}
      className={`group relative flex cursor-pointer items-center gap-2 border-b border-gray-200 py-1.5 pr-1 ${
        entry.isBranch ? 'pl-6' : 'pl-1'
      } ${selected ? 'bg-blue-50 shadow-[inset_3px_0_0_#2563eb]' : 'bg-white hover:bg-gray-50'} ${
        isDragging ? 'opacity-70 shadow-lg' : ''
      }`}
    >
      <button
        {...attributes}
        {...listeners}
        className="shrink-0 cursor-grab touch-none px-0.5 text-gray-300 hover:text-gray-600 active:cursor-grabbing"
        title="ドラッグで並び替え"
        aria-label="並び替え"
      >
        ⠿
      </button>
      <Thumb file={entry.file} page={entry.pages[0]} width={34} className="shrink-0 border border-gray-200" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
            {number.label}
          </span>
          <span className="shrink-0 text-[10px] text-gray-400">{entry.pages.length}p</span>
          {isMainWithBranches && (
            <button
              onClick={(e) => { e.stopPropagation(); updateEntry(entry.id, { mergeBranches: !merge }); }}
              className={`shrink-0 rounded px-1 text-[10px] leading-4 ${
                merge ? 'bg-purple-100 text-purple-700' : 'bg-gray-100 text-gray-400 hover:text-gray-600'
              }`}
              title={merge ? '枝番を1つのPDFに結合して出力します（クリックで解除）' : '枝番を1つのPDFに結合して出力する'}
            >
              {merge ? '結合する' : '結合'}
            </button>
          )}
        </div>
        {/* 名前の編集では（スマホで）プレビューへ切り替えない */}
        <div onClick={(e) => { e.stopPropagation(); onSelect(); }}>
          <NameInput entry={entry} className="mt-0.5 w-full text-xs text-gray-700" />
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-0.5 opacity-0 focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
        {entry.isBranch ? (
          <button onClick={(e) => { e.stopPropagation(); setBranch(entry.id, false); }}
            className="btn h-5 px-1 text-[10px]" title="独立した番号に戻す">
            主番号に
          </button>
        ) : !isFirst && (
          <button onClick={(e) => { e.stopPropagation(); setBranch(entry.id, true); }}
            className="btn h-5 px-1 text-[10px]" title="1つ上の証拠の枝番にする">
            ↳ 枝番に
          </button>
        )}
        <button onClick={(e) => { e.stopPropagation(); removeEntry(entry.id); }}
          className="btn h-5 px-1 text-[10px] hover:border-red-300 hover:text-red-600" title="一覧から外す（元に戻せます）">
          削除
        </button>
      </div>
    </div>
  );
}

export default function FileList({ onOpen }: { onOpen: () => void }) {
  const entries = useStore((s) => s.entries);
  const settings = useStore((s) => s.settings);
  const selectedId = useStore((s) => s.selectedId);
  const { select, moveEntry } = useStore.getState();
  const numbers = useMemo(() => numberEntries(entries, settings), [entries, settings]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) moveEntry(String(active.id), String(over.id));
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={entries.map((e) => e.id)} strategy={verticalListSortingStrategy}>
        {entries.map((entry, i) => (
          <FileRow
            key={entry.id}
            entry={entry}
            number={numbers.get(entry.id)!}
            selected={entry.id === selectedId}
            isFirst={i === 0}
            onSelect={() => select(entry.id)}
            onOpen={() => { select(entry.id); onOpen(); }}
          />
        ))}
      </SortableContext>
    </DndContext>
  );
}
