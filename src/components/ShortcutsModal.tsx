import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X } from 'lucide-react';

interface ShortcutsModalProps {
  shortcutsOpen: boolean;
  setShortcutsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  darkMode: boolean;
  uiPopoverTransition: any;
}

export function ShortcutsModal({
  shortcutsOpen,
  setShortcutsOpen,
  darkMode,
  uiPopoverTransition,
}: ShortcutsModalProps) {
  return (
    <AnimatePresence>
      {shortcutsOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.09 }}
          onClick={() => setShortcutsOpen(false)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 6 }}
            transition={uiPopoverTransition}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-3xl border p-6 shadow-2xl ${
              darkMode
                ? 'bg-[#1E1F20] border-white/[0.08] text-[#E3E3E3]'
                : 'bg-white border-black/[0.08] text-[#1F1F1F]'
            }`}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold">快捷键速查</h2>
              <button
                onClick={() => setShortcutsOpen(false)}
                className="p-1 rounded-full hover:bg-white/10 text-[#8E918F]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              {[
                ['Enter', '继承缩进 / 自动延续列表 / 空项回车退出列表'],
                ['Tab / Shift + Tab', '单行或多行整体缩进 / 退格'],
                ['Alt + ↑ / ↓', '当前行或选中行整体上移 / 下移'],
                ['Shift + Alt + ↑ / ↓', '向上 / 向下复制当前行'],
                ['Ctrl + Shift + K', '删除当前整行'],
                ['Ctrl + /', '切换引用前缀 (> )'],
                ['Ctrl + \\', '开启 / 关闭实时分屏视图'],
                ['Ctrl + Shift + F', '开启 / 退出沉浸专注模式 (Esc 退出)'],
                ['Ctrl + B', '呼出工作区文件菜单'],
                ['Ctrl + K', '呼出右上角设置面板'],
                ['Ctrl + F / Ctrl + H', '查找与替换'],
                ['Ctrl + = / -', '无级放大 / 缩小字号'],
              ].map(([k, d]) => (
                <div key={k} className="flex items-center justify-between gap-4 py-1">
                  <code
                    className={`px-2 py-0.5 rounded-lg font-editorial-mono shrink-0 ${
                      darkMode
                        ? 'bg-white/[0.07] text-[#A8C7FA]'
                        : 'bg-[#E8F0FE] text-[#0B57D0]'
                    }`}
                  >
                    {k}
                  </code>
                  <span
                    className={`text-right ${
                      darkMode ? 'text-[#C4C7C5]' : 'text-[#444746]'
                    }`}
                  >
                    {d}
                  </span>
                </div>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ZapIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
    </svg>
  );
}
