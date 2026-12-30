import type {
  AnimPresetId,
  CodeBlockStyleId,
  ColorPresetId,
  FontStyleId,
  QuoteBlockStyleId,
  TableVisualStyleId,
  ThemeMode,
} from '../types/editor';
import { DARK_PALETTES, LIGHT_PALETTES } from '../theme/palettes';
import { tokenizeInlineMarkdown } from './markdownGrammar';

/**
 * 受控文本内嵌协议白名单注册表与纯状态解析模块。
 * 支持：
 * - `setting:<key>` 或 `setting:<key>=<value>`
 * - `action:<name>`
 *
 * 严格拒绝未注册键名、非法枚举值、控制字符及任意外部/脚本协议，确保文档交互 100% 安全可控。
 */

export type InlineSettingKey =
  | 'theme'
  | 'palette'
  | 'fontStyle'
  | 'focusMode'
  | 'focusDimming'
  | 'sentenceFocus'
  | 'typewriterMode'
  | 'zenMode'
  | 'showLineNumbers'
  | 'showOutlineRail'
  | 'liveMarkdown'
  | 'readableMode'
  | 'wordWrap'
  | 'tableVisualStyle'
  | 'codeBlockStyle'
  | 'quoteBlockStyle'
  | 'animPreset'
  | 'reducedMotion'
  | 'expSplitView'
  | 'expKeySound'
  | 'expSoundscape'
  | 'expCadence'
  | 'expHeatmap'
  | 'expWordGoal'
  | 'expPomodoro'
  | 'expWikilinkAstrolabe'
  | 'expWikilinkPreview'
  | 'expLongSentenceHint'
  | 'expPushAnim'
  | 'expSmoothCaret'
  | 'expOpticalSlideProjector'
  | 'expExcerptCardStudio'
  | 'showMermaidDiagrams'
  | 'showWikilinkEmbeds';

export type InlineActionName =
  | 'openCommandPalette'
  | 'openFileSearch'
  | 'openFullTextSearch'
  | 'openTodoPanel'
  | 'openSettings'
  | 'openSettingsCenter'
  | 'openShortcuts'
  | 'openDailyNote'
  | 'openVersionHistory'
  | 'openSoundscape'
  | 'openAstrolabe'
  | 'openCadence'
  | 'openHeatmap'
  | 'openWordGoal'
  | 'openPomodoro'
  | 'openSlideProjector'
  | 'openExcerptCardStudio'
  | 'toggleReadMode'
  | 'toggleFocusMode'
  | 'toggleSplitView';

export type ParsedInlineProtocolCommand =
  | {
      kind: 'setting';
      rawUrl: string;
      key: InlineSettingKey;
      value?: string;
    }
  | {
      kind: 'action';
      rawUrl: string;
      action: InlineActionName;
    };

export interface InlineSettingSnapshot {
  darkMode: boolean;
  themeMode: ThemeMode;
  colorPreset: ColorPresetId;
  fontStyle: FontStyleId;
  focusMode: boolean;
  expFocusDimming: boolean;
  expSentenceFocus: boolean;
  expTypewriterScroll: boolean;
  zenWidth: boolean;
  showLineNumbers: boolean;
  showOutlineRail: boolean;
  liveMarkdown: boolean;
  readableMdMode: boolean;
  wordWrap: boolean;
  tableVisualStyle: TableVisualStyleId;
  codeBlockStyle: CodeBlockStyleId;
  quoteBlockStyle: QuoteBlockStyleId;
  animPreset: AnimPresetId;
  reducedMotion: boolean;
  osReducedMotion?: boolean;
  expSplitView: boolean;
  expKeySound: boolean;
  expSoundscapeResonator: boolean;
  expProseCadenceSpectrometer: boolean;
  expWritingHeatmapMatrix: boolean;
  expWordGoalVial: boolean;
  expFocusPrism: boolean;
  expWikilinkAstrolabe: boolean;
  expWikilinkPreview: boolean;
  expLongSentenceHint: boolean;
  expPushAnim: boolean;
  expSmoothCaret: boolean;
  expOpticalSlideProjector?: boolean;
  expExcerptCardStudio?: boolean;
  showMermaidDiagrams?: boolean;
  showWikilinkEmbeds?: boolean;
}

