import React from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { Copy } from 'lucide-react';
import { OpenFileTab } from '../types/editor';
import { shallowEqualProps } from '../utils/memoHelpers';
import { getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';

interface GeminiQuickMenuPopoverProps {
  geminiMenuOpen: boolean;
  setGeminiMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  uiSpring: Transition;
  selectionRange: {
    start: number;
    end: number;
    text: string;
    startLine: number;
    endLine: number;
  };
  cursorLine: number;
  customInstructionInput: string;
  setCustomInstructionInput: React.Dispatch<React.SetStateAction<string>>;
  copyToClipboard: (text: string, id: string, msg?: string) => Promise<void>;
}

export const GeminiQuickMenuPopover = React.memo(function GeminiQuickMenuPopover({
  geminiMenuOpen,
  setGeminiMenuOpen,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  uiSpring,
  selectionRange,
  cursorLine,
  customInstructionInput,
  setCustomInstructionInput,
  copyToClipboard,
}: GeminiQuickMenuPopoverProps) {
  const { reducedMotion } = useMotionConfig();
  const backdropTransition = reducedMotion ? INSTANT_TRANSITION : { duration: 0.09 };
  const panelTransition = reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition;
  const isOpen = Boolean(geminiMenuOpen && currentDoc);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="gemini-quick-menu-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={backdropTransition}
          className={`fixed inset-x-0 top-12 bottom-0 ${Z_CLASS.popoverBackdrop}`}
          onClick={() => setGeminiMenuOpen(false)}
        />
      )}
      {isOpen && currentDoc && (
        <motion.div
          key="gemini-quick-menu-panel"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -6 }}
          transition={panelTransition}
          style={{ transformOrigin: 'top right', contain: 'layout paint' }}
          className={`fixed top-14 right-24 ${Z_CLASS.topBarPopover} w-84 rounded-2xl p-4 ${getSurfaceClass('panel', darkMode)}`}
        >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-[var(--accent-primary)]">
                快捷复制指令栏（原联动菜单）
              </span>
              <span className="text-[11px] text-[var(--text-muted)] font-editorial-mono">
                {currentDoc.name}
              </span>
            </div>
            <div className="space-y-1.5">
              {[
                {
                  id: 'g-hub-trigger',
                  label: '⚡ 一键触发指令：让左侧 Gemini 处理联动文档',
                  prompt: `请读取 "/TeRiRi's Home/Gemini 联动.txt"，处理其中所有新增的 [待解答]、[待执行] 和 [待推演] 内容，直接在该文档对应问题的正下方写入回答并更新状态。`,
                },
                {
                  id: 'g-ref',
                  label: '引用当前文件 (极省 Token)',
                  prompt: `请直接读取工作区文件 "${currentDoc.path}"，无需生成额外代码，按以下要求处理并直接写回该文件：\n`,
                },
                {
                  id: 'g-sel',
                  label: selectionRange.text
                    ? `引用当前选区 (第 ${selectionRange.startLine}–${selectionRange.endLine} 行)`
                    : `定位当前光标行 (第 ${cursorLine} 行)`,
                  prompt: selectionRange.text
                    ? `针对工作区文件 "${currentDoc.path}" 的第 ${selectionRange.startLine}–${selectionRange.endLine} 行：\n\`\`\`\n${selectionRange.text}\n\`\`\`\n请帮我：`
                    : `请查看工作区文件 "${currentDoc.path}" 的第 ${cursorLine} 行附近内容，帮我：`,
                },
                {
                  id: 'g-cont',
                  label: '让 Gemini 顺着当前文档末尾续写',
                  prompt: `请读取工作区文件 "${currentDoc.path}"，顺着文档末尾的语境继续往下写，直接将完整结果保存到 "${currentDoc.path}" 中。`,
                },
                {
                  id: 'g-polish',
                  label: selectionRange.text
                    ? '让 Gemini 润色选中段落并写回'
                    : '让 Gemini 润色全文并写回',
                  prompt: selectionRange.text
                    ? `请将工作区文件 "${currentDoc.path}" 第 ${selectionRange.startLine}–${selectionRange.endLine} 行的内容进行润色优化，并直接替换更新回该文件：\n\`\`\`\n${selectionRange.text}\n\`\`\``
                    : `请读取工作区文件 "${currentDoc.path}"，优化润色其中的文字表达，并直接保存回该文件中。`,
                },
                {
                  id: 'g-path',
                  label: '仅复制纯文件路径',
                  prompt: `"${currentDoc.path}"`,
                },
              ].map((item) => (
                <motion.button
                  key={item.id}
                  whileHover={{ x: 2 }}
                  whileTap={{ scale: 0.98 }}
                  transition={uiSpring}
                  onClick={() => {
                    copyToClipboard(item.prompt, item.id);
                    setGeminiMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer ${
                    item.id === 'g-hub-trigger'
                      ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft-hover)]'
                      : darkMode
                      ? 'bg-white/[0.04] hover:bg-white/[0.09] text-[#E3E3E3]'
                      : 'bg-black/[0.03] hover:bg-black/[0.07] text-[#1F1F1F]'
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                  <Copy className="w-3.5 h-3.5 shrink-0 ml-2 opacity-70" />
                </motion.button>
              ))}
            </div>

            <div className="mt-3.5 space-y-1.5">
              <div className="px-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                自定义指令
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={customInstructionInput}
                  onChange={(e) => setCustomInstructionInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && customInstructionInput.trim()) {
                      const p = selectionRange.text
                        ? `请针对工作区文件 "${currentDoc.path}" 第 ${selectionRange.startLine}–${selectionRange.endLine} 行：\n\`\`\`\n${selectionRange.text}\n\`\`\`\n执行：${customInstructionInput.trim()}（请直接修改该文件）`
                        : `请读取工作区文件 "${currentDoc.path}"，${customInstructionInput.trim()}，并直接将结果写回该文件中。`;
                      copyToClipboard(p, 'custom-g');
                      setGeminiMenuOpen(false);
                    }
                  }}
                  placeholder="输入要求，回车生成带路径指令..."
                  className={`flex-1 min-w-0 px-3 py-1.5 text-xs rounded-xl outline-none transition-colors ${
                    darkMode
                      ? 'bg-[#131314] text-[#E3E3E3] placeholder:text-[var(--text-muted)] focus:ring-1 focus:ring-[#A8C7FA]'
                      : 'bg-[#F0F4F9] text-[#1F1F1F] placeholder:text-[var(--text-muted)]'
                  }`}
                />
              </div>
            </div>
          </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(prev.geminiMenuOpen && prev.currentDoc);
  const nextVisible = Boolean(next.geminiMenuOpen && next.currentDoc);
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
