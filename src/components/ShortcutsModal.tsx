import React, { useRef } from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { X } from 'lucide-react';
import { shallowEqualProps } from '../utils/memoHelpers';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { useOverlayLayer } from '../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';

interface ShortcutsModalProps {
  shortcutsOpen: boolean;
  setShortcutsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  darkMode: boolean;
  uiPopoverTransition: Transition;
}

const SHORTCUT_GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: '全局导航与搜索',
    items: [
      ['Ctrl / Cmd + K', '呼出全局命令面板（快速切文件）'],
      ['Ctrl / Cmd + P', '快速跳转到工作区文档'],
      ['Ctrl / Cmd + Shift + P', '呼出编辑器指令与设置直达'],
      ['Ctrl / Cmd + Shift + F', '全库全文检索与精准行定位'],
      ['Ctrl / Cmd + Alt + T', '打开全库待办清单与双向勾选视图'],
      ['Ctrl / Cmd + Alt + D', '打开或创建今日笔记'],
      ['Ctrl / Cmd + ,', '开关快捷设置面板'],
      ['Ctrl / Cmd + B', '全局开关 / 收起工作区文件树（编辑器有选区时加粗）'],
      ['Alt + O', '展开并聚焦右侧章节大纲（焦点在大纲内时返回主编辑器）'],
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
      ['Ctrl / Cmd + Enter · Space', '触发光标处内嵌设置 / 动作链接（链接内 Enter 或协议段 Space 亦可）'],
      ['Enter', '继承缩进 / 自动延续列表 / 空项回车退出列表'],
      ['Tab / Shift + Tab', '单行或多行整体缩进 / 退格'],
      ['Alt + ↑ / ↓', '当前行或选中行整体上移 / 下移'],
      ['Shift + Alt + ↑ / ↓', '向上 / 向下复制当前行'],
      ['Ctrl / Cmd + Shift + K', '删除当前整行'],
      ['Ctrl / Cmd + /', '切换引用前缀 (> )'],
      ['Ctrl / Cmd + Alt + [', '折叠 / 展开当前光标所在标题章节'],
      ['Ctrl / Cmd + Alt + L', '切换当前行任务复选框勾选状态'],
      ['Ctrl / Cmd + Alt + C', '复制当前光标所在围栏代码块'],
      ['Alt + F10', '聚焦当前激活的编辑器上下文工具条（表格 / 选区 / 行辅助）'],
      ['Alt + I', '呼出光标处双链、脚注预览卡片或标签聚合浮层'],
    ],
  },
  {
    title: '视图与排版',
    items: [
      ['Ctrl / Cmd + \\', '开启 / 关闭实时分屏视图'],
      ['Alt + \\', '分屏开启时在主编辑器与分屏对照栏之间往返切换焦点'],
      ['Ctrl / Cmd + Alt + F', '开启 / 退出沉浸专注模式 (Esc 退出)'],
      ['Ctrl / Cmd + Alt + A', '唤出 / 收起光学声景共鸣器（收起后后台持续播放）'],
      ['Ctrl / Cmd + Alt + H', '唤出 / 收起光学写作热力晶阵（近 12 周写作轨迹）'],
      ['Ctrl / Cmd + Alt + P', '唤出 / 收起光学幻灯片放映器（全屏演示模式）'],
      ['Ctrl / Cmd + Alt + S', '唤出 / 收起光学漫游罗盘（偶遇全库旧笔记与孤立文档）'],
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
  const { uiScrimTransition, reducedMotion } = useMotionConfig();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useOverlayLayer({
    id: 'shortcuts-modal',
    open: shortcutsOpen,
    mode: 'modal',
    onClose: () => setShortcutsOpen(false),
  });

  useFocusTrapAndRestore({
    open: shortcutsOpen,
    containerRef: dialogRef,
    overlayId: 'shortcuts-modal',
  });

  return (
    <AnimatePresence>
      {shortcutsOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={uiScrimTransition}
          onClick={() => setShortcutsOpen(false)}
          className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 ${getSurfaceClass('scrim', darkMode)}`}
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="快捷键速查"
            tabIndex={-1}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 6 }}
            transition={uiPopoverTransition}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg max-h-[80vh] flex flex-col ${FLOATING_RADIUS_CLASSES.panel} p-6 outline-none ${getSurfaceClass('panel', darkMode)}`}
          >
            <div className="flex items-center justify-between mb-4 shrink-0">
              <div>
                <h2 className="text-sm font-semibold">快捷键速查</h2>
                <p className="text-[11px] mt-0.5 text-[var(--text-muted)]">
                  键盘优先导航、全库检索与高频编辑指令
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭快捷键速查"
                onClick={() => setShortcutsOpen(false)}
                className="p-1.5 rounded-full hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto pr-1 space-y-5">
              {SHORTCUT_GROUPS.map((group) => (
                <section key={group.title}>
                  <h3 className="text-[11px] font-semibold tracking-wide mb-2 text-[var(--text-muted)]">
                    {group.title}
                  </h3>
                  <div className="space-y-1.5 text-xs">
                    {group.items.map(([k, d]) => (
                      <div
                        key={k}
                        className="flex items-center justify-between gap-4 py-1"
                      >
                        <code className="px-2 py-0.5 rounded-lg bg-[var(--surface-kbd)] text-[var(--accent-primary)] font-editorial-mono text-[11px] shrink-0">
                          {k}
                        </code>
                        <span className="text-[var(--text-secondary)] text-right">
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