export type InlineCommandControlType = 'toggle' | 'cycle' | 'action';
export type InlineCommandCycleVariant = 'cycle' | 'option';

export interface InlineCommandVisualState {
  kind: 'setting' | 'action';
  /** 交互语义形态：布尔开关 / 枚举切换 / 即时动作 */
  controlType: InlineCommandControlType;
  /** 仅当 controlType === 'cycle' 时存在：轮换切换器 vs 定值选项 */
  cycleVariant?: InlineCommandCycleVariant;
  /** 当前开关是否处于激活/命中态 */
  active: boolean;
  /** 简短中文状态标签（用于切换器微标、无障碍或非激活行伪元素） */
  stateText: string;
  /** 悬停提示文案（说明当前状态与点击效果） */
  tooltip: string;
  /** 供辅助技术读取的无障碍标签 */
  ariaLabel: string;
  /** 是否为布尔/枚举类可切换状态（用于 aria-pressed / role=switch） */
  isToggleable: boolean;
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const PROTOCOL_PREFIX_RE = /^(setting|action):/i;

const BOOLEAN_VALUE_ALLOWLIST = new Set(['true', 'false', 'on', 'off', '1', '0']);

export const SETTING_ENUM_ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  theme: ['dark', 'light', 'system', 'toggle'],
  palette: ['aistudio', 'aurora', 'editorial', 'mono'],
  fontStyle: ['sans', 'serif', 'mono'],
  tableVisualStyle: ['minimal', 'bordered', 'striped'],
  codeBlockStyle: ['card', 'minimal', 'terminal'],
  quoteBlockStyle: ['accent-bar', 'card', 'editorial'],
  animPreset: ['spring', 'smooth', 'snappy', 'minimal'],
};

const SETTING_KEY_ALIASES: Readonly<Record<string, InlineSettingKey>> = {
  theme: 'theme',
  palette: 'palette',
  colorPreset: 'palette',
  font: 'fontStyle',
  fontStyle: 'fontStyle',
  focusMode: 'focusMode',
  focusDimming: 'focusDimming',
  expFocusDimming: 'focusDimming',
  sentenceFocus: 'sentenceFocus',
  expSentenceFocus: 'sentenceFocus',
  typewriterMode: 'typewriterMode',
  expTypewriterScroll: 'typewriterMode',
  zenMode: 'zenMode',
  zenWidth: 'zenMode',
  showLineNumbers: 'showLineNumbers',
  showOutlineRail: 'showOutlineRail',
  liveMarkdown: 'liveMarkdown',
  readableMode: 'readableMode',
  readableMdMode: 'readableMode',
  wordWrap: 'wordWrap',
  tableVisualStyle: 'tableVisualStyle',
  codeBlockStyle: 'codeBlockStyle',
  quoteBlockStyle: 'quoteBlockStyle',
  animPreset: 'animPreset',
  reducedMotion: 'reducedMotion',
  expSplitView: 'expSplitView',
  splitView: 'expSplitView',
  expKeySound: 'expKeySound',
  keySound: 'expKeySound',
  expSoundscape: 'expSoundscape',
  expSoundscapeResonator: 'expSoundscape',
  expCadence: 'expCadence',
  expProseCadenceSpectrometer: 'expCadence',
  expHeatmap: 'expHeatmap',
  expWritingHeatmapMatrix: 'expHeatmap',
  expWordGoal: 'expWordGoal',
  expWordGoalVial: 'expWordGoal',
  expPomodoro: 'expPomodoro',
  expFocusPrism: 'expPomodoro',
  expWikilinkAstrolabe: 'expWikilinkAstrolabe',
  expAstrolabe: 'expWikilinkAstrolabe',
  expWikilinkPreview: 'expWikilinkPreview',
  expLongSentenceHint: 'expLongSentenceHint',
  expPushAnim: 'expPushAnim',
  expSmoothCaret: 'expSmoothCaret',
  expOpticalSlideProjector: 'expOpticalSlideProjector',
  slideProjector: 'expOpticalSlideProjector',
  expExcerptCardStudio: 'expExcerptCardStudio',
  excerptCardStudio: 'expExcerptCardStudio',
  showMermaidDiagrams: 'showMermaidDiagrams',
  mermaidDiagrams: 'showMermaidDiagrams',
  showWikilinkEmbeds: 'showWikilinkEmbeds',
  wikilinkEmbeds: 'showWikilinkEmbeds',
};

