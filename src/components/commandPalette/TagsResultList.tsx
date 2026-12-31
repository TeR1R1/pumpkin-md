import { motion, type Transition } from 'motion/react';
import { ChevronDown, ChevronRight, FileText, Hash, Loader2 } from 'lucide-react';
import type { PaletteTagRow } from './usePaletteWorkspaceTags';
import { getPaletteOptionId } from './keyboardController';

export interface TagsResultListProps {
  query: string;
  tagsLoading: boolean;
  rows: readonly PaletteTagRow[];
  selectedIndex: number;
  onHoverIndex: (idx: number) => void;
  onSelectIndex: (idx: number) => void;
  darkMode: boolean;
  uiSpring: Transition;
  reducedMotion: boolean;
}

export function TagsResultList({
  query,
  tagsLoading,
  rows,
  selectedIndex,
  onHoverIndex,
  onSelectIndex,
  darkMode,
  uiSpring,
  reducedMotion,
}: TagsResultListProps) {
  if (rows.length > 0) {
    return (
      <div className="space-y-0.5 pt-1" data-testid="command-palette-tags-list">
        {rows.map((row, idx) => {
          const isSelected = idx === selectedIndex;
          const optionId = getPaletteOptionId('tags', idx);

          if (row.kind === 'tag') {
            const indentPx = Math.min(row.depth, 4) * 16;
            return (
              <button
                key={row.key}
                id={optionId}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isSelected}
                aria-expanded={row.expanded}
                data-palette-idx={idx}
                data-palette-tag={row.tag}
                onMouseEnter={() => onHoverIndex(idx)}
                onClick={() => onSelectIndex(idx)}
                style={{ paddingLeft: `${12 + indentPx}px` }}
                className={`relative w-full text-left pr-3 py-2 rounded-xl flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                  isSelected
                    ? darkMode
                      ? 'text-[#E3E3E3]'
                      : 'text-[#0B57D0]'
                    : darkMode
                    ? 'text-[#C4C7C5] hover:bg-white/[0.04]'
                    : 'text-[#444746] hover:bg-black/[0.04]'
                }`}
              >
                {isSelected &&
                  (reducedMotion ? (
                    <div
                      data-palette-active-pill="static"
                      className={`absolute inset-0 rounded-xl pointer-events-none ${
                        darkMode ? 'bg-[#A8C7FA]/16' : 'bg-[#D3E3FD]/80'
                      }`}
                    />
                  ) : (
                    <motion.div
                      data-palette-active-pill="animated"
                      layoutId="commandPaletteActiveRow"
                      transition={uiSpring}
                      className={`absolute inset-0 rounded-xl pointer-events-none ${
                        darkMode ? 'bg-[#A8C7FA]/16' : 'bg-[#D3E3FD]/80'
                      }`}
                    />
                  ))}

                <div className="relative z-10 flex items-center gap-2 min-w-0">
                  {row.expanded ? (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75" />
                  )}
                  <Hash
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isSelected
                        ? darkMode
                          ? 'text-[#A8C7FA]'
                          : 'text-[#0B57D0]'
                        : 'opacity-70'
                    }`}
                  />
                  <span className="text-xs font-medium truncate">
                    {row.depth > 0 && !query.trim() ? row.segment : row.tag.replace(/^#/, '')}
                  </span>
                  {row.depth > 0 && !query.trim() && (
                    <span className="text-[11px] font-editorial-mono text-[var(--text-muted)] truncate hidden sm:inline">
                      {row.tag}
                    </span>
                  )}
                </div>

                <div className="relative z-10 flex items-center gap-1.5 shrink-0">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[11px] font-editorial-mono tabular-nums ${
                      isSelected
                        ? darkMode
                          ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                          : 'bg-[#0B57D0]/12 text-[#0B57D0]'
                        : darkMode
                        ? 'bg-white/[0.06] text-[#C4C7C5]'
                        : 'bg-black/[0.05] text-[#444746]'
                    }`}
                  >
                    {row.totalCount} 处
                  </span>
                  <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                    {row.docCount} 篇
                  </span>
                </div>
              </button>
            );
          }

          const occIndentPx = Math.min(row.depth, 5) * 16;
          const occ = row.occurrence;
          return (
            <button
              key={row.key}
              id={optionId}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={isSelected}
              data-palette-idx={idx}
              data-palette-tag-occ-path={occ.path}
              onMouseEnter={() => onHoverIndex(idx)}
              onClick={() => onSelectIndex(idx)}
              style={{ paddingLeft: `${18 + occIndentPx}px` }}
              className={`relative w-full text-left pr-3 py-1.5 rounded-xl flex items-start justify-between gap-2.5 transition-colors cursor-pointer ${
                isSelected
                  ? darkMode
                    ? 'text-[#E3E3E3]'
                    : 'text-[#0B57D0]'
                  : darkMode
                  ? 'text-[#C4C7C5] hover:bg-white/[0.04]'
                  : 'text-[#444746] hover:bg-black/[0.04]'
              }`}
            >
              {isSelected &&
                (reducedMotion ? (
                  <div
                    data-palette-active-pill="static"
                    className={`absolute inset-0 rounded-xl pointer-events-none ${
                      darkMode ? 'bg-[#A8C7FA]/16' : 'bg-[#D3E3FD]/80'
                    }`}
                  />
                ) : (
                  <motion.div
                    data-palette-active-pill="animated"
                    layoutId="commandPaletteActiveRow"
                    transition={uiSpring}
                    className={`absolute inset-0 rounded-xl pointer-events-none ${
                      darkMode ? 'bg-[#A8C7FA]/16' : 'bg-[#D3E3FD]/80'
                    }`}
                  />
                ))}

              <div className="relative z-10 min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <FileText className="w-3 h-3 shrink-0 opacity-75" />
                  <span className="font-medium truncate">{occ.docName}</span>
                  {occ.tag.toLowerCase() !== row.parentTag.toLowerCase() && (
                    <span className="font-editorial-mono truncate opacity-80">{occ.tag}</span>
                  )}
                </div>
                <p className="text-xs line-clamp-1 break-words opacity-90">{occ.snippet}</p>
              </div>

              <span
                className={`relative z-10 shrink-0 px-1.5 py-0.5 rounded text-[11px] font-editorial-mono tabular-nums ${
                  occ.source === 'frontmatter'
                    ? darkMode
                      ? 'bg-[#FDD663]/14 text-[#FDD663]'
                      : 'bg-amber-100 text-amber-800'
                    : darkMode
                    ? 'bg-white/[0.06] text-[#A8C7FA]'
                    : 'bg-black/[0.05] text-[#0B57D0]'
                }`}
              >
                {occ.source === 'frontmatter' ? 'Frontmatter' : `L${occ.line}`}
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  if (tagsLoading) {
    return (
      <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
        <Loader2 className={`w-4 h-4 ${reducedMotion ? '' : 'animate-spin'}`} />
        <span>正在索引工作区标签…</span>
      </div>
    );
  }

  return (
    <div className="py-12 text-center text-xs text-[var(--text-muted)]">
      {query.trim()
        ? `未找到匹配「${query.trim()}」的标签`
        : '工作区暂无标签，可在正文或 Frontmatter 中使用 #项目/子主题 归类笔记'}
    </div>
  );
}
