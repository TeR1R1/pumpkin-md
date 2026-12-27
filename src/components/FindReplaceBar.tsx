import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronRight,
  X,
  ArrowUp,
  ArrowDown,
  Replace,
  ReplaceAll,
  Trash2,
  CaseSensitive,
  WholeWord,
  Regex,
} from 'lucide-react';
import { OpenFileTab } from '../types/editor';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { shallowEqualProps } from '../utils/memoHelpers';
import { getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { SmoothPresence } from './MotionPrimitives';

interface FindReplaceBarProps {
  findOpen: boolean;
  setFindOpen: React.Dispatch<React.SetStateAction<boolean>>;
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  replaceOpen: boolean;
  setReplaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  findQuery: string;
  setFindQuery: React.Dispatch<React.SetStateAction<string>>;
  replaceQuery: string;
  setReplaceQuery: React.Dispatch<React.SetStateAction<string>>;
  caseSensitive: boolean;
  setCaseSensitive: React.Dispatch<React.SetStateAction<boolean>>;
  wholeWord: boolean;
  setWholeWord: React.Dispatch<React.SetStateAction<boolean>>;
  useRegex: boolean;
  setUseRegex: React.Dispatch<React.SetStateAction<boolean>>;
  regexError: string | null;
  findMatches: { index: number; length: number; line: number }[];
  activeMatchOrdinal: number;
  jumpToMatch: (dir: 'next' | 'prev') => void;
  handleReplaceSingle: () => void;
  handleReplaceAll: () => void;
  handleDeleteMatchedLines: () => void;
}

export const FindReplaceBar = React.memo(function FindReplaceBar({
  findOpen,
  setFindOpen,
  currentDoc,
  darkMode,
  replaceOpen,
  setReplaceOpen,
  findQuery,
  setFindQuery,
  replaceQuery,
  setReplaceQuery,
  caseSensitive,
  setCaseSensitive,
  wholeWord,
  setWholeWord,
  useRegex,
  setUseRegex,
  regexError,
  findMatches,
  activeMatchOrdinal,
  jumpToMatch,
  handleReplaceSingle,
  handleReplaceAll,
  handleDeleteMatchedLines,
}: FindReplaceBarProps) {
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();

  const pillGroupClass = darkMode
    ? 'bg-white/[0.045] border border-white/[0.06]'
    : 'bg-black/[0.035] border border-black/[0.06]';

  const getOptionCapsuleClass = (active: boolean) =>
    `h-6 px-2.5 rounded-full text-[11px] font-medium flex items-center justify-center gap-1 shrink-0 whitespace-nowrap transition-[color,background-color,transform] duration-100 cursor-pointer select-none ${
      active
        ? darkMode
          ? 'bg-[#A8C7FA] text-[#062E6F] shadow-2xs'
          : 'bg-[#0B57D0] text-white shadow-2xs'
        : darkMode
        ? 'text-[#C4C7C5] hover:bg-white/[0.11] hover:text-[#E3E3E3] active:scale-95'
        : 'text-[#444746] hover:bg-white hover:text-[#1F1F1F] active:scale-95'
    }`;

  const navBtnClass = `h-6 w-6 rounded-full text-[11px] font-medium flex items-center justify-center shrink-0 transition-[color,background-color,transform] duration-100 cursor-pointer ${
    darkMode
      ? 'text-[#C4C7C5] hover:bg-white/[0.11] hover:text-[#E3E3E3] active:scale-90'
      : 'text-[#444746] hover:bg-white hover:text-[#1F1F1F] active:scale-90'
  }`;

  const activeMatch =
    activeMatchOrdinal >= 0 && activeMatchOrdinal < findMatches.length
      ? findMatches[activeMatchOrdinal]
      : null;

  return (
    <AnimatePresence>
      {findOpen && currentDoc && (
        <motion.div
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -8 }}
          transition={uiPopoverTransition}
          style={{ contain: 'layout paint' }}
          className={`absolute top-2.5 right-8 ${Z_CLASS.editorToolbar} w-[356px] rounded-2xl p-2.5 select-none ${getSurfaceClass('popover', darkMode)}`}
        >
          {/* Row 1: Expand Toggle + Search Input (with inline Line Badge) + Close */}
          <div className="flex items-center gap-1.5 px-0.5 py-0.5">
            <button
              type="button"
              onClick={() => setReplaceOpen((v) => !v)}
              title={replaceOpen ? '收起替换栏' : '向下展开替换与批处理栏 (Ctrl + H)'}
              className={`h-7 w-7 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                replaceOpen
                  ? darkMode
                    ? 'bg-[#A8C7FA]/18 text-[#A8C7FA]'
                    : 'bg-[#D3E3FD] text-[#0B57D0]'
                  : darkMode
                  ? 'hover:bg-white/10 text-[var(--text-muted)] hover:text-[#E3E3E3]'
                  : 'hover:bg-black/5 text-[var(--text-muted)] hover:text-[#1F1F1F]'
              }`}
            >
              <motion.div
                animate={{ rotate: replaceOpen ? 90 : 0 }}
                transition={uiSpring}
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </motion.div>
            </button>

            <div className="relative flex-1 min-w-0">
              <input
                autoFocus
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpToMatch(e.shiftKey ? 'prev' : 'next');
                  }
                  if (e.key === 'Escape') setFindOpen(false);
                }}
                placeholder={useRegex ? '输入正则表达式...' : '查找文档内容...'}
                className={`w-full pl-3 pr-16 py-1.5 text-xs rounded-xl transition-colors border ${
                  regexError
                    ? 'border-[var(--accent-danger)] ring-1 ring-[var(--accent-danger-ring)]'
                    : darkMode
                    ? 'bg-black/30 border-white/[0.08] focus:border-[#A8C7FA] focus:ring-1 focus:ring-[#A8C7FA]/55 text-[#E3E3E3] placeholder:text-[var(--text-muted)]'
                    : 'bg-black/[0.035] border-black/[0.08] focus:border-[#0B57D0] focus:ring-1 focus:ring-[#0B57D0]/45 text-[#1F1F1F] placeholder:text-[var(--text-muted)]'
                }`}
              />
              <SmoothPresence
                show={Boolean(findQuery)}
                as="div"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1"
              >
                <SmoothPresence show={Boolean(activeMatch)} className="inline-flex">
                  {activeMatch && (
                    <span
                      title={`当前匹配位于第 ${activeMatch.line} 行`}
                      className={`px-1.5 py-0.5 rounded-lg text-[11px] font-editorial-mono tabular-nums pointer-events-none ${
                        darkMode
                          ? 'bg-white/[0.06] text-[var(--text-muted)]'
                          : 'bg-black/[0.05] text-[#5F6368]'
                      }`}
                    >
                      L{activeMatch.line}
                    </span>
                  )}
                </SmoothPresence>
                <button
                  type="button"
                  onClick={() => setFindQuery('')}
                  title="清空查找词"
                  className="p-0.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </SmoothPresence>
            </div>

            <button
              type="button"
              onClick={() => setFindOpen(false)}
              title="关闭查找 (Esc)"
              className={`h-7 w-7 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                darkMode
                  ? 'hover:bg-white/10 text-[var(--text-muted)] hover:text-[#E3E3E3]'
                  : 'hover:bg-black/5 text-[var(--text-muted)] hover:text-[#1F1F1F]'
              }`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Row 2: Segmented Search Mode Capsules & Match Navigation Capsules */}
          <div className="flex items-center justify-between gap-1.5 mt-1.5 px-0.5">
            {/* Left Capsule Group: Case Sensitive, Whole Word, Regex (Locked shrink-0 so never squeezed) */}
            <div
              className={`flex items-center gap-0.5 p-0.5 rounded-full shrink-0 whitespace-nowrap ${pillGroupClass}`}
            >
              <button
                type="button"
                onClick={() => setCaseSensitive((v) => !v)}
                title="区分大小写 (Aa)"
                className={getOptionCapsuleClass(caseSensitive)}
              >
                <CaseSensitive className="w-3.5 h-3.5 shrink-0" />
                <span>大小写</span>
              </button>
              <button
                type="button"
                onClick={() => setWholeWord((v) => !v)}
                title="全词匹配"
                className={getOptionCapsuleClass(wholeWord)}
              >
                <WholeWord className="w-3.5 h-3.5 shrink-0" />
                <span>全词</span>
              </button>
              <button
                type="button"
                onClick={() => setUseRegex((v) => !v)}
                title="使用正则表达式匹配 (.*)"
                className={getOptionCapsuleClass(useRegex)}
              >
                <Regex className="w-3.5 h-3.5 shrink-0" />
                <span>正则</span>
              </button>
            </div>

            {/* Right Capsule Group: Stable Tabular Match Counter + Up/Down Navigation */}
            <div
              className={`flex items-center gap-0.5 p-0.5 pl-2.5 rounded-full shrink-0 ${pillGroupClass}`}
            >
              <span className="min-w-[58px] text-center text-[11px] font-editorial-mono tabular-nums tracking-tight mr-0.5 whitespace-nowrap">
                {regexError ? (
                  <span className="text-[var(--accent-danger)]">语法错</span>
                ) : findQuery ? (
                  findMatches.length > 0 ? (
                    <>
                      <span className="font-editorial-mono tabular-nums text-[var(--accent-primary)]">
                        {activeMatchOrdinal >= 0 ? activeMatchOrdinal + 1 : 1}
                      </span>
                      <span className="font-editorial-mono tabular-nums text-[var(--text-muted)]">
                        /{findMatches.length}
                      </span>
                    </>
                  ) : (
                    <span className="text-[var(--accent-danger)]">无匹配</span>
                  )
                ) : (
                  <span className="font-editorial-mono tabular-nums text-[var(--text-muted)]">0/0</span>
                )}
              </span>
              <button
                type="button"
                onClick={() => jumpToMatch('prev')}
                disabled={findMatches.length === 0}
                title="上一个匹配项 (Shift + Enter)"
                className={`${navBtnClass} disabled:opacity-35 disabled:pointer-events-none`}
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => jumpToMatch('next')}
                disabled={findMatches.length === 0}
                title="下一个匹配项 (Enter)"
                className={`${navBtnClass} disabled:opacity-35 disabled:pointer-events-none`}
              >
                <ArrowDown className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Downward Expandable Replace & Batch Action Section
              Inner padding (pt-2 pb-1 px-0.5) ensures the bottom border & focus ring of the Replace input are NEVER clipped! */}
          <AnimatePresence initial={false}>
            {replaceOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={uiSpring}
                className="overflow-hidden"
              >
                <div className="pt-2.5 pb-1.5 px-1 space-y-2 mt-1.5">
                  {/* Row 3: Replace Input (Full Unclipped Border & Focus Ring) */}
                  <div className="relative flex items-center">
                    <input
                      value={replaceQuery}
                      onChange={(e) => setReplaceQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (e.ctrlKey || e.metaKey) {
                            handleReplaceAll();
                          } else {
                            handleReplaceSingle();
                          }
                        }
                        if (e.key === 'Escape') setFindOpen(false);
                      }}
                      placeholder="替换为... (支持 \n 换行)"
                      className={`w-full pl-3 pr-7 py-1.5 text-xs rounded-xl transition-colors border ${
                        darkMode
                          ? 'bg-black/30 border-white/[0.08] focus:border-[#A8C7FA] focus:ring-1 focus:ring-[#A8C7FA]/55 text-[#E3E3E3] placeholder:text-[var(--text-muted)]'
                          : 'bg-black/[0.035] border-black/[0.08] focus:border-[#0B57D0] focus:ring-1 focus:ring-[#0B57D0]/45 text-[#1F1F1F] placeholder:text-[var(--text-muted)]'
                      }`}
                    />
                    <SmoothPresence
                      show={Boolean(replaceQuery)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex"
                    >
                      <button
                        type="button"
                        onClick={() => setReplaceQuery('')}
                        title="清空替换词"
                        className="p-0.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </SmoothPresence>
                  </div>

                  {/* Row 4: Replace & Batch Action Capsules (Matching SelectionToolbar Style) */}
                  <div className="flex items-center justify-between gap-1.5">
                    {/* Left Batch Capsule: Delete Matched Lines */}
                    <div className={`flex items-center p-0.5 rounded-full ${pillGroupClass}`}>
                      <button
                        type="button"
                        onClick={handleDeleteMatchedLines}
                        disabled={findMatches.length === 0}
                        title="一键删除包含当前查找词的所有行"
                        className={`h-6 px-2.5 rounded-full text-[11px] font-medium flex items-center gap-1 transition-[color,background-color,transform,opacity] duration-100 cursor-pointer disabled:opacity-35 disabled:pointer-events-none ${
                          darkMode
                            ? 'text-[#F28B82] hover:bg-[#F28B82]/15 active:scale-95'
                            : 'text-red-600 hover:bg-red-50 active:scale-95'
                        }`}
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>删匹配行</span>
                      </button>
                    </div>

                    {/* Right Primary Replace Capsules */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleReplaceSingle}
                        disabled={findMatches.length === 0}
                        title="替换当前选中匹配项并跳至下一处 (Enter)"
                        className={`h-6 px-2.5 rounded-full text-[11px] font-medium flex items-center gap-1 transition-[color,background-color,transform,opacity] duration-100 cursor-pointer active:scale-95 disabled:opacity-35 disabled:pointer-events-none ${
                          darkMode
                            ? 'bg-white/[0.07] hover:bg-white/[0.13] text-[#E3E3E3]'
                            : 'bg-black/[0.06] hover:bg-black/[0.11] text-[#1F1F1F]'
                        }`}
                      >
                        <Replace className="w-3 h-3 text-[var(--accent-primary)]" />
                        <span>替换</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleReplaceAll}
                        disabled={findMatches.length === 0}
                        title="一次性替换全文所有匹配项 (Ctrl + Enter)"
                        className={`h-6 px-3 rounded-full text-[11px] font-medium flex items-center gap-1 transition-[color,background-color,transform,opacity] duration-100 cursor-pointer active:scale-95 shadow-2xs disabled:opacity-35 disabled:pointer-events-none ${
                          darkMode
                            ? 'bg-[#A8C7FA] hover:bg-[#BBD4FB] text-[#062E6F]'
                            : 'bg-[#0B57D0] hover:bg-[#0842A0] text-white'
                        }`}
                      >
                        <ReplaceAll className="w-3 h-3" />
                        <span>全部替换</span>
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(prev.findOpen && prev.currentDoc);
  const nextVisible = Boolean(next.findOpen && next.currentDoc);
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