const ACTION_NAME_ALIASES: Readonly<Record<string, InlineActionName>> = {
  openCommandPalette: 'openCommandPalette',
  openFileSearch: 'openFileSearch',
  openFullTextSearch: 'openFullTextSearch',
  openTodoPanel: 'openTodoPanel',
  openSettings: 'openSettings',
  openSettingsCenter: 'openSettingsCenter',
  openShortcuts: 'openShortcuts',
  openDailyNote: 'openDailyNote',
  openVersionHistory: 'openVersionHistory',
  openSoundscape: 'openSoundscape',
  openAstrolabe: 'openAstrolabe',
  openCadence: 'openCadence',
  openHeatmap: 'openHeatmap',
  openWordGoal: 'openWordGoal',
  openPomodoro: 'openPomodoro',
  openFocusPrism: 'openPomodoro',
  openSlideProjector: 'openSlideProjector',
  openExcerptCardStudio: 'openExcerptCardStudio',
  toggleReadMode: 'toggleReadMode',
  toggleFocusMode: 'toggleFocusMode',
  toggleSplitView: 'toggleSplitView',
};

export const SETTING_LABELS: Readonly<Record<InlineSettingKey, string>> = {
  theme: '深浅主题',
  palette: '调色盘',
  fontStyle: '字体排版',
  focusMode: '沉浸专注模式',
  focusDimming: '聚光灯暗化',
  sentenceFocus: '句子/段落聚光',
  typewriterMode: '打字机居中',
  zenMode: '极简居中栏宽',
  showLineNumbers: '显示行号',
  showOutlineRail: '右侧大纲导轨',
  liveMarkdown: '实时所见即所得',
  readableMode: '纯净阅读模式',
  wordWrap: '自动折行',
  tableVisualStyle: '表格样式',
  codeBlockStyle: '代码块样式',
  quoteBlockStyle: '引用块样式',
  animPreset: '动效手感',
  reducedMotion: '减弱动效',
  expSplitView: '实时分屏视图',
  expKeySound: '机械打字音效',
  expSoundscape: '光学声景共鸣器',
  expCadence: '光学写作韵律仪',
  expHeatmap: '光学写作热力晶阵',
  expWordGoal: '写作目标试管',
  expPomodoro: '心流计时棱镜',
  expWikilinkAstrolabe: '光学双链星盘仪',
  expWikilinkPreview: '双链悬停浮卡预览',
  expLongSentenceHint: '超长句波浪提示',
  expPushAnim: '打字推拉动效',
  expSmoothCaret: '丝滑光标动效',
  expOpticalSlideProjector: '光学幻灯片放映器',
  expExcerptCardStudio: '书摘长图卡片工坊',
  showMermaidDiagrams: 'Mermaid 图表渲染',
  showWikilinkEmbeds: '双链嵌入式引用',
};

export const ACTION_LABELS: Readonly<Record<InlineActionName, string>> = {
  openCommandPalette: '打开命令面板',
  openFileSearch: '快速跳转文档',
  openFullTextSearch: '打开全库全文检索',
  openTodoPanel: '打开跨文档待办清单',
  openSettings: '打开快捷偏好设置',
  openSettingsCenter: '打开完整设置中心',
  openShortcuts: '打开快捷键速查表',
  openDailyNote: '新建或打开今日笔记',
  openVersionHistory: '打开本地版本快照',
  openSoundscape: '唤起光学声景共鸣器',
  openAstrolabe: '唤起光学双链星盘仪',
  openCadence: '唤起光学写作韵律仪',
  openHeatmap: '唤起光学写作热力晶阵',
  openWordGoal: '唤起写作目标试管',
  openPomodoro: '唤起心流计时棱镜',
  openSlideProjector: '唤起光学幻灯片放映器',
  openExcerptCardStudio: '唤起书摘长图卡片工坊',
  toggleReadMode: '切换编辑 / 阅读模式',
  toggleFocusMode: '切换沉浸专注模式',
  toggleSplitView: '切换实时分屏预览',
};

