import React from 'react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { CalendarDays, Check, CheckCircle2, FileText, Loader2, Star } from 'lucide-react';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import type {
  TodoFilterStatus,
  WorkspaceTodoAggregationResult,
  WorkspaceTodoItem,
} from '../../utils/todoHelpers';
import { NESTED_TAG_SPLIT_RE } from '../../utils/tagHelpers';
import { getPaletteOptionId } from './keyboardController';

export interface TodosResultListProps {
  query: string;
  todoFilter: TodoFilterStatus;
  todoLoading: boolean;
  aggregation: WorkspaceTodoAggregationResult;
  recentToggleOverrides: Record<string, { checked: boolean; exiting: boolean }>;
  inFlightIds: Record<string, boolean>;
  selectedIndex: number;
  onHoverIndex: (idx: number) => void;
  onSelectIndex: (idx: number) => void;
  onToggleTodo: (item: WorkspaceTodoItem) => void;
  onSelectTag: (tag: string) => void;
  darkMode: boolean;
  uiSpring: Transition;
  reducedMotion: boolean;
}

function renderTaskTextWithTags(
  text: string,
  tags: readonly string[],
  darkMode: boolean,
  onSelectTag: (tag: string) => void
) {
  if (!text) {
    return (
      <span className="italic text-[var(--text-muted)]">
        （空白待办）
      </span>
    );
  }
  if (tags.length === 0) {
    return <span>{text}</span>;
  }

  const tagSet = new Set(tags.map((t) => t.toLowerCase()));
  const parts = text.split(NESTED_TAG_SPLIT_RE);

  return parts.map((part, idx) => {
    if (part.startsWith('#') && tagSet.has(part.toLowerCase())) {
      return (
        <button
          key={`${part}-${idx}`}
          type="button"
          data-todo-inline-tag={part}
          title={`按 ${part} 筛选`}
          onClick={(e) => {
            e.stopPropagation();
            onSelectTag(part);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.stopPropagation();
            }
          }}
          className={`inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
            darkMode
              ? 'bg-[#A8C7FA]/14 text-[#A8C7FA] hover:bg-[#A8C7FA]/24'
              : 'bg-[#D3E3FD]/70 text-[#0B57D0] hover:bg-[#D3E3FD]'
          }`}
        >
          {part}
        </button>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function TodosResultList({
  query,
  todoFilter,
  todoLoading,
  aggregation,
  recentToggleOverrides,
  inFlightIds,
  selectedIndex,
  onHoverIndex,
  onSelectIndex,
  onToggleTodo,
  onSelectTag,
  darkMode,
  uiSpring,
  reducedMotion,
}: TodosResultListProps) {
  const { pressDetent } = useMotionConfig();
  const { groups, groupStartIndices, counts } = aggregation;
  const collapseTransition = reducedMotion ? INSTANT_TRANSITION : uiSpring;

  if (groups.length > 0) {
    return (
      <div className="space-y-3 pt-1" data-testid="command-palette-todo-list">
        <AnimatePresence initial={false}>
          {groups.map((group, gIdx) => {
            const baseIdx = groupStartIndices[gIdx] ?? 0;
            return (
              <motion.div
                key={group.path}
                layout={reducedMotion ? false : 'position'}
                initial={false}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={collapseTransition}
                className="overflow-hidden"
              >
                <div className="space-y-0.5">
                  {/* Document group header */}
                  <div className="px-2.5 py-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {group.isTodayDailyNote ? (
                        <CalendarDays
                          className={`w-3.5 h-3.5 shrink-0 ${
                            darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                          }`}
                        />
                      ) : group.isStarred ? (
                        <Star
                          className={`w-3.5 h-3.5 shrink-0 ${
                            darkMode
                              ? 'text-[#FDD663] fill-[#FDD663]'
                              : 'text-[#B45309] fill-[#B45309]'
                          }`}
                        />
                      ) : (
                        <FileText
                          className={`w-3.5 h-3.5 shrink-0 ${
                            darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span
                        className={`text-xs font-semibold truncate ${
                          darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                        }`}
                      >
                        {group.name}
                      </span>
                      {group.isTodayDailyNote && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                            darkMode
                              ? 'bg-[#A8C7FA]/16 text-[#A8C7FA]'
                              : 'bg-[#D3E3FD]/80 text-[#0B57D0]'
                          }`}
                        >
                          今日笔记
                        </span>
                      )}
                      {!group.isTodayDailyNote && group.isStarred && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                            darkMode
                              ? 'bg-[#FDD663]/14 text-[#FDD663]'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          收藏
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {group.isDirty && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[11px] font-medium ${
                            darkMode
                              ? 'bg-[#FDD663]/15 text-[#FDD663]'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          未保存
                        </span>
                      )}
                      <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)]">
                        {group.items.length} 项
                      </span>
                    </div>
                  </div>

                  {/* Tasks within this document */}
                  <AnimatePresence initial={false}>
                    {group.items.map((item, itemIdx) => {
                      const flatIdx = baseIdx + itemIdx;
                      const isSelected = flatIdx === selectedIndex;
                      const override = recentToggleOverrides[item.id];
                      const effectiveChecked = override ? override.checked : item.checked;
                      const isExiting = Boolean(override?.exiting);
                      const isBusy = Boolean(inFlightIds[item.id]);

                      return (
                        <motion.div
                          key={item.id}
                          layout={reducedMotion ? false : 'position'}
                          initial={false}
                          animate={{ opacity: isExiting ? 0.72 : 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={collapseTransition}
                          className="overflow-hidden"
                        >
                          <div
                            id={getPaletteOptionId('todos', flatIdx)}
                            role="option"
                            aria-selected={isSelected}
                            tabIndex={-1}
                            data-palette-idx={flatIdx}
                            data-testid="command-palette-todo-row"
                            onMouseEnter={() => onHoverIndex(flatIdx)}
                            onClick={() => onSelectIndex(flatIdx)}
                            className="relative w-full text-left px-2.5 py-2 rounded-xl flex items-center gap-2.5 cursor-pointer select-none"
                          >
                            {isSelected && (
                              <motion.div
                                layoutId="commandPaletteActiveRow"
                                transition={collapseTransition}
                                className={`absolute inset-0 rounded-xl ${
                                  darkMode ? 'bg-white/[0.08]' : 'bg-[#D3E3FD]/55'
                                }`}
                              />
                            )}

                            {/* Indentation wrapper preserving Markdown task nesting */}
                            <div
                              className="relative z-10 flex items-center gap-2.5 min-w-0 flex-1"
                              style={
                                item.indentLevel > 0
                                  ? { paddingLeft: `${item.indentLevel * 14}px` }
                                  : undefined
                              }
                            >
                              {/* Interactive Checkbox */}
                              <motion.button
                                type="button"
                                role="checkbox"
                                tabIndex={-1}
                                aria-checked={effectiveChecked}
                                aria-label={
                                  effectiveChecked
                                    ? `取消勾选待办：${item.text || '空白待办'}`
                                    : `勾选完成待办：${item.text || '空白待办'}`
                                }
                                data-testid="command-palette-todo-checkbox"
                                disabled={isBusy}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleTodo(item);
                                }}
                                whileTap={reducedMotion ? undefined : { scale: pressDetent.scale }}
                                animate={
                                  reducedMotion
                                    ? { scale: 1 }
                                    : effectiveChecked
                                    ? { scale: [0.85, 1.1, 1] }
                                    : { scale: 1 }
                                }
                                transition={reducedMotion ? INSTANT_TRANSITION : pressDetent.transition}
                                className={`w-[18px] h-[18px] shrink-0 rounded-[6px] border flex items-center justify-center transition-colors cursor-pointer ${
                                  effectiveChecked
                                    ? darkMode
                                      ? 'bg-[#A8C7FA] border-[#A8C7FA] text-[#062E6F]'
                                      : 'bg-[#0B57D0] border-[#0B57D0] text-white'
                                    : darkMode
                                    ? 'border-white/25 hover:border-[#A8C7FA]/80 bg-transparent'
                                    : 'border-black/25 hover:border-[#0B57D0]/75 bg-transparent'
                                } ${isBusy ? 'opacity-60' : ''}`}
                              >
                                <motion.span
                                  initial={false}
                                  animate={{
                                    scale: effectiveChecked ? 1 : 0.4,
                                    opacity: effectiveChecked ? 1 : 0,
                                  }}
                                  transition={reducedMotion ? { duration: 0 } : uiSpring}
                                  className="inline-flex items-center justify-center"
                                >
                                  <Check className="w-3 h-3 stroke-[2.75]" />
                                </motion.span>
                              </motion.button>

                              {/* Task Content + Inline Tags */}
                              <div
                                className={`min-w-0 flex-1 text-[13px] leading-snug truncate transition-[color,opacity] duration-200 ${
                                  effectiveChecked
                                    ? 'line-through text-[var(--text-muted)]'
                                    : darkMode
                                    ? 'text-[#E3E3E3]'
                                    : 'text-[#1F1F1F]'
                                }`}
                              >
                                {renderTaskTextWithTags(item.text, item.tags, darkMode, onSelectTag)}
                              </div>
                            </div>

                            {/* Line Number Pill */}
                            <span
                              className={`relative z-10 px-1.5 py-0.5 rounded-lg text-[11px] font-editorial-mono tabular-nums shrink-0 ${
                                darkMode
                                  ? 'bg-white/[0.06] text-[#A8C7FA]'
                                  : 'bg-black/[0.05] text-[#0B57D0]'
                              }`}
                            >
                              L{item.line}
                            </span>
                          </div>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    );
  }

  if (todoLoading) {
    return (
      <div className="py-12 text-center text-xs flex items-center justify-center gap-2 text-[var(--text-muted)]">
        <Loader2 className={`w-3.5 h-3.5 ${reducedMotion ? '' : 'animate-spin'}`} />
        <span>正在聚合工作区待办清单…</span>
      </div>
    );
  }

  if (query.trim()) {
    return (
      <div className="py-12 text-center text-xs space-y-1 text-[var(--text-muted)]">
        <p>未找到匹配「{query.trim()}」的待办任务</p>
        <p>试试切换上方状态筛选或更换关键词 / #标签</p>
      </div>
    );
  }

  if (todoFilter === 'pending' && counts.completed > 0) {
    return (
      <div className="py-12 text-center text-xs space-y-1.5 text-[var(--text-muted)]">
        <div className="inline-flex items-center justify-center gap-1.5 font-medium text-[var(--text-secondary)]">
          <CheckCircle2 className={`w-4 h-4 ${darkMode ? 'text-[#81C995]' : 'text-[#15803D]'}`} />
          <span>全库待办均已完成</span>
        </div>
        <p className="tabular-nums">
          可切换至「已完成（{counts.completed}）」或「全部」回顾历史记录
        </p>
      </div>
    );
  }

  if (todoFilter === 'completed' && counts.pending > 0) {
    return (
      <div className="py-12 text-center text-xs space-y-1 text-[var(--text-muted)]">
        <p>暂无已完成待办</p>
        <p className="tabular-nums">
          当前还有 {counts.pending} 项未完成任务，可切回「未完成」查看
        </p>
      </div>
    );
  }

  return (
    <div className="py-12 text-center text-xs space-y-1.5 text-[var(--text-muted)]">
      <p>当前工作区文档中暂无待办任务</p>
      <p>
        在任意 Markdown 文档中写入 <code className="font-editorial-mono">- [ ] 任务内容</code> 即可自动聚合至此
      </p>
    </div>
  );
}
