import { motion, type Transition } from 'motion/react';
import { FileText, Star } from 'lucide-react';
import type { FilteredPaletteFile } from './types';
import { getPaletteOptionId } from './keyboardController';

export interface FilesResultListProps {
  files: readonly FilteredPaletteFile[];
  query: string;
  selectedIndex: number;
  onHoverIndex: (idx: number) => void;
  onSelectIndex: (idx: number) => void;
  darkMode: boolean;
  uiSpring: Transition;
}

export function FilesResultList({
  files,
  query,
  selectedIndex,
  onHoverIndex,
  onSelectIndex,
  darkMode,
  uiSpring,
}: FilesResultListProps) {
  if (files.length === 0) {
    return (
      <div
        className={`py-12 text-center text-xs ${
          darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
        }`}
      >
        {query.trim()
          ? `未找到匹配「${query.trim()}」的工作区文档`
          : '当前工作区暂无可打开文档'}
      </div>
    );
  }

  return (
    <>
      {files.map((file, idx) => {
        const isSelected = idx === selectedIndex;
        return (
          <button
            key={file.path}
            id={getPaletteOptionId('files', idx)}
            type="button"
            role="option"
            aria-selected={isSelected}
            tabIndex={-1}
            data-palette-idx={idx}
            onMouseEnter={() => onHoverIndex(idx)}
            onClick={() => onSelectIndex(idx)}
            className="relative w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 cursor-pointer select-none transition-colors"
          >
            {isSelected && (
              <motion.div
                layoutId="commandPaletteActiveRow"
                transition={uiSpring}
                className={`absolute inset-0 rounded-xl ${
                  darkMode ? 'bg-white/[0.08]' : 'bg-[#D3E3FD]/55'
                }`}
              />
            )}
            <div className="relative z-10 flex items-center gap-3 min-w-0">
              <FileText
                className={`w-4 h-4 shrink-0 ${
                  file.isCurrent
                    ? darkMode
                      ? 'text-[#A8C7FA]'
                      : 'text-[#0B57D0]'
                    : darkMode
                    ? 'text-[var(--text-muted)]'
                    : 'text-[var(--text-muted)]'
                }`}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`text-sm font-medium truncate ${
                      darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                    }`}
                  >
                    {file.name}
                  </span>
                  {file.isDirty && (
                    <span
                      title="有未保存修改"
                      className="w-1.5 h-1.5 rounded-full bg-[var(--accent-warning)] shrink-0"
                    />
                  )}
                </div>
                <div
                  className={`text-[11px] truncate font-editorial-mono ${
                    darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {file.dirPath}
                </div>
              </div>
            </div>

            <div className="relative z-10 flex items-center gap-1.5 shrink-0">
              {file.isStarred && (
                <Star
                  data-testid="palette-file-star-icon"
                  aria-label="已收藏"
                  className={`w-3.5 h-3.5 shrink-0 fill-current ${
                    darkMode ? 'text-[#FDD663]' : 'text-[#B45309]'
                  }`}
                />
              )}
              {file.isCurrent ? (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                    darkMode
                      ? 'bg-[#A8C7FA]/18 text-[#A8C7FA]'
                      : 'bg-[#0B57D0]/12 text-[#0B57D0]'
                  }`}
                >
                  当前
                </span>
              ) : file.isOpen ? (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                    darkMode
                      ? 'bg-white/[0.07] text-[#C4C7C5]'
                      : 'bg-black/[0.06] text-[#444746]'
                  }`}
                >
                  已打开
                </span>
              ) : null}
            </div>
          </button>
        );
      })}
    </>
  );
}