export const ENUM_VALUE_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  theme: { dark: '深色', light: '浅色', system: '跟随系统' },
  palette: {
    aistudio: 'AI Studio 星夜',
    aurora: '极光森林',
    editorial: '暖金文学',
    mono: '极简银灰',
  },
  fontStyle: { sans: '无衬线', serif: '衬线', mono: '等宽' },
  tableVisualStyle: { minimal: '极简', bordered: '线框', striped: '斑马纹' },
  codeBlockStyle: { card: '卡片', minimal: '极简', terminal: '终端' },
  quoteBlockStyle: { 'accent-bar': '竖线', card: '卡片', editorial: '书卷' },
  animPreset: { spring: '弹性', smooth: '平滑', snappy: '快速', minimal: '关闭' },
};

export interface InlineCycleSlotSpec {
  /** 当前控件所有可能出现的中文候选状态标签（用于等宽占位与零偏移切换） */
  readonly candidateLabels: readonly string[];
  /** 所有候选标签中的最大等宽槽位度量值（单位 em） */
  readonly maxSlotWidthEm: number;
}

const READ_MODE_ACTION_LABELS: readonly string[] = ['阅读态', '编辑态'];

/**
 * 按当前深浅模式解析调色盘的真实中文名称（深浅 8 套色板动态映射）。
 */
export function getPaletteDisplayName(preset: string, darkMode: boolean): string {
  const paletteMap = darkMode ? DARK_PALETTES : LIGHT_PALETTES;
  const entry = paletteMap[preset as ColorPresetId];
  return entry?.name ?? ENUM_VALUE_LABELS.palette[preset] ?? preset;
}

/**
 * 按设置键返回全部候选中文展示标签（覆盖 ENUM_VALUE_LABELS 与深浅双态调色盘标签）。
 * 非枚举设置键返回空数组。
 */
export function getInlineSettingCandidateLabels(key: InlineSettingKey): readonly string[] {
  if (key === 'palette') {
    const seen = new Set<string>();
    const labels: string[] = [];
    const presets = SETTING_ENUM_ALLOWLIST.palette as readonly ColorPresetId[];
    for (const preset of presets) {
      const darkName = DARK_PALETTES[preset]?.name;
      if (darkName && !seen.has(darkName)) {
        seen.add(darkName);
        labels.push(darkName);
      }
      const lightName = LIGHT_PALETTES[preset]?.name;
      if (lightName && !seen.has(lightName)) {
        seen.add(lightName);
        labels.push(lightName);
      }
    }
    return labels;
  }
  const enumLabels = ENUM_VALUE_LABELS[key];
  if (!enumLabels) return [];
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const label of Object.values(enumLabels)) {
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

/**
 * 按解析后的内嵌协议指令返回轮换态所有候选中文展示标签。
 */
export function getInlineCommandCandidateLabels(
  cmd: ParsedInlineProtocolCommand
): readonly string[] {
  if (cmd.kind === 'action') {
    return cmd.action === 'toggleReadMode' ? READ_MODE_ACTION_LABELS : [];
  }
  return getInlineSettingCandidateLabels(cmd.key);
}

/**
 * 计算单个展示标签的近似等宽排版度量值（单位 em）：
 * 全角/CJK 字符记 1.0em，空格记 0.35em，其余半角字符记 0.58em。
 */
export function measureInlineLabelWidthEm(label: string): number {
  let width = 0;
  for (const ch of label) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === ' ') {
      width += 0.35;
    } else if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      width += 1;
    } else {
      width += 0.58;
    }
  }
  return Number(width.toFixed(2));
}

/**
 * 计算候选标签集合的最长等宽槽位度量值（单位 em）。
 */
