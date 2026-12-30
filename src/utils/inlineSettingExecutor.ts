import type {
  AnimPresetId,
  CodeBlockStyleId,
  ColorPresetId,
  CommandPaletteMode,
  FontStyleId,
  QuoteBlockStyleId,
  TableVisualStyleId,
  ThemeMode,
} from '../types/editor';
import {
  ENUM_VALUE_LABELS,
  SETTING_ENUM_ALLOWLIST,
  SETTING_LABELS,
  getPaletteDisplayName,
  parseInlineProtocolUrl,
  readSettingValueFromSnapshot,
  type InlineSettingSnapshot,
} from './inlineSettingLinks';

/**
 * 文本内嵌 `setting:` / `action:` 协议执行器所需的真实回调集合。
 * 全部回调直接映射到仓库现有状态与能力，不执行任何未注册副作用。
 */
export interface InlineCommandHandlers {
  handleThemeModeChange: (nextMode: ThemeMode) => void;
  setColorPreset: (preset: ColorPresetId) => void;
  setFontStyle: (style: FontStyleId) => void;
  toggleFocusMode: (force?: boolean) => void;
  setExpFocusDimming: (val: boolean) => void;
  setExpSentenceFocus: (val: boolean) => void;
  setExpTypewriterScroll: (val: boolean) => void;
  setZenWidth: (val: boolean) => void;
  setShowLineNumbers: (val: boolean) => void;
  setShowOutlineRail: (val: boolean) => void;
  setLiveMarkdown: (val: boolean) => void;
  setReadableMdMode: (val: boolean) => void;
  setWordWrap: (val: boolean) => void;
  setTableVisualStyle: (style: TableVisualStyleId) => void;
  setCodeBlockStyle: (style: CodeBlockStyleId) => void;
  setQuoteBlockStyle: (style: QuoteBlockStyleId) => void;
  setAnimPreset: (preset: AnimPresetId) => void;
  setExpSplitView: (val: boolean) => void;
  setExpKeySound: (val: boolean) => void;
  setExpSoundscapeResonator: (val: boolean) => void;
  setExpProseCadenceSpectrometer: (val: boolean) => void;
  setExpWritingHeatmapMatrix: (val: boolean) => void;
  setExpWordGoalVial: (val: boolean) => void;
  setExpFocusPrism: (val: boolean) => void;
  setExpWikilinkAstrolabe: (val: boolean) => void;
  setExpWikilinkPreview: (val: boolean) => void;
  setExpLongSentenceHint: (val: boolean) => void;
  setExpPushAnim: (val: boolean) => void;
  setExpSmoothCaret: (val: boolean) => void;
  setExpOpticalSlideProjector?: (val: boolean) => void;
  setExpExcerptCardStudio?: (val: boolean) => void;
  setShowMermaidDiagrams?: (val: boolean) => void;
  setShowWikilinkEmbeds?: (val: boolean) => void;
  openCommandPalette: (mode: CommandPaletteMode) => void;
  openSettingsPopover: () => void;
  openSettingsCenter: () => void;
  openShortcutsModal: () => void;
  openDailyNote: () => void | Promise<void>;
  openVersionHistory: () => void;
  openSoundscapeShowcase: () => void;
  openAstrolabeShowcase: () => void;
  openCadenceShowcase: () => void;
  openHeatmapShowcase: () => void;
  openWordGoalShowcase: () => void;
  openPomodoroShowcase: () => void;
  openSlideProjectorShowcase?: () => void;
  openExcerptCardStudio?: () => void;
  showToast: (msg: string) => void;
}

export interface InlineCommandExecutionResult {
  executed: boolean;
  message?: string;
}

function cycleEnumValue<T extends string>(current: T, allowed: readonly T[]): T {
  const idx = allowed.indexOf(current);
  return allowed[(idx + 1) % allowed.length];
}

function resolveNextBoolean(current: boolean, value?: string): boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return !current;
}

/**
 * 校验并执行单条内嵌协议指令，成功后自动弹出简短中文 Toast 反馈。
 * 未知协议或未通过白名单校验的 URL 直接返回 `{ executed: false }`，零副作用。
 */
