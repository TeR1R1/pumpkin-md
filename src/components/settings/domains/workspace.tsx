import React from 'react';
import type { Transition } from 'motion/react';
import { ArrowUpRight, Cloud, Info, LayoutTemplate, PanelTop, Volume2 } from 'lucide-react';
import type { CloudSyncController } from '../../../hooks/useCloudSync';
import { UI_RADIUS_CLASSES } from '../../../theme';

const CloudSyncCard = React.lazy(() =>
  import('../CloudSyncCard').then((m) => ({ default: m.CloudSyncCard }))
);
import {
  FocusGranularity,
  FrontmatterDisplayMode,
  HeadingCollapseHintMode,
  KeySoundProfileId,
  StatusBarMode,
} from '../../../types/editor';
import { playKeySound, resetKeySoundTimer } from '../../../utils/soundEngineLoader';
import {
  AUTO_PAIR_ITEMS,
  DEFAULT_AUTO_PAIR_RULES,
} from '../../../utils/textHelpers';
import {
  DAILY_NOTE_DATE_FORMAT_PRESETS,
  MAX_DAILY_NOTE_CUSTOM_TEMPLATE_LENGTH,
  normalizeDailyNoteCustomTemplatePref,
  normalizeDailyNoteDateFormatPref,
  normalizeDailyNoteFolderPref,
  resolveDailyNoteTarget,
  validateDailyNoteDateFormat,
  validateDailyNoteFolder,
} from '../../../utils/dailyNoteHelpers';
import { MacSwitch } from '../../../utils/markdownRenderer';
import { SegmentedControl, SegmentedOption } from '../SegmentedControl';
import { SmoothCollapse } from '../../MotionPrimitives';
import { renderSearchableItemList } from '../SettingToggleRow';
import {
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
  UpdatePrefFn,
  WorkspacePrefs,
} from '../types';

const FOCUS_GRANULARITY_LABELS: Record<FocusGranularity, string> = {
  line: '行',
  sentence: '句',
  paragraph: '段',
};

const KEY_SOUND_PROFILE_OPTIONS: readonly SegmentedOption<KeySoundProfileId>[] = [
  { value: 'thock', label: '麻将音' },
  { value: 'cream', label: '奶油轴' },
  { value: 'water', label: '水滴音' },
  { value: 'wood', label: '木质音' },
  { value: 'scissor', label: '轻触音' },
];

const STATUS_BAR_MODE_OPTIONS: readonly SegmentedOption<StatusBarMode>[] = [
  { value: 'full', label: '完整' },
  { value: 'compact', label: '精简' },
];

const HEADING_COLLAPSE_HINT_OPTIONS: readonly SegmentedOption<HeadingCollapseHintMode>[] = [
  { value: 'always', label: '常驻' },
  { value: 'hover', label: '悬停' },
];

const FRONTMATTER_DISPLAY_MODE_OPTIONS: readonly SegmentedOption<FrontmatterDisplayMode>[] = [
  { value: 'collapsed', label: '折叠' },
  { value: 'expanded', label: '展开' },
  { value: 'hidden', label: '隐藏' },
];

const TAB_SIZE_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 2, label: '2 空格' },
  { value: 4, label: '4 空格' },
];

const VERSION_HISTORY_INTERVAL_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 2, label: '2m' },
  { value: 5, label: '5m' },
  { value: 10, label: '10m' },
  { value: 15, label: '15m' },
  { value: 30, label: '30m' },
];

const VERSION_HISTORY_MAX_SNAPSHOTS_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 10, label: '10 条' },
  { value: 30, label: '30 条' },
  { value: 50, label: '50 条' },
  { value: 100, label: '100 条' },
];

const STATUS_BAR_ITEM_META: readonly {
  key:
    | 'statusBarShowSaveState'
    | 'statusBarShowCursorPos'
    | 'statusBarShowWordCount'
    | 'statusBarShowCharCount'
    | 'statusBarShowReadingTime'
    | 'statusBarShowFontSize'
    | 'statusBarShowReadingProgress';
  label: string;
}[] = [
  { key: 'statusBarShowWordCount', label: '字数统计' },
  { key: 'statusBarShowReadingTime', label: '阅读时间' },
  { key: 'statusBarShowCharCount', label: '字符数' },
  { key: 'statusBarShowCursorPos', label: '光标行列' },
  { key: 'statusBarShowSaveState', label: '同步状态' },
  { key: 'statusBarShowFontSize', label: '当前字号' },
  { key: 'statusBarShowReadingProgress', label: '阅读进度条' },
];

const INTERFACE_DISPLAY_ITEM_IDS = [
  'item:topbar-cloud-sync',
  'item:topbar-split-toggle',
  'item:topbar-focus-toggle',
  'item:statusbar-mode',
  'item:heading-collapse-hint',
  'item:footnote-preview',
  'item:rich-preview-dock',
  'item:wikilink-embeds',
  'item:mermaid-diagrams',
  'item:frontmatter-display',
];

const CORE_WORKSPACE_ITEM_IDS = [
  'item:live-markdown',
  'item:typewriter-scroll',
  'item:focus-dimming',
  'item:outline-rail',
  'item:zen-width',
  'item:line-numbers',
  'item:word-wrap',
  'item:tab-size',
  'item:auto-pair',
  'item:daily-note',
  'item:version-history',
  'item:auto-update-wikilinks',
];

export interface WorkspaceDomainParams {
  workspace: WorkspacePrefs;
  darkMode: boolean;
  uiSpring: Transition;
  updatePref: UpdatePrefFn;
  autoPairDrawerOpen: boolean;
  setAutoPairDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  expSentenceFocus: boolean;
  sentenceFocusGranularity: FocusGranularity;
  onJumpToSettingItem?: (
    category: Exclude<SettingsCategoryId, 'all'>,
    itemId: string
  ) => void;
}