export function measureInlineLabelSlotWidthEm(labels: readonly string[]): number {
  let maxWidth = 0;
  for (const label of labels) {
    const w = measureInlineLabelWidthEm(label);
    if (w > maxWidth) {
      maxWidth = w;
    }
  }
  return maxWidth;
}

/**
 * 返回轮换类内嵌控件的候选标签列表及最长等宽槽位宽度，供阅读态 StableLabelSlot
 * 与编辑态非激活行 ::after 共用，保证切换时横向 0px 位移。
 */
export function getInlineCycleSlotSpec(
  cmd: ParsedInlineProtocolCommand,
  fallbackStateText?: string
): InlineCycleSlotSpec {
  const baseLabels = getInlineCommandCandidateLabels(cmd);
  const candidateLabels =
    fallbackStateText && !baseLabels.includes(fallbackStateText)
      ? [...baseLabels, fallbackStateText]
      : baseLabels.length > 0
      ? baseLabels
      : fallbackStateText
      ? [fallbackStateText]
      : [];
  return {
    candidateLabels,
    maxSlotWidthEm: measureInlineLabelSlotWidthEm(candidateLabels),
  };
}

/** 判断字符串是否以 `setting:` 或 `action:` 受控协议开头 */
export function isInlineProtocolUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  return PROTOCOL_PREFIX_RE.test(rawUrl.trim());
}

/**
 * 解析并严格白名单校验 `setting:` / `action:` 协议 URL。
 * 任何未知协议、未注册键名、非法枚举/布尔值或控制字符均返回 `null`。
 */
export function parseInlineProtocolUrl(
  rawUrl: string | undefined | null
): ParsedInlineProtocolCommand | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  if (CONTROL_CHAR_RE.test(rawUrl)) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0) return null;

  const scheme = trimmed.slice(0, colonIdx).toLowerCase();
  const body = trimmed.slice(colonIdx + 1);
  if (!body || /\s/.test(body)) return null;

  if (scheme === 'setting') {
    const eqIdx = body.indexOf('=');
    const rawKey = eqIdx >= 0 ? body.slice(0, eqIdx) : body;
    const rawValue = eqIdx >= 0 ? body.slice(eqIdx + 1) : undefined;

    if (!rawKey || !Object.prototype.hasOwnProperty.call(SETTING_KEY_ALIASES, rawKey)) {
      return null;
    }
    const canonicalKey = SETTING_KEY_ALIASES[rawKey];

    if (rawValue !== undefined) {
      if (!rawValue) return null;
      const enumAllowed = SETTING_ENUM_ALLOWLIST[canonicalKey];
      if (enumAllowed) {
        if (!enumAllowed.includes(rawValue)) return null;
        return { kind: 'setting', rawUrl: trimmed, key: canonicalKey, value: rawValue };
      }
      const lowerVal = rawValue.toLowerCase();
      if (!BOOLEAN_VALUE_ALLOWLIST.has(lowerVal)) return null;
      const normalizedBool =
        lowerVal === 'true' || lowerVal === 'on' || lowerVal === '1' ? 'true' : 'false';
      return { kind: 'setting', rawUrl: trimmed, key: canonicalKey, value: normalizedBool };
    }

    return { kind: 'setting', rawUrl: trimmed, key: canonicalKey };
  }

  if (scheme === 'action') {
    if (!Object.prototype.hasOwnProperty.call(ACTION_NAME_ALIASES, body)) {
      return null;
    }
    return {
      kind: 'action',
      rawUrl: trimmed,
      action: ACTION_NAME_ALIASES[body],
    };
  }

  return null;
}

