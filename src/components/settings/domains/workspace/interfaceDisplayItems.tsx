import type {
  FrontmatterDisplayMode,
  HeadingCollapseHintMode,
  StatusBarMode,
} from '../../../../types/editor';
import { MacSwitch } from '../../../../utils/markdownRenderer';
import { SegmentedControl, SegmentedOption } from '../../SegmentedControl';
import { SmoothCollapse } from '../../../MotionPrimitives';
import type { SettingItemDescriptor } from '../../types';
import type { WorkspaceDomainParams } from '../workspace';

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

export function buildInterfaceDisplayItems({
  workspace,
  darkMode,
  uiSpring,
  updatePref,
}: WorkspaceDomainParams): SettingItemDescriptor[] {
  const {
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
  } = workspace;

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

  return [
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
