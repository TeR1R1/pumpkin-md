import React from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { Cpu, Compass } from 'lucide-react';
import {
  CN_PUNCTUATION_ITEMS,
  DEFAULT_CN_PUNCT_RULES,
} from '../../../utils/textHelpers';
import {
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SmartEditingPrefs,
  UpdatePrefFn,
} from '../types';

const SMART_INPUT_ITEM_IDS = [
  'item:cn-to-en-punct',
  'item:slash-command',
  'item:inline-math',
  'item:url-quick-open',
];

const SELECTION_TABLE_ITEM_IDS = [
  'item:selection-bar',
  'item:table-align',
  'item:word-highlight',
  'item:smart-paste',
  'item:clean-copy',
];

export interface SmartEditingDomainParams {
  smartEditing: SmartEditingPrefs;
  darkMode: boolean;
  uiSpring: Transition;
  updatePref: UpdatePrefFn;
  punctDrawerOpen: boolean;
  setPunctDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function buildSmartEditingItems({
  smartEditing,
  darkMode,
  uiSpring,
  updatePref,
  punctDrawerOpen,
  setPunctDrawerOpen,
}: SmartEditingDomainParams): SettingItemDescriptor[] {
  const {
    expCnToEnPunctuation,
    cnPunctuationRules,
    expSlashCommand,
    expInlineMath,
    expUrlQuickOpen,
    expSelectionBar,
    expTableAlign,
    expWordHighlight,
    expSmartPaste,
    expCleanCopy,
  } = smartEditing;

  const enabledPunctCount = CN_PUNCTUATION_ITEMS.filter(
    (item) => cnPunctuationRules[item.id] !== false
  ).length;

  return [
    {
      id: 'item:cn-to-en-punct',
      cardId: 'card:smart-input',
      cardTitle: '标点与指令',
      category: 'smart-editing',
      label: '中英标点转换',
      desc: '输入中文标点自动转为英文',
      keywords: '中文 英文 标点 符号 转换 punctuation',
      checked: expCnToEnPunctuation,
      onToggle: () => updatePref('smartEditing', 'expCnToEnPunctuation', (v) => !v),
      renderExtra: () => (
        <div className="pt-1">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setPunctDrawerOpen((v) => !v)}
              className={`px-2 py-0.5 rounded-lg font-editorial-mono text-[11px] transition-colors cursor-pointer ${
                punctDrawerOpen
                  ? darkMode
                    ? 'bg-[#A8C7FA]/25 text-[#A8C7FA]'
                    : 'bg-blue-100 text-blue-800'
                  : darkMode
                  ? 'bg-white/[0.06] text-[var(--text-muted)] hover:text-[#E3E3E3]'
                  : 'bg-black/[0.05] text-[#5F6368] hover:text-[#1F1F1F]'
              }`}
            >
              规则 {enabledPunctCount}/{CN_PUNCTUATION_ITEMS.length}
            </button>
          </div>
          <AnimatePresence initial={false}>
            {punctDrawerOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={uiSpring}
                className="overflow-hidden"
              >
                <div
                  className={`p-2 rounded-xl space-y-1.5 mt-1.5 ${
                    darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
                  }`}
                >
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[11px] text-[var(--text-muted)]">
                      点击符号开关转换
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          updatePref('smartEditing', 'cnPunctuationRules', {
                            ...DEFAULT_CN_PUNCT_RULES,
                          })
                        }
                        className="px-1.5 py-0.5 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        全选
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const syntaxOnly: Record<string, boolean> = {};
                          for (const item of CN_PUNCTUATION_ITEMS) {
                            syntaxOnly[item.id] = item.category === 'syntax';
                          }
                          updatePref('smartEditing', 'cnPunctuationRules', syntaxOnly);
                        }}
                        title="仅转换括号、反引号、波浪号、竖线等 Markdown 语法标点，保留中文逗号句号"
                        className="px-1.5 py-0.5 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        仅语法符
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const none: Record<string, boolean> = {};
                          for (const item of CN_PUNCTUATION_ITEMS) {
                            none[item.id] = false;
                          }
                          updatePref('smartEditing', 'cnPunctuationRules', none);
                        }}
                        className="px-1.5 py-0.5 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-danger)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        清空
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-6 gap-1">
                    {CN_PUNCTUATION_ITEMS.map((item) => {
                      const enabled = cnPunctuationRules[item.id] !== false;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={item.title}
                          onClick={() =>
                            updatePref('smartEditing', 'cnPunctuationRules', (prev) => ({
                              ...prev,
                              [item.id]: !(prev[item.id] !== false),
                            }))
                          }
                          className={`h-6 px-1 rounded-lg font-editorial-mono text-[11px] flex items-center justify-center gap-0.5 transition-colors cursor-pointer select-none ${
                            enabled
                              ? darkMode
                                ? 'bg-[#A8C7FA]/20 text-[#E3E3E3] ring-1 ring-[#A8C7FA]/45'
                                : 'bg-[#0B57D0] text-white'
                              : darkMode
                              ? 'bg-white/[0.03] text-[var(--text-muted)]/70 hover:text-[#C4C7C5]'
                              : 'bg-black/[0.03] text-[#5F6368]/70 hover:text-[#1F1F1F]'
                          }`}
                        >
                          <span>{item.cnLabel}</span>
                          <span className="opacity-70 text-[11px]">→</span>
                          <span
                            className={
                              enabled
                                ? darkMode
                                  ? 'text-[#A8C7FA] font-semibold'
                                  : 'text-blue-100 font-semibold'
                                : ''
                            }
                          >
                            {item.enLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      ),
    },
    {
      id: 'item:slash-command',
      cardId: 'card:smart-input',
      cardTitle: '标点与指令',
      category: 'smart-editing',
      label: '斜杠菜单',
      desc: '输入 / 插入标题、待办、代码块与表格',
      keywords: '斜杠 菜单 插入 slash command /',
      checked: expSlashCommand,
      onToggle: () => updatePref('smartEditing', 'expSlashCommand', (v) => !v),
    },
    {
      id: 'item:inline-math',
      cardId: 'card:smart-input',
      cardTitle: '标点与指令',
      category: 'smart-editing',
      label: '行内算式计算',
      desc: '输入算式（如 128 * 45 =）按 Tab 计算结果',
      keywords: '算式 计算 数学 math tab',
      checked: expInlineMath,
      onToggle: () => updatePref('smartEditing', 'expInlineMath', (v) => !v),
    },
    {
      id: 'item:url-quick-open',
      cardId: 'card:smart-input',
      cardTitle: '标点与指令',
      category: 'smart-editing',
      label: '网址快捷操作',
      desc: '光标位于网址行时显示复制与跳转',
      keywords: '网址 链接 url link 跳转 复制',
      checked: expUrlQuickOpen,
      onToggle: () => updatePref('smartEditing', 'expUrlQuickOpen', (v) => !v),
    },
    {
      id: 'item:selection-bar',
      cardId: 'card:selection-table',
      cardTitle: '选区与表格',
      category: 'smart-editing',
      label: '选区工具栏',
      desc: '框选文字时在右上角弹出工具栏',
      keywords: '选中 鼠标 跟随 工具栏 selection toolbar',
      checked: expSelectionBar,
      onToggle: () => updatePref('smartEditing', 'expSelectionBar', (v) => !v),
    },
    {
      id: 'item:table-align',
      cardId: 'card:selection-table',
      cardTitle: '选区与表格',
      category: 'smart-editing',
      label: '表格自动对齐',
      desc: '自动对齐列宽，支持 Tab 跳转单元格',
      keywords: '表格 对齐 列宽 table align',
      checked: expTableAlign,
      onToggle: () => updatePref('smartEditing', 'expTableAlign', (v) => !v),
    },
    {
      id: 'item:word-highlight',
      cardId: 'card:selection-table',
      cardTitle: '选区与表格',
      category: 'smart-editing',
      label: '同词高亮',
      desc: '选中词汇时高亮全文相同词汇',
      keywords: '词汇 联动 高亮 word highlight',
      checked: expWordHighlight,
      onToggle: () => updatePref('smartEditing', 'expWordHighlight', (v) => !v),
    },
    {
      id: 'item:smart-paste',
      cardId: 'card:selection-table',
      cardTitle: '选区与表格',
      category: 'smart-editing',
      label: '智能粘贴',
      desc: '粘贴网址自动转链接并合并空行',
      keywords: '智能 粘贴 链接 paste',
      checked: expSmartPaste,
      onToggle: () => updatePref('smartEditing', 'expSmartPaste', (v) => !v),
    },
    {
      id: 'item:clean-copy',
      cardId: 'card:selection-table',
      cardTitle: '选区与表格',
      category: 'smart-editing',
      label: '净文本复制',
      desc: '复制时自动剥离 Markdown 符号',
      keywords: '复制 去除 剥离 clean copy markdown',
      checked: expCleanCopy,
      onToggle: () => updatePref('smartEditing', 'expCleanCopy', (v) => !v),
    },
  ];
}

