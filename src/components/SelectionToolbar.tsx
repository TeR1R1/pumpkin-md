import React, { useRef, useState, useLayoutEffect } from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import {
  CheckSquare,
  Copy,
  Sparkles,
  CornerDownRight,
  Eraser,
  Code2,
  Heading2,
  Quote,
} from 'lucide-react';
import { ContextMenuState, OpenFileTab, HubSubView } from '../types/editor';
import { stripMarkdownSyntax } from '../utils/textHelpers';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { shallowEqualProps } from '../utils/memoHelpers';
import { getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';

export interface SelectionBoxRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface SelectionToolbarProps {
  expSelectionBar: boolean;
  editorFocused: boolean;
  selectionRange: {
    start: number;
    end: number;
    startLine: number;
    endLine: number;
    text: string;
  };
  selectionPopupPos: SelectionBoxRect | null;
  setSelectionPopupPos: React.Dispatch<React.SetStateAction<SelectionBoxRect | null>>;
  contextMenu: ContextMenuState | null;
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  wrapEditorSelection: (prefix: string, suffix?: string) => void;
  cycleLineHeading: () => void;
  toggleLineTaskList: () => void;
  toggleLineQuote: () => void;
  clearSelectionFormatting: () => void;
  expCleanCopy: boolean;
  copyToClipboard: (text: string, id: string, msg?: string) => Promise<void>;
  handleAddHubItem: (type: 'qa' | 'task' | 'debate', customTitle?: string) => Promise<void>;
  setIsGeminiHubMode: React.Dispatch<React.SetStateAction<boolean>>;
  setHubSubView: React.Dispatch<React.SetStateAction<HubSubView>>;
}

export const SelectionToolbar = React.memo(function SelectionToolbar({
  expSelectionBar,
  editorFocused,
  selectionRange,
  selectionPopupPos,
  setSelectionPopupPos,
  contextMenu,
  currentDoc,
  darkMode,
  uiPopoverTransition: uiPopoverTransitionProp,
  wrapEditorSelection,
  cycleLineHeading,
  toggleLineTaskList,
  toggleLineQuote,
  clearSelectionFormatting,
  expCleanCopy,
  copyToClipboard,
  handleAddHubItem,
  setIsGeminiHubMode,
  setHubSubView,
}: SelectionToolbarProps) {
  const {
    uiSpring,
    uiPopoverTransition: ctxPopoverTransition,
    reducedMotion,
  } = useMotionConfig();
  const popoverTransition = reducedMotion
    ? ctxPopoverTransition
    : uiPopoverTransitionProp ?? ctxPopoverTransition;

  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [toolbarSize, setToolbarSize] = useState<{ width: number; height: number }>({
    width: 392,
    height: 68,
  });

  const isVisible =
    expSelectionBar &&
    editorFocused &&
    selectionRange.text.trim().length > 0 &&
    selectionPopupPos !== null &&
    !contextMenu &&
    currentDoc !== null;

  useLayoutEffect(() => {
    if (!isVisible || !toolbarRef.current) return;
    const el = toolbarRef.current;
    const measuredW = el.offsetWidth || el.getBoundingClientRect().width;
    const measuredH = el.offsetHeight || el.getBoundingClientRect().height;
    if (
      measuredW > 0 &&
      measuredH > 0 &&
      (Math.abs(measuredW - toolbarSize.width) > 1 ||
        Math.abs(measuredH - toolbarSize.height) > 1)
    ) {
      setToolbarSize({ width: measuredW, height: measuredH });
    }
  }, [isVisible, selectionPopupPos, selectionRange.text, toolbarSize.width, toolbarSize.height]);

  const charCount = selectionRange.text ? selectionRange.text.replace(/\s/g, '').length : 0;
  const lineBadge =
    selectionRange.startLine === selectionRange.endLine
      ? `L${selectionRange.startLine}`
      : `L${selectionRange.startLine}–${selectionRange.endLine}`;

  const pillGroupClass = darkMode
    ? 'bg-white/[0.045] border border-white/[0.05]'
    : 'bg-black/[0.035] border border-black/[0.05]';

  const toolBtnClass = `h-6 px-2 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition-[color,background-color,transform] duration-100 cursor-pointer ${
    darkMode
      ? 'text-[#C4C7C5] hover:bg-white/[0.11] hover:text-[#E3E3E3] active:scale-95'
      : 'text-[#444746] hover:bg-white hover:text-[#1F1F1F] hover:shadow-2xs active:scale-95'
  }`;

  // Compute Top-Right Bounding Box Alignment + Viewport Edge Clamping
  let computedLeft = 0;
  let computedTop = 0;
  let placement: 'above' | 'below' = 'above';

  if (selectionPopupPos) {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const tw = toolbarSize.width;
    const th = toolbarSize.height;
    const edgePad = 12;
    const topBarSafeY = 50;
    const verticalGap = 10;

    // Right-align the toolbar with the right side of the selection's bounding box:
    // Toolbar's right half aligns with the bounding box's right half (toolbar.right === box.right)
    const idealLeft = selectionPopupPos.right - tw;
    computedLeft = Math.max(edgePad, Math.min(vw - tw - edgePad, idealLeft));

    // Place at the top-right corner above the selection bounding box by default;
    // if too close to the top edge, flip below or clamp cleanly within the viewport.
    const idealTopAbove = selectionPopupPos.top - th - verticalGap;
    if (idealTopAbove >= topBarSafeY) {
      computedTop = idealTopAbove;
      placement = 'above';
    } else if (selectionPopupPos.bottom + verticalGap + th <= vh - edgePad) {
      computedTop = selectionPopupPos.bottom + verticalGap;
      placement = 'below';
    } else {
      computedTop = Math.max(
        topBarSafeY,
        Math.min(vh - th - edgePad, selectionPopupPos.top + 8)
      );
      placement = 'above';
    }
  }

  const targetX = Math.round(computedLeft);
  const targetY = Math.round(computedTop);
  const coordinateTransition = reducedMotion
    ? popoverTransition
    : {
        opacity: popoverTransition,
        scale: popoverTransition,
        x: uiSpring,
        y: uiSpring,
      };

  return (
    <AnimatePresence>
      {isVisible && currentDoc && (
        <motion.div
          ref={toolbarRef}
          key="deep-selection-toolbar"
          initial={{
            opacity: 0,
            x: targetX,
            y: targetY + (reducedMotion ? 0 : placement === 'above' ? 6 : -6),
            scale: reducedMotion ? 1 : 0.94,
          }}
          animate={{
            opacity: 1,
            x: targetX,
            y: targetY,
            scale: 1,
          }}
          exit={{
            opacity: 0,
            x: targetX,
            y: targetY + (reducedMotion ? 0 : placement === 'above' ? 5 : -5),
            scale: reducedMotion ? 1 : 0.95,
          }}
          transition={coordinateTransition}
          style={{
            left: 0,
            top: 0,
            transformOrigin: placement === 'above' ? 'bottom right' : 'top right',
            contain: 'layout paint',
          }}
          onMouseDown={(e) => {
            // Prevent losing textarea selection when clicking toolbar buttons
            e.preventDefault();
          }}
          className={`fixed ${Z_CLASS.contextMenu} flex flex-col gap-1.5 p-1.5 rounded-2xl select-none will-change-transform ${getSurfaceClass('popover', darkMode)}`}
        >
          {/* Row 1: Segmented Typography & Structure Capsules */}
          <div className="flex items-center gap-1.5">
            {/* Capsule Group 1: Inline Text Styling */}
            <div className={`flex items-center gap-0.5 p-0.5 rounded-xl ${pillGroupClass}`}>
              <button
                onClick={() => wrapEditorSelection('**')}
                title="加粗 / 取消加粗 (**文本**)"
                className={`${toolBtnClass} font-bold`}
              >
                B
              </button>
              <button
                onClick={() => wrapEditorSelection('*')}
                title="斜体 (*文本*)"
                className={`${toolBtnClass} italic font-editorial-serif`}
              >
                I
              </button>
              <button
                onClick={() => wrapEditorSelection('~~')}
                title="删除线 (~~文本~~)"
                className={`${toolBtnClass} line-through`}
              >
                S
              </button>
              <button
                onClick={() => wrapEditorSelection('==')}
                title="重点高亮 (==文本==)"
                className={toolBtnClass}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-warning)]" />
                <span>高亮</span>
              </button>
              <button
                onClick={() => wrapEditorSelection('`')}
                title="行内代码 (`代码`)"
                className={toolBtnClass}
              >
                <Code2 className="w-3 h-3 text-[var(--accent-code)]" />
                <span>代码</span>
              </button>
            </div>

            {/* Capsule Group 2: Block Structure & Clean */}
            <div className={`flex items-center gap-0.5 p-0.5 rounded-xl ${pillGroupClass}`}>
              <button
                onClick={cycleLineHeading}
                title="切换标题层级 (## / ### / # / 正文)"
                className={toolBtnClass}
              >
                <Heading2 className="w-3 h-3 text-[var(--accent-primary)]" />
                <span>标题</span>
              </button>
              <button
                onClick={toggleLineTaskList}
                title="切换待办清单 (- [ ] / - [x])"
                className={toolBtnClass}
              >
                <CheckSquare className="w-3 h-3 text-[var(--accent-success)]" />
                <span>待办</span>
              </button>
              <button
                onClick={toggleLineQuote}
                title="切换引用段落 (> )"
                className={toolBtnClass}
              >
                <Quote className="w-3 h-3 text-[var(--accent-info)]" />
                <span>引用</span>
              </button>
              <button
                onClick={clearSelectionFormatting}
                title="清除选中文本的 Markdown 符号"
                className={toolBtnClass}
              >
                <Eraser className="w-3 h-3 opacity-75" />
                <span>净化</span>
              </button>
            </div>
          </div>

          {/* Row 2: Selection Range Capsule + Action & AI Collaboration Capsules */}
          <div className="flex items-center justify-between gap-2 px-0.5">
            {/* Left Info Pill: Line Range & Character Count */}
            <div
              className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-[11px] font-editorial-mono tabular-nums tracking-tight ${
                darkMode
                  ? 'bg-white/[0.04] text-[var(--text-muted)]'
                  : 'bg-black/[0.04] text-[#5F6368]'
              }`}
            >
              <span className={darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'}>
                {lineBadge}
              </span>
              <span>·</span>
              <span>{charCount} 字</span>
            </div>

            {/* Right Action Capsules */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  const textToCopy = expCleanCopy
                    ? stripMarkdownSyntax(selectionRange.text)
                    : selectionRange.text;
                  copyToClipboard(
                    textToCopy,
                    'sel-copy',
                    expCleanCopy ? '已复制去语法纯文本' : '已复制选中文本'
                  );
                  setSelectionPopupPos(null);
                }}
                title="复制选中内容"
                className={`h-6 px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1 transition-[color,background-color,transform] duration-100 cursor-pointer active:scale-95 ${
                  darkMode
                    ? 'bg-white/[0.06] hover:bg-white/[0.12] text-[#C4C7C5] hover:text-[#E3E3E3]'
                    : 'bg-black/[0.05] hover:bg-black/[0.09] text-[#444746] hover:text-[#1F1F1F]'
                }`}
              >
                <Copy className="w-3 h-3" />
                <span>{expCleanCopy ? '净复制' : '复制'}</span>
              </button>

              <button
                onClick={() => {
                  const prompt = `针对工作区文件 "${currentDoc.path}" 的第 ${selectionRange.startLine}–${selectionRange.endLine} 行：\n\`\`\`\n${selectionRange.text}\n\`\`\`\n请直接在该文件中修改这段内容：`;
                  copyToClipboard(
                    prompt,
                    'sel-quote-edit',
                    '已复制精准行号修改指令，粘贴到左侧发送即可'
                  );
                  setSelectionPopupPos(null);
                }}
                title="生成针对该行号范围的精准修改指令"
                className={`h-6 px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1 transition-[color,background-color,transform] duration-100 cursor-pointer active:scale-95 ${
                  darkMode
                    ? 'bg-[#FDD663]/14 hover:bg-[#FDD663]/24 text-[#FDD663]'
                    : 'bg-amber-100 hover:bg-amber-200 text-amber-800'
                }`}
              >
                <CornerDownRight className="w-3 h-3" />
                <span>行号引用</span>
              </button>

              <button
                onClick={async () => {
                  const snippet = selectionRange.text.trim().replace(/\n+/g, ' ');
                  const qTitle = `关于 (${currentDoc.name} 第${selectionRange.startLine}行)「${snippet.slice(
                    0,
                    36
                  )}${snippet.length > 36 ? '...' : ''}」：请帮我深入剖析或润色这段内容`;
                  await handleAddHubItem('qa', qTitle);
                  setSelectionPopupPos(null);
                  setIsGeminiHubMode(true);
                  setHubSubView('cards');
                }}
                title="将选中段落一键送入「联动 Gemini」问答流"
                className={`h-6 px-3 rounded-lg text-[11px] font-medium flex items-center gap-1 transition-[color,background-color,transform] duration-100 cursor-pointer active:scale-95 shadow-2xs ${
                  darkMode
                    ? 'bg-[#A8C7FA] hover:bg-[#BBD4FB] text-[#062E6F]'
                    : 'bg-[#0B57D0] hover:bg-[#0842A0] text-white'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                <span>追问 Gemini</span>
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible =
    prev.expSelectionBar &&
    prev.editorFocused &&
    prev.selectionRange.text.trim().length > 0 &&
    prev.selectionPopupPos !== null &&
    !prev.contextMenu &&
    prev.currentDoc !== null;
  const nextVisible =
    next.expSelectionBar &&
    next.editorFocused &&
    next.selectionRange.text.trim().length > 0 &&
    next.selectionPopupPos !== null &&
    !next.contextMenu &&
    next.currentDoc !== null;
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
