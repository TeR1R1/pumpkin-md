import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X } from 'lucide-react';
import { shallowEqualProps } from '../utils/memoHelpers';

interface ShortcutsModalProps {
  shortcutsOpen: boolean;
  setShortcutsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  darkMode: boolean;
  uiPopoverTransition: any;
}

const SHORTCUT_GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: '全局导航与搜索',
    items: [
      ['Ctrl / Cmd + K', '呼出全局命令面板（快速切文件）'],
      ['Ctrl / Cmd + P', '快速跳转到工作区文档'],
      ['Ctrl / Cmd + Shift + P', '呼出编辑器指令与设置直达'],
      ['Ctrl / Cmd + Shift + F', '全库全文检索与精准行定位'],
      ['Ctrl / Cmd + ,', '开关快捷设置面板'],
      ['Ctrl / Cmd + B', '呼出工作区文件菜单（选中文本时加粗）'],
      ['Ctrl / Cmd + S', '立即保存当前文档到磁盘'],
    ],
  },
  {
    title: '文档编辑',
    items: [
      ['Ctrl / Cmd + F / H', '当前文档查找与替换'],
      ['Ctrl / Cmd + I', '选中文本斜体包裹'],
      ['Ctrl / Cmd + Z / Y', '撤销 / 重做（也支持 Ctrl + Shift + Z）'],
      ['Ctrl / Cmd + Enter', '在下方插入新行（加 Shift 在上方插入）'],
      ['Enter', '继承缩进 / 自动延续列表 / 空项回车退出列表'],
      ['Tab / Shift + Tab', '单行或多行整体缩进 / 退格'],
      ['Alt + ↑ / ↓', '当前行或选中行整体上移 / 下移'],
      ['Shift + Alt + ↑ / ↓', '向上 / 向下复制当前行'],
      ['Ctrl / Cmd + Shift + K', '删除当前整行'],
      ['Ctrl / Cmd + /', '切换引用前缀 (> )'],
    ],
  },
  {
    title: '视图与排版',
    items: [
      ['Ctrl / Cmd + \\', '开启 / 关闭实时分屏视图'],
      ['Ctrl / Cmd + Alt + F', '开启 / 退出沉浸专注模式 (Esc 退出)'],
      ['Ctrl / Cmd + = / -', '无级放大 / 缩小正文与代码字号'],
      ['Ctrl / Cmd + 0', '恢复默认正文阅读字号'],
    ],
  },
];

export const ShortcutsModal = React.memo(function ShortcutsModal({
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
            className={`w-full max-w-lg max-h-[80vh] flex flex-col rounded-3xl border p-6 shadow-2xl ${
              darkMode
                ? 'bg-[#1E1F20] border-white/[0.08] text-[#E3E3E3]'
                : 'bg-white border-black/[0.08] text-[#1F1F1F]'
            }`}
          >
            <div className="flex items-center justify-between mb-4 shrink-0">
              <div>
                <h2 className="text-sm font-semibold">快捷键速查</h2>
                <p
                  className={`text-[11px] mt-0.5 ${
                    darkMode ? 'text-[#8E918F]' : 'text-[#747775]'
                  }`}
                >
                  键盘优先导航、全库检索与高频编辑指令
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                  darkMode
                    ? 'hover:bg-white/10 text-[#8E918F] hover:text-[#E3E3E3]'
                    : 'hover:bg-black/[0.06] text-[#747775] hover:text-[#1F1F1F]'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto pr-1 space-y-5">
              {SHORTCUT_GROUPS.map((group) => (
                <section key={group.title}>
                  <h3
                    className={`text-[11px] font-semibold tracking-wide mb-2 ${
                      darkMode ? 'text-[#8E918F]' : 'text-[#747775]'
                    }`}
                  >
                    {group.title}
                  </h3>
                  <div className="space-y-1.5 text-xs">
                    {group.items.map(([k, d]) => (
                      <div
                        key={k}
                        className="flex items-center justify-between gap-4 py-1"
                      >
                        <code
                          className={`px-2 py-0.5 rounded-lg font-editorial-mono text-[11px] shrink-0 ${
                            darkMode
                              ? 'bg-black/35 text-[#A8C7FA] border border-white/[0.06]'
                              : 'bg-[#E8F0FE] text-[#0B57D0] border border-[#0B57D0]/15'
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
                </section>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  if (!prev.shortcutsOpen && !next.shortcutsOpen) return true;
  return shallowEqualProps(prev, next);
});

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
