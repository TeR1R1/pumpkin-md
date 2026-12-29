import { motion, type Transition } from 'motion/react';
import { FileText, Loader2 } from 'lucide-react';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import type { FullTextSearchMatch } from '../../types/editor';
import type { MergedSearchResult } from './types';
import { getPaletteOptionId } from './keyboardController';

function renderHighlightedSnippet(match: FullTextSearchMatch, darkMode: boolean) {
  const { snippet, matchStartInSnippet, matchLengthInSnippet } = match;
  const safeStart = Math.max(0, Math.min(snippet.length, matchStartInSnippet));
  const safeEnd = Math.max(
    safeStart,
    Math.min(snippet.length, safeStart + Math.max(1, matchLengthInSnippet))
  );
  const before = snippet.slice(0, safeStart);
  const hit = snippet.slice(safeStart, safeEnd);
  const after = snippet.slice(safeEnd);

  return (
    <div className="truncate font-editorial-mono text-[12px] leading-relaxed">
      <span className={darkMode ? 'text-[#A0A4A8]' : 'text-[#5F6368]'}>{before}</span>
      <mark
        className={`rounded px-0.5 font-semibold ${
          darkMode
            ? 'bg-[#FDD663]/25 text-[#FDD663]'
            : 'bg-[#FEF08A] text-[#1F1F1F]'
        }`}
      >
        {hit}
      </mark>
      <span className={darkMode ? 'text-[#A0A4A8]' : 'text-[#5F6368]'}>{after}</span>
    </div>
  );
}

export interface SearchResultListProps {
  query: string;
  mergedSearchResult: MergedSearchResult;
  searchGroupStartIndices: readonly number[];
  searchLoading: boolean;
  selectedIndex: number;
  onHoverIndex: (idx: number) => void;
  onSelectIndex: (idx: number) => void;
  darkMode: boolean;
  uiSpring: Transition;
}

export function SearchResultList({
  query,
  mergedSearchResult,
  searchGroupStartIndices,
  searchLoading,
  selectedIndex,
  onHoverIndex,
  onSelectIndex,
  darkMode,
  uiSpring,
}: SearchResultListProps) {
  const { reducedMotion } = useMotionConfig();
  if (!query.trim()) {
    return (
      <div
        className={`py-12 text-center text-xs space-y-1.5 ${
          darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
        }`}
      >
        <p>输入任意关键词即可检索整个工作区的文档内容</p>
        <p className="opacity-75">
          支持实时融合已打开标签页的未保存修改 · 回车直达命中行
        </p>
      </div>
    );
  }

  if (mergedSearchResult.error) {
    return null;
  }

  if (mergedSearchResult.groups.length > 0) {
    return (
      <div className="space-y-3 pt-1">
        {mergedSearchResult.groups.map((group, gIdx) => {
          const baseIdx = searchGroupStartIndices[gIdx];
          return (
            <div key={group.path} className="space-y-0.5">
              <div className="px-2.5 py-1 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText
                    className={`w-3.5 h-3.5 shrink-0 ${
                      darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                    }`}
                  />
                  <span
                    className={`text-xs font-semibold truncate ${
                      darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                    }`}
                  >
                    {group.name}
                  </span>
                  <span
                    className={`text-[11px] truncate font-editorial-mono ${
                      darkMode ? 'text-[#7A7E82]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {group.path}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {group.isDirtyOverlay && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[11px] font-medium ${
                        darkMode
                          ? 'bg-[#FDD663]/15 text-[#FDD663]'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      未保存实时匹配
                    </span>
                  )}
                  <span
                    className={`text-[11px] font-editorial-mono tabular-nums ${
                      darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {group.matches.length} 处
                  </span>
                </div>
              </div>

              {group.matches.map((match, mIdx) => {
                const flatIdx = baseIdx + mIdx;
                const isSelected = flatIdx === selectedIndex;
                return (
                  <button
                    key={`${group.path}:${match.offset}:${mIdx}`}
                    id={getPaletteOptionId('search', flatIdx)}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={-1}
                    data-palette-idx={flatIdx}
                    onMouseEnter={() => onHoverIndex(flatIdx)}
                    onClick={() => onSelectIndex(flatIdx)}
                    className="relative w-full text-left px-3 py-2 rounded-xl flex items-center gap-2.5 cursor-pointer select-none"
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
                    <span
                      className={`relative z-10 px-1.5 py-0.5 rounded-lg text-[11px] font-editorial-mono tabular-nums shrink-0 ${
                        darkMode
                          ? 'bg-white/[0.06] text-[#A8C7FA]'
                          : 'bg-black/[0.05] text-[#0B57D0]'
                      }`}
                    >
                      L{match.line}
                    </span>
                    <div className="relative z-10 min-w-0 flex-1 overflow-hidden">
                      {renderHighlightedSnippet(match, darkMode)}
                    </div>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    );
  }

  if (searchLoading) {
    return (
      <div
        className={`py-12 text-center text-xs flex items-center justify-center gap-2 ${
          darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
        }`}
      >
        <Loader2 className={`w-3.5 h-3.5 ${reducedMotion ? '' : 'animate-spin'}`} />
        <span>正在检索工作区文档…</span>
      </div>
    );
  }

  return (
    <div
      className={`py-12 text-center text-xs ${
        darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
      }`}
    >
      全库未找到包含「{query.trim()}」的内容
    </div>
  );
}
