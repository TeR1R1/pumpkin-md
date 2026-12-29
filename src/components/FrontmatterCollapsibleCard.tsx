import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Code2, SlidersHorizontal } from 'lucide-react';
import { motion } from 'motion/react';
import type { SemanticPalette } from '../types/editor';
import type {
  FrontmatterEntry,
  YamlFrontmatterBlock,
} from '../utils/frontmatterAndFootnoteHelpers';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { INLINE_BLOCK_RADIUS_CLASS } from '../theme';
import { SmoothCollapse, SmoothPresence } from './MotionPrimitives';

export interface FrontmatterCollapsibleCardProps {
  frontmatter: YamlFrontmatterBlock;
  darkMode: boolean;
  palette: SemanticPalette;
  defaultExpanded?: boolean;
  onTagClick?: (tag: string) => void;
  onDoubleClickLine?: (lineNumber: number) => void;
}

interface SummaryChip {
  key: string;
  label: string;
  isTag: boolean;
  isMono: boolean;
}

function isTagKey(key: string): boolean {
  const lower = key.toLowerCase();
  return lower === 'tags' || lower === 'tag' || lower === '标签';
}

function isDateKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    lower === 'date' ||
    lower === 'created' ||
    lower === 'updated' ||
    lower === '日期' ||
    lower === '时间'
  );
}

function buildSummaryChips(entries: readonly FrontmatterEntry[]): SummaryChip[] {
  const chips: SummaryChip[] = [];

  // 1. Prioritize tags (up to 2 tag chips)
  const tagEntry = entries.find((e) => isTagKey(e.key) && e.values.length > 0);
  if (tagEntry) {
    for (const val of tagEntry.values.slice(0, 2)) {
      chips.push({
        key: `tag-${val}`,
        label: val.startsWith('#') ? val : `#${val}`,
        isTag: true,
        isMono: false,
      });
    }
  }

  // 2. Prioritize date
  const dateEntry = entries.find(
    (e) => (isDateKey(e.key) || e.kind === 'date') && e.values.length > 0
  );
  if (dateEntry && chips.length < 3) {
    chips.push({
      key: `date-${dateEntry.key}`,
      label: dateEntry.values[0],
      isTag: false,
      isMono: true,
    });
  }

  // 3. Fill remaining slots up to 3 with concise scalar entries (e.g. author, status, category)
  for (const entry of entries) {
    if (chips.length >= 3) break;
    if (entry === tagEntry || entry === dateEntry) continue;
    if (entry.values.length === 0) continue;
    const raw = entry.values[0];
    if (!raw) continue;
    const shortVal = raw.length > 18 ? `${raw.slice(0, 17)}…` : raw;
    chips.push({
      key: `other-${entry.key}`,
      label: shortVal,
      isTag: false,
      isMono: entry.kind === 'number' || entry.kind === 'date' || entry.kind === 'boolean',
    });
  }

  return chips.slice(0, 3);
}

