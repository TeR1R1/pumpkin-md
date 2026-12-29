import React, { useEffect, useRef } from 'react';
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
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { SmoothCollapse, SmoothPresence, TactileButton, useRetainedValue } from './MotionPrimitives';
import { useOverlayLayer } from '../hooks/useOverlayLayer';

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
  jumpToMatch: (dir: 'next' | 'prev', options?: { preserveFocus?: boolean }) => void;
  handleReplaceSingle: (options?: { preserveFocus?: boolean }) => void;
  handleReplaceAll: () => void;
  handleDeleteMatchedLines: () => void;
  findFocusRequest?: { target: 'find' | 'replace'; nonce: number };
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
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
  findFocusRequest,
  textareaRef,
}: FindReplaceBarProps) {
  const { uiSpring, uiPopoverTransition, reducedMotion } = useMotionConfig();
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const prevFindOpenRef = useRef<boolean>(false);
  const lastHandledFocusNonceRef = useRef<number>(0);

  useEffect(() => {
    const justOpened = findOpen && !prevFindOpenRef.current;
    prevFindOpenRef.current = findOpen;
    if (!findOpen) return;

    const reqNonce = findFocusRequest?.nonce ?? 0;
    const hasNewRequest = reqNonce > 0 && reqNonce !== lastHandledFocusNonceRef.current;
    if (!justOpened && !hasNewRequest) return;

    if (hasNewRequest) {
      lastHandledFocusNonceRef.current = reqNonce;
    }

    const target: 'find' | 'replace' =
      hasNewRequest && findFocusRequest?.target === 'replace' && replaceOpen
        ? 'replace'
        : 'find';

    const focusAndSelect = () => {
      const inputEl =
        target === 'replace'
          ? replaceInputRef.current ?? findInputRef.current
          : findInputRef.current;
      if (!inputEl) return false;
      inputEl.focus();
      inputEl.select();
      return true;
    };

    if (!focusAndSelect()) {
      const rafId = window.requestAnimationFrame(() => {
        focusAndSelect();
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [findOpen, replaceOpen, findFocusRequest]);

  const handleCloseFind = () => {
    setFindOpen(false);
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        textareaRef?.current?.focus({ preventScroll: true });
      });
    } else {
      textareaRef?.current?.focus({ preventScroll: true });
    }
  };

  useOverlayLayer({
    id: 'find-replace-bar',
    open: Boolean(findOpen && currentDoc),
    onClose: handleCloseFind,
  });

  const handleContainerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleCloseFind();
    }
  };

  const pillGroupClass = darkMode
    ? 'bg-white/[0.025]'
    : 'bg-black/[0.022]';

  const getOptionCapsuleClass = (active: boolean) =>
    `h-6 px-2.5 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium flex items-center justify-center gap-1 shrink-0 whitespace-nowrap transition-colors duration-100 cursor-pointer select-none ${
      active
        ? darkMode
          ? 'bg-[#A8C7FA] text-[#062E6F]'
          : 'bg-[#0B57D0] text-white'
        : darkMode
        ? 'text-[#C4C7C5] hover:bg-white/[0.09] hover:text-[#E3E3E3]'
        : 'text-[#444746] hover:bg-[var(--surface-hover)] hover:text-[#1F1F1F]'
    }`;

  const navBtnClass = `h-6 w-6 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium flex items-center justify-center shrink-0 transition-colors duration-100 cursor-pointer ${
    darkMode
      ? 'text-[#C4C7C5] hover:bg-white/[0.09] hover:text-[#E3E3E3]'
      : 'text-[#444746] hover:bg-[var(--surface-hover)] hover:text-[#1F1F1F]'
  }`;

  const activeMatch =
    activeMatchOrdinal >= 0 && activeMatchOrdinal < findMatches.length
      ? findMatches[activeMatchOrdinal]
      : null;
  const retainedActiveLine = useRetainedValue(
    activeMatch?.line ?? null,
    Boolean(activeMatch)
  );

  return (
    <AnimatePresence>
      {findOpen && currentDoc && (
        <motion.div
          data-testid="find-replace-bar"
          role="region"
          aria-label="查找与替换"
          onKeyDown={handleContainerKeyDown}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -8 }}
          transition={uiPopoverTransition}
          style={{ contain: 'layout paint' }}
          className={`absolute top-2.5 right-8 ${Z_CLASS.editorToolbar} w-[356px] ${EDITOR_RADIUS_CLASSES.overlay} p-2.5 select-none ${getSurfaceClass('popover', darkMode)}`}
        >
          {/* Row 1: Expand Toggle + Search Input (with inline Line Badge) + Close */}
          <div className="flex items-center gap-1.5 px-0.5 py-0.5">
            <TactileButton
              type="button"
              onClick={() => setReplaceOpen((v) => !v)}
              aria-expanded={replaceOpen}
              aria-label={replaceOpen ? '收起替换栏' : '展开替换栏'}
              title={replaceOpen ? '收起替换栏' : '向下展开替换与批处理栏 (Ctrl + H)'}
              className={`h-7 w-7 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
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
            </TactileButton>

            <div
              className={`relative flex-1 min-w-0 ${EDITOR_RADIUS_CLASSES.control} border bg-[var(--surface-input-subtle)] ${
                regexError
                  ? 'border-[var(--accent-danger)] ring-1 ring-[var(--accent-danger-ring)]'
                  : darkMode
                  ? 'border-white/[0.06] focus-ring-within'
                  : 'border-black/[0.06] focus-ring-within'
              }`}
            >
              <input
                ref={findInputRef}
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpToMatch(e.shiftKey ? 'prev' : 'next', { preserveFocus: true });
                  }
                }}
                aria-label="查找文档内容"
                aria-invalid={Boolean(regexError)}
                placeholder={useRegex ? '输入正则表达式...' : '查找文档内容...'}
                className={`w-full pl-3 pr-16 py-1.5 text-xs ${EDITOR_RADIUS_CLASSES.control} bg-transparent focus-ring-inner placeholder:text-[var(--text-muted)] ${
                  darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                }`}
              />
              <SmoothPresence
                show={Boolean(findQuery)}
                as="div"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1"
              >
                <SmoothPresence show={Boolean(activeMatch)} className="inline-flex">
                  <span
                    title={
                      retainedActiveLine !== null
                        ? `当前匹配位于第 ${retainedActiveLine} 行`
                        : undefined
                    }
                    className={`px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] font-editorial-mono tabular-nums pointer-events-none ${
                      darkMode
                        ? 'bg-white/[0.06] text-[var(--text-muted)]'
                        : 'bg-black/[0.05] text-[#5F6368]'
                    }`}
                  >
                    L{retainedActiveLine ?? ''}
                  </span>
                </SmoothPresence>
                <TactileButton
                  type="button"
                  onClick={() => setFindQuery('')}
                  aria-label="清空查找词"
                  title="清空查找词"
                  className={`p-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer`}
                >
                  <X className="w-3 h-3" />
                </TactileButton>
              </SmoothPresence>
            </div>

            <TactileButton
              type="button"
              onClick={handleCloseFind}
              aria-label="关闭查找"
              title="关闭查找 (Esc)"
              className={`h-7 w-7 ${EDITOR_RADIUS_CLASSES.control} flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                darkMode
                  ? 'hover:bg-white/10 text-[var(--text-muted)] hover:text-[#E3E3E3]'
                  : 'hover:bg-black/5 text-[var(--text-muted)] hover:text-[#1F1F1F]'
              }`}
            >
              <X className="w-3.5 h-3.5" />
            </TactileButton>
          </div>

          {/* Row 2: Segmented Search Mode Capsules & Match Navigation Capsules */}
          <div className="flex items-center justify-between gap-1.5 mt-1.5 px-0.5">
            {/* Left Capsule Group: Case Sensitive, Whole Word, Regex (Locked shrink-0 so never squeezed) */}
            <div
              className={`flex items-center gap-0.5 p-0.5 ${EDITOR_RADIUS_CLASSES.control} shrink-0 whitespace-nowrap ${pillGroupClass}`}
            >
              <TactileButton
                type="button"
                onClick={() => setCaseSensitive((v) => !v)}
                aria-pressed={caseSensitive}
                title="区分大小写 (Aa)"
                className={getOptionCapsuleClass(caseSensitive)}
              >
                <CaseSensitive className="w-3.5 h-3.5 shrink-0" />
                <span>大小写</span>
              </TactileButton>
              <TactileButton
                type="button"
                onClick={() => setWholeWord((v) => !v)}
                aria-pressed={wholeWord}
                title="全词匹配"
                className={getOptionCapsuleClass(wholeWord)}
              >
                <WholeWord className="w-3.5 h-3.5 shrink-0" />
                <span>全词</span>
              </TactileButton>
              <TactileButton
                type="button"
                onClick={() => setUseRegex((v) => !v)}
                aria-pressed={useRegex}
                title="使用正则表达式匹配 (.*)"
                className={getOptionCapsuleClass(useRegex)}
              >
                <Regex className="w-3.5 h-3.5 shrink-0" />
                <span>正则</span>
              </TactileButton>
            </div>

            {/* Right Capsule Group: Stable Tabular Match Counter + Up/Down Navigation */}
            <div
              className={`flex items-center gap-0.5 p-0.5 pl-2.5 ${EDITOR_RADIUS_CLASSES.control} shrink-0 ${pillGroupClass}`}
            >
              <span
                aria-live="polite"
                aria-atomic="true"
                className="min-w-[58px] text-center text-[11px] font-editorial-mono tabular-nums tracking-tight mr-0.5 whitespace-nowrap"
              >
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
              <TactileButton
                type="button"
                onClick={() => jumpToMatch('prev', { preserveFocus: true })}
                disabled={findMatches.length === 0}
                aria-label="上一个匹配项"
                title="上一个匹配项 (Shift + Enter / Shift + F3)"
                className={`${navBtnClass} disabled:opacity-35 disabled:pointer-events-none`}
              >
                <ArrowUp className="w-3 h-3" />
              </TactileButton>
              <TactileButton
                type="button"
                onClick={() => jumpToMatch('next', { preserveFocus: true })}
                disabled={findMatches.length === 0}
                aria-label="下一个匹配项"
                title="下一个匹配项 (Enter / F3)"
                className={`${navBtnClass} disabled:opacity-35 disabled:pointer-events-none`}
              >
                <ArrowDown className="w-3 h-3" />
              </TactileButton>
            </div>
          </div>

          {/* Downward Expandable Replace & Batch Action Section
              Inner padding (pt-2.5 pb-1.5 px-1) ensures the bottom border & focus ring of the Replace input are NEVER clipped! */}
          <SmoothCollapse open={replaceOpen} transition={uiSpring}>
            <div className="pt-2.5 pb-1.5 px-1 space-y-2 mt-1.5">
                  {/* Row 3: Replace Input (Full Unclipped Border & Focus Ring) */}
                  <div
                    className={`relative flex items-center ${EDITOR_RADIUS_CLASSES.control} border bg-[var(--surface-input-subtle)] focus-ring-within ${
                      darkMode ? 'border-white/[0.06]' : 'border-black/[0.06]'
                    }`}
                  >
                    <input
                      ref={replaceInputRef}
                      value={replaceQuery}
                      onChange={(e) => setReplaceQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (e.ctrlKey || e.metaKey) {
                            handleReplaceAll();
                          } else {
                            handleReplaceSingle({ preserveFocus: true });
                          }
                        }
                      }}
                      aria-label="替换为"
                      placeholder="替换为... (支持 \n 换行)"
                      className={`w-full pl-3 pr-7 py-1.5 text-xs ${EDITOR_RADIUS_CLASSES.control} bg-transparent focus-ring-inner placeholder:text-[var(--text-muted)] ${
                        darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                      }`}
                    />
                    <SmoothPresence
                      show={Boolean(replaceQuery)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex"
                    >
                      <TactileButton
                        type="button"
                        onClick={() => setReplaceQuery('')}
                        aria-label="清空替换词"
                        title="清空替换词"
                        className={`p-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer`}
                      >
                        <X className="w-3 h-3" />
                      </TactileButton>
                    </SmoothPresence>
                  </div>

                  {/* Row 4: Replace & Batch Action Controls (Matching SelectionToolbar Style) */}
                  <div className="flex items-center justify-between gap-1.5">
                    {/* Left Batch Group: Delete Matched Lines */}
                    <div className={`flex items-center p-0.5 ${EDITOR_RADIUS_CLASSES.control} ${pillGroupClass}`}>
                      <TactileButton
                        type="button"
                        onClick={handleDeleteMatchedLines}
                        disabled={findMatches.length === 0}
                        title="一键删除包含当前查找词的所有行"
                        className={`h-6 px-2.5 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium flex items-center gap-1 transition-[color,background-color,opacity] duration-100 cursor-pointer disabled:opacity-35 disabled:pointer-events-none ${
                          darkMode
                            ? 'text-[#F28B82] hover:bg-[#F28B82]/15'
                            : 'text-red-600 hover:bg-red-50'
                        }`}
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>删匹配行</span>
                      </TactileButton>
                    </div>

                    {/* Right Primary Replace Controls */}
                    <div className="flex items-center gap-1">
                      <TactileButton
                        type="button"
                        onClick={() => handleReplaceSingle({ preserveFocus: true })}
                        disabled={findMatches.length === 0}
                        title="替换当前选中匹配项并跳至下一处 (Enter)"
                        className={`h-6 px-2.5 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium flex items-center gap-1 transition-[color,background-color,opacity] duration-100 cursor-pointer disabled:opacity-35 disabled:pointer-events-none ${
                          darkMode
                            ? 'bg-white/[0.07] hover:bg-white/[0.13] text-[#E3E3E3]'
                            : 'bg-black/[0.06] hover:bg-black/[0.11] text-[#1F1F1F]'
                        }`}
                      >
                        <Replace className="w-3 h-3 text-[var(--accent-primary)]" />
                        <span>替换</span>
                      </TactileButton>

                      <TactileButton
                        type="button"
                        onClick={handleReplaceAll}
                        disabled={findMatches.length === 0}
                        title="一次性替换全文所有匹配项 (Ctrl + Enter)"
                        className={`h-6 px-3 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium flex items-center gap-1 transition-[color,background-color,opacity] duration-100 cursor-pointer shadow-2xs disabled:opacity-35 disabled:pointer-events-none ${
                          darkMode
                            ? 'bg-[#A8C7FA] hover:bg-[#BBD4FB] text-[#062E6F]'
                            : 'bg-[#0B57D0] hover:bg-[#0842A0] text-white'
                        }`}
                      >
                        <ReplaceAll className="w-3 h-3" />
                        <span>全部替换</span>
                      </TactileButton>
                    </div>
                  </div>
                </div>
          </SmoothCollapse>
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