export function executeInlineProtocolCommand(
  rawUrl: string,
  snapshot: InlineSettingSnapshot,
  handlers: InlineCommandHandlers
): InlineCommandExecutionResult {
  const cmd = parseInlineProtocolUrl(rawUrl);
  if (!cmd) {
    return { executed: false };
  }

  const notify = (message: string): InlineCommandExecutionResult => {
    handlers.showToast(message);
    return { executed: true, message };
  };

  if (cmd.kind === 'action') {
    switch (cmd.action) {
      case 'openCommandPalette':
        handlers.openCommandPalette('commands');
        return notify('已打开命令面板');
      case 'openFileSearch':
        handlers.openCommandPalette('files');
        return notify('已打开快速文件跳转');
      case 'openFullTextSearch':
        handlers.openCommandPalette('search');
        return notify('已打开全库全文检索');
      case 'openTodoPanel':
        handlers.openCommandPalette('todos');
        return notify('已打开跨文档待办清单');
      case 'openSettings':
        handlers.openSettingsPopover();
        return notify('已打开快捷偏好设置');
      case 'openSettingsCenter':
        handlers.openSettingsCenter();
        return notify('已打开完整设置中心');
      case 'openShortcuts':
        handlers.openShortcutsModal();
        return notify('已打开快捷键速查表');
      case 'openDailyNote':
        void handlers.openDailyNote();
        return { executed: true, message: '正在打开今日笔记' };
      case 'openVersionHistory':
        handlers.openVersionHistory();
        return notify('已打开本地版本快照');
      case 'openSoundscape':
        if (!snapshot.expSoundscapeResonator) {
          handlers.setExpSoundscapeResonator(true);
        }
        handlers.openSoundscapeShowcase();
        return notify('已唤起光学声景共鸣器');
      case 'openAstrolabe':
        if (!snapshot.expWikilinkAstrolabe) {
          handlers.setExpWikilinkAstrolabe(true);
        }
        handlers.openAstrolabeShowcase();
        return notify('已唤起光学双链星盘仪');
      case 'openCadence':
        if (!snapshot.expProseCadenceSpectrometer) {
          handlers.setExpProseCadenceSpectrometer(true);
        }
        handlers.openCadenceShowcase();
        return notify('已唤起光学写作韵律仪');
      case 'openHeatmap':
        if (!snapshot.expWritingHeatmapMatrix) {
          handlers.setExpWritingHeatmapMatrix(true);
        }
        handlers.openHeatmapShowcase();
        return notify('已唤起光学写作热力晶阵');
      case 'openWordGoal':
        if (!snapshot.expWordGoalVial) {
          handlers.setExpWordGoalVial(true);
        }
        handlers.openWordGoalShowcase();
        return notify('已唤起写作目标试管');
      case 'openPomodoro':
        if (!snapshot.expFocusPrism) {
          handlers.setExpFocusPrism(true);
        }
        handlers.openPomodoroShowcase();
        return notify('已唤起心流计时棱镜');
      case 'openSlideProjector':
        if (!snapshot.expOpticalSlideProjector) {
          handlers.setExpOpticalSlideProjector?.(true);
        }
        handlers.openSlideProjectorShowcase?.();
        return notify('已唤起光学幻灯片放映器');
      case 'openExcerptCardStudio':
        if (snapshot.expExcerptCardStudio === false) {
          handlers.setExpExcerptCardStudio?.(true);
        }
        handlers.openExcerptCardStudio?.();
        return notify('已唤起书摘长图卡片工坊');
      case 'toggleReadMode': {
        const next = !snapshot.readableMdMode;
        handlers.setReadableMdMode(next);
        return notify(next ? '已切换至纯净阅读模式' : '已切换回双层编辑模式');
      }
      case 'toggleFocusMode': {
        const next = !snapshot.focusMode;
        handlers.toggleFocusMode(next);
        return notify(next ? '已开启沉浸专注模式（按 Esc 退出）' : '已退出沉浸专注模式');
      }
      case 'toggleSplitView': {
        const next = !snapshot.expSplitView;
        handlers.setExpSplitView(next);
        return notify(next ? '已开启实时分屏视图' : '已关闭实时分屏视图');
      }
    }
  }

  const label = SETTING_LABELS[cmd.key];
  const currentVal = readSettingValueFromSnapshot(cmd.key, snapshot);

  switch (cmd.key) {
    case 'theme': {
      const nextMode: ThemeMode =
        cmd.value === 'dark' || cmd.value === 'light' || cmd.value === 'system'
          ? cmd.value
          : snapshot.darkMode
          ? 'light'
          : 'dark';
      handlers.handleThemeModeChange(nextMode);
      return notify(`已切换主题：${ENUM_VALUE_LABELS.theme[nextMode]}`);
    }
    case 'palette': {
      const allowed = SETTING_ENUM_ALLOWLIST.palette as readonly ColorPresetId[];
      const next = (cmd.value as ColorPresetId | undefined) ?? cycleEnumValue(snapshot.colorPreset, allowed);
      handlers.setColorPreset(next);
      return notify(`已切换调色盘：${getPaletteDisplayName(next, snapshot.darkMode)}`);
    }
    case 'fontStyle': {
      const allowed = SETTING_ENUM_ALLOWLIST.fontStyle as readonly FontStyleId[];
      const next = (cmd.value as FontStyleId | undefined) ?? cycleEnumValue(snapshot.fontStyle, allowed);
      handlers.setFontStyle(next);
      return notify(`已切换字体：${ENUM_VALUE_LABELS.fontStyle[next]}`);
    }
    case 'tableVisualStyle': {
      const allowed = SETTING_ENUM_ALLOWLIST.tableVisualStyle as readonly TableVisualStyleId[];
      const next =
        (cmd.value as TableVisualStyleId | undefined) ??
        cycleEnumValue(snapshot.tableVisualStyle, allowed);
      handlers.setTableVisualStyle(next);
      return notify(`已切换表格样式：${ENUM_VALUE_LABELS.tableVisualStyle[next]}`);
    }
    case 'codeBlockStyle': {
      const allowed = SETTING_ENUM_ALLOWLIST.codeBlockStyle as readonly CodeBlockStyleId[];
      const next =
        (cmd.value as CodeBlockStyleId | undefined) ??
        cycleEnumValue(snapshot.codeBlockStyle, allowed);
      handlers.setCodeBlockStyle(next);
      return notify(`已切换代码块样式：${ENUM_VALUE_LABELS.codeBlockStyle[next]}`);
    }
    case 'quoteBlockStyle': {
      const allowed = SETTING_ENUM_ALLOWLIST.quoteBlockStyle as readonly QuoteBlockStyleId[];
      const next =
        (cmd.value as QuoteBlockStyleId | undefined) ??
        cycleEnumValue(snapshot.quoteBlockStyle, allowed);
      handlers.setQuoteBlockStyle(next);
      return notify(`已切换引用块样式：${ENUM_VALUE_LABELS.quoteBlockStyle[next]}`);
    }
    case 'animPreset': {
      const allowed = SETTING_ENUM_ALLOWLIST.animPreset as readonly AnimPresetId[];
      const next = (cmd.value as AnimPresetId | undefined) ?? cycleEnumValue(snapshot.animPreset, allowed);
      handlers.setAnimPreset(next);
      return notify(`已切换动效手感：${ENUM_VALUE_LABELS.animPreset[next]}`);
    }
    case 'reducedMotion': {
      const next = resolveNextBoolean(snapshot.reducedMotion, cmd.value);
      handlers.setAnimPreset(next ? 'minimal' : 'spring');
      if (!next && snapshot.osReducedMotion) {
        return notify('已切回应用内弹性预设，但当前仍受系统「减弱动态效果」设置覆盖');
      }
      return notify(next ? '已开启减弱动效（极简模式）' : '已恢复丝滑弹簧动效');
    }
    case 'focusMode': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.toggleFocusMode(next);
      return notify(next ? '已开启沉浸专注模式（按 Esc 退出）' : '已退出沉浸专注模式');
    }
    case 'focusDimming': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpFocusDimming(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'sentenceFocus': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpSentenceFocus(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'typewriterMode': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpTypewriterScroll(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'zenMode': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setZenWidth(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'showLineNumbers': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setShowLineNumbers(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'showOutlineRail': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setShowOutlineRail(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'liveMarkdown': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setLiveMarkdown(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'readableMode': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setReadableMdMode(next);
      return notify(next ? '已切换至纯净阅读模式' : '已切换回双层编辑模式');
    }
    case 'wordWrap': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setWordWrap(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expSplitView': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpSplitView(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expKeySound': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpKeySound(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expSoundscape': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpSoundscapeResonator(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expCadence': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpProseCadenceSpectrometer(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expHeatmap': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpWritingHeatmapMatrix(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expWordGoal': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpWordGoalVial(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expPomodoro': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpFocusPrism(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expWikilinkAstrolabe': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpWikilinkAstrolabe(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expWikilinkPreview': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpWikilinkPreview(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expLongSentenceHint': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpLongSentenceHint(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expPushAnim': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpPushAnim(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expSmoothCaret': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpSmoothCaret(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expOpticalSlideProjector': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpOpticalSlideProjector?.(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'expExcerptCardStudio': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setExpExcerptCardStudio?.(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'showMermaidDiagrams': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setShowMermaidDiagrams?.(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
    case 'showWikilinkEmbeds': {
      const next = resolveNextBoolean(Boolean(currentVal), cmd.value);
      handlers.setShowWikilinkEmbeds?.(next);
      return notify(`${next ? '已开启' : '已关闭'}${label}`);
    }
  }
}