export function buildSmartEditingCards(
  renderToggleItemRow: RenderToggleItemRowFn
): SettingCardDescriptor[] {
  return [
    // Card 7: Graduated Smart Input ("智能编辑 - 标点与指令")
    {
      id: 'card:smart-input',
      category: 'smart-editing',
      title: '标点与指令',
      subtitle: '标点转换、斜杠菜单与算式',
      keywords: '中文标点 英文标点 斜杠 菜单 算式 计算 网址 快捷操作',
      icon: <Cpu className="w-3.5 h-3.5 text-[var(--accent-primary)]" />,
      accentColor: 'text-[var(--accent-primary)]',
      itemIds: SMART_INPUT_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu) => (
        <div className="space-y-1.5">
          {SMART_INPUT_ITEM_IDS.map((itemId) =>
            renderToggleItemRow(itemId, scopePrefix, onItemContextMenu)
          )}
        </div>
      ),
    },

    // Card 8: Graduated Selection & Table ("智能编辑 - 选区与表格")
    {
      id: 'card:selection-table',
      category: 'smart-editing',
      title: '选区与表格',
      subtitle: '跟随工具栏、表格对齐与粘贴',
      keywords: '选中 鼠标跟随 工具栏 表格对齐 词汇高亮 智能粘贴 复制剥离',
      icon: <Compass className="w-3.5 h-3.5 text-[var(--accent-info)]" />,
      accentColor: 'text-[var(--accent-info)]',
      itemIds: SELECTION_TABLE_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu) => (
        <div className="space-y-1.5">
          {SELECTION_TABLE_ITEM_IDS.map((itemId) =>
            renderToggleItemRow(itemId, scopePrefix, onItemContextMenu)
          )}
        </div>
      ),
    },
  ];
}
