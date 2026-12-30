import React from 'react';
import type { Transition } from 'motion/react';
import { Cpu, Compass } from 'lucide-react';
import {
  CN_PUNCTUATION_ITEMS,
  DEFAULT_CN_PUNCT_RULES,
  TYPOGRAPHY_RULE_ITEMS,
  DEFAULT_TYPOGRAPHY_FORMAT_RULES,
} from '../../../utils/textHelpers';
import { SmoothCollapse } from '../../MotionPrimitives';
import { renderSearchableItemList } from '../SettingToggleRow';
import {
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SmartEditingPrefs,
  UpdatePrefFn,
} from '../types';

const SMART_INPUT_ITEM_IDS = [
  'item:cn-to-en-punct',
  'item:auto-format-on-save',
  'item:slash-command',
  'item:tag-autocomplete',
  'item:inline-math',
  'item:url-quick-open',
];

const SELECTION_TABLE_ITEM_IDS = [
  'item:selection-bar',
  'item:table-align',
  'item:table-toolbar',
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
  typographyDrawerOpen?: boolean;
  setTypographyDrawerOpen?: React.Dispatch<React.SetStateAction<boolean>>;
}

export function buildSmartEditingItems({
  smartEditing,
  darkMode,
  uiSpring,
  updatePref,
  punctDrawerOpen,
  setPunctDrawerOpen,
  typographyDrawerOpen = false,
  setTypographyDrawerOpen,
}: SmartEditingDomainParams): SettingItemDescriptor[] {
  const {
    expCnToEnPunctuation,
    cnPunctuationRules,
    typographyFormatRules,
    autoFormatOnSave,
    expSlashCommand,
    expTagAutocomplete,
    expInlineMath,
    expUrlQuickOpen,
    expSelectionBar,
    expTableAlign,
    expTableToolbar,
    expWordHighlight,
    expSmartPaste,
    expCleanCopy,
  } = smartEditing;

  const enabledPunctCount = CN_PUNCTUATION_ITEMS.filter(
    (item) => cnPunctuationRules[item.id] !== false
  ).length;
  const enabledTypographyCount = TYPOGRAPHY_RULE_ITEMS.filter(
    (item) => typographyFormatRules[item.id] !== false
  ).length;

  return [
    {
      id: 'item:cn-to-en-punct',
      cardId: 'card:smart-input',
      cardTitle: '标点与指令',
      category: 'smart-editing',
      label: '中英标点转换',
      desc: '输入中文标点自动转为英文',
      keywords: '中文 英文 标点 中文标点 英文标点 符号 转换 punctuation',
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
          <SmoothCollapse open={punctDrawerOpen} transition={uiSpring}>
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
                          ? 'bg-white/[0.03] text-[var(--text-muted)] hover:text-[#C4C7C5]'
                          : 'bg-black/[0.03] text-[var(--text-muted)] hover:text-[#1F1F1F]'
                      }`}
                    >
                      <span>{item.cnLabel}</span>
                      <span className="text-[11px]">→</span>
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
          </SmoothCollapse>
        </div>
      ),
    },
    {
      id: 'item:auto-format-on-save',
      cardId: 'card:smart-input',
      cardTitle: '标点与指令',
      category: 'smart-editing',
      label: '保存时自动整理排版',
      desc: '手动保存（Ctrl+S）前静默执行中英文盘古之白与结构规整，默认关闭',
      keywords: '保存 自动 整理 排版 盘古之白 空格 标题 空行 行尾 格式化 typography pangu format save',
      checked: autoFormatOnSave,
      onToggle: () => updatePref('smartEditing', 'autoFormatOnSave', (v) => !v),
      renderExtra: () => (
        <div className="pt-1">
          <div className="flex items-center justify-between">
            <button
              type="button"
              data-testid="typography-rules-drawer-toggle"
              onClick={() => setTypographyDrawerOpen?.((v) => !v)}
              className={`px-2 py-0.5 rounded-lg font-editorial-mono text-[11px] tabular-nums transition-colors cursor-pointer ${
                typographyDrawerOpen
                  ? 'bg-[color-mix(in_srgb,var(--accent-primary)_18%,transparent)] text-[var(--accent-primary)]'
                  : darkMode
                  ? 'bg-white/[0.06] text-[var(--text-muted)] hover:text-[#E3E3E3]'
                  : 'bg-black/[0.05] text-[#5F6368] hover:text-[#1F1F1F]'
              }`}
            >
              排版整理规则 {enabledTypographyCount}/{TYPOGRAPHY_RULE_ITEMS.length}
            </button>
          </div>
          <SmoothCollapse open={typographyDrawerOpen} transition={uiSpring}>
            <div
              data-testid="typography-rules-drawer"
              className={`p-2 rounded-xl space-y-1.5 mt-1.5 ${
                darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
              }`}
            >
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[11px] text-[var(--text-muted)]">
                  命令面板、选区排版与保存整理共用以下子规则
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      updatePref('smartEditing', 'typographyFormatRules', {
                        ...DEFAULT_TYPOGRAPHY_FORMAT_RULES,
                      })
                    }
                    className="px-1.5 py-0.5 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    全选
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const none: Record<string, boolean> = {};
                      for (const item of TYPOGRAPHY_RULE_ITEMS) {
                        none[item.id] = false;
                      }
                      updatePref('smartEditing', 'typographyFormatRules', none);
                    }}
                    className="px-1.5 py-0.5 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-danger)] hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    清空
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {TYPOGRAPHY_RULE_ITEMS.map((item) => {
                  const enabled = typographyFormatRules[item.id] !== false;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.desc}
                      data-testid={`typography-rule-${item.id}`}
                      aria-pressed={enabled}
                      onClick={() =>
                        updatePref('smartEditing', 'typographyFormatRules', (prev) => ({
                          ...prev,
                          [item.id]: !(prev[item.id] !== false),
                        }))
                      }
                      className={`px-2 py-1.5 rounded-lg text-left transition-colors cursor-pointer select-none ${
                        enabled
                          ? 'bg-[color-mix(in_srgb,var(--accent-primary)_16%,transparent)] text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--accent-primary)_42%,transparent)]'
                          : darkMode
                          ? 'bg-white/[0.03] text-[var(--text-muted)] hover:text-[#C4C7C5]'
                          : 'bg-black/[0.03] text-[var(--text-muted)] hover:text-[#1F1F1F]'
                      }`}
                    >
                      <div className="text-[11px] font-medium leading-tight flex items-center justify-between gap-1">
                        <span>{item.label}</span>
                        <span
                          className={`text-[11px] font-editorial-mono ${
                            enabled ? 'text-[var(--accent-primary)]' : 'opacity-60'
                          }`}
                        >
                          {enabled ? '开' : '关'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug line-clamp-1">
                        {item.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </SmoothCollapse>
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
      id: 'item:tag-autocomplete',
      cardId: 'card:smart-input',
      cardTitle: '标点与指令',
      category: 'smart-editing',
      label: '行内 # 标签自动补全',
      desc: '输入 # 弹出全库嵌套标签候选，支持输入 / 逐级筛选',
      keywords: '标签 自动补全 嵌套 tag autocomplete # 井号',
      checked: expTagAutocomplete,
      onToggle: () => updatePref('smartEditing', 'expTagAutocomplete', (v) => !v),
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
      keywords: '选中 鼠标 跟随 鼠标跟随 工具栏 selection toolbar',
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
      keywords: '表格 对齐 表格对齐 列宽 table align',
      checked: expTableAlign,
      onToggle: () => updatePref('smartEditing', 'expTableAlign', (v) => !v),
    },
    {
      id: 'item:table-toolbar',
      cardId: 'card:selection-table',
      cardTitle: '选区与表格',
      category: 'smart-editing',
      label: '表格浮动工具条',
      desc: '光标进入表格时在表头上方弹出行列与对齐工具条',
      keywords: '表格 浮动 工具条 悬浮 行列 对齐 table floating toolbar',
      checked: expTableToolbar,
      onToggle: () => updatePref('smartEditing', 'expTableToolbar', (v) => !v),
    },
    {
      id: 'item:word-highlight',
      cardId: 'card:selection-table',
      cardTitle: '选区与表格',
      category: 'smart-editing',
      label: '同词高亮',
      desc: '选中词汇时高亮全文相同词汇',
      keywords: '词汇 联动 高亮 词汇高亮 word highlight',
      checked: expWordHighlight,
      onToggle: () => updatePref('smartEditing', 'expWordHighlight', (v) => !v),
    },
    {
      id: 'item:smart-paste',
      cardId: 'card:selection-table',
      cardTitle: '选区与表格',
      category: 'smart-editing',
      label: '智能粘贴',
      desc: '自动将网页、飞书、Notion 及公众号富文本转为 Markdown，支持单网址转链接与空行合并（Ctrl/Cmd+Shift+V 可粘贴纯文本）',
      keywords: '智能 粘贴 富文本 网页 飞书 Notion 公众号 HTML Markdown 链接 空行 纯文本 smart paste html markdown',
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
      keywords: '复制 去除 剥离 复制剥离 clean copy markdown',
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
      subtitle: '输入辅助与快捷指令',
      keywords: '智能编辑 输入 快捷指令 smart editing input',
      icon: <Cpu className="w-3.5 h-3.5 text-[var(--accent-primary)]" />,
      accentColor: 'text-[var(--accent-primary)]',
      itemIds: SMART_INPUT_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu, searchContext) =>
        renderSearchableItemList(
          SMART_INPUT_ITEM_IDS,
          renderToggleItemRow,
          scopePrefix,
          onItemContextMenu,
          searchContext,
          'space-y-1.5'
        ),
    },

    // Card 8: Graduated Selection & Table ("智能编辑 - 选区与表格")
    {
      id: 'card:selection-table',
      category: 'smart-editing',
      title: '选区与表格',
      subtitle: '选区增强、表格辅助与剪贴板',
      keywords: '智能编辑 选区 剪贴板 编辑增强 smart editing selection',
      icon: <Compass className="w-3.5 h-3.5 text-[var(--accent-info)]" />,
      accentColor: 'text-[var(--accent-info)]',
      itemIds: SELECTION_TABLE_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu, searchContext) =>
        renderSearchableItemList(
          SELECTION_TABLE_ITEM_IDS,
          renderToggleItemRow,
          scopePrefix,
          onItemContextMenu,
          searchContext,
          'space-y-1.5'
        ),
    },
  ];
}
