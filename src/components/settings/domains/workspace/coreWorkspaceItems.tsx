import { ArrowUpRight, Info } from 'lucide-react';
import type { FocusGranularity } from '../../../../types/editor';
import {
  AUTO_PAIR_ITEMS,
  DEFAULT_AUTO_PAIR_RULES,
} from '../../../../utils/textHelpers';
import {
  DAILY_NOTE_DATE_FORMAT_PRESETS,
  MAX_DAILY_NOTE_CUSTOM_TEMPLATE_LENGTH,
  normalizeDailyNoteCustomTemplatePref,
  normalizeDailyNoteDateFormatPref,
  normalizeDailyNoteFolderPref,
  resolveDailyNoteTarget,
  validateDailyNoteDateFormat,
  validateDailyNoteFolder,
} from '../../../../utils/dailyNoteHelpers';
import { MacSwitch } from '../../../../utils/markdownRenderer';
import { SegmentedControl, SegmentedOption } from '../../SegmentedControl';
import { SmoothCollapse } from '../../../MotionPrimitives';
import type { SettingItemDescriptor } from '../../types';
import type { WorkspaceDomainParams } from '../workspace';

const FOCUS_GRANULARITY_LABELS: Record<FocusGranularity, string> = {
  line: '行',
  sentence: '句',
  paragraph: '段',
};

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

export function buildCoreWorkspaceItems({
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
  ];
}