export function buildWorkspaceItems({
  workspace,
  darkMode,
  uiSpring,
  updatePref,
  autoPairDrawerOpen,
  setAutoPairDrawerOpen,
  expSentenceFocus,
  sentenceFocusGranularity,
  onJumpToSettingItem,
}: WorkspaceDomainParams): SettingItemDescriptor[] {
  const {
    liveMarkdown,
    expTypewriterScroll,
    expFocusDimming,
    showOutlineRail,
    zenWidth,
    showLineNumbers,
    wordWrap,
    tabSize,
    autoPair,
    autoPairRules,
    expKeySound,
    keySoundProfile,
    keySoundVolume,
    topBarShowCloudSync,
    topBarShowSplitToggle,
    topBarShowFocusToggle,
    statusBarMode,
    statusBarShowSaveState,
    statusBarShowCursorPos,
    statusBarShowWordCount,
    statusBarShowCharCount,
    statusBarShowReadingTime,
    statusBarShowFontSize,
    statusBarShowReadingProgress,
    headingCollapseHintMode,
    showFootnotePreview,
    showRichPreviewDock,
    showWikilinkEmbeds,
    wikilinkEmbedDefaultCollapsed,
    showMermaidDiagrams,
    mermaidEditFoldPreview,
    frontmatterDisplayMode,
    dailyNoteFolder,
    dailyNoteDateFormat,
    dailyNoteUseTemplate,
    dailyNoteCustomTemplate,
    dailyNoteAutoOpenOnStart,
    versionHistoryAutoSnapshot,
    versionHistoryIntervalMinutes,
    versionHistoryMaxSnapshots,
    autoUpdateWikilinks,
  } = workspace;

  const dailyFolderCheck = validateDailyNoteFolder(dailyNoteFolder);
  const dailyFormatCheck = validateDailyNoteDateFormat(dailyNoteDateFormat);
  const dailyPreview = resolveDailyNoteTarget({
    rootPath: '/工作区',
    folder: dailyNoteFolder,
    dateFormat: dailyNoteDateFormat,
  });

  const statusBarItemValues = {
    statusBarShowSaveState,
    statusBarShowCursorPos,
    statusBarShowWordCount,
    statusBarShowCharCount,
    statusBarShowReadingTime,
    statusBarShowFontSize,
    statusBarShowReadingProgress,
  };
  const enabledStatusBarItemCount = STATUS_BAR_ITEM_META.filter(
    (item) => statusBarItemValues[item.key]
  ).length;

  const enabledAutoPairCount = AUTO_PAIR_ITEMS.filter(
    (item) => autoPairRules[item.id] !== false
  ).length;

  return [
    {
      id: 'item:live-markdown',
      cardId: 'card:core-workspace',
      cardTitle: '阅读与视图',
      category: 'workspace',
      label: '即时渲染',
      desc: '自动渲染样式并隐藏非活动行语法符',
      keywords: '即时 markdown 渲染 live',
      checked: liveMarkdown,
      onToggle: () => updatePref('workspace', 'liveMarkdown', (v) => !v),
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
      onToggle: () => updatePref('workspace', 'expTypewriterScroll', (v) => !v),
    },
    {
      id: 'item:focus-dimming',
      cardId: 'card:core-workspace',
      cardTitle: '阅读与视图',
      category: 'workspace',
      label: '当前行聚焦',
      desc: '压暗非活动段落',
      keywords: '当前行 专注 高亮 聚光 联动 focus dimming',
      checked: expFocusDimming,
      onToggle: () => updatePref('workspace', 'expFocusDimming', (v) => !v),
      renderExtra: () => (
        <SmoothCollapse open={expSentenceFocus} transition={uiSpring}>
          <div
            data-testid="focus-linkage-hint-workspace"
            className={`mt-1.5 px-2.5 py-2 rounded-xl text-[11px] leading-relaxed space-y-1.5 ${
              darkMode
                ? 'bg-[#D7AEFB]/[0.09] text-[#E3E3E3] border border-[#D7AEFB]/20'
                : 'bg-purple-50/90 text-[#1F1F1F] border border-purple-200/80'
            }`}
          >
            <div className="flex items-start gap-1.5">
              <Info
                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                  darkMode ? 'text-[#D7AEFB]' : 'text-[#7E22CE]'
                }`}
              />
              <span>
                {expFocusDimming
                  ? `已与「句子/段落聚光写作」叠加：当前由聚光写作按「${FOCUS_GRANULARITY_LABELS[sentenceFocusGranularity]}」粒度优先控制聚焦范围。`
                  : `「句子/段落聚光写作」已开启：当前已按「${FOCUS_GRANULARITY_LABELS[sentenceFocusGranularity]}」粒度启用聚焦效果。`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pl-5">
              {onJumpToSettingItem && (
                <button
                  type="button"
                  onClick={() =>
                    onJumpToSettingItem('experimental', 'item:sentence-focus')
                  }
                  className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                    darkMode
                      ? 'bg-[#D7AEFB]/18 text-[#D7AEFB] hover:bg-[#D7AEFB]/28'
                      : 'bg-purple-100 text-[#7E22CE] hover:bg-purple-200/80'
                  }`}
                >
                  <span>前往聚光写作</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  updatePref('experimental', 'expSentenceFocus', false)
                }
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                  darkMode
                    ? 'bg-white/[0.06] text-[#C4C7C5] hover:bg-white/[0.12] hover:text-[#E3E3E3]'
                    : 'bg-black/[0.05] text-[#444746] hover:bg-black/[0.09] hover:text-[#1F1F1F]'
                }`}
              >
                关闭聚光写作
              </button>
            </div>
          </div>
        </SmoothCollapse>
      ),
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
      onToggle: () => updatePref('workspace', 'showOutlineRail', (v) => !v),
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
      onToggle: () => updatePref('workspace', 'zenWidth', (v) => !v),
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
      onToggle: () => updatePref('workspace', 'showLineNumbers', (v) => !v),
    },
    {
      id: 'item:word-wrap',
      cardId: 'card:core-workspace',
      cardTitle: '阅读与视图',
      category: 'workspace',
      label: '自动换行',
      desc: '超出编辑区宽度时自动折行显示长段落',
      keywords: '自动换行 折行 换行 长行 word wrap soft wrap',
      checked: wordWrap,
      onToggle: () => updatePref('workspace', 'wordWrap', (v) => !v),
    },
    {
      id: 'item:tab-size',
      cardId: 'card:core-workspace',
      cardTitle: '阅读与视图',
      category: 'workspace',
      label: '缩进宽度',
      desc: 'Tab 键与列表层级缩进的空格数量',
      keywords: '缩进 宽度 空格 制表符 tab size indent 2 4',
      checked: tabSize === 4,
      onToggle: () => updatePref('workspace', 'tabSize', (v) => (v === 4 ? 2 : 4)),
      renderControl: (scopePrefix: string) => (
        <SegmentedControl
          options={TAB_SIZE_OPTIONS}
          value={tabSize}
          onChange={(val) => updatePref('workspace', 'tabSize', val)}
          layoutId={`${scopePrefix}-tabSizePill`}
          transition={uiSpring}
          darkMode={darkMode}
          columns={2}
          containerClassName={`grid grid-cols-2 p-0.5 rounded-full w-32 shrink-0 ${
            darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
          }`}
          buttonClassName="py-1 px-2 rounded-full text-[11px] font-editorial-mono font-medium text-center whitespace-nowrap transition-colors"
          pillClassName={`rounded-full ${
            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
          }`}
        />
      ),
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
      onToggle: () => updatePref('workspace', 'autoPair', (v) => !v),
      renderExtra: () => (
        <div className="pt-1">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setAutoPairDrawerOpen((v) => !v)}
              className={`px-2 py-0.5 rounded-lg font-editorial-mono text-[11px] transition-colors cursor-pointer ${
                autoPairDrawerOpen
                  ? darkMode
                    ? 'bg-[#A8C7FA]/25 text-[#A8C7FA]'
                    : 'bg-blue-100 text-blue-800'
                  : darkMode
                  ? 'bg-white/[0.06] text-[var(--text-muted)] hover:text-[#E3E3E3]'
                  : 'bg-black/[0.05] text-[#5F6368] hover:text-[#1F1F1F]'
              }`}
            >
              规则 {enabledAutoPairCount}/{AUTO_PAIR_ITEMS.length}
            </button>
          </div>
          <SmoothCollapse open={autoPairDrawerOpen} transition={uiSpring}>
            <div
              className={`p-2 rounded-xl space-y-1.5 mt-1.5 ${
                darkMode ? 'bg-[#131314]/75' : 'bg-black/[0.04]'
              }`}
            >
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[11px] text-[var(--text-muted)]">
                  点击符号开关配对
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      updatePref('workspace', 'autoPairRules', {
                        ...DEFAULT_AUTO_PAIR_RULES,
                      })
                    }
                    className="px-1.5 py-0.5 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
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
                      updatePref('workspace', 'autoPairRules', enOnly);
                    }}
                    className="px-1.5 py-0.5 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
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
                      updatePref('workspace', 'autoPairRules', none);
                    }}
                    className="px-1.5 py-0.5 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-danger)] hover:bg-[var(--surface-hover)] cursor-pointer"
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
                        updatePref('workspace', 'autoPairRules', (prev) => ({
                          ...prev,
                          [item.id]: !(prev[item.id] !== false),
                        }))
                      }
                      className={`h-6 px-1 rounded-lg font-editorial-mono text-[11px] flex items-center justify-center transition-colors cursor-pointer select-none ${
                        enabled
                          ? darkMode
                            ? 'bg-[#A8C7FA]/20 text-[#E3E3E3]'
                            : 'bg-[#0B57D0] text-white'
                          : darkMode
                          ? 'bg-white/[0.03] text-[var(--text-muted)] hover:text-[#C4C7C5]'
                          : 'bg-black/[0.03] text-[var(--text-muted)] hover:text-[#1F1F1F]'
                      }`}
                    >
                      <span>{item.label}</span>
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
      id: 'item:daily-note',
      cardId: 'card:core-workspace',
      cardTitle: '阅读与视图',
      category: 'workspace',
      label: '今日笔记默认模板',
      desc: '新建今日笔记时自动写入日期标题与待办骨架（Ctrl / Cmd + Alt + D）',
      keywords:
        '今日笔记 日记 每日 存放目录 日期格式 模板 自定义模板 启动 自动打开 daily note journal template startup auto open',
      checked: dailyNoteUseTemplate,
      onToggle: () => updatePref('workspace', 'dailyNoteUseTemplate', (v) => !v),
      renderExtra: () => {
        const commitDailyNoteFolder = (raw: string) => {
          const normalized = normalizeDailyNoteFolderPref(raw);
          if (normalized !== dailyNoteFolder) {
            updatePref('workspace', 'dailyNoteFolder', normalized);
          }
        };
        const commitDailyNoteDateFormat = (raw: string) => {
          const normalized = normalizeDailyNoteDateFormatPref(raw);
          if (normalized !== dailyNoteDateFormat) {
            updatePref('workspace', 'dailyNoteDateFormat', normalized);
          }
        };

        return (
        <div
          data-testid="setting-daily-note-panel"
          className={`mt-2 p-2.5 rounded-xl space-y-2.5 ${
            darkMode ? 'bg-[#131314]/70' : 'bg-black/[0.04]'
          }`}
        >
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">存放目录</span>
              <span className="text-[11px] text-[var(--text-muted)] opacity-80">
                留空表示工作区根目录
              </span>
            </div>
            <input
              type="text"
              data-testid="setting-daily-note-folder-input"
              className="w-full px-2.5 py-1.5 rounded-xl text-xs font-editorial-mono transition-colors bg-[var(--surface-input)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border border-[var(--border-subtle)] focus-ring-surface"
              value={dailyNoteFolder}
              placeholder="Daily"
              onChange={(e) =>
                updatePref('workspace', 'dailyNoteFolder', e.target.value)
              }
              onBlur={(e) => commitDailyNoteFolder(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  commitDailyNoteFolder(e.currentTarget.value);
                }
              }}
            />
            {!dailyFolderCheck.valid && (
              <div className="text-[11px] text-[var(--accent-danger)]">
                {dailyFolderCheck.error}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">日期命名格式</span>
              <span className="text-[11px] text-[var(--text-muted)] opacity-80">
                支持 YYYY / MM / DD 与 /
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {DAILY_NOTE_DATE_FORMAT_PRESETS.map((preset) => {
                const active = dailyNoteDateFormat === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    data-testid={`setting-daily-note-format-${preset}`}
                    onClick={() =>
                      updatePref('workspace', 'dailyNoteDateFormat', preset)
                    }
                    className={`px-2 py-0.5 rounded-full text-[11px] font-editorial-mono transition-colors cursor-pointer ${
                      active
                        ? darkMode
                          ? 'bg-[#A8C7FA] text-[#062E6F] font-medium'
                          : 'bg-[#0B57D0] text-white font-medium'
                        : darkMode
                        ? 'bg-white/[0.06] text-[#C4C7C5] hover:text-[#E3E3E3]'
                        : 'bg-black/[0.05] text-[#444746] hover:text-[#1F1F1F]'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              data-testid="setting-daily-note-format-input"
              className="w-full px-2.5 py-1.5 rounded-xl text-xs font-editorial-mono transition-colors bg-[var(--surface-input)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border border-[var(--border-subtle)] focus-ring-surface"
              value={dailyNoteDateFormat}
              placeholder="YYYY-MM-DD"
              onChange={(e) =>
                updatePref('workspace', 'dailyNoteDateFormat', e.target.value)
              }
              onBlur={(e) => commitDailyNoteDateFormat(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  commitDailyNoteDateFormat(e.currentTarget.value);
                }
              }}
            />
            {!dailyFormatCheck.valid && (
              <div className="text-[11px] text-[var(--accent-danger)]">
                {dailyFormatCheck.error}
              </div>
            )}
          </div>

          {dailyPreview.ok && (
            <div className="text-[11px] font-editorial-mono text-[var(--text-muted)] truncate">
              示例路径：{dailyPreview.relativePath}
            </div>
          )}

          <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[var(--text-muted)]">
                自定义骨架模板（支持 <code className="font-editorial-mono">{'{{date}}'}</code>）
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-editorial-mono tabular-nums text-[var(--text-muted)]">
                  {dailyNoteCustomTemplate.length}/{MAX_DAILY_NOTE_CUSTOM_TEMPLATE_LENGTH}
                </span>
                {dailyNoteCustomTemplate.length > 0 && (
                  <button
                    type="button"
                    data-testid="setting-daily-note-template-reset"
                    onClick={() => updatePref('workspace', 'dailyNoteCustomTemplate', '')}
                    className="px-1.5 py-0.5 rounded-full text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                  >
                    恢复内置
                  </button>
                )}
              </div>
            </div>
            <textarea
              rows={4}
              data-testid="setting-daily-note-custom-template-input"
              maxLength={MAX_DAILY_NOTE_CUSTOM_TEMPLATE_LENGTH}
              className="w-full px-2.5 py-1.5 rounded-xl text-xs font-editorial-mono leading-relaxed resize-y min-h-[76px] transition-colors bg-[var(--surface-input)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border border-[var(--border-subtle)] focus-ring-surface"
              value={dailyNoteCustomTemplate}
              placeholder={'留空则使用内置模板，例如：\n# {{date}}\n\n## 今日重点\n- [ ] \n\n## 随手记\n'}
              onChange={(e) =>
                updatePref(
                  'workspace',
                  'dailyNoteCustomTemplate',
                  normalizeDailyNoteCustomTemplatePref(e.target.value)
                )
              }
            />
          </div>

          <div
            data-testid="setting-daily-note-auto-open"
            className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)] text-[11px]"
          >
            <div className="min-w-0">
              <div className="text-[var(--text-secondary)] font-medium">
                启动时自动打开今日笔记
              </div>
              <div className="text-[var(--text-muted)]">
                无指定文档深链时，启动并装载工作区后自动打开或创建今日笔记
              </div>
            </div>
            <MacSwitch
              checked={dailyNoteAutoOpenOnStart}
              onChange={() =>
                updatePref('workspace', 'dailyNoteAutoOpenOnStart', (v) => !v)
              }
              darkMode={darkMode}
              transition={uiSpring}
              ariaLabel="启动时自动打开今日笔记"
            />
          </div>
        </div>
        );
      },
    },
    {
      id: 'item:version-history',
      cardId: 'card:core-workspace',
      cardTitle: '阅读与视图',
      category: 'workspace',
      label: '本地版本历史自动快照',
      desc: '后台定时与失焦时自动留存文档快照，关闭后仍可手动创建里程碑与回滚',
      keywords:
        '本地版本历史 版本 快照 自动快照 间隔 保留上限 里程碑 回滚 version history snapshot interval retention milestone backup',
      checked: versionHistoryAutoSnapshot,
      onToggle: () =>
        updatePref('workspace', 'versionHistoryAutoSnapshot', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <div
          data-testid="setting-version-history-panel"
          className={`mt-1.5 p-2.5 rounded-xl space-y-2.5 ${
            darkMode ? 'bg-[#131314]/70' : 'bg-black/[0.04]'
          }`}
        >
          <SmoothCollapse open={versionHistoryAutoSnapshot} transition={uiSpring}>
            <div className="space-y-1.5 pb-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">自动快照间隔</span>
                <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
                  每 {versionHistoryIntervalMinutes} 分钟
                </span>
              </div>
              <SegmentedControl
                options={VERSION_HISTORY_INTERVAL_OPTIONS}
                value={versionHistoryIntervalMinutes}
                onChange={(val) =>
                  updatePref('workspace', 'versionHistoryIntervalMinutes', val)
                }
                layoutId={`${scopePrefix}-versionHistoryIntervalPill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={5}
                containerClassName={`grid grid-cols-5 p-0.5 rounded-full w-full ${
                  darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-1 rounded-full text-[11px] font-editorial-mono tabular-nums text-center"
                pillClassName={`rounded-full ${
                  darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                }`}
              />
            </div>
          </SmoothCollapse>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">单文档保留上限</span>
              <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)]">
                最近 {versionHistoryMaxSnapshots} 条
              </span>
            </div>
            <SegmentedControl
              options={VERSION_HISTORY_MAX_SNAPSHOTS_OPTIONS}
              value={versionHistoryMaxSnapshots}
              onChange={(val) =>
                updatePref('workspace', 'versionHistoryMaxSnapshots', val)
              }
              layoutId={`${scopePrefix}-versionHistoryMaxSnapshotsPill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={4}
              containerClassName={`grid grid-cols-4 p-0.5 rounded-full w-full ${
                darkMode ? 'bg-black/40' : 'bg-black/[0.05]'
              }`}
              buttonClassName="py-1 rounded-full text-[11px] font-editorial-mono tabular-nums text-center"
              pillClassName={`rounded-full ${
                darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
              }`}
            />
          </div>
        </div>
      ),
    },
    {
      id: 'item:auto-update-wikilinks',
      cardId: 'card:core-workspace',
      cardTitle: '阅读与视图',
      category: 'workspace',
      label: '重命名或移动时自动更新双链',
      desc: '重命名或拖拽移动文档与文件夹时，自动同步改写全库 [[双链]] 与 ![[嵌入]] 引用',
      keywords: '双链 自动更新 重命名 移动 反向链接 同步 wikilink rename move backlink',
      checked: autoUpdateWikilinks,
      onToggle: () => updatePref('workspace', 'autoUpdateWikilinks', (v) => !v),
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
        updatePref('workspace', 'expKeySound', (v) => {
          if (!v) {
            resetKeySoundTimer();
            playKeySound('KeyA', keySoundProfile, keySoundVolume);
          }
          return !v;
        });
      },
      renderExtra: (scopePrefix: string) => (
        <SmoothCollapse open={expKeySound} transition={uiSpring}>
          <div
            className={`p-2.5 rounded-xl space-y-2.5 mt-1.5 ${
              darkMode ? 'bg-[#131314]/70' : 'bg-black/[0.04]'
            }`}
          >
            <SegmentedControl
              options={KEY_SOUND_PROFILE_OPTIONS}
              value={keySoundProfile}
              onChange={(spId) => {
                updatePref('workspace', 'keySoundProfile', spId);
                resetKeySoundTimer();
                playKeySound('KeyA', spId, keySoundVolume);
              }}
              layoutId={`${scopePrefix}-keySoundProfilePill`}
              transition={uiSpring}
              darkMode={darkMode}
              columns={5}
              containerClassName="grid grid-cols-5 gap-1"
              buttonClassName="py-1.5 rounded-full text-[11px] font-medium text-center transition-colors"
            />

            <div className="flex items-center justify-between gap-2.5 text-[11px]">
              <label
                htmlFor={`${scopePrefix}-key-sound-volume`}
                className="text-[var(--text-muted)] shrink-0"
              >
                音量
              </label>
              <input
                id={`${scopePrefix}-key-sound-volume`}
                type="range"
                aria-label="打字音效音量"
                aria-valuetext={`${Math.round(keySoundVolume * 100)}%`}
                min={0.1}
                max={3.0}
                step={0.05}
                value={Math.min(3.0, keySoundVolume)}
                onChange={(e) => {
                  const nextVol = Number(e.target.value);
                  updatePref('workspace', 'keySoundVolume', nextVol);
                  resetKeySoundTimer();
                  playKeySound('KeyA', keySoundProfile, nextVol);
                }}
                className="flex-1 h-1.5 rounded-lg appearance-none bg-[var(--surface-track)] accent-[var(--accent-primary)] cursor-pointer"
              />
              <div className={`flex items-center ${UI_RADIUS_CLASSES.card} px-1.5 py-0.5 bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] focus-ring-within transition-colors`}>
                <input
                  type="number"
                  aria-label="打字音效音量百分比"
                  min={1}
                  max={500}
                  value={Math.round(keySoundVolume * 100)}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    if (Number.isNaN(raw)) return;
                    const clamped = Math.max(1, Math.min(500, raw));
                    const nextVol = Number((clamped / 100).toFixed(2));
                    updatePref('workspace', 'keySoundVolume', nextVol);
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
                  className="no-spin w-9 bg-transparent font-editorial-mono text-[11px] text-[var(--accent-primary)] text-right focus-ring-inner"
                />
                <span className="font-editorial-mono text-[11px] text-[var(--text-muted)] ml-0.5 select-none">
                  %
                </span>
              </div>
            </div>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:topbar-cloud-sync',
      cardId: 'card:interface-display',
      cardTitle: '界面与信息展示',
      category: 'workspace',
      label: '顶栏云同步入口',
      desc: '在顶栏常驻显示云同步状态与快捷入口（冲突或异常时始终提示）',
      keywords: '顶栏 云同步 快捷入口 同步状态 topbar cloud sync',
      checked: topBarShowCloudSync,
      onToggle: () => updatePref('workspace', 'topBarShowCloudSync', (v) => !v),
    },
    {
      id: 'item:topbar-split-toggle',
      cardId: 'card:interface-display',
      cardTitle: '界面与信息展示',
      category: 'workspace',
      label: '顶栏分屏按钮',
      desc: '在顶栏显示实时分屏快捷切换按钮（Ctrl + \\）',
      keywords: '顶栏 分屏 视图 按钮 topbar split view',
      checked: topBarShowSplitToggle,
      onToggle: () => updatePref('workspace', 'topBarShowSplitToggle', (v) => !v),
    },
    {
      id: 'item:topbar-focus-toggle',
      cardId: 'card:interface-display',
      cardTitle: '界面与信息展示',
      category: 'workspace',
      label: '顶栏专注按钮',
      desc: '在顶栏显示沉浸专注模式快捷切换按钮（Ctrl + Alt + F）',
      keywords: '顶栏 专注 模式 按钮 topbar focus mode',
      checked: topBarShowFocusToggle,
      onToggle: () => updatePref('workspace', 'topBarShowFocusToggle', (v) => !v),
    },
    {
      id: 'item:statusbar-mode',
      cardId: 'card:interface-display',
      cardTitle: '界面与信息展示',
      category: 'workspace',
      label: '底部状态栏显示',
      desc: '默认仅保留字数与阅读时间，悬停可展开完整文档统计浮层',
      keywords: '状态栏 完整 精简 同步状态 光标行列 字数 字符数 阅读时间 字号 阅读进度条 status bar',
      checked: statusBarMode === 'full',
      onToggle: () =>
        updatePref('workspace', 'statusBarMode', (m) => (m === 'full' ? 'compact' : 'full')),
      renderControl: (scopePrefix: string) => (
        <SegmentedControl
          options={STATUS_BAR_MODE_OPTIONS}
          value={statusBarMode}
          onChange={(val) => updatePref('workspace', 'statusBarMode', val)}
          layoutId={`${scopePrefix}-statusBarModePill`}
          transition={uiSpring}
          darkMode={darkMode}
          columns={2}
          containerClassName={`grid grid-cols-2 p-0.5 rounded-full w-28 shrink-0 ${
            darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
          }`}
          buttonClassName="py-1 px-2 rounded-full text-[11px] font-medium text-center whitespace-nowrap transition-colors"
          pillClassName={`rounded-full ${
            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
          }`}
        />
      ),
      renderExtra: () => (
        <div
          className={`mt-2 p-2.5 rounded-xl space-y-2 ${
            darkMode ? 'bg-[#131314]/70' : 'bg-black/[0.04]'
          }`}
        >
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
              展示内容 ({enabledStatusBarItemCount}/{STATUS_BAR_ITEM_META.length})
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="setting-statusbar-reset-minimal"
                onClick={() => {
                  updatePref('workspace', 'statusBarShowWordCount', true);
                  updatePref('workspace', 'statusBarShowReadingTime', true);
                  updatePref('workspace', 'statusBarShowReadingProgress', true);
                  updatePref('workspace', 'statusBarShowSaveState', false);
                  updatePref('workspace', 'statusBarShowCursorPos', false);
                  updatePref('workspace', 'statusBarShowCharCount', false);
                  updatePref('workspace', 'statusBarShowFontSize', false);
                }}
                className="px-2 py-0.5 rounded-full text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
              >
                恢复精简
              </button>
              <button
                type="button"
                data-testid="setting-statusbar-show-all"
                onClick={() => {
                  updatePref('workspace', 'statusBarShowSaveState', true);
                  updatePref('workspace', 'statusBarShowCursorPos', true);
                  updatePref('workspace', 'statusBarShowWordCount', true);
                  updatePref('workspace', 'statusBarShowCharCount', true);
                  updatePref('workspace', 'statusBarShowReadingTime', true);
                  updatePref('workspace', 'statusBarShowFontSize', true);
                  updatePref('workspace', 'statusBarShowReadingProgress', true);
                }}
                className="px-2 py-0.5 rounded-full text-[11px] text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
              >
                全部显示
              </button>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {STATUS_BAR_ITEM_META.map((item) => {
              const enabled = statusBarItemValues[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  data-testid={`setting-chip-${item.key}`}
                  aria-pressed={enabled}
                  onClick={() => updatePref('workspace', item.key, (v) => !v)}
                  className={`h-7 px-2 rounded-full text-[11px] font-medium flex items-center justify-center transition-colors cursor-pointer select-none whitespace-nowrap ${
                    enabled
                      ? darkMode
                        ? 'bg-[#A8C7FA]/20 text-[#E3E3E3]'
                        : 'bg-[#D3E3FD] text-[#0B57D0]'
                      : darkMode
                      ? 'bg-white/[0.04] text-[var(--text-muted)] hover:text-[#C4C7C5]'
                      : 'bg-black/[0.04] text-[#5F6368] hover:text-[#1F1F1F]'
                  }`}
                >
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ),
    },
    {
      id: 'item:heading-collapse-hint',
      cardId: 'card:interface-display',
      cardTitle: '界面与信息展示',
      category: 'workspace',
      label: '标题折叠提示',
      desc: '控制章节标题左侧折叠箭头的显示时机',
      keywords: '标题 折叠 提示 箭头 章节 大纲 heading collapse hint',
      checked: headingCollapseHintMode === 'always',
      onToggle: () =>
        updatePref('workspace', 'headingCollapseHintMode', (m) =>
          m === 'always' ? 'hover' : 'always'
        ),
      renderControl: (scopePrefix: string) => (
        <SegmentedControl
          options={HEADING_COLLAPSE_HINT_OPTIONS}
          value={headingCollapseHintMode}
          onChange={(val) => updatePref('workspace', 'headingCollapseHintMode', val)}
          layoutId={`${scopePrefix}-headingCollapseHintPill`}
          transition={uiSpring}
          darkMode={darkMode}
          columns={2}
          containerClassName={`grid grid-cols-2 p-0.5 rounded-full w-28 shrink-0 ${
            darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
          }`}
          buttonClassName="py-1 px-2 rounded-full text-[11px] font-medium text-center whitespace-nowrap transition-colors"
          pillClassName={`rounded-full ${
            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
          }`}
        />
      ),
    },
    {
      id: 'item:footnote-preview',
      cardId: 'card:interface-display',
      cardTitle: '界面与信息展示',
      category: 'workspace',
      label: '脚注悬停预览',
      desc: '悬停脚注引用标记时弹出浮动卡片预览脚注正文',
      keywords: '脚注 脚注预览 悬停 预览 浮层 卡片 footnote preview',
      checked: showFootnotePreview,
      onToggle: () => updatePref('workspace', 'showFootnotePreview', (v) => !v),
    },
    {
      id: 'item:rich-preview-dock',
      cardId: 'card:interface-display',
      cardTitle: '界面与信息展示',
      category: 'workspace',
      label: '底左富媒体停靠栏',
      desc: '编辑含公式或图片的当前行时在左下角弹出实时渲染预览',
      keywords: '底左 富媒体 富媒体停靠栏 停靠栏 公式 图片 预览 dock rich preview',
      checked: showRichPreviewDock,
      onToggle: () => updatePref('workspace', 'showRichPreviewDock', (v) => !v),
    },
    {
      id: 'item:wikilink-embeds',
      cardId: 'card:interface-display',
      cardTitle: '界面与信息展示',
      category: 'workspace',
      label: '跨文档嵌入式双链卡片',
      desc: '渲染 ![[笔记]] 跨文档实时嵌入卡片，适用于阅读模式、双栏预览与编辑区预览',
      keywords:
        '嵌入式双链 嵌入 卡片 跨文档 transclusion 折叠 双链预览 wikilink embed card collapse ![[',
      checked: showWikilinkEmbeds,
      onToggle: () => updatePref('workspace', 'showWikilinkEmbeds', (v) => !v),
      renderExtra: () => (
        <SmoothCollapse open={showWikilinkEmbeds} transition={uiSpring}>
          <div
            data-testid="setting-wikilink-embeds-panel"
            className={`mt-1.5 p-2.5 rounded-xl ${
              darkMode ? 'bg-[#131314]/70' : 'bg-black/[0.04]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="min-w-0">
                <div className="text-[var(--text-secondary)] font-medium">
                  嵌入卡片默认折叠
                </div>
                <div className="text-[var(--text-muted)]">
                  开启后嵌入卡片默认仅显示标题栏，单击随时展开正文
                </div>
              </div>
              <MacSwitch
                checked={wikilinkEmbedDefaultCollapsed}
                onChange={() =>
                  updatePref(
                    'workspace',
                    'wikilinkEmbedDefaultCollapsed',
                    (v) => !v
                  )
                }
                darkMode={darkMode}
                transition={uiSpring}
                ariaLabel="嵌入卡片默认折叠"
              />
            </div>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:mermaid-diagrams',
      cardId: 'card:interface-display',
      cardTitle: '界面与信息展示',
      category: 'workspace',
      label: 'Mermaid 矢量图表渲染',
      desc: '按需懒加载 Mermaid 引擎，在阅读模式、分屏预览、编辑区预览与导出中渲染流程图与时序图',
      keywords:
        'mermaid 图表 流程图 时序图 矢量 svg 折叠 预览 看图器 diagram flowchart sequence',
      checked: showMermaidDiagrams,
      onToggle: () => updatePref('workspace', 'showMermaidDiagrams', (v) => !v),
      renderExtra: () => (
        <SmoothCollapse open={showMermaidDiagrams} transition={uiSpring}>
          <div
            data-testid="setting-mermaid-diagrams-panel"
            className={`mt-1.5 p-2.5 rounded-xl ${
              darkMode ? 'bg-[#131314]/70' : 'bg-black/[0.04]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="min-w-0">
                <div className="text-[var(--text-secondary)] font-medium">
                  编辑态失焦平滑折叠预览
                </div>
                <div className="text-[var(--text-muted)]">
                  光标离开 Mermaid 代码块后平滑折叠为矢量图表卡片，点击随时回切源码编辑
                </div>
              </div>
              <MacSwitch
                checked={mermaidEditFoldPreview}
                onChange={() =>
                  updatePref(
                    'workspace',
                    'mermaidEditFoldPreview',
                    (v) => !v
                  )
                }
                darkMode={darkMode}
                transition={uiSpring}
                ariaLabel="编辑态失焦平滑折叠预览"
              />
            </div>
          </div>
        </SmoothCollapse>
      ),
    },
    {
      id: 'item:frontmatter-display',
      cardId: 'card:interface-display',
      cardTitle: '界面与信息展示',
      category: 'workspace',
      label: '阅读态前置属性',
      desc: '控制阅读模式下文档顶部 YAML 属性卡片的默认展示形态',
      keywords: '阅读态 前置属性 frontmatter yaml 胶囊 折叠 展开 隐藏',
      checked: frontmatterDisplayMode !== 'hidden',
      onToggle: () =>
        updatePref('workspace', 'frontmatterDisplayMode', (m) =>
          m === 'hidden' ? 'collapsed' : 'hidden'
        ),
      renderControl: (scopePrefix: string) => (
        <SegmentedControl
          options={FRONTMATTER_DISPLAY_MODE_OPTIONS}
          value={frontmatterDisplayMode}
          onChange={(val) => updatePref('workspace', 'frontmatterDisplayMode', val)}
          layoutId={`${scopePrefix}-frontmatterDisplayModePill`}
          transition={uiSpring}
          darkMode={darkMode}
          columns={3}
          containerClassName={`grid grid-cols-3 p-0.5 rounded-full w-36 shrink-0 ${
            darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
          }`}
          buttonClassName="py-1 px-2 rounded-full text-[11px] font-medium text-center whitespace-nowrap transition-colors"
          pillClassName={`rounded-full ${
            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
          }`}
        />
      ),
    },
  ];
}

export function buildWorkspaceCards(
  renderToggleItemRow: RenderToggleItemRowFn,
  options?: {
    cloudSync?: CloudSyncController;
    darkMode: boolean;
    uiSpring: Transition;
  }
): SettingCardDescriptor[] {
  const cards: SettingCardDescriptor[] = [];

  if (options?.cloudSync) {
    const cloudSync = options.cloudSync;
    cards.push({
      id: 'card:cloud-sync',
      category: 'workspace',
      title: '云端同步',
      subtitle: 'WebDAV 云盘与 GitHub 仓库双向增量同步',
      keywords:
        '云端 同步 webdav github 坚果云 nextcloud alist infinicloud pat 冲突 离线',
      icon: <Cloud className="w-3.5 h-3.5 text-[var(--accent-primary)]" />,
      accentColor: 'text-[var(--accent-primary)]',
      renderCardBody: (scopePrefix) => (
        <React.Suspense
          fallback={<div className="min-h-[140px]" aria-hidden="true" />}
        >
          <CloudSyncCard
            cloudSync={cloudSync}
            darkMode={options.darkMode}
            uiSpring={options.uiSpring}
            scopePrefix={scopePrefix}
          />
        </React.Suspense>
      ),
    });
  }

  cards.push(
    // Card 9: Core Workspace View ("阅读与视图")
    {
      id: 'card:core-workspace',
      category: 'workspace',
      title: '阅读与视图',
      subtitle: '渲染、滚动、换行与缩进',
      keywords: '阅读 视图 排版 编辑器 工作区 workspace view editor',
      icon: <LayoutTemplate className="w-3.5 h-3.5 text-[var(--accent-warning)]" />,
      accentColor: 'text-[var(--accent-warning)]',
      itemIds: CORE_WORKSPACE_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu, searchContext) =>
        renderSearchableItemList(
          CORE_WORKSPACE_ITEM_IDS,
          renderToggleItemRow,
          scopePrefix,
          onItemContextMenu,
          searchContext,
          'space-y-1'
        ),
    },

    // Card 10: Interface & Status Display ("界面与信息展示")
    {
      id: 'card:interface-display',
      category: 'workspace',
      title: '界面与信息展示',
      subtitle: '顶栏快捷入口、状态栏与辅助浮层',
      keywords: '界面 信息 布局 展示 工作区 interface display layout ui',
      icon: <PanelTop className="w-3.5 h-3.5 text-[var(--accent-primary)]" />,
      accentColor: 'text-[var(--accent-primary)]',
      itemIds: INTERFACE_DISPLAY_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu, searchContext) =>
        renderSearchableItemList(
          INTERFACE_DISPLAY_ITEM_IDS,
          renderToggleItemRow,
          scopePrefix,
          onItemContextMenu,
          searchContext,
          'space-y-1'
        ),
    },

    // Card 11: Key Sound ("按键音效")
    {
      id: 'card:key-sound',
      category: 'workspace',
      title: '按键音效',
      subtitle: '音色与音量',
      keywords: '按键音效 机械键盘 麻将音 奶油轴 水滴音 木质音 音量',
      icon: <Volume2 className="w-3.5 h-3.5 text-[var(--accent-warning)]" />,
      accentColor: 'text-[var(--accent-warning)]',
      itemIds: ['item:key-sound'],
      renderCardBody: (scopePrefix, onItemContextMenu, searchContext) => (
        <div>
          {renderToggleItemRow('item:key-sound', scopePrefix, onItemContextMenu, {
            highlightQuery: searchContext?.query.trim() || undefined,
            isSearchMatched: Boolean(
              searchContext?.query.trim() &&
                searchContext.matchedItemIds.has('item:key-sound')
            ),
          })}
        </div>
      ),
    }
  );

  return cards;
}