/** 读取某个白名单设置项在当前快照下的原始值 */
export function readSettingValueFromSnapshot(
  key: InlineSettingKey,
  snapshot: InlineSettingSnapshot
): boolean | string {
  switch (key) {
    case 'theme':
      return snapshot.themeMode;
    case 'palette':
      return snapshot.colorPreset;
    case 'fontStyle':
      return snapshot.fontStyle;
    case 'focusMode':
      return snapshot.focusMode;
    case 'focusDimming':
      return snapshot.expFocusDimming;
    case 'sentenceFocus':
      return snapshot.expSentenceFocus;
    case 'typewriterMode':
      return snapshot.expTypewriterScroll;
    case 'zenMode':
      return snapshot.zenWidth;
    case 'showLineNumbers':
      return snapshot.showLineNumbers;
    case 'showOutlineRail':
      return snapshot.showOutlineRail;
    case 'liveMarkdown':
      return snapshot.liveMarkdown;
    case 'readableMode':
      return snapshot.readableMdMode;
    case 'wordWrap':
      return snapshot.wordWrap;
    case 'tableVisualStyle':
      return snapshot.tableVisualStyle;
    case 'codeBlockStyle':
      return snapshot.codeBlockStyle;
    case 'quoteBlockStyle':
      return snapshot.quoteBlockStyle;
    case 'animPreset':
      return snapshot.animPreset;
    case 'reducedMotion':
      return snapshot.reducedMotion;
    case 'expSplitView':
      return snapshot.expSplitView;
    case 'expKeySound':
      return snapshot.expKeySound;
    case 'expSoundscape':
      return snapshot.expSoundscapeResonator;
    case 'expCadence':
      return snapshot.expProseCadenceSpectrometer;
    case 'expHeatmap':
      return snapshot.expWritingHeatmapMatrix;
    case 'expWordGoal':
      return snapshot.expWordGoalVial;
    case 'expPomodoro':
      return snapshot.expFocusPrism;
    case 'expWikilinkAstrolabe':
      return snapshot.expWikilinkAstrolabe;
    case 'expWikilinkPreview':
      return snapshot.expWikilinkPreview;
    case 'expLongSentenceHint':
      return snapshot.expLongSentenceHint;
    case 'expPushAnim':
      return snapshot.expPushAnim;
    case 'expSmoothCaret':
      return snapshot.expSmoothCaret;
    case 'expOpticalSlideProjector':
      return Boolean(snapshot.expOpticalSlideProjector);
    case 'expExcerptCardStudio':
      return snapshot.expExcerptCardStudio ?? true;
    case 'showMermaidDiagrams':
      return snapshot.showMermaidDiagrams ?? true;
    case 'showWikilinkEmbeds':
      return snapshot.showWikilinkEmbeds ?? true;
  }
}

/**
 * 将白名单内嵌协议指令明确归类为三种交互语义形态：
 * - `toggle`：二元布尔开关（微缩滑动开关）
 * - `cycle`：枚举/多档位循环或定值切换器
 * - `action`：一次性动作/面板唤起触发器
 */
export function classifyInlineCommandControlType(
  cmd: ParsedInlineProtocolCommand
): InlineCommandControlType {
  if (cmd.kind === 'action') {
    if (cmd.action === 'toggleFocusMode' || cmd.action === 'toggleSplitView') {
      return 'toggle';
    }
    if (cmd.action === 'toggleReadMode') {
      return 'cycle';
    }
    return 'action';
  }
  return Object.prototype.hasOwnProperty.call(SETTING_ENUM_ALLOWLIST, cmd.key)
    ? 'cycle'
    : 'toggle';
}

