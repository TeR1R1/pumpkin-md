import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, Reorder } from 'motion/react';
import {
  SlidersHorizontal,
  Type,
  Minus,
  Plus,
  Palette,
  Wand2,
  Sparkles,
  Search,
  Keyboard,
  Download,
  LayoutTemplate,
  Maximize2,
  Pin,
  PinOff,
  GripVertical,
  RotateCcw,
  ArrowLeft,
  MousePointerClick,
  Cpu,
  Volume2,
  Compass,
  X,
  Check,
} from 'lucide-react';
import {
  FontStyleId,
  ColorPresetId,
  AnimPresetId,
  PageTransitionStyleId,
  MdCollapseStyleId,
  KeySoundProfileId,
  TableVisualStyleId,
  CodeBlockStyleId,
  QuoteBlockStyleId,
  CaretStyleId,
  SemanticPalette,
  OpenFileTab,
} from '../types/editor';
import { DARK_PALETTES } from '../theme';
import { playKeySound, resetKeySoundTimer } from '../utils/soundEngine';
import {
  CN_PUNCTUATION_ITEMS,
  DEFAULT_CN_PUNCT_RULES,
  AUTO_PAIR_ITEMS,
  DEFAULT_AUTO_PAIR_RULES,
} from '../utils/textHelpers';
import { MacSwitch } from '../utils/markdownRenderer';

export const DEFAULT_PINNED_QUICK_SETTING_IDS = [
  'card:font-family',
  'card:typography-scale',
  'card:color-preset',
  'card:component-styles',
];

export type SettingsCategoryId =
  | 'all'
  | 'typography'
  | 'appearance'
  | 'animation'
  | 'cursor-motion'
  | 'smart-editing'
  | 'workspace'
  | 'experimental';

export interface SettingsSharedProps {
  controlCenterOpen: boolean;
  setControlCenterOpen: React.Dispatch<React.SetStateAction<boolean>>;
  settingsMaximized: boolean;
  setSettingsMaximized: React.Dispatch<React.SetStateAction<boolean>>;
  pinnedQuickSettingIds: string[];
  setPinnedQuickSettingIds: React.Dispatch<React.SetStateAction<string[]>>;
  togglePinQuickSetting: (settingId: string) => void;
  showToast: (msg: string) => void;
  pageTransitionVariants?: any;
  darkMode: boolean;
  setDarkMode: React.Dispatch<React.SetStateAction<boolean>>;
  uiPopoverTransition: any;
  uiSpring: any;
  fontStyle: FontStyleId;
  setFontStyle: React.Dispatch<React.SetStateAction<FontStyleId>>;
  fontSize: number;
  setFontSize: React.Dispatch<React.SetStateAction<number>>;
  lineHeight: number;
  setLineHeight: React.Dispatch<React.SetStateAction<number>>;
  codeBlockLineHeight: number;
  setCodeBlockLineHeight: React.Dispatch<React.SetStateAction<number>>;
  colorPreset: ColorPresetId;
  setColorPreset: React.Dispatch<React.SetStateAction<ColorPresetId>>;
  activePalette: SemanticPalette;
  animPreset: AnimPresetId;
  setAnimPreset: React.Dispatch<React.SetStateAction<AnimPresetId>>;
  animStiffness: number;
  setAnimStiffness: React.Dispatch<React.SetStateAction<number>>;
  animDamping: number;
  setAnimDamping: React.Dispatch<React.SetStateAction<number>>;
  animDurationScale: number;
  setAnimDurationScale: React.Dispatch<React.SetStateAction<number>>;
  pageTransitionStyle: PageTransitionStyleId;
  setPageTransitionStyle: React.Dispatch<React.SetStateAction<PageTransitionStyleId>>;
  mdCollapseStyle: MdCollapseStyleId;
  setMdCollapseStyle: React.Dispatch<React.SetStateAction<MdCollapseStyleId>>;
  tableVisualStyle: TableVisualStyleId;
  setTableVisualStyle: React.Dispatch<React.SetStateAction<TableVisualStyleId>>;
  codeBlockStyle: CodeBlockStyleId;
  setCodeBlockStyle: React.Dispatch<React.SetStateAction<CodeBlockStyleId>>;
  codeBlockIndent: number;
  setCodeBlockIndent: React.Dispatch<React.SetStateAction<number>>;
  quoteBlockStyle: QuoteBlockStyleId;
  setQuoteBlockStyle: React.Dispatch<React.SetStateAction<QuoteBlockStyleId>>;
  liveMarkdown: boolean;
  setLiveMarkdown: React.Dispatch<React.SetStateAction<boolean>>;
  expTypewriterScroll: boolean;
  setExpTypewriterScroll: React.Dispatch<React.SetStateAction<boolean>>;
  expFocusDimming: boolean;
  setExpFocusDimming: React.Dispatch<React.SetStateAction<boolean>>;
  expKeySound: boolean;
  setExpKeySound: React.Dispatch<React.SetStateAction<boolean>>;
  keySoundProfile: KeySoundProfileId;
  setKeySoundProfile: React.Dispatch<React.SetStateAction<KeySoundProfileId>>;
  keySoundVolume: number;
  setKeySoundVolume: React.Dispatch<React.SetStateAction<number>>;
  showOutlineRail: boolean;
  setShowOutlineRail: React.Dispatch<React.SetStateAction<boolean>>;
  zenWidth: boolean;
  setZenWidth: React.Dispatch<React.SetStateAction<boolean>>;
  showLineNumbers: boolean;
  setShowLineNumbers: React.Dispatch<React.SetStateAction<boolean>>;
  autoPair: boolean;
  setAutoPair: React.Dispatch<React.SetStateAction<boolean>>;
  autoPairRules: Record<string, boolean>;
  setAutoPairRules: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  expSelectionBar: boolean;
  setExpSelectionBar: React.Dispatch<React.SetStateAction<boolean>>;
  expSlashCommand: boolean;
  setExpSlashCommand: React.Dispatch<React.SetStateAction<boolean>>;
  expInlineMath: boolean;
  setExpInlineMath: React.Dispatch<React.SetStateAction<boolean>>;
  expWordHighlight: boolean;
  setExpWordHighlight: React.Dispatch<React.SetStateAction<boolean>>;
  expUrlQuickOpen: boolean;
  setExpUrlQuickOpen: React.Dispatch<React.SetStateAction<boolean>>;
  expSmartPaste: boolean;
  setExpSmartPaste: React.Dispatch<React.SetStateAction<boolean>>;
  expSplitView: boolean;
  setExpSplitView: React.Dispatch<React.SetStateAction<boolean>>;
  expPushAnim: boolean;
  setExpPushAnim: React.Dispatch<React.SetStateAction<boolean>>;
  pushAnimTyping: boolean;
  setPushAnimTyping: React.Dispatch<React.SetStateAction<boolean>>;
  pushAnimDelete: boolean;
  setPushAnimDelete: React.Dispatch<React.SetStateAction<boolean>>;
  pushAnimVertical: boolean;
  setPushAnimVertical: React.Dispatch<React.SetStateAction<boolean>>;
  pushAnimIndent: boolean;
  setPushAnimIndent: React.Dispatch<React.SetStateAction<boolean>>;
  pushAnimScale: number;
  setPushAnimScale: React.Dispatch<React.SetStateAction<number>>;
  pushAnimBounce: boolean;
  setPushAnimBounce: React.Dispatch<React.SetStateAction<boolean>>;
  expCleanCopy: boolean;
  setExpCleanCopy: React.Dispatch<React.SetStateAction<boolean>>;
  expTableAlign: boolean;
  setExpTableAlign: React.Dispatch<React.SetStateAction<boolean>>;
  expCnToEnPunctuation: boolean;
  setExpCnToEnPunctuation: React.Dispatch<React.SetStateAction<boolean>>;
  cnPunctuationRules: Record<string, boolean>;
  setCnPunctuationRules: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  expSmoothCaret: boolean;
  setExpSmoothCaret: React.Dispatch<React.SetStateAction<boolean>>;
  caretStyle: CaretStyleId;
  setCaretStyle: React.Dispatch<React.SetStateAction<CaretStyleId>>;
  expCaretTrail: boolean;
  setExpCaretTrail: React.Dispatch<React.SetStateAction<boolean>>;
  expCaretBeacon: boolean;
  setExpCaretBeacon: React.Dispatch<React.SetStateAction<boolean>>;
  setFindOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setShortcutsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  currentDoc: OpenFileTab | null;
}

interface PinContextMenuState {
  x: number;
  y: number;
  targetId: string;
  targetLabel: string;
  parentCardId?: string;
  parentCardLabel?: string;
}

interface SettingItemDescriptor {
  id: string;
  cardId: string;
  cardTitle: string;
  category: Exclude<SettingsCategoryId, 'all'>;
  label: string;
  desc: string;
  keywords: string;
  checked: boolean;
  onToggle: () => void;
  renderExtra?: (scopePrefix: string) => React.ReactNode;
}

interface SettingCardDescriptor {
  id: string;
  category: Exclude<SettingsCategoryId, 'all'>;
  title: string;
  subtitle: string;
  keywords: string;
  icon: React.ReactNode;
  accentColor: string;
  isExperimental?: boolean;
  itemIds?: string[];
  renderCardBody: (
    scopePrefix: string,
    onItemContextMenu?: (e: React.MouseEvent, item: SettingItemDescriptor) => void
  ) => React.ReactNode;
}

const CATEGORY_META: {
  id: SettingsCategoryId;
  label: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}[] = [
  { id: 'all', label: '全部', sub: '总览', icon: SlidersHorizontal, accent: 'text-[#A8C7FA]' },
  { id: 'typography', label: '字体排版', sub: '字族与行距', icon: Type, accent: 'text-[#A8C7FA]' },
  { id: 'appearance', label: '色彩样式', sub: '分色与组件', icon: Palette, accent: 'text-[#FDD663]' },
  { id: 'animation', label: '动画', sub: '曲线与过渡', icon: Wand2, accent: 'text-[#78D9EC]' },
  { id: 'cursor-motion', label: '光标动效', sub: '形态与脉冲', icon: MousePointerClick, accent: 'text-[#81C995]' },
  { id: 'smart-editing', label: '智能编辑', sub: '标点与指令', icon: Cpu, accent: 'text-[#A8C7FA]' },
  { id: 'workspace', label: '工作区', sub: '视图与音效', icon: Volume2, accent: 'text-[#FDD663]' },
  { id: 'experimental', label: '实验选项', sub: '测试功能', icon: Sparkles, accent: 'text-[#D7AEFB]' },
];

