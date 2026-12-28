import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { motion } from 'motion/react';
import type { FrontmatterDisplayMode, SemanticPalette } from '../types/editor';
import type {
  FrontmatterEntry,
  YamlFrontmatterBlock,
} from '../utils/frontmatterAndFootnoteHelpers';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { SmoothCollapse } from './MotionPrimitives';

export interface FrontmatterCollapsibleCardProps {
  frontmatter: YamlFrontmatterBlock;
  darkMode: boolean;
  palette: SemanticPalette;
  displayMode?: Exclude<FrontmatterDisplayMode, 'hidden'>;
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
  displayMode = 'collapsed',
  onTagClick,
  onDoubleClickLine,
}: FrontmatterCollapsibleCardProps) {
  const [expanded, setExpanded] = useState(displayMode === 'expanded');
  const { uiSpring, reducedMotion } = useMotionConfig();

  useEffect(() => {
    setExpanded(displayMode === 'expanded');
  }, [displayMode]);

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
      className={`mb-5 border border-[var(--border-subtle)] bg-[var(--surface-control)] transition-[border-radius,background-color] duration-200 ${
        expanded ? 'rounded-2xl w-full' : 'rounded-full inline-flex max-w-full'
      }`}
    >
      <div className={expanded ? 'w-full' : 'max-w-full'}>
        {/* Toggle Capsule Header */}
        <button
          type="button"
          data-testid="frontmatter-toggle-btn"
          aria-expanded={expanded}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((prev) => !prev);
          }}
          title={expanded ? '收起文档属性（双击跳转源码编辑）' : '展开文档属性（双击跳转源码编辑）'}
          className={`flex items-center gap-2 text-left cursor-pointer select-none transition-colors hover:bg-[var(--surface-hover)] ${
            expanded
              ? 'w-full justify-between px-4 py-2.5 rounded-t-2xl'
              : 'px-3.5 py-1.5 rounded-full max-w-full'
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

            {!expanded && summaryChips.length > 0 && (
              <span className="flex items-center gap-1.5 min-w-0 overflow-hidden ml-0.5">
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
              </span>
            )}
          </span>

          <motion.span
            animate={{ rotate: expanded ? 180 : 0 }}
            transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
            className="inline-flex items-center justify-center w-4 h-4 shrink-0 text-[var(--text-muted)]"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </motion.span>
        </button>

        {/* Smoothly Collapsible Key-Value Grid */}
        <SmoothCollapse open={expanded}>
          <div className="px-4 pb-3.5 pt-2.5 border-t border-[var(--border-divider)]">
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