/** 根据当前设置快照计算内嵌链接的视觉状态、语义形态、状态徽标文案与悬停提示 */
export function resolveInlineCommandVisualState(
  cmd: ParsedInlineProtocolCommand,
  snapshot?: InlineSettingSnapshot
): InlineCommandVisualState {
  const controlType = classifyInlineCommandControlType(cmd);

  if (cmd.kind === 'action') {
    const label = ACTION_LABELS[cmd.action];
    if (cmd.action === 'toggleReadMode') {
      const active = Boolean(snapshot?.readableMdMode);
      const stateText = snapshot ? (active ? '阅读态' : '编辑态') : '阅读 / 编辑';
      return {
        kind: 'action',
        controlType,
        cycleVariant: 'cycle',
        active,
        stateText,
        tooltip: snapshot
          ? `${label} · 当前：${stateText}（点击切换）`
          : `${label}（点击切换）`,
        ariaLabel: snapshot ? `${label}，当前${stateText}` : label,
        isToggleable: true,
      };
    }
    if (cmd.action === 'toggleFocusMode') {
      const active = Boolean(snapshot?.focusMode);
      const stateText = active ? '已开启' : '未开启';
      return {
        kind: 'action',
        controlType,
        active,
        stateText,
        tooltip: snapshot
          ? `${label} · 当前：${stateText}（点击切换）`
          : `${label}（点击切换）`,
        ariaLabel: snapshot ? `${label}，当前${stateText}` : label,
        isToggleable: true,
      };
    }
    if (cmd.action === 'toggleSplitView') {
      const active = Boolean(snapshot?.expSplitView);
      const stateText = active ? '已开启' : '未开启';
      return {
        kind: 'action',
        controlType,
        active,
        stateText,
        tooltip: snapshot
          ? `${label} · 当前：${stateText}（点击切换）`
          : `${label}（点击切换）`,
        ariaLabel: snapshot ? `${label}，当前${stateText}` : label,
        isToggleable: true,
      };
    }
    return {
      kind: 'action',
      controlType,
      active: false,
      stateText: '执行',
      tooltip: `${label}（点击立即触发）`,
      ariaLabel: label,
      isToggleable: false,
    };
  }

  const settingLabel = SETTING_LABELS[cmd.key];
  const cycleVariant: InlineCommandCycleVariant | undefined =
    controlType === 'cycle'
      ? cmd.value && !(cmd.key === 'theme' && cmd.value === 'toggle')
        ? 'option'
        : 'cycle'
      : undefined;

  if (!snapshot) {
    return {
      kind: 'setting',
      controlType,
      cycleVariant,
      active: false,
      stateText: cmd.value ? (ENUM_VALUE_LABELS[cmd.key]?.[cmd.value] ?? cmd.value) : '切换',
      tooltip: `${settingLabel}（点击切换）`,
      ariaLabel: settingLabel,
      isToggleable: true,
    };
  }

  const currentVal = readSettingValueFromSnapshot(cmd.key, snapshot);

  // 主题模式特化：无参数或 toggle 时在深浅之间切换，显示当前深色/浅色
  if (cmd.key === 'theme') {
    if (cmd.value && cmd.value !== 'toggle') {
      const targetLabel = ENUM_VALUE_LABELS.theme[cmd.value] ?? cmd.value;
      const active =
        cmd.value === 'system'
          ? snapshot.themeMode === 'system'
          : cmd.value === 'dark'
          ? snapshot.darkMode && snapshot.themeMode !== 'system'
          : !snapshot.darkMode && snapshot.themeMode !== 'system';
      return {
        kind: 'setting',
        controlType,
        cycleVariant,
        active,
        stateText: active ? '当前' : targetLabel,
        tooltip: `${settingLabel}：${targetLabel} · ${active ? '当前已启用' : '点击切换'}`,
        ariaLabel: `${settingLabel}设为${targetLabel}，${active ? '当前已启用' : '未启用'}`,
        isToggleable: true,
      };
    }
    const modeLabel =
      snapshot.themeMode === 'system'
        ? ENUM_VALUE_LABELS.theme.system
        : snapshot.darkMode
        ? ENUM_VALUE_LABELS.theme.dark
        : ENUM_VALUE_LABELS.theme.light;
    return {
      kind: 'setting',
      controlType,
      cycleVariant,
      active: snapshot.darkMode,
      stateText: modeLabel,
      tooltip: `${settingLabel} · 当前：${modeLabel}（点击切换为${snapshot.darkMode ? '浅色' : '深色'}）`,
      ariaLabel: `${settingLabel}，当前${modeLabel}`,
      isToggleable: true,
    };
  }

  // 枚举类设置项
  const enumLabels = ENUM_VALUE_LABELS[cmd.key];
  if (enumLabels && typeof currentVal === 'string') {
    const resolveEnumLabel = (val: string) =>
      cmd.key === 'palette'
        ? getPaletteDisplayName(val, snapshot.darkMode)
        : (enumLabels[val] ?? val);
    const currentLabel = resolveEnumLabel(currentVal);
    if (cmd.value) {
      const targetLabel = resolveEnumLabel(cmd.value);
      const active = currentVal === cmd.value;
      return {
        kind: 'setting',
        controlType,
        cycleVariant,
        active,
        stateText: active ? '当前' : targetLabel,
        tooltip: `${settingLabel}：${targetLabel} · 当前：${currentLabel}${active ? '（已启用）' : '（点击切换）'}`,
        ariaLabel: `${settingLabel}${targetLabel}，${active ? '当前已启用' : `当前为${currentLabel}`}`,
        isToggleable: true,
      };
    }
    return {
      kind: 'setting',
      controlType,
      cycleVariant,
      active: true,
      stateText: currentLabel,
      tooltip: `${settingLabel} · 当前：${currentLabel}（点击轮换下一项）`,
      ariaLabel: `${settingLabel}，当前${currentLabel}`,
      isToggleable: true,
    };
  }

  // 布尔开关类设置项
  const isOn = Boolean(currentVal);
  if (cmd.value === 'true' || cmd.value === 'false') {
    const targetOn = cmd.value === 'true';
    const matched = isOn === targetOn;
    const stateText = matched ? (targetOn ? '已开启' : '已关闭') : targetOn ? '开启' : '关闭';
    return {
      kind: 'setting',
      controlType,
      active: matched,
      stateText,
      tooltip: `${settingLabel} · 当前：${isOn ? '已开启' : '未开启'}（点击${targetOn ? '开启' : '关闭'}）`,
      ariaLabel: `${settingLabel}，当前${isOn ? '已开启' : '未开启'}`,
      isToggleable: true,
    };
  }

  const stateText = isOn ? '已开启' : '未开启';
  return {
    kind: 'setting',
    controlType,
    active: isOn,
    stateText,
    tooltip: `${settingLabel} · 当前：${stateText}（点击${isOn ? '关闭' : '开启'}）`,
    ariaLabel: `${settingLabel}，当前${stateText}`,
    isToggleable: true,
  };
}