function useSettingsRegistry(
  props: SettingsSharedProps,
  punctDrawerOpen: boolean,
  setPunctDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>,
  autoPairDrawerOpen: boolean,
  setAutoPairDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
) {
  const {
    darkMode,
    setDarkMode,
    uiSpring,
    fontStyle,
    setFontStyle,
    fontSize,
    setFontSize,
    lineHeight,
    setLineHeight,
    codeBlockLineHeight,
    setCodeBlockLineHeight,
    colorPreset,
    setColorPreset,
    activePalette,
    animPreset,
    setAnimPreset,
    animStiffness,
    setAnimStiffness,
    animDamping,
    setAnimDamping,
    animDurationScale,
    setAnimDurationScale,
    pageTransitionStyle,
    setPageTransitionStyle,
    mdCollapseStyle,
    setMdCollapseStyle,
    tableVisualStyle,
    setTableVisualStyle,
    codeBlockStyle,
    setCodeBlockStyle,
    codeBlockIndent,
    setCodeBlockIndent,
    quoteBlockStyle,
    setQuoteBlockStyle,
    liveMarkdown,
    setLiveMarkdown,
    expTypewriterScroll,
    setExpTypewriterScroll,
    expFocusDimming,
    setExpFocusDimming,
    expKeySound,
    setExpKeySound,
    keySoundProfile,
    setKeySoundProfile,
    keySoundVolume,
    setKeySoundVolume,
    showOutlineRail,
    setShowOutlineRail,
    zenWidth,
    setZenWidth,
    showLineNumbers,
    setShowLineNumbers,
    autoPair,
    setAutoPair,
    autoPairRules,
    setAutoPairRules,
    expSelectionBar,
    setExpSelectionBar,
    expSlashCommand,
    setExpSlashCommand,
    expInlineMath,
    setExpInlineMath,
    expWordHighlight,
    setExpWordHighlight,
    expUrlQuickOpen,
    setExpUrlQuickOpen,
    expSmartPaste,
    setExpSmartPaste,
    expSplitView,
    setExpSplitView,
    expPushAnim,
    setExpPushAnim,
    pushAnimTyping,
    setPushAnimTyping,
    pushAnimDelete,
    setPushAnimDelete,
    pushAnimVertical,
    setPushAnimVertical,
    pushAnimIndent,
    setPushAnimIndent,
    pushAnimScale,
    setPushAnimScale,
    pushAnimBounce,
    setPushAnimBounce,
    expCleanCopy,
    setExpCleanCopy,
    expTableAlign,
    setExpTableAlign,
    expCnToEnPunctuation,
    setExpCnToEnPunctuation,
    cnPunctuationRules,
    setCnPunctuationRules,
    expSmoothCaret,
    setExpSmoothCaret,
    caretStyle,
    setCaretStyle,
    expCaretTrail,
    setExpCaretTrail,
    expCaretBeacon,
    setExpCaretBeacon,
    pinnedQuickSettingIds,
  } = props;

  const enabledPunctCount = CN_PUNCTUATION_ITEMS.filter(
    (item) => cnPunctuationRules[item.id] !== false
  ).length;

  const enabledAutoPairCount = AUTO_PAIR_ITEMS.filter(
    (item) => autoPairRules[item.id] !== false
  ).length;

  // 1. Individual Toggle Items Registry (can be pinned individually or rendered inside their parent card)
  const itemsMap = useMemo(() => {
    const list: SettingItemDescriptor[] = [
      // Graduated to Cursor & Motion ("光标动效")
      {
        id: 'item:smooth-caret',
        cardId: 'card:caret-engine',
        cardTitle: '光标动效',
        category: 'cursor-motion',
        label: '丝滑光标',
        desc: '平滑移动，支持竖线、方块与下划线',
        keywords: '光标 丝滑 竖线 方块 下划线 caret smooth cursor',
        checked: expSmoothCaret,
        onToggle: () => setExpSmoothCaret((v) => !v),
        renderExtra: (scopePrefix: string) => (
          <AnimatePresence initial={false}>
            {expSmoothCaret && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={uiSpring}
                className="overflow-hidden"
              >
                <div
                  className={`grid grid-cols-3 p-0.5 rounded-xl mt-1.5 ${
                    darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                  }`}
                >
                  {[
                    { id: 'bar' as CaretStyleId, label: '竖线' },
                    { id: 'block' as CaretStyleId, label: '方块' },
                    { id: 'underline' as CaretStyleId, label: '下划线' },
                  ].map((cs) => {
                    const active = caretStyle === cs.id;
                    return (
                      <button
                        key={cs.id}
                        type="button"
                        onClick={() => setCaretStyle(cs.id)}
                        className={`relative py-1 rounded-lg text-[10px] font-medium text-center cursor-pointer transition-colors ${
                          active
                            ? darkMode
                              ? 'text-[#062E6F]'
                              : 'text-white'
                            : 'text-[#8E918F] hover:text-[#E3E3E3]'
                        }`}
                      >
                        {active && (
                          <motion.div
                            layoutId={`${scopePrefix}-caretStylePill`}
                            transition={uiSpring}
                            className={`absolute inset-0 rounded-lg ${
                              darkMode ? 'bg-[#81C995]' : 'bg-[#0B57D0]'
                            }`}
                          />
                        )}
                        <span className="relative z-10">{cs.label}</span>
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        ),
      },
      {
        id: 'item:caret-trail',
        cardId: 'card:caret-engine',
        cardTitle: '光标动效',
        category: 'cursor-motion',
        label: '彗星拖尾',
        desc: '移动或跨行时显示残影轨迹',
        keywords: '光标 彗星 残影 拖尾 trail',
        checked: expCaretTrail,
        onToggle: () => setExpCaretTrail((v) => !v),
      },
      {
        id: 'item:caret-beacon',
        cardId: 'card:caret-engine',
        cardTitle: '光标动效',
        category: 'cursor-motion',
        label: '聚光脉冲',
        desc: '光标微光聚焦与跨行定位光环',
        keywords: '光标 聚光灯 脉冲 声呐 beacon',
        checked: expCaretBeacon,
        onToggle: () => setExpCaretBeacon((v) => !v),
      },

      // Graduated to Smart Editing ("智能编辑")
      {
        id: 'item:cn-to-en-punct',
        cardId: 'card:smart-input',
        cardTitle: '标点与指令',
        category: 'smart-editing',
        label: '中英标点转换',
        desc: '输入中文标点自动转为英文',
        keywords: '中文 英文 标点 符号 转换 punctuation',
        checked: expCnToEnPunctuation,
        onToggle: () => setExpCnToEnPunctuation((v) => !v),
        renderExtra: () => (
          <div className="pt-1">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setPunctDrawerOpen((v) => !v)}
                className={`px-2 py-0.5 rounded-md font-editorial-mono text-[10px] transition-colors cursor-pointer ${
                  punctDrawerOpen
                    ? darkMode
                      ? 'bg-[#A8C7FA]/25 text-[#A8C7FA]'
                      : 'bg-blue-100 text-blue-800'
                    : darkMode
                    ? 'bg-white/[0.06] text-[#8E918F] hover:text-[#E3E3E3]'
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
                      <span className="text-[10px] text-[#8E918F]">点击符号开关转换</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setCnPunctuationRules({ ...DEFAULT_CN_PUNCT_RULES })}
                          className="px-1.5 py-0.5 rounded text-[10px] text-[#8E918F] hover:text-[#A8C7FA] hover:bg-white/[0.06] cursor-pointer"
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
                            setCnPunctuationRules(syntaxOnly);
                          }}
                          title="仅转换括号、反引号、波浪号、竖线等 Markdown 语法标点，保留中文逗号句号"
                          className="px-1.5 py-0.5 rounded text-[10px] text-[#8E918F] hover:text-[#A8C7FA] hover:bg-white/[0.06] cursor-pointer"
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
                            setCnPunctuationRules(none);
                          }}
                          className="px-1.5 py-0.5 rounded text-[10px] text-[#8E918F] hover:text-[#F28B82] hover:bg-white/[0.06] cursor-pointer"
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
                              setCnPunctuationRules((prev) => ({
                                ...prev,
                                [item.id]: !(prev[item.id] !== false),
                              }))
                            }
                            className={`h-6 px-1 rounded-lg font-editorial-mono text-[10px] flex items-center justify-center gap-0.5 transition-all cursor-pointer select-none ${
                              enabled
                                ? darkMode
                                  ? 'bg-[#A8C7FA]/20 text-[#E3E3E3] ring-1 ring-[#A8C7FA]/45'
                                  : 'bg-[#0B57D0] text-white'
                                : darkMode
                                ? 'bg-white/[0.03] text-[#8E918F]/45 hover:text-[#8E918F]'
                                : 'bg-black/[0.03] text-black/30 hover:text-black/60'
                            }`}
                          >
                            <span>{item.cnLabel}</span>
                            <span className="opacity-45 text-[8px]">→</span>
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
        onToggle: () => setExpSlashCommand((v) => !v),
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
        onToggle: () => setExpInlineMath((v) => !v),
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
        onToggle: () => setExpUrlQuickOpen((v) => !v),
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
        onToggle: () => setExpSelectionBar((v) => !v),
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
        onToggle: () => setExpTableAlign((v) => !v),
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
        onToggle: () => setExpWordHighlight((v) => !v),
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
        onToggle: () => setExpSmartPaste((v) => !v),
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
        onToggle: () => setExpCleanCopy((v) => !v),
      },

      // Core Workspace ("工作区")
      {
        id: 'item:live-markdown',
        cardId: 'card:core-workspace',
        cardTitle: '阅读与视图',
        category: 'workspace',
        label: '即时渲染',
        desc: '自动渲染样式并隐藏非活动行语法符',
        keywords: '即时 markdown 渲染 live',
        checked: liveMarkdown,
        onToggle: () => setLiveMarkdown((v) => !v),
      },
      {
        id: 'item:typewriter-scroll',
        cardId: 'card:core-workspace',
        cardTitle: '阅读与视图',
        category: 'workspace',
        label: '打字机滚动',
        desc: '打字时保持当前行居中',
        keywords: '打字机 居中 滚动 typewriter scroll',
        checked: expTypewriterScroll,
        onToggle: () => setExpTypewriterScroll((v) => !v),
      },
      {
        id: 'item:focus-dimming',
        cardId: 'card:core-workspace',
        cardTitle: '阅读与视图',
        category: 'workspace',
        label: '当前行聚焦',
        desc: '压暗非活动段落',
        keywords: '当前行 专注 高亮 focus dimming',
        checked: expFocusDimming,
        onToggle: () => setExpFocusDimming((v) => !v),
      },
      {
        id: 'item:outline-rail',
        cardId: 'card:core-workspace',
        cardTitle: '阅读与视图',
        category: 'workspace',
        label: '右侧大纲',
        desc: '右侧显示章节刻度，悬停展开大纲',
        keywords: '大纲 导览 章节 outline rail',
        checked: showOutlineRail,
        onToggle: () => setShowOutlineRail((v) => !v),
      },
      {
        id: 'item:zen-width',
        cardId: 'card:core-workspace',
        cardTitle: '阅读与视图',
        category: 'workspace',
        label: '居中页宽',
        desc: '限制正文最大阅读列宽',
        keywords: '居中 页宽 阅读 zen width',
        checked: zenWidth,
        onToggle: () => setZenWidth((v) => !v),
      },
      {
        id: 'item:line-numbers',
        cardId: 'card:core-workspace',
        cardTitle: '阅读与视图',
        category: 'workspace',
        label: '显示行号',
        desc: '左侧显示行号',
        keywords: '行号 line numbers',
        checked: showLineNumbers,
        onToggle: () => setShowLineNumbers((v) => !v),
      },
      {
        id: 'item:auto-pair',
        cardId: 'card:core-workspace',
        cardTitle: '阅读与视图',
        category: 'workspace',
        label: '括号与标点配对',
        desc: '自动补全右半边符号，支持选区包裹',
        keywords: '括号 标点 自动配对 auto pair',
        checked: autoPair,
        onToggle: () => setAutoPair((v) => !v),
        renderExtra: () => (
          <div className="pt-1">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setAutoPairDrawerOpen((v) => !v)}
                className={`px-2 py-0.5 rounded-md font-editorial-mono text-[10px] transition-colors cursor-pointer ${
                  autoPairDrawerOpen
                    ? darkMode
                      ? 'bg-[#A8C7FA]/25 text-[#A8C7FA]'
                      : 'bg-blue-100 text-blue-800'
                    : darkMode
                    ? 'bg-white/[0.06] text-[#8E918F] hover:text-[#E3E3E3]'
                    : 'bg-black/[0.05] text-[#5F6368] hover:text-[#1F1F1F]'
                }`}
              >
                规则 {enabledAutoPairCount}/{AUTO_PAIR_ITEMS.length}
              </button>
            </div>
            <AnimatePresence initial={false}>
              {autoPairDrawerOpen && (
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
                      <span className="text-[10px] text-[#8E918F]">点击符号开关配对</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setAutoPairRules({ ...DEFAULT_AUTO_PAIR_RULES })}
                          className="px-1.5 py-0.5 rounded text-[10px] text-[#8E918F] hover:text-[#A8C7FA] hover:bg-white/[0.06] cursor-pointer"
                        >
                          全选
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const enOnly: Record<string, boolean> = {};
                            for (const item of AUTO_PAIR_ITEMS) {
                              enOnly[item.id] = item.category === 'en';
                            }
                            setAutoPairRules(enOnly);
                          }}
                          className="px-1.5 py-0.5 rounded text-[10px] text-[#8E918F] hover:text-[#A8C7FA] hover:bg-white/[0.06] cursor-pointer"
                        >
                          仅英文
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const none: Record<string, boolean> = {};
                            for (const item of AUTO_PAIR_ITEMS) {
                              none[item.id] = false;
                            }
                            setAutoPairRules(none);
                          }}
                          className="px-1.5 py-0.5 rounded text-[10px] text-[#8E918F] hover:text-[#F28B82] hover:bg-white/[0.06] cursor-pointer"
                        >
                          清空
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-5 gap-1">
                      {AUTO_PAIR_ITEMS.map((item) => {
                        const enabled = autoPairRules[item.id] !== false;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            title={item.title}
                            onClick={() =>
                              setAutoPairRules((prev) => ({
                                ...prev,
                                [item.id]: !(prev[item.id] !== false),
                              }))
                            }
                            className={`h-6 px-1 rounded-lg font-editorial-mono text-[10px] flex items-center justify-center transition-all cursor-pointer select-none ${
                              enabled
                                ? darkMode
                                  ? 'bg-[#A8C7FA]/20 text-[#E3E3E3]'
                                  : 'bg-[#0B57D0] text-white'
                                : darkMode
                                ? 'bg-white/[0.03] text-[#8E918F]/45 hover:text-[#8E918F]'
                                : 'bg-black/[0.03] text-black/30 hover:text-black/60'
                            }`}
                          >
                            <span>{item.label}</span>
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
        id: 'item:dark-mode',
        cardId: 'card:core-workspace',
        cardTitle: '阅读与视图',
        category: 'workspace',
        label: '深色外观',
        desc: '切换深色与浅色主题',
        keywords: '深色 浅色 外观 主题 dark mode theme',
        checked: darkMode,
        onToggle: () => setDarkMode((v) => !v),
      },
      {
        id: 'item:key-sound',
        cardId: 'card:key-sound',
        cardTitle: '按键音效',
        category: 'workspace',
        label: '按键音效',
        desc: '5 款音效，支持 1%~500% 音量调节',
        keywords: '按键 音效 机械键盘 麻将音 奶油轴 水滴音 sound',
        checked: expKeySound,
        onToggle: () => {
          setExpKeySound((v) => {
            if (!v) {
              resetKeySoundTimer();
              playKeySound('KeyA', keySoundProfile, keySoundVolume);
            }
            return !v;
          });
        },
        renderExtra: (scopePrefix: string) => (
          <AnimatePresence initial={false}>
            {expKeySound && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={uiSpring}
                className="overflow-hidden"
              >
                <div
                  className={`p-2.5 rounded-xl space-y-2.5 mt-1.5 ${
                    darkMode ? 'bg-[#131314]/70' : 'bg-black/[0.04]'
                  }`}
                >
                  <div className="grid grid-cols-5 gap-1">
                    {[
                      { id: 'thock' as KeySoundProfileId, label: '麻将音' },
                      { id: 'cream' as KeySoundProfileId, label: '奶油轴' },
                      { id: 'water' as KeySoundProfileId, label: '水滴音' },
                      { id: 'wood' as KeySoundProfileId, label: '木质音' },
                      { id: 'scissor' as KeySoundProfileId, label: '轻触音' },
                    ].map((sp) => {
                      const active = keySoundProfile === sp.id;
                      return (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() => {
                            setKeySoundProfile(sp.id);
                            resetKeySoundTimer();
                            playKeySound('KeyA', sp.id, keySoundVolume);
                          }}
                          className={`relative py-1.5 rounded-lg text-[11px] font-medium text-center cursor-pointer transition-colors ${
                            active
                              ? darkMode
                                ? 'text-[#062E6F]'
                                : 'text-white'
                              : 'text-[#8E918F] hover:text-[#E3E3E3]'
                          }`}
                        >
                          {active && (
                            <motion.div
                              layoutId={`${scopePrefix}-keySoundProfilePill`}
                              transition={uiSpring}
                              className={`absolute inset-0 rounded-lg ${
                                darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                              }`}
                            />
                          )}
                          <span className="relative z-10">{sp.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2.5 text-[11px]">
                    <span className="text-[#8E918F] shrink-0">音量</span>
                    <input
                      type="range"
                      min={0.1}
                      max={3.0}
                      step={0.05}
                      value={Math.min(3.0, keySoundVolume)}
                      onChange={(e) => {
                        const nextVol = Number(e.target.value);
                        setKeySoundVolume(nextVol);
                        resetKeySoundTimer();
                        playKeySound('KeyA', keySoundProfile, nextVol);
                      }}
                      className="flex-1 h-1.5 rounded-lg appearance-none bg-white/10 accent-[#A8C7FA] cursor-pointer"
                    />
                    <div
                      className={`flex items-center rounded-md px-1.5 py-0.5 ${
                        darkMode ? 'bg-black/35' : 'bg-white/80'
                      }`}
                    >
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={Math.round(keySoundVolume * 100)}
                        onChange={(e) => {
                          const raw = Number(e.target.value);
                          if (Number.isNaN(raw)) return;
                          const clamped = Math.max(1, Math.min(500, raw));
                          const nextVol = Number((clamped / 100).toFixed(2));
                          setKeySoundVolume(nextVol);
                        }}
                        onBlur={() => {
                          resetKeySoundTimer();
                          playKeySound('KeyA', keySoundProfile, keySoundVolume);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                        title="输入 1 ~ 500 音量百分比"
                        className="no-spin w-9 bg-transparent font-editorial-mono text-[11px] text-[#A8C7FA] text-right outline-none"
                      />
                      <span className="font-editorial-mono text-[10px] text-[#8E918F] ml-0.5 select-none">
                        %
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        ),
      },

      // Remaining Experimental Options ("实验选项")
      {
        id: 'item:push-anim',
        cardId: 'card:experimental-lab',
        cardTitle: '实验选项',
        category: 'experimental',
        label: '文字移动动画',
        desc: '输入、退格、跨行与缩进过渡',
        keywords: '文字 移动 撑开 顶开 退格 删除 动画 回车 空格 缩进 push animation',
        checked: expPushAnim,
        onToggle: () => setExpPushAnim((v) => !v),
        renderExtra: (scopePrefix: string) => (
          <AnimatePresence initial={false}>
            {expPushAnim && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={uiSpring}
                className="overflow-hidden"
              >
                <div
                  className={`p-2 rounded-xl space-y-2 mt-1.5 ${
                    darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
                  }`}
                >
                  {/* 4 sub-scenario pills */}
                  <div className="grid grid-cols-2 gap-1">
                    {[
                      {
                        id: 'typing',
                        label: '字符输入',
                        active: pushAnimTyping,
                        toggle: () => setPushAnimTyping((v) => !v),
                      },
                      {
                        id: 'delete',
                        label: '空格与退格',
                        active: pushAnimDelete,
                        toggle: () => setPushAnimDelete((v) => !v),
                      },
                      {
                        id: 'vertical',
                        label: '跨行推移',
                        active: pushAnimVertical,
                        toggle: () => setPushAnimVertical((v) => !v),
                      },
                      {
                        id: 'indent',
                        label: '缩进滑动',
                        active: pushAnimIndent,
                        toggle: () => setPushAnimIndent((v) => !v),
                      },
                    ].map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={sub.toggle}
                        className={`px-2 py-1 rounded-lg text-[10px] font-medium flex items-center justify-between transition-colors cursor-pointer ${
                          sub.active
                            ? darkMode
                              ? 'bg-[#D7AEFB]/20 text-[#E3E3E3]'
                              : 'bg-[#0B57D0]/12 text-[#0B57D0]'
                            : darkMode
                            ? 'bg-white/[0.03] text-[#8E918F]/60 hover:text-[#8E918F]'
                            : 'bg-black/[0.03] text-black/40 hover:text-black/65'
                        }`}
                      >
                        <span>{sub.label}</span>
                        <span
                          className={`w-1.5 h-1.5 rounded-full transition-colors ${
                            sub.active
                              ? darkMode
                                ? 'bg-[#D7AEFB]'
                                : 'bg-[#0B57D0]'
                              : 'bg-white/15'
                          }`}
                        />
                      </button>
                    ))}
                  </div>

                  {/* Amplitude scale selector */}
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-[#8E918F]">幅度</span>
                    <div
                      className={`grid grid-cols-3 p-0.5 rounded-lg w-36 ${
                        darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                      }`}
                    >
                      {[
                        { v: 0.6, l: '0.6x' },
                        { v: 1.0, l: '1.0x' },
                        { v: 1.4, l: '1.4x' },
                      ].map((sc) => {
                        const active = pushAnimScale === sc.v;
                        return (
                          <button
                            key={sc.v}
                            type="button"
                            onClick={() => setPushAnimScale(sc.v)}
                            className={`relative py-0.5 rounded-md font-editorial-mono text-center cursor-pointer ${
                              active
                                ? darkMode
                                  ? 'text-[#2D0946]'
                                  : 'text-white'
                                : 'text-[#8E918F] hover:text-[#E3E3E3]'
                            }`}
                          >
                            {active && (
                              <motion.div
                                layoutId={`${scopePrefix}-pushAnimScalePill`}
                                transition={uiSpring}
                                className={`absolute inset-0 rounded-md ${
                                  darkMode ? 'bg-[#D7AEFB]' : 'bg-[#0B57D0]'
                                }`}
                              />
                            )}
                            <span className="relative z-10">{sc.l}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Curve style selector */}
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-[#8E918F]">曲线</span>
                    <div
                      className={`grid grid-cols-2 p-0.5 rounded-lg w-36 ${
                        darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                      }`}
                    >
                      {[
                        { v: false, l: '平滑' },
                        { v: true, l: '微弹' },
                      ].map((cv) => {
                        const active = pushAnimBounce === cv.v;
                        return (
                          <button
                            key={String(cv.v)}
                            type="button"
                            onClick={() => setPushAnimBounce(cv.v)}
                            className={`relative py-0.5 rounded-md font-medium text-center cursor-pointer ${
                              active
                                ? darkMode
                                  ? 'text-[#2D0946]'
                                  : 'text-white'
                                : 'text-[#8E918F] hover:text-[#E3E3E3]'
                            }`}
                          >
                            {active && (
                              <motion.div
                                layoutId={`${scopePrefix}-pushAnimCurvePill`}
                                transition={uiSpring}
                                className={`absolute inset-0 rounded-md ${
                                  darkMode ? 'bg-[#D7AEFB]' : 'bg-[#0B57D0]'
                                }`}
                              />
                            )}
                            <span className="relative z-10">{cv.l}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        ),
      },
      {
        id: 'item:split-view',
        cardId: 'card:experimental-lab',
        cardTitle: '实验选项',
        category: 'experimental',
        label: '双栏对照',
        desc: '右侧并排开启对照文档窗口',
        keywords: '双栏 对照 分屏 参考 split view',
        checked: expSplitView,
        onToggle: () => setExpSplitView((v) => !v),
      },
    ];

    const map: Record<string, SettingItemDescriptor> = {};
    for (const item of list) {
      map[item.id] = item;
    }
    return map;
  }, [
    darkMode,
    uiSpring,
    expSmoothCaret,
    caretStyle,
    expCaretTrail,
    expCaretBeacon,
    expCnToEnPunctuation,
    punctDrawerOpen,
    enabledPunctCount,
    cnPunctuationRules,
    expSlashCommand,
    expInlineMath,
    expUrlQuickOpen,
    expSelectionBar,
    expTableAlign,
    expWordHighlight,
    expSmartPaste,
    expCleanCopy,
    liveMarkdown,
    expTypewriterScroll,
    expFocusDimming,
    showOutlineRail,
    zenWidth,
    showLineNumbers,
    autoPair,
    autoPairDrawerOpen,
    enabledAutoPairCount,
    autoPairRules,
    expKeySound,
    keySoundProfile,
    keySoundVolume,
    expPushAnim,
    pushAnimTyping,
    pushAnimDelete,
    pushAnimVertical,
    pushAnimIndent,
    pushAnimScale,
    pushAnimBounce,
    expSplitView,
  ]);

  const renderToggleItemRow = (
    itemId: string,
    scopePrefix: string,
    onItemContextMenu?: (e: React.MouseEvent, item: SettingItemDescriptor) => void
  ) => {
    const item = itemsMap[itemId];
    if (!item) return null;
    const isItemPinned = pinnedQuickSettingIds.includes(item.id);
    return (
      <div
        key={item.id}
        onContextMenu={(e) => {
          if (onItemContextMenu) {
            e.preventDefault();
            e.stopPropagation();
            onItemContextMenu(e, item);
          }
        }}
        title="右键可将此单项独立固定/取消固定到右上角快捷设置"
        className={`group/item rounded-xl px-2 py-1.5 -mx-1 transition-colors ${
          darkMode ? 'hover:bg-white/[0.03]' : 'hover:bg-black/[0.025]'
        }`}
      >
        <div className="flex items-center justify-between gap-3 text-xs">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className={darkMode ? 'text-[#E3E3E3] font-medium' : 'text-[#1F1F1F] font-medium'}>
                {item.label}
              </span>
              {isItemPinned && (
                <span
                  title="已独立固定到右上角快捷设置"
                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-medium ${
                    darkMode
                      ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                      : 'bg-[#D3E3FD] text-[#0B57D0]'
                  }`}
                >
                  <Pin className="w-2.5 h-2.5" />
                  <span>快捷</span>
                </span>
              )}
            </div>
            {item.desc && (
              <div className="text-[10px] text-[#8E918F] leading-relaxed mt-0.5">
                {item.desc}
              </div>
            )}
          </div>
          <MacSwitch
            checked={item.checked}
            onChange={item.onToggle}
            darkMode={darkMode}
            transition={uiSpring}
          />
        </div>
        {item.renderExtra && item.renderExtra(scopePrefix)}
      </div>
    );
  };

  // 2. Setting Cards Registry
  const cardsList: SettingCardDescriptor[] = useMemo(
    () => [
      // Card 1: Font Family (Default Quick Setting #1)
      {
        id: 'card:font-family',
        category: 'typography',
        title: '字体',
        subtitle: '正文字族',
        keywords: '字体 苹方 雅黑 宋体 等宽 JetBrains font family',
        icon: <Type className="w-3.5 h-3.5 text-[#A8C7FA]" />,
        accentColor: 'text-[#A8C7FA]',
        renderCardBody: (scopePrefix: string) => (
          <div
            className={`grid grid-cols-3 p-1 rounded-xl ${
              darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
            }`}
          >
            {[
              { id: 'sans' as FontStyleId, label: '苹方雅黑', sub: '无衬线' },
              { id: 'serif' as FontStyleId, label: '人文雅宋', sub: '衬线' },
              { id: 'mono' as FontStyleId, label: 'JetBrains', sub: '等宽' },
            ].map((f) => {
              const active = fontStyle === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFontStyle(f.id)}
                  className={`relative py-2 px-1 rounded-lg text-center transition-colors duration-100 cursor-pointer font-medium ${
                    active
                      ? darkMode
                        ? 'text-[#062E6F]'
                        : 'text-white'
                      : darkMode
                      ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                      : 'text-[#444746] hover:text-[#1F1F1F]'
                  }`}
                >
                  {active && (
                    <motion.div
                      layoutId={`${scopePrefix}-fontFamilyPill`}
                      transition={uiSpring}
                      className={`absolute inset-0 rounded-lg ${
                        darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                      }`}
                    />
                  )}
                  <div className="relative z-10 text-xs">{f.label}</div>
                  <div className="relative z-10 text-[10px] opacity-75 mt-0.5">{f.sub}</div>
                </button>
              );
            })}
          </div>
        ),
      },

      // Card 2: Font Size & Line Height (Default Quick Setting #2)
      {
        id: 'card:typography-scale',
        category: 'typography',
        title: '字号与行距',
        subtitle: '字号与行高',
        keywords: '文字 大小 字号 行距 font size line height',
        icon: <SlidersHorizontal className="w-3.5 h-3.5 text-[#A8C7FA]" />,
        accentColor: 'text-[#A8C7FA]',
        renderCardBody: (scopePrefix: string) => (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#8E918F]">字号</span>
              <div className="flex items-center gap-1.5">
                <motion.button
                  whileTap={{ scale: 0.9 }}
                  type="button"
                  onClick={() => setFontSize((s) => Math.max(12, s - 1))}
                  className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </motion.button>
                <span className="text-xs font-editorial-mono w-12 text-center">
                  {fontSize}px
                </span>
                <motion.button
                  whileTap={{ scale: 0.9 }}
                  type="button"
                  onClick={() => setFontSize((s) => Math.min(36, s + 1))}
                  className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </motion.button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#8E918F]">行距</span>
              <div
                className={`grid grid-cols-4 p-0.5 rounded-xl w-44 ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[1.5, 1.8, 2.0, 2.2].map((lh) => {
                  const active = lineHeight === lh;
                  return (
                    <button
                      key={lh}
                      type="button"
                      onClick={() => setLineHeight(lh)}
                      className={`relative py-1 rounded-lg text-xs font-editorial-mono font-medium transition-colors duration-100 cursor-pointer text-center ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-lineHeightPill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{lh.toFixed(1)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#8E918F]">代码行距</span>
              <div
                className={`grid grid-cols-4 p-0.5 rounded-xl w-44 ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[1.3, 1.5, 1.7, 2.0].map((clh) => {
                  const active = codeBlockLineHeight === clh;
                  return (
                    <button
                      key={clh}
                      type="button"
                      onClick={() => setCodeBlockLineHeight(clh)}
                      className={`relative py-1 rounded-lg text-xs font-editorial-mono font-medium transition-colors duration-100 cursor-pointer text-center ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-codeLineHeightPill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#81C995]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{clh.toFixed(1)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ),
      },

      // Card 3: Functional Text Coloring Presets (Default Quick Setting #3)
      {
        id: 'card:color-preset',
        category: 'appearance',
        title: '文本分色',
        subtitle: '语义自动赋色',
        keywords: '颜色 分色 调色盘 主题 对话 标题 color palette preset',
        icon: <Palette className="w-3.5 h-3.5 text-[#FDD663]" />,
        accentColor: 'text-[#FDD663]',
        renderCardBody: (scopePrefix: string) => (
          <div>
            <div className="grid grid-cols-2 gap-1.5 mb-3">
              {(Object.keys(DARK_PALETTES) as ColorPresetId[]).map((pid) => {
                const p = DARK_PALETTES[pid];
                const active = colorPreset === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => setColorPreset(pid)}
                    className="relative p-2.5 rounded-xl text-left transition-colors cursor-pointer"
                  >
                    {active && (
                      <motion.div
                        layoutId={`${scopePrefix}-colorPresetCard`}
                        transition={uiSpring}
                        className={`absolute inset-0 rounded-xl ${
                          darkMode
                            ? 'bg-[#A8C7FA]/16 ring-1 ring-[#A8C7FA]'
                            : 'bg-[#D3E3FD] ring-1 ring-[#0B57D0]'
                        }`}
                      />
                    )}
                    <div className="relative z-10 text-xs font-medium">{p.name}</div>
                    <div className="relative z-10 flex items-center gap-1 mt-1.5">
                      {[
                        p.heading,
                        p.listMarker,
                        p.dialogue,
                        p.bracket,
                        p.label,
                        p.quote,
                      ].map((hex, i) => (
                        <span
                          key={i}
                          style={{ backgroundColor: hex }}
                          className="w-2.5 h-2.5 rounded-full"
                        />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-[11px] pt-1">
              <span style={{ color: activePalette.heading }}># 章节标题</span>
              <span style={{ color: activePalette.listMarker }}>- 列表序号</span>
              <span style={{ color: activePalette.dialogue }}>“对话引号”</span>
              <span style={{ color: activePalette.bracket }}>【书名重点】</span>
              <span style={{ color: activePalette.label }}>角色：标签</span>
              <span style={{ color: activePalette.aside }}>（括号备注）</span>
            </div>
          </div>
        ),
      },

      // Card 4: Component & Typography Styles (Default Quick Setting #4)
      {
        id: 'card:component-styles',
        category: 'appearance',
        title: '组件样式',
        subtitle: '代码、表格与引用',
        keywords: '排版 组件 代码块 表格 引用块 语法符 隐藏 斑马纹 终端',
        icon: <LayoutTemplate className="w-3.5 h-3.5 text-[#81C995]" />,
        accentColor: 'text-[#81C995]',
        renderCardBody: (scopePrefix: string) => (
          <div className="space-y-3">
            <div className="flex items-center justify-end -mt-1">
              <button
                type="button"
                onClick={() => {
                  setCodeBlockStyle('card');
                  setCodeBlockLineHeight(1.5);
                  setCodeBlockIndent(1);
                  setTableVisualStyle('minimal');
                  setQuoteBlockStyle('accent-bar');
                  setMdCollapseStyle('scale');
                }}
                className="text-[10px] text-[#8E918F] hover:text-[#A8C7FA] cursor-pointer"
              >
                重置
              </button>
            </div>

            {/* Code Block Visual Style */}
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8E918F]">代码块</span>
              <div
                className={`grid grid-cols-3 p-0.5 rounded-xl w-44 ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[
                  { id: 'card' as CodeBlockStyleId, label: '卡片' },
                  { id: 'minimal' as CodeBlockStyleId, label: '极简' },
                  { id: 'terminal' as CodeBlockStyleId, label: '终端' },
                ].map((cb) => {
                  const active = codeBlockStyle === cb.id;
                  return (
                    <button
                      key={cb.id}
                      type="button"
                      onClick={() => setCodeBlockStyle(cb.id)}
                      className={`relative py-1 rounded-lg text-[10px] font-medium text-center cursor-pointer ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-codeBlockStylePill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{cb.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Code Block Horizontal Indentation */}
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8E918F]">代码缩进</span>
              <div
                className={`grid grid-cols-4 p-0.5 rounded-xl w-44 ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[
                  { v: 0, l: '无' },
                  { v: 1, l: '1格' },
                  { v: 2, l: '2格' },
                  { v: 3, l: '3格' },
                ].map((ind) => {
                  const active = codeBlockIndent === ind.v;
                  return (
                    <button
                      key={ind.v}
                      type="button"
                      onClick={() => setCodeBlockIndent(ind.v)}
                      className={`relative py-1 rounded-lg text-[10px] font-medium text-center cursor-pointer ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-compCodeIndentPill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{ind.l}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Code Block Line Height */}
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8E918F]">代码行距</span>
              <div
                className={`grid grid-cols-4 p-0.5 rounded-xl w-44 ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[1.3, 1.5, 1.7, 2.0].map((clh) => {
                  const active = codeBlockLineHeight === clh;
                  return (
                    <button
                      key={clh}
                      type="button"
                      onClick={() => setCodeBlockLineHeight(clh)}
                      className={`relative py-1 rounded-lg text-[10px] font-editorial-mono font-medium text-center cursor-pointer ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-compCodeLineHeightPill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{clh.toFixed(1)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Table Visual Style */}
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8E918F]">表格</span>
              <div
                className={`grid grid-cols-3 p-0.5 rounded-xl w-44 ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[
                  { id: 'minimal' as TableVisualStyleId, label: '极简' },
                  { id: 'bordered' as TableVisualStyleId, label: '线框' },
                  { id: 'striped' as TableVisualStyleId, label: '斑马纹' },
                ].map((tb) => {
                  const active = tableVisualStyle === tb.id;
                  return (
                    <button
                      key={tb.id}
                      type="button"
                      onClick={() => setTableVisualStyle(tb.id)}
                      className={`relative py-1 rounded-lg text-[10px] font-medium text-center cursor-pointer ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-tableVisualStylePill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{tb.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quote Block Style */}
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8E918F]">引用块</span>
              <div
                className={`grid grid-cols-3 p-0.5 rounded-xl w-44 ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[
                  { id: 'accent-bar' as QuoteBlockStyleId, label: '竖线' },
                  { id: 'card' as QuoteBlockStyleId, label: '卡片' },
                  { id: 'editorial' as QuoteBlockStyleId, label: '书卷' },
                ].map((qb) => {
                  const active = quoteBlockStyle === qb.id;
                  return (
                    <button
                      key={qb.id}
                      type="button"
                      onClick={() => setQuoteBlockStyle(qb.id)}
                      className={`relative py-1 rounded-lg text-[10px] font-medium text-center cursor-pointer ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-quoteBlockStylePill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{qb.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Syntax Collapse Style */}
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8E918F]">语法隐藏</span>
              <div
                className={`grid grid-cols-2 p-0.5 rounded-xl w-44 ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[
                  { id: 'scale' as MdCollapseStyleId, label: '缩放' },
                  { id: 'fade' as MdCollapseStyleId, label: '渐隐' },
                ].map((mc) => {
                  const active = mdCollapseStyle === mc.id;
                  return (
                    <button
                      key={mc.id}
                      type="button"
                      onClick={() => setMdCollapseStyle(mc.id)}
                      className={`relative py-1 rounded-lg text-[10px] font-medium text-center cursor-pointer ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-mdCollapseStyleSectionPill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{mc.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ),
      },

      // Card 5: Animation Engine ("动画")
      {
        id: 'card:animation-engine',
        category: 'animation',
        title: '动画',
        subtitle: '曲线与速度',
        keywords: '动画 弹簧 弹性 平滑 快速 刚度 阻尼 页面切换 速度 animation spring',
        icon: <Wand2 className="w-3.5 h-3.5 text-[#78D9EC]" />,
        accentColor: 'text-[#78D9EC]',
        renderCardBody: (scopePrefix: string) => (
          <div className="space-y-3">
            <div className="flex items-center justify-end -mt-1">
              <button
                type="button"
                onClick={() => {
                  setAnimPreset('spring');
                  setAnimStiffness(860);
                  setAnimDamping(46);
                  setAnimDurationScale(1.0);
                  setPageTransitionStyle('slide');
                  setMdCollapseStyle('scale');
                }}
                className="text-[10px] text-[#8E918F] hover:text-[#A8C7FA] cursor-pointer"
              >
                重置
              </button>
            </div>

            <div>
              <div className="text-[11px] text-[#8E918F] mb-1.5">模式</div>
              <div
                className={`grid grid-cols-4 p-1 rounded-xl ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[
                  { id: 'spring' as AnimPresetId, label: '弹性' },
                  { id: 'smooth' as AnimPresetId, label: '平滑' },
                  { id: 'snappy' as AnimPresetId, label: '快速' },
                  { id: 'minimal' as AnimPresetId, label: '关闭' },
                ].map((ap) => {
                  const active = animPreset === ap.id;
                  return (
                    <button
                      key={ap.id}
                      type="button"
                      onClick={() => setAnimPreset(ap.id)}
                      className={`relative py-1.5 rounded-lg text-[11px] font-medium text-center transition-colors cursor-pointer ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-animPresetPill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{ap.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[11px] text-[#8E918F] mb-1.5">切换效果</div>
              <div
                className={`grid grid-cols-4 p-1 rounded-xl ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[
                  { id: 'slide' as PageTransitionStyleId, label: '位移' },
                  { id: 'scale' as PageTransitionStyleId, label: '缩放' },
                  { id: 'blur' as PageTransitionStyleId, label: '模糊' },
                  { id: 'fade' as PageTransitionStyleId, label: '淡入' },
                ].map((ps) => {
                  const active = pageTransitionStyle === ps.id;
                  return (
                    <button
                      key={ps.id}
                      type="button"
                      onClick={() => setPageTransitionStyle(ps.id)}
                      className={`relative py-1.5 rounded-lg text-[11px] font-medium text-center transition-colors cursor-pointer ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-pageTransStylePill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#78D9EC]' : 'bg-[#00639B]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{ps.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {(animPreset === 'spring' || animPreset === 'snappy') && (
              <div className="space-y-2 pt-1">
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="text-[#8E918F]">刚度</span>
                    <span className="font-editorial-mono text-[#A8C7FA]">{animStiffness}</span>
                  </div>
                  <input
                    type="range"
                    min={300}
                    max={1200}
                    step={20}
                    value={animStiffness}
                    onChange={(e) => setAnimStiffness(Number(e.target.value))}
                    className="w-full h-1.5 rounded-lg appearance-none bg-white/10 accent-[#A8C7FA] cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="text-[#8E918F]">阻尼</span>
                    <span className="font-editorial-mono text-[#A8C7FA]">{animDamping}</span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={76}
                    step={2}
                    value={animDamping}
                    onChange={(e) => setAnimDamping(Number(e.target.value))}
                    className="w-full h-1.5 rounded-lg appearance-none bg-white/10 accent-[#A8C7FA] cursor-pointer"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-0.5">
              <span className="text-[11px] text-[#8E918F]">速度</span>
              <div
                className={`grid grid-cols-4 p-0.5 rounded-xl w-44 ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
              >
                {[
                  { v: 0.6, l: '0.6x' },
                  { v: 1.0, l: '1.0x' },
                  { v: 1.4, l: '1.4x' },
                  { v: 2.0, l: '2.0x' },
                ].map((d) => {
                  const active = animDurationScale === d.v;
                  return (
                    <button
                      key={d.v}
                      type="button"
                      onClick={() => setAnimDurationScale(d.v)}
                      className={`relative py-1 rounded-lg text-[11px] font-editorial-mono font-medium text-center cursor-pointer ${
                        active
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-white'
                          : 'text-[#8E918F] hover:text-[#E3E3E3]'
                      }`}
                    >
                      {active && (
                        <motion.div
                          layoutId={`${scopePrefix}-animSpeedPill`}
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                          }`}
                        />
                      )}
                      <span className="relative z-10">{d.l}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ),
      },

      // Card 6: Graduated Cursor & Motion ("光标动效")
      {
        id: 'card:caret-engine',
        category: 'cursor-motion',
        title: '光标动效',
        subtitle: '形态、拖尾与脉冲',
        keywords: '丝滑 物理 光标 形态 彗星 残影 聚光灯 脉冲 caret cursor',
        icon: <MousePointerClick className="w-3.5 h-3.5 text-[#81C995]" />,
        accentColor: 'text-[#81C995]',
        itemIds: ['item:smooth-caret', 'item:caret-trail', 'item:caret-beacon'],
        renderCardBody: (scopePrefix, onItemContextMenu) => (
          <div className="space-y-1.5">
            {['item:smooth-caret', 'item:caret-trail', 'item:caret-beacon'].map((itemId) =>
              renderToggleItemRow(itemId, scopePrefix, onItemContextMenu)
            )}
          </div>
        ),
      },

      // Card 7: Graduated Smart Input ("智能编辑 - 标点与指令")
      {
        id: 'card:smart-input',
        category: 'smart-editing',
        title: '标点与指令',
        subtitle: '标点转换、斜杠菜单与算式',
        keywords: '中文标点 英文标点 斜杠 菜单 算式 计算 网址 快捷操作',
        icon: <Cpu className="w-3.5 h-3.5 text-[#A8C7FA]" />,
        accentColor: 'text-[#A8C7FA]',
        itemIds: [
          'item:cn-to-en-punct',
          'item:slash-command',
          'item:inline-math',
          'item:url-quick-open',
        ],
        renderCardBody: (scopePrefix, onItemContextMenu) => (
          <div className="space-y-1.5">
            {[
              'item:cn-to-en-punct',
              'item:slash-command',
              'item:inline-math',
              'item:url-quick-open',
            ].map((itemId) => renderToggleItemRow(itemId, scopePrefix, onItemContextMenu))}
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
        icon: <Compass className="w-3.5 h-3.5 text-[#78D9EC]" />,
        accentColor: 'text-[#78D9EC]',
        itemIds: [
          'item:selection-bar',
          'item:table-align',
          'item:word-highlight',
          'item:smart-paste',
          'item:clean-copy',
        ],
        renderCardBody: (scopePrefix, onItemContextMenu) => (
          <div className="space-y-1.5">
            {[
              'item:selection-bar',
              'item:table-align',
              'item:word-highlight',
              'item:smart-paste',
              'item:clean-copy',
            ].map((itemId) => renderToggleItemRow(itemId, scopePrefix, onItemContextMenu))}
          </div>
        ),
      },

      // Card 9: Core Workspace View ("阅读与视图")
      {
        id: 'card:core-workspace',
        category: 'workspace',
        title: '阅读与视图',
        subtitle: '渲染、滚动、大纲与配对',
        keywords: '即时渲染 打字机 专注 大纲 页宽 行号 自动配对 深色外观',
        icon: <LayoutTemplate className="w-3.5 h-3.5 text-[#FDD663]" />,
        accentColor: 'text-[#FDD663]',
        itemIds: [
          'item:live-markdown',
          'item:typewriter-scroll',
          'item:focus-dimming',
          'item:outline-rail',
          'item:zen-width',
          'item:line-numbers',
          'item:auto-pair',
          'item:dark-mode',
        ],
        renderCardBody: (scopePrefix, onItemContextMenu) => (
          <div className="space-y-1">
            {[
              'item:live-markdown',
              'item:typewriter-scroll',
              'item:focus-dimming',
              'item:outline-rail',
              'item:zen-width',
              'item:line-numbers',
              'item:auto-pair',
              'item:dark-mode',
            ].map((itemId) => renderToggleItemRow(itemId, scopePrefix, onItemContextMenu))}
          </div>
        ),
      },

      // Card 10: Key Sound ("按键音效")
      {
        id: 'card:key-sound',
        category: 'workspace',
        title: '按键音效',
        subtitle: '音色与音量',
        keywords: '按键音效 机械键盘 麻将音 奶油轴 水滴音 木质音 音量',
        icon: <Volume2 className="w-3.5 h-3.5 text-[#FDD663]" />,
        accentColor: 'text-[#FDD663]',
        itemIds: ['item:key-sound'],
        renderCardBody: (scopePrefix, onItemContextMenu) => (
          <div>{renderToggleItemRow('item:key-sound', scopePrefix, onItemContextMenu)}</div>
        ),
      },

      // Card 11: Experimental Options ("实验选项")
      {
        id: 'card:experimental-lab',
        category: 'experimental',
        title: '实验选项',
        subtitle: '动效与对照视图',
        keywords: '实验 撑开 顶开 文字 动画 双栏 对照 参考 split view push experimental',
        icon: <Sparkles className="w-3.5 h-3.5 text-[#D7AEFB]" />,
        accentColor: 'text-[#D7AEFB]',
        isExperimental: true,
        itemIds: ['item:push-anim', 'item:split-view'],
        renderCardBody: (scopePrefix, onItemContextMenu) => (
          <div className="space-y-1.5">
            {['item:push-anim', 'item:split-view'].map((itemId) =>
              renderToggleItemRow(itemId, scopePrefix, onItemContextMenu)
            )}
          </div>
        ),
      },
    ],
    [
      darkMode,
      uiSpring,
      fontStyle,
      fontSize,
      lineHeight,
      codeBlockLineHeight,
      codeBlockIndent,
      colorPreset,
      activePalette,
      codeBlockStyle,
      tableVisualStyle,
      quoteBlockStyle,
      mdCollapseStyle,
      animPreset,
      pageTransitionStyle,
      animStiffness,
      animDamping,
      animDurationScale,
      itemsMap,
      pinnedQuickSettingIds,
    ]
  );

  const cardsMap = useMemo(() => {
    const map: Record<string, SettingCardDescriptor> = {};
    for (const c of cardsList) {
      map[c.id] = c;
    }
    return map;
  }, [cardsList]);

  return {
    itemsMap,
    cardsList,
    cardsMap,
    renderToggleItemRow,
  };
}

/**
 * Right-Top Compact Quick Settings Popover ("快捷设置")
 */
export function SettingsPopover(props: SettingsSharedProps) {
  const {
    controlCenterOpen,
    setControlCenterOpen,
    setSettingsMaximized,
    pinnedQuickSettingIds,
    setPinnedQuickSettingIds,
    togglePinQuickSetting,
    showToast,
    darkMode,
    uiPopoverTransition,
    uiSpring,
    setFindOpen,
    setShortcutsOpen,
    currentDoc,
  } = props;

  const [punctDrawerOpen, setPunctDrawerOpen] = useState<boolean>(false);
  const [autoPairDrawerOpen, setAutoPairDrawerOpen] = useState<boolean>(false);
  const [ctxMenu, setCtxMenu] = useState<PinContextMenuState | null>(null);

  const { itemsMap, cardsMap, renderToggleItemRow } = useSettingsRegistry(
    props,
    punctDrawerOpen,
    setPunctDrawerOpen,
    autoPairDrawerOpen,
    setAutoPairDrawerOpen
  );

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  const openQuickContextMenu = (
    e: React.MouseEvent,
    targetId: string,
    targetLabel: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.max(12, Math.min(window.innerWidth - 230, e.clientX));
    const y = Math.max(12, Math.min(window.innerHeight - 130, e.clientY));
    setCtxMenu({ x, y, targetId, targetLabel });
  };

  return (
    <>
      <AnimatePresence>
        {controlCenterOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.09 }}
              className="fixed inset-x-0 top-12 bottom-0 z-30"
              onClick={() => setControlCenterOpen(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -6 }}
              transition={uiPopoverTransition}
              style={{ transformOrigin: 'top right' }}
              className={`fixed top-14 right-6 z-40 w-96 max-h-[84vh] flex flex-col rounded-3xl p-4 shadow-2xl backdrop-blur-2xl ${
                darkMode
                  ? 'bg-[#1E1F20]/96 text-[#E3E3E3]'
                  : 'bg-white/96 text-[#1F1F1F]'
              }`}
            >
              {/* Header (Maximizing happens via the top-bar Settings button) */}
              <div className="flex items-center justify-between px-1 pb-2.5 shrink-0">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#A8C7FA]" />
                  <span className="text-xs font-semibold tracking-wide">快捷设置</span>
                </div>
              </div>

              {/* Reorderable Pinned Quick Settings List */}
              <div className="flex-1 overflow-y-auto pr-0.5 space-y-2.5 min-h-[120px]">
                {pinnedQuickSettingIds.length === 0 ? (
                  <div
                    className={`p-6 rounded-2xl text-center space-y-2 ${
                      darkMode ? 'bg-white/[0.03]' : 'bg-black/[0.03]'
                    }`}
                  >
                    <div className="text-xs text-[#8E918F]">暂无固定项</div>
                    <div className="text-[11px] text-[#8E918F]/70">
                      再次点击顶栏「最大化」，右键任意设置即可固定
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setPinnedQuickSettingIds([...DEFAULT_PINNED_QUICK_SETTING_IDS]);
                          showToast('已恢复默认固定项');
                        }}
                        className="px-2.5 py-1 rounded-xl text-xs bg-white/[0.08] hover:bg-white/[0.14] cursor-pointer"
                      >
                        恢复默认
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setControlCenterOpen(false);
                          setSettingsMaximized(true);
                        }}
                        className="px-2.5 py-1 rounded-xl text-xs bg-[#A8C7FA] text-[#062E6F] font-medium cursor-pointer"
                      >
                        打开设置中心
                      </button>
                    </div>
                  </div>
                ) : (
                  <Reorder.Group
                    axis="y"
                    values={pinnedQuickSettingIds}
                    onReorder={setPinnedQuickSettingIds}
                    className="space-y-2.5"
                  >
                    {pinnedQuickSettingIds.map((entryId) => {
                      const card = cardsMap[entryId];
                      if (card) {
                        return (
                          <Reorder.Item
                            key={entryId}
                            value={entryId}
                            transition={uiSpring}
                            whileDrag={{
                              scale: 1.02,
                              zIndex: 30,
                              boxShadow: '0 14px 32px rgba(0, 0, 0, 0.35)',
                            }}
                            onContextMenu={(e) =>
                              openQuickContextMenu(e, card.id, card.title)
                            }
                            className={`group/qcard relative p-3 rounded-2xl select-none ${
                              card.isExperimental
                                ? darkMode
                                  ? 'bg-[#D7AEFB]/[0.06]'
                                  : 'bg-purple-50/75'
                                : darkMode
                                ? 'bg-white/[0.04]'
                                : 'bg-black/[0.03]'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-2.5">
                              <div className="flex items-center gap-1.5 text-xs font-medium text-[#8E918F]">
                                {card.icon}
                                <span>{card.title}</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  title="取消固定"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    togglePinQuickSetting(card.id);
                                    showToast(`已移除「${card.title}」`);
                                  }}
                                  className="opacity-0 group-hover/qcard:opacity-100 p-1 rounded-lg hover:bg-white/10 text-[#8E918F] hover:text-[#F28B82] transition-opacity cursor-pointer"
                                >
                                  <PinOff className="w-3 h-3" />
                                </button>
                                <span
                                  title="上下拖动排序"
                                  className="p-1 text-[#8E918F]/50 group-hover/qcard:text-[#8E918F] cursor-grab active:cursor-grabbing"
                                >
                                  <GripVertical className="w-3.5 h-3.5" />
                                </span>
                              </div>
                            </div>
                            {card.renderCardBody('quick')}
                          </Reorder.Item>
                        );
                      }

                      const singleItem = itemsMap[entryId];
                      if (singleItem) {
                        return (
                          <Reorder.Item
                            key={entryId}
                            value={entryId}
                            transition={uiSpring}
                            whileDrag={{
                              scale: 1.02,
                              zIndex: 30,
                              boxShadow: '0 14px 32px rgba(0, 0, 0, 0.35)',
                            }}
                            onContextMenu={(e) =>
                              openQuickContextMenu(e, singleItem.id, singleItem.label)
                            }
                            className={`group/qitem relative p-3 rounded-2xl select-none ${
                              darkMode ? 'bg-white/[0.04]' : 'bg-black/[0.03]'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-[10px] font-editorial-mono text-[#8E918F]">
                                {singleItem.cardTitle}
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  title="取消固定"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    togglePinQuickSetting(singleItem.id);
                                    showToast(`已移除「${singleItem.label}」`);
                                  }}
                                  className="opacity-0 group-hover/qitem:opacity-100 p-1 rounded-lg hover:bg-white/10 text-[#8E918F] hover:text-[#F28B82] transition-opacity cursor-pointer"
                                >
                                  <PinOff className="w-3 h-3" />
                                </button>
                                <span
                                  title="上下拖动排序"
                                  className="p-1 text-[#8E918F]/50 group-hover/qitem:text-[#8E918F] cursor-grab active:cursor-grabbing"
                                >
                                  <GripVertical className="w-3.5 h-3.5" />
                                </span>
                              </div>
                            </div>
                            {renderToggleItemRow(singleItem.id, 'quick')}
                          </Reorder.Item>
                        );
                      }

                      return null;
                    })}
                  </Reorder.Group>
                )}
              </div>

              {/* Footer Utility Action Strip */}
              <div className="pt-2.5 mt-1 space-y-2 shrink-0">
                <div className="flex items-center justify-between gap-1.5">
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onClick={() => {
                      setFindOpen(true);
                      setControlCenterOpen(false);
                    }}
                    className={`flex-1 py-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                      darkMode
                        ? 'bg-white/[0.05] hover:bg-white/[0.1]'
                        : 'bg-black/[0.04] hover:bg-black/[0.08]'
                    }`}
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>查找替换</span>
                  </motion.button>
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onClick={() => {
                      setShortcutsOpen(true);
                      setControlCenterOpen(false);
                    }}
                    className={`flex-1 py-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                      darkMode
                        ? 'bg-white/[0.05] hover:bg-white/[0.1]'
                        : 'bg-black/[0.04] hover:bg-black/[0.08]'
                    }`}
                  >
                    <Keyboard className="w-3.5 h-3.5" />
                    <span>快捷键</span>
                  </motion.button>
                  {currentDoc && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() => {
                        const blob = new Blob([currentDoc.content], {
                          type: 'text/plain;charset=utf-8',
                        });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = currentDoc.name;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className={`py-2 px-3 rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer ${
                        darkMode
                          ? 'bg-white/[0.05] hover:bg-white/[0.1]'
                          : 'bg-black/[0.04] hover:bg-black/[0.08]'
                      }`}
                      title="导出当前文档"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </motion.button>
                  )}
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Portal Right-Click Menu for Quick Settings with Entrance & Exit Animation */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {ctxMenu && (
              <motion.div
                key="quick-settings-ctx-menu"
                initial={{ opacity: 0, scale: 0.94, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94, y: -4 }}
                transition={uiPopoverTransition}
                onMouseDown={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
                style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }}
                className={`fixed z-[130] w-52 p-1.5 rounded-2xl shadow-2xl backdrop-blur-2xl select-none ${
                  darkMode
                    ? 'bg-[#1E1F20]/96 text-[#E3E3E3]'
                    : 'bg-white/96 text-[#1F1F1F]'
                }`}
              >
                <div className="px-2.5 py-1 text-[10px] font-editorial-mono text-[#8E918F] truncate mb-0.5">
                  {ctxMenu.targetLabel}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    togglePinQuickSetting(ctxMenu.targetId);
                    showToast(`已移除「${ctxMenu.targetLabel}」`);
                    setCtxMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs text-[#F28B82] hover:bg-[#F28B82]/15 cursor-pointer"
                >
                  <PinOff className="w-3.5 h-3.5" />
                  <span>取消固定</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPinnedQuickSettingIds([...DEFAULT_PINNED_QUICK_SETTING_IDS]);
                    showToast('已恢复默认快捷项');
                    setCtxMenu(null);
                  }}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs cursor-pointer ${
                    darkMode ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.06]'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#8E918F]" />
                  <span>重置默认固定</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}

/**
 * Full-Canvas Maximized Settings View ("设置中心")
 * - Borderless tonal layout per 约束.md
 * - Entrance and exit animations on right-click context menu
 */
export function MaximizedSettingsView(props: SettingsSharedProps) {
  const {
    setSettingsMaximized,
    pinnedQuickSettingIds,
    setPinnedQuickSettingIds,
    togglePinQuickSetting,
    showToast,
    pageTransitionVariants,
    darkMode,
    uiSpring,
    uiPopoverTransition,
  } = props;

  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [punctDrawerOpen, setPunctDrawerOpen] = useState<boolean>(false);
  const [autoPairDrawerOpen, setAutoPairDrawerOpen] = useState<boolean>(false);
  const [ctxMenu, setCtxMenu] = useState<PinContextMenuState | null>(null);

  const { itemsMap, cardsList } = useSettingsRegistry(
    props,
    punctDrawerOpen,
    setPunctDrawerOpen,
    autoPairDrawerOpen,
    setAutoPairDrawerOpen
  );

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  const handleCardContextMenu = (e: React.MouseEvent, card: SettingCardDescriptor) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.max(12, Math.min(window.innerWidth - 260, e.clientX));
    const y = Math.max(12, Math.min(window.innerHeight - 160, e.clientY));
    setCtxMenu({
      x,
      y,
      targetId: card.id,
      targetLabel: card.title,
    });
  };

  const handleItemContextMenu = (e: React.MouseEvent, item: SettingItemDescriptor) => {
    const x = Math.max(12, Math.min(window.innerWidth - 260, e.clientX));
    const y = Math.max(12, Math.min(window.innerHeight - 190, e.clientY));
    setCtxMenu({
      x,
      y,
      targetId: item.id,
      targetLabel: item.label,
      parentCardId: item.cardId,
      parentCardLabel: item.cardTitle,
    });
  };

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cardsList.filter((card) => {
      if (activeCategory !== 'all' && card.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      if (
        card.title.toLowerCase().includes(q) ||
        card.subtitle.toLowerCase().includes(q) ||
        card.keywords.toLowerCase().includes(q)
      ) {
        return true;
      }
      if (card.itemIds) {
        return card.itemIds.some((id) => {
          const it = itemsMap[id];
          return (
            it &&
            (it.label.toLowerCase().includes(q) ||
              it.desc.toLowerCase().includes(q) ||
              it.keywords.toLowerCase().includes(q))
          );
        });
      }
      return false;
    });
  }, [cardsList, itemsMap, activeCategory, searchQuery]);

  return (
    <motion.main
      variants={pageTransitionVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      className="flex-1 h-full flex flex-col min-w-0 overflow-hidden select-none px-6 pb-4"
    >
      <div
        className={`flex-1 flex flex-col min-h-0 rounded-3xl overflow-hidden ${
          darkMode ? 'bg-[#17181A]' : 'bg-white/90 shadow-xs'
        }`}
      >
        {/* Top Search & Action Header (Borderless tonal header) */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 pt-4 pb-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                darkMode ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]' : 'bg-[#D3E3FD] text-[#0B57D0]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <h1 className="text-sm font-semibold tracking-tight">设置中心</h1>
          </div>

          {/* Search Input + Action Buttons */}
          <div className="flex items-center gap-2 flex-1 max-w-lg justify-end">
            <div
              className={`relative flex items-center flex-1 max-w-xs h-8 px-3 rounded-xl transition-colors ${
                darkMode
                  ? 'bg-[#121314]'
                  : 'bg-[#F1F4F9]'
              }`}
            >
              <Search className="w-3.5 h-3.5 text-[#8E918F] shrink-0 mr-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索设置..."
                className="w-full bg-transparent text-xs outline-none placeholder:text-[#8E918F]/70"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="p-0.5 rounded-full hover:bg-white/10 text-[#8E918F] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setPinnedQuickSettingIds([...DEFAULT_PINNED_QUICK_SETTING_IDS]);
                showToast('已重置默认快捷项');
              }}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                darkMode
                  ? 'bg-white/[0.05] hover:bg-white/[0.1] text-[#C4C7C5]'
                  : 'bg-black/[0.04] hover:bg-black/[0.08] text-[#444746]'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>重置固定</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsMaximized(false)}
              className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                darkMode
                  ? 'bg-[#A8C7FA] text-[#062E6F] hover:bg-[#BBD4FB]'
                  : 'bg-[#0B57D0] text-white hover:bg-[#0842A0]'
              }`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>返回</span>
            </button>
          </div>
        </div>

        {/* Main Body: Left Category Navigation Rail + Right Waterfall Masonry Grid */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Category Navigation Rail (Borderless tonal sidebar) */}
          <aside
            className={`w-48 shrink-0 p-3 flex flex-col justify-between overflow-y-auto ${
              darkMode ? 'bg-[#141516]/60' : 'bg-[#F3F6FB]/75'
            }`}
          >
            <div className="space-y-1">
              {CATEGORY_META.map((cat) => {
                const Icon = cat.icon;
                const active = activeCategory === cat.id;
                const count =
                  cat.id === 'all'
                    ? cardsList.length
                    : cardsList.filter((c) => c.category === cat.id).length;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setActiveCategory(cat.id)}
                    className={`relative w-full flex items-center justify-between px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                      active
                        ? darkMode
                          ? 'text-[#E3E3E3]'
                          : 'text-[#1F1F1F]'
                        : darkMode
                        ? 'text-[#8E918F] hover:text-[#C4C7C5] hover:bg-white/[0.03]'
                        : 'text-[#5F6368] hover:text-[#1F1F1F] hover:bg-black/[0.03]'
                    }`}
                  >
                    {active && (
                      <motion.div
                        layoutId="maximizedSettingsCategoryPill"
                        transition={uiSpring}
                        className={`absolute inset-0 rounded-xl ${
                          darkMode ? 'bg-white/[0.08]' : 'bg-white shadow-2xs'
                        }`}
                      />
                    )}
                    <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${cat.accent}`} />
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{cat.label}</div>
                        <div className="text-[10px] opacity-60 truncate">{cat.sub}</div>
                      </div>
                    </div>
                    <span className="relative z-10 text-[10px] font-editorial-mono opacity-55">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Concise Bottom Tip */}
            <div
              className={`p-2.5 rounded-xl text-[10px] leading-relaxed ${
                darkMode
                  ? 'bg-white/[0.025] text-[#8E918F]'
                  : 'bg-black/[0.025] text-[#5F6368]'
              }`}
            >
              右键任意卡片或开关可固定至快捷设置
            </div>
          </aside>

          {/* Right Multi-Column Waterfall Masonry Grid */}
          <div className="flex-1 overflow-y-auto p-5">
            {filteredCards.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-center space-y-2">
                <Search className="w-6 h-6 text-[#8E918F]/50" />
                <div className="text-xs font-medium text-[#8E918F]">
                  未找到「{searchQuery}」
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveCategory('all');
                  }}
                  className="px-3 py-1 rounded-xl text-xs bg-white/[0.06] hover:bg-white/[0.12] text-[#A8C7FA] cursor-pointer"
                >
                  清除筛选
                </button>
              </div>
            ) : (
              <div className="columns-1 lg:columns-2 2xl:columns-3 gap-4 space-y-4">
                {filteredCards.map((card) => {
                  const isCardPinned = pinnedQuickSettingIds.includes(card.id);
                  return (
                    <div
                      key={card.id}
                      onContextMenu={(e) => handleCardContextMenu(e, card)}
                      className={`break-inside-avoid rounded-2xl p-4 transition-colors ${
                        card.isExperimental
                          ? darkMode
                            ? 'bg-[#D7AEFB]/[0.05] hover:bg-[#D7AEFB]/[0.07]'
                            : 'bg-purple-50/70 hover:bg-purple-50'
                          : darkMode
                          ? 'bg-white/[0.03] hover:bg-white/[0.045]'
                          : 'bg-[#F4F7FC] hover:bg-[#EEF3FA]'
                      }`}
                    >
                      {/* Card Header (Borderless) */}
                      <div className="flex items-start justify-between gap-2 mb-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            {card.icon}
                            <span className="text-xs font-semibold tracking-wide">
                              {card.title}
                            </span>
                            {isCardPinned && (
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-medium ${
                                  darkMode
                                    ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                                    : 'bg-[#D3E3FD] text-[#0B57D0]'
                                }`}
                              >
                                <Pin className="w-2.5 h-2.5" />
                                <span>已固定</span>
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-[#8E918F] mt-0.5">
                            {card.subtitle}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePinQuickSetting(card.id);
                            showToast(
                              isCardPinned
                                ? `已取消固定「${card.title}」`
                                : `已固定「${card.title}」`
                            );
                          }}
                          title={isCardPinned ? '取消固定卡片' : '固定卡片至快捷设置'}
                          className={`p-1.5 rounded-xl text-[10px] transition-colors cursor-pointer shrink-0 ${
                            isCardPinned
                              ? darkMode
                                ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                                : 'bg-[#D3E3FD] text-[#0B57D0]'
                              : darkMode
                              ? 'text-[#8E918F] hover:bg-white/[0.08] hover:text-[#E3E3E3]'
                              : 'text-[#5F6368] hover:bg-black/[0.06] hover:text-[#1F1F1F]'
                          }`}
                        >
                          {isCardPinned ? (
                            <PinOff className="w-3.5 h-3.5" />
                          ) : (
                            <Pin className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      {/* Card Body */}
                      {card.renderCardBody('maximized', handleItemContextMenu)}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right-Click Context Menu Portal with Entrance & Exit Animation */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {ctxMenu && (
              <motion.div
                key="maximized-settings-ctx-menu"
                initial={{ opacity: 0, scale: 0.94, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94, y: -4 }}
                transition={uiPopoverTransition}
                onMouseDown={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
                style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }}
                className={`fixed z-[130] w-60 p-1.5 rounded-2xl shadow-2xl backdrop-blur-2xl select-none ${
                  darkMode
                    ? 'bg-[#1E1F20]/96 text-[#E3E3E3]'
                    : 'bg-white/96 text-[#1F1F1F]'
                }`}
              >
                <div className="px-2.5 py-1 text-[10px] font-editorial-mono text-[#8E918F] truncate mb-0.5">
                  {ctxMenu.targetLabel}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const currentlyPinned = pinnedQuickSettingIds.includes(ctxMenu.targetId);
                    togglePinQuickSetting(ctxMenu.targetId);
                    showToast(
                      currentlyPinned
                        ? `已移除「${ctxMenu.targetLabel}」`
                        : `已固定「${ctxMenu.targetLabel}」`
                    );
                    setCtxMenu(null);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer ${
                    darkMode ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.06]'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    {pinnedQuickSettingIds.includes(ctxMenu.targetId) ? (
                      <PinOff className="w-3.5 h-3.5 text-[#F28B82] shrink-0" />
                    ) : (
                      <Pin className="w-3.5 h-3.5 text-[#A8C7FA] shrink-0" />
                    )}
                    <span className="truncate">
                      {pinnedQuickSettingIds.includes(ctxMenu.targetId)
                        ? `取消固定「${ctxMenu.targetLabel}」`
                        : `固定「${ctxMenu.targetLabel}」`}
                    </span>
                  </span>
                  {pinnedQuickSettingIds.includes(ctxMenu.targetId) && (
                    <Check className="w-3 h-3 text-[#A8C7FA] shrink-0" />
                  )}
                </button>

                {ctxMenu.parentCardId && ctxMenu.parentCardLabel && (
                  <button
                    type="button"
                    onClick={() => {
                      const cardId = ctxMenu.parentCardId!;
                      const cardLabel = ctxMenu.parentCardLabel!;
                      const currentlyPinned = pinnedQuickSettingIds.includes(cardId);
                      togglePinQuickSetting(cardId);
                      showToast(
                        currentlyPinned
                          ? `已移除「${cardLabel}」卡片`
                          : `已固定「${cardLabel}」卡片`
                      );
                      setCtxMenu(null);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer mt-0.5 ${
                      darkMode ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.06]'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      {pinnedQuickSettingIds.includes(ctxMenu.parentCardId) ? (
                        <PinOff className="w-3.5 h-3.5 text-[#F28B82] shrink-0" />
                      ) : (
                        <LayoutTemplate className="w-3.5 h-3.5 text-[#81C995] shrink-0" />
                      )}
                      <span className="truncate">
                        {pinnedQuickSettingIds.includes(ctxMenu.parentCardId)
                          ? `取消固定「${ctxMenu.parentCardLabel}」卡片`
                          : `固定「${ctxMenu.parentCardLabel}」卡片`}
                      </span>
                    </span>
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </motion.main>
  );
}