export const FrontmatterCollapsibleCard = React.memo(function FrontmatterCollapsibleCard({
  frontmatter,
  palette,
  defaultExpanded = false,
  onTagClick,
  onDoubleClickLine,
}: FrontmatterCollapsibleCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const { uiSpring, reducedMotion } = useMotionConfig();

  // 当设置在折叠/展开模式间切换时，同步重置卡片的初始展开状态
  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [defaultExpanded]);

  const summaryChips = useMemo(
    () => buildSummaryChips(frontmatter.entries),
    [frontmatter.entries]
  );

  const count = frontmatter.entries.length;

  return (
    <div
      data-frontmatter-card="true"
      data-frontmatter-expanded={expanded ? 'true' : 'false'}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClickLine?.(1);
      }}
      className={`mb-5 w-full ${INLINE_BLOCK_RADIUS_CLASS} border border-[var(--border-subtle)] bg-[var(--surface-control)] transition-colors duration-200`}
    >
      <div className="w-full">
        {/* 固定全宽标题切换栏，避免展开收起时发生宽度与圆角瞬切，并提供独立键盘可聚焦的「编辑源码」入口 */}
        <div
          className={`w-full flex items-center gap-1 transition-colors ${
            expanded ? 'rounded-t-xl' : INLINE_BLOCK_RADIUS_CLASS
          }`}
        >
          <button
            type="button"
            data-testid="frontmatter-toggle-btn"
            aria-expanded={expanded}
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((prev) => !prev);
            }}
            title={expanded ? '收起文档属性（双击跳转源码编辑）' : '展开文档属性（双击跳转源码编辑）'}
            className={`flex-1 min-w-0 flex items-center justify-between gap-2 px-4 py-2.5 text-left cursor-pointer select-none transition-colors hover:bg-[var(--surface-hover)] ${
              expanded
                ? onDoubleClickLine
                  ? 'rounded-tl-xl'
                  : 'rounded-t-xl'
                : onDoubleClickLine
                ? 'rounded-l-xl'
                : INLINE_BLOCK_RADIUS_CLASS
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
              <span className="text-[12px] font-medium text-[var(--text-secondary)] shrink-0">
                文档属性
              </span>
              <span className="px-1.5 py-0.5 rounded-full text-[11px] font-editorial-mono tabular-nums bg-[var(--surface-input-subtle)] text-[var(--text-muted)] shrink-0">
                {count} 项
              </span>

              <SmoothPresence
                show={!expanded && summaryChips.length > 0}
                as="span"
                scale={0.96}
                className="flex items-center gap-1.5 min-w-0 overflow-hidden ml-0.5"
              >
                {summaryChips.map((chip) => (
                  <span
                    key={chip.key}
                    style={chip.isTag ? { color: palette.label } : undefined}
                    className={`px-2 py-0.5 rounded-full text-[11px] leading-tight truncate max-w-[140px] ${
                      chip.isTag
                        ? 'bg-[var(--accent-primary-soft)] font-medium'
                        : 'bg-[var(--surface-input-subtle)] text-[var(--text-muted)]'
                    } ${chip.isMono ? 'font-editorial-mono tabular-nums' : ''}`}
                  >
                    {chip.label}
                  </span>
                ))}
              </SmoothPresence>
            </span>

            <motion.span
              animate={{ rotate: expanded ? 180 : 0 }}
              transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
              className="inline-flex items-center justify-center w-4 h-4 shrink-0 text-[var(--text-muted)]"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </motion.span>
          </button>

          {onDoubleClickLine && (
            <button
              type="button"
              data-testid="frontmatter-edit-source-btn"
              aria-label="编辑文档属性源码"
              title="跳转源码首行编辑文档属性"
              onClick={(e) => {
                e.stopPropagation();
                onDoubleClickLine(1);
              }}
              className="shrink-0 mr-2.5 px-2 py-1 rounded-full inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <Code2 className="w-3 h-3 shrink-0" />
              <span>编辑源码</span>
            </button>
          )}
        </div>

        {/* 平滑展开键值网格，以克制留白替代硬分割线 */}
        <SmoothCollapse open={expanded}>
          <div className="px-4 pt-1 pb-3.5">
            {count === 0 ? (
              <p className="text-[12px] text-[var(--text-muted)] italic">
                暂无属性条目，双击可返回源码首行编辑。
              </p>
            ) : (
              <dl className="grid grid-cols-[minmax(84px,auto)_1fr] gap-x-4 gap-y-2 items-baseline text-[13px]">
                {frontmatter.entries.map((entry) => {
                  const tagEntry = isTagKey(entry.key);
                  return (
                    <React.Fragment key={`${entry.key}-${entry.lineIdx}`}>
                      <dt className="text-[12px] font-editorial-mono text-[var(--text-muted)] truncate">
                        {entry.key}
                      </dt>
                      <dd className="min-w-0 break-words">
                        {entry.kind === 'list' || (tagEntry && entry.values.length > 0) ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {entry.values.length === 0 ? (
                              <span className="text-[12px] text-[var(--text-muted)]">—</span>
                            ) : (
                              entry.values.map((val, idx) => {
                                const normalizedTag = val.startsWith('#') ? val : `#${val}`;
                                if (tagEntry && onTagClick) {
                                  return (
                                    <button
                                      key={`${entry.key}-v-${idx}`}
                                      type="button"
                                      data-frontmatter-tag={normalizedTag}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onTagClick(normalizedTag);
                                      }}
                                      style={{ color: palette.label }}
                                      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[12px] font-medium bg-[var(--accent-primary-soft)] hover:bg-[var(--accent-primary-soft-hover)] transition-colors cursor-pointer"
                                    >
                                      {normalizedTag}
                                    </button>
                                  );
                                }
                                return (
                                  <span
                                    key={`${entry.key}-v-${idx}`}
                                    className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[12px] bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                                  >
                                    {val}
                                  </span>
                                );
                              })
                            )}
                          </div>
                        ) : entry.kind === 'date' || entry.kind === 'number' ? (
                          <span
                            style={{ color: palette.number }}
                            className="font-editorial-mono tabular-nums text-[12px]"
                          >
                            {entry.values[0] || '—'}
                          </span>
                        ) : entry.kind === 'boolean' ? (
                          <span
                            style={{ color: palette.bracket }}
                            className="font-editorial-mono text-[12px]"
                          >
                            {entry.values[0] || '—'}
                          </span>
                        ) : entry.kind === 'empty' ? (
                          <span className="text-[12px] text-[var(--text-muted)]">—</span>
                        ) : (
                          <span className="text-[13px] text-[var(--text-primary)] leading-relaxed">
                            {entry.values[0]}
                          </span>
                        )}
                      </dd>
                    </React.Fragment>
                  );
                })}
              </dl>
            )}
          </div>
        </SmoothCollapse>
      </div>
    </div>
  );
});