/**
 * 扫描给定单行文本，查找光标列号 `col` 所在的合法 `setting:`/`action:` 链接令牌。
 * 用于编辑态纯键盘触发（Enter / URL 段 Space）。
 */
export function findInlineCommandTokenAtColumn(
  lineText: string,
  col: number
): {
  command: ParsedInlineProtocolCommand;
  index: number;
  endIndex: number;
  urlStartCol: number;
} | null {
  if (!lineText || col < 0 || col > lineText.length) return null;
  if (!lineText.includes('](')) return null;
  const tokens = tokenizeInlineMarkdown(lineText);
  for (const token of tokens) {
    if (token.type !== 'link' || !token.linkUrl) continue;
    if (col < token.index || col > token.endIndex) continue;
    const cmd = parseInlineProtocolUrl(token.linkUrl);
    if (!cmd) continue;
    const labelLen = (token.linkLabel || '').length;
    const urlStartCol = token.index + 1 + labelLen + 2; // `[` + label + `](`
    return {
      command: cmd,
      index: token.index,
      endIndex: token.endIndex,
      urlStartCol,
    };
  }
  return null;
}

/**
 * 提取 Markdown 文档中所有 `setting:` 与 `action:` 链接（自动跳过围栏代码块与行内代码），
 * 供单元测试自动校验文档内不存在任何未注册或拼写错误的协议链接。
 */
export function extractInlineProtocolUrls(markdown: string): Array<{
  line: number;
  label: string;
  url: string;
  parsed: ParsedInlineProtocolCommand | null;
}> {
  const results: Array<{
    line: number;
    label: string;
    url: string;
    parsed: ParsedInlineProtocolCommand | null;
  }> = [];
  const lines = markdown.split('\n');
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (!lines[i].includes('setting:') && !lines[i].includes('action:')) continue;
    const tokens = tokenizeInlineMarkdown(lines[i]);
    for (const token of tokens) {
      if (token.type === 'link' && token.linkUrl && isInlineProtocolUrl(token.linkUrl)) {
        results.push({
          line: i + 1,
          label: token.linkLabel || '',
          url: token.linkUrl,
          parsed: parseInlineProtocolUrl(token.linkUrl),
        });
      }
    }
  }
  return results;
}
