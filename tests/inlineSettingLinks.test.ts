import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ACTION_LABELS,
  ENUM_VALUE_LABELS,
  SETTING_ENUM_ALLOWLIST,
  SETTING_LABELS,
  classifyInlineCommandControlType,
  extractInlineProtocolUrls,
  findInlineCommandTokenAtColumn,
  getInlineCommandCandidateLabels,
  getInlineCycleSlotSpec,
  getInlineSettingCandidateLabels,
  getPaletteDisplayName,
  isInlineProtocolUrl,
  measureInlineLabelSlotWidthEm,
  measureInlineLabelWidthEm,
  parseInlineProtocolUrl,
  resolveInlineCommandVisualState,
  type InlineActionName,
  type InlineSettingKey,
  type InlineSettingSnapshot,
} from '../src/utils/inlineSettingLinks';
import {
  executeInlineProtocolCommand,
  type InlineCommandHandlers,
} from '../src/utils/inlineSettingExecutor';
import { tokenizeInlineMarkdown } from '../src/utils/markdownGrammar';
import { buildStandaloneHtml } from '../src/workspace/htmlExport';
import {
  dispatchEditorKeyDown,
  handleInlineCommandKey,
} from '../src/hooks/editorKeyHandlers';
import type { EditorKeyHandlerContext } from '../src/hooks/editorKeyHandlers/types';
import { DEFAULT_WELCOME_CONTENT } from '../server/config';

function createSnapshot(
  overrides: Partial<InlineSettingSnapshot> = {}
): InlineSettingSnapshot {
  return {
    darkMode: true,
    themeMode: 'dark',
    colorPreset: 'aistudio',
    fontStyle: 'serif',
    focusMode: false,
    expFocusDimming: false,
    expSentenceFocus: false,
    expTypewriterScroll: false,
    zenWidth: true,
    showLineNumbers: false,
    showOutlineRail: true,
    liveMarkdown: true,
    readableMdMode: false,
    wordWrap: true,
    tableVisualStyle: 'minimal',
    codeBlockStyle: 'card',
    quoteBlockStyle: 'accent-bar',
    animPreset: 'spring',
    reducedMotion: false,
    expSplitView: false,
    expKeySound: false,
    expSoundscapeResonator: false,
    expProseCadenceSpectrometer: false,
    expWritingHeatmapMatrix: false,
    expWordGoalVial: false,
    expFocusPrism: false,
    expWikilinkAstrolabe: false,
    expWikilinkPreview: true,
    expLongSentenceHint: false,
    expPushAnim: true,
    expSmoothCaret: true,
    ...overrides,
  };
}

function createRecordedHandlers() {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const rec = (name: string) => (...args: unknown[]) => {
    calls.push({ name, args });
  };
  const handlers: InlineCommandHandlers = {
    handleThemeModeChange: rec('handleThemeModeChange'),
    setColorPreset: rec('setColorPreset'),
    setFontStyle: rec('setFontStyle'),
    toggleFocusMode: rec('toggleFocusMode'),
    setExpFocusDimming: rec('setExpFocusDimming'),
    setExpSentenceFocus: rec('setExpSentenceFocus'),
    setExpTypewriterScroll: rec('setExpTypewriterScroll'),
    setZenWidth: rec('setZenWidth'),
    setShowLineNumbers: rec('setShowLineNumbers'),
    setShowOutlineRail: rec('setShowOutlineRail'),
    setLiveMarkdown: rec('setLiveMarkdown'),
    setReadableMdMode: rec('setReadableMdMode'),
    setWordWrap: rec('setWordWrap'),
    setTableVisualStyle: rec('setTableVisualStyle'),
    setCodeBlockStyle: rec('setCodeBlockStyle'),
    setQuoteBlockStyle: rec('setQuoteBlockStyle'),
    setAnimPreset: rec('setAnimPreset'),
    setExpSplitView: rec('setExpSplitView'),
    setExpKeySound: rec('setExpKeySound'),
    setExpSoundscapeResonator: rec('setExpSoundscapeResonator'),
    setExpProseCadenceSpectrometer: rec('setExpProseCadenceSpectrometer'),
    setExpWritingHeatmapMatrix: rec('setExpWritingHeatmapMatrix'),
    setExpWordGoalVial: rec('setExpWordGoalVial'),
    setExpFocusPrism: rec('setExpFocusPrism'),
    setExpWikilinkAstrolabe: rec('setExpWikilinkAstrolabe'),
    setExpWikilinkPreview: rec('setExpWikilinkPreview'),
    setExpLongSentenceHint: rec('setExpLongSentenceHint'),
    setExpPushAnim: rec('setExpPushAnim'),
    setExpSmoothCaret: rec('setExpSmoothCaret'),
    openCommandPalette: rec('openCommandPalette'),
    openSettingsPopover: rec('openSettingsPopover'),
    openSettingsCenter: rec('openSettingsCenter'),
    openShortcutsModal: rec('openShortcutsModal'),
    openDailyNote: rec('openDailyNote'),
    openVersionHistory: rec('openVersionHistory'),
    openSoundscapeShowcase: rec('openSoundscapeShowcase'),
    openAstrolabeShowcase: rec('openAstrolabeShowcase'),
    openCadenceShowcase: rec('openCadenceShowcase'),
    openHeatmapShowcase: rec('openHeatmapShowcase'),
    openWordGoalShowcase: rec('openWordGoalShowcase'),
    openPomodoroShowcase: rec('openPomodoroShowcase'),
    showToast: rec('showToast'),
  };
  return { handlers, calls };
}

describe('内联设置与功能超链接协议 (setting: / action:)', () => {
  describe('白名单解析与安全拦截', () => {
    it('解析合法的 setting: 布尔、枚举与别名指令', () => {
      assert.deepEqual(parseInlineProtocolUrl('setting:theme=toggle'), {
        kind: 'setting',
        key: 'theme',
        value: 'toggle',
        rawUrl: 'setting:theme=toggle',
      });
      assert.deepEqual(parseInlineProtocolUrl('setting:palette=aurora'), {
        kind: 'setting',
        key: 'palette',
        value: 'aurora',
        rawUrl: 'setting:palette=aurora',
      });
      assert.deepEqual(parseInlineProtocolUrl('setting:font=mono'), {
        kind: 'setting',
        key: 'fontStyle',
        value: 'mono',
        rawUrl: 'setting:font=mono',
      });
      assert.deepEqual(parseInlineProtocolUrl('setting:focusDimming'), {
        kind: 'setting',
        key: 'focusDimming',
        rawUrl: 'setting:focusDimming',
      });
      assert.deepEqual(parseInlineProtocolUrl('setting:showLineNumbers=true'), {
        kind: 'setting',
        key: 'showLineNumbers',
        value: 'true',
        rawUrl: 'setting:showLineNumbers=true',
      });
      assert.deepEqual(parseInlineProtocolUrl('setting:tableVisualStyle=striped'), {
        kind: 'setting',
        key: 'tableVisualStyle',
        value: 'striped',
        rawUrl: 'setting:tableVisualStyle=striped',
      });
    });

    it('解析合法的 action: 指令', () => {
      assert.deepEqual(parseInlineProtocolUrl('action:openCommandPalette'), {
        kind: 'action',
        action: 'openCommandPalette',
        rawUrl: 'action:openCommandPalette',
      });
      assert.deepEqual(parseInlineProtocolUrl('action:openSoundscape'), {
        kind: 'action',
        action: 'openSoundscape',
        rawUrl: 'action:openSoundscape',
      });
      assert.deepEqual(parseInlineProtocolUrl('action:toggleReadMode'), {
        kind: 'action',
        action: 'toggleReadMode',
        rawUrl: 'action:toggleReadMode',
      });
    });

    it('严格拦截未注册键名、非法枚举值、危险协议与控制字符', () => {
      const invalidUrls = [
        '',
        'https://example.com',
        'mailto:user@example.com',
        '#heading-anchor',
        'javascript:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'setting:',
        'action:',
        'setting:unknownKey',
        'setting:theme=neon',
        'setting:palette=rainbow',
        'setting:font=comic-sans',
        'setting:focusMode=maybe',
        'setting:theme=dark\n',
        'setting:theme=dark extra',
        'action:evalSomething',
        'action:openSettings=1',
      ];
      for (const url of invalidUrls) {
        assert.equal(
          parseInlineProtocolUrl(url),
          null,
          `应拦截 ${JSON.stringify(url)}`
        );
      }
      assert.equal(isInlineProtocolUrl('https://example.com'), false);
      assert.equal(isInlineProtocolUrl('setting:theme=dark'), true);
      assert.equal(isInlineProtocolUrl('action:openSettings'), true);
    });
  });

  describe('Markdown 行内词法识别', () => {
    it('在不影响普通 http(s) 外链的前提下识别 setting: 与 action: 链接', () => {
      const line =
        '试试 [切换深浅](setting:theme=toggle) 与 [声景](action:openSoundscape) 和 [官网](https://example.com)';
      const links = tokenizeInlineMarkdown(line).filter((t) => t.type === 'link');
      assert.deepEqual(
        links.map((l) => ({ label: l.linkLabel, url: l.linkUrl })),
        [
          { label: '切换深浅', url: 'setting:theme=toggle' },
          { label: '声景', url: 'action:openSoundscape' },
          { label: '官网', url: 'https://example.com' },
        ]
      );
    });
  });

  describe('执行器与实时状态同步', () => {
    it('执行 setting: 与 action: 指令时调用真实回调并返回中文 Toast 反馈', () => {
      const { handlers, calls } = createRecordedHandlers();
      const darkSnap = createSnapshot({ darkMode: true, themeMode: 'dark' });

      const r1 = executeInlineProtocolCommand('setting:theme=toggle', darkSnap, handlers);
      assert.equal(r1.executed, true);
      assert.deepEqual(
        calls.find((c) => c.name === 'handleThemeModeChange')?.args,
        ['light']
      );
      assert.deepEqual(
        calls.find((c) => c.name === 'showToast')?.args,
        ['已切换主题：浅色']
      );

      const r2 = executeInlineProtocolCommand('setting:palette=aurora', darkSnap, handlers);
      assert.equal(r2.executed, true);
      assert.deepEqual(
        calls.find((c) => c.name === 'setColorPreset')?.args,
        ['aurora']
      );

      const r3 = executeInlineProtocolCommand('action:openSoundscape', darkSnap, handlers);
      assert.equal(r3.executed, true);
      assert.equal(
        calls.filter((c) => c.name === 'openSoundscapeShowcase').length,
        1
      );

      const r4 = executeInlineProtocolCommand('setting:focusDimming', darkSnap, handlers);
      assert.equal(r4.executed, true);
      assert.deepEqual(
        calls.find((c) => c.name === 'setExpFocusDimming')?.args,
        [true]
      );
    });

    it('拦截非法协议执行，不触发任何副作用或 Toast', () => {
      const { handlers, calls } = createRecordedHandlers();
      const snap = createSnapshot();
      const res = executeInlineProtocolCommand('javascript:alert(1)', snap, handlers);
      assert.deepEqual(res, { executed: false });
      assert.equal(calls.length, 0);
    });

    it('当外部设置状态变更时，视觉状态胶囊实时同步更新', () => {
      const cmdThemeDark = parseInlineProtocolUrl('setting:theme=dark')!;
      const cmdFocusDim = parseInlineProtocolUrl('setting:focusDimming')!;
      const cmdReadMode = parseInlineProtocolUrl('action:toggleReadMode')!;

      const s1 = resolveInlineCommandVisualState(
        cmdThemeDark,
        createSnapshot({ darkMode: true, themeMode: 'dark' })
      );
      assert.equal(s1.active, true);
      assert.equal(s1.stateText, '当前');

      const s2 = resolveInlineCommandVisualState(
        cmdThemeDark,
        createSnapshot({ darkMode: false, themeMode: 'light' })
      );
      assert.equal(s2.active, false);

      const fOff = resolveInlineCommandVisualState(
        cmdFocusDim,
        createSnapshot({ expFocusDimming: false })
      );
      const fOn = resolveInlineCommandVisualState(
        cmdFocusDim,
        createSnapshot({ expFocusDimming: true })
      );
      assert.equal(fOff.active, false);
      assert.equal(fOff.stateText, '未开启');
      assert.equal(fOn.active, true);
      assert.equal(fOn.stateText, '已开启');

      const readOff = resolveInlineCommandVisualState(
        cmdReadMode,
        createSnapshot({ readableMdMode: false })
      );
      const readOn = resolveInlineCommandVisualState(
        cmdReadMode,
        createSnapshot({ readableMdMode: true })
      );
      assert.equal(readOff.stateText, '编辑态');
      assert.equal(readOn.stateText, '阅读态');
      assert.equal(readOff.controlType, 'cycle');
      assert.equal(readOff.cycleVariant, 'cycle');
    });

    it('全量白名单指令均准确归类为 toggle / cycle / action 三类语义形态', () => {
      const allSettingKeys = Object.keys(SETTING_LABELS) as InlineSettingKey[];
      for (const key of allSettingKeys) {
        const parsed = parseInlineProtocolUrl(`setting:${key}`);
        assert.ok(parsed, `setting:${key} 应通过解析`);
        const expectedType = Object.prototype.hasOwnProperty.call(SETTING_ENUM_ALLOWLIST, key)
          ? 'cycle'
          : 'toggle';
        assert.equal(
          classifyInlineCommandControlType(parsed),
          expectedType,
          `setting:${key} 应归类为 ${expectedType}`
        );
      }

      const allActions = Object.keys(ACTION_LABELS) as InlineActionName[];
      for (const action of allActions) {
        const parsed = parseInlineProtocolUrl(`action:${action}`);
        assert.ok(parsed, `action:${action} 应通过解析`);
        const expectedType =
          action === 'toggleFocusMode' || action === 'toggleSplitView'
            ? 'toggle'
            : action === 'toggleReadMode'
              ? 'cycle'
              : 'action';
        assert.equal(
          classifyInlineCommandControlType(parsed),
          expectedType,
          `action:${action} 应归类为 ${expectedType}`
        );
      }

      const snap = createSnapshot();
      const themeCycle = resolveInlineCommandVisualState(
        parseInlineProtocolUrl('setting:theme=toggle')!,
        snap
      );
      assert.equal(themeCycle.controlType, 'cycle');
      assert.equal(themeCycle.cycleVariant, 'cycle');

      const paletteOption = resolveInlineCommandVisualState(
        parseInlineProtocolUrl('setting:palette=aurora')!,
        snap
      );
      assert.equal(paletteOption.controlType, 'cycle');
      assert.equal(paletteOption.cycleVariant, 'option');

      const boolToggle = resolveInlineCommandVisualState(
        parseInlineProtocolUrl('setting:showLineNumbers')!,
        snap
      );
      assert.equal(boolToggle.controlType, 'toggle');
      assert.equal(boolToggle.cycleVariant, undefined);

      const actionTrigger = resolveInlineCommandVisualState(
        parseInlineProtocolUrl('action:openCommandPalette')!,
        snap
      );
      assert.equal(actionTrigger.controlType, 'action');
      assert.equal(actionTrigger.cycleVariant, undefined);
    });
  });

  describe('独立 HTML 导出安全降级', () => {
    it('将 setting: 与 action: 降级为三类语义静态徽标且保留普通 https 外链', async () => {
      const md = [
        '点击 [深浅模式](setting:theme=toggle)、[显示行号](setting:showLineNumbers) 或 [声景共鸣器](action:openSoundscape)。',
        '普通外链：[访问官网](https://example.com)。',
      ].join('\n\n');

      const { html } = await buildStandaloneHtml({
        title: '导出测试',
        content: md,
        darkMode: true,
        colorPreset: 'aistudio',
        fontStyle: 'serif',
        fontSize: 17,
        lineHeight: 1.8,
        tableVisualStyle: 'minimal',
        codeBlockStyle: 'card',
        quoteBlockStyle: 'accent-bar',
      });

      assert.equal(html.includes('href="setting:'), false);
      assert.equal(html.includes('href="action:'), false);
      assert.equal(html.includes('data-inline-cmd-kind="setting"'), true);
      assert.equal(html.includes('data-inline-cmd-kind="action"'), true);
      assert.equal(html.includes('data-inline-cmd-type="cycle"'), true);
      assert.equal(html.includes('data-inline-cmd-type="toggle"'), true);
      assert.equal(html.includes('data-inline-cmd-type="action"'), true);
      assert.equal(html.includes('md-inline-cmd-badge-cycle'), true);
      assert.equal(html.includes('md-inline-cmd-badge-toggle'), true);
      assert.equal(html.includes('md-inline-cmd-badge-action'), true);
      assert.equal(html.includes('深浅模式'), true);
      assert.equal(html.includes('显示行号'), true);
      assert.equal(html.includes('声景共鸣器'), true);
      assert.equal(html.includes('href="https://example.com/"'), true);
    });
  });

  describe('编辑态键盘触发 (Enter / URL 段 Space)', () => {
    function makeKeyCtx(
      line: string,
      col: number,
      key: string,
      executeInlineCommand: (rawUrl: string) => void,
      mods: { isMod?: boolean; altKey?: boolean; shiftKey?: boolean } = {}
    ): { ctx: EditorKeyHandlerContext; getPreventCount: () => number } {
      let preventCount = 0;
      const ctx = {
        e: {
          key,
          keyCode: key === 'Enter' ? 13 : 32,
          ctrlKey: Boolean(mods.isMod),
          metaKey: false,
          shiftKey: Boolean(mods.shiftKey),
          altKey: Boolean(mods.altKey),
          preventDefault: () => {
            preventCount += 1;
          },
        },
        start: col,
        end: col,
        isMod: Boolean(mods.isMod),
        docLineIndex: {
          lines: [line],
          lineStartOffsets: [0],
          getLineAndColFromOffset: (offset: number) => ({
            lineIdx: 0,
            colIdx: offset,
            lineNum: 1,
            colNum: offset + 1,
          }),
        },
        executeInlineCommand,
      } as unknown as EditorKeyHandlerContext;
      return { ctx, getPreventCount: () => preventCount };
    }

    it('光标位于令牌内部按 Enter 触发执行；位于令牌末尾按 Enter 不拦截正常换行', () => {
      const line = '试试 [显示行号](setting:showLineNumbers)';
      const hit = findInlineCommandTokenAtColumn(line, 6);
      assert.notEqual(hit, null);

      const triggered: string[] = [];
      const inside = makeKeyCtx(line, hit!.index + 3, 'Enter', (u) => triggered.push(u));
      assert.equal(handleInlineCommandKey(inside.ctx), true);
      assert.equal(inside.getPreventCount(), 1);
      assert.deepEqual(triggered, ['setting:showLineNumbers']);

      const atEnd = makeKeyCtx(line, line.length, 'Enter', (u) => triggered.push(u));
      assert.equal(handleInlineCommandKey(atEnd.ctx), false);
      assert.equal(atEnd.getPreventCount(), 0);
    });

    it('光标位于协议 URL 段按 Space 触发执行，位于文案段按 Space 保留正常空格输入', () => {
      const line = '试试 [显示行号](setting:showLineNumbers)';
      const hit = findInlineCommandTokenAtColumn(line, 6)!;

      const triggered: string[] = [];
      const inLabel = makeKeyCtx(line, hit.index + 2, ' ', (u) => triggered.push(u));
      assert.equal(handleInlineCommandKey(inLabel.ctx), false);
      assert.equal(triggered.length, 0);

      const inUrl = makeKeyCtx(line, hit.urlStartCol + 4, ' ', (u) => triggered.push(u));
      assert.equal(handleInlineCommandKey(inUrl.ctx), true);
      assert.equal(inUrl.getPreventCount(), 1);
      assert.deepEqual(triggered, ['setting:showLineNumbers']);
    });

    it('dispatchEditorKeyDown 全链路优先分发 Ctrl/Cmd+Enter 触发内嵌指令，并在普通文本/Shift/选区场景回落至上下插行', () => {
      const line = '试试 [显示行号](setting:showLineNumbers) 与 [快捷键](action:openShortcuts)';
      const hit = findInlineCommandTokenAtColumn(line, 6)!;
      assert.ok(hit);

      function makeDispatchCtx(
        val: string,
        start: number,
        end: number,
        mods: { isMod?: boolean; shiftKey?: boolean } = {}
      ) {
        const triggered: string[] = [];
        const edits: Array<{ nextVal: string; selStart: number; selEnd: number }> = [];
        let preventCount = 0;
        const lastPushActionRef: { current: unknown } = { current: null };
        const ctx = {
          e: {
            key: 'Enter',
            keyCode: 13,
            ctrlKey: Boolean(mods.isMod),
            metaKey: false,
            shiftKey: Boolean(mods.shiftKey),
            altKey: false,
            preventDefault: () => {
              preventCount += 1;
            },
          },
          val,
          start,
          end,
          isMod: Boolean(mods.isMod),
          docLineIndex: {
            lines: [val],
            lineStartOffsets: [0],
            getLineAndColFromOffset: (offset: number) => ({
              lineIdx: 0,
              colIdx: offset,
              lineNum: 1,
              colNum: offset + 1,
            }),
          },
          slashMenuState: { open: false, query: '', selectedIndex: 0 },
          wikilinkMenuState: { open: false, query: '', selectedIndex: 0 },
          filteredSlashItems: [],
          filteredWikilinkItems: [],
          expPushAnim: true,
          lastPushActionRef,
          desiredCaretXRef: { current: null },
          executeInlineCommand: (rawUrl: string) => triggered.push(rawUrl),
          applyEditorEdit: (nextVal: string, selStart: number, selEnd: number) => {
            edits.push({ nextVal, selStart, selEnd });
          },
        } as unknown as EditorKeyHandlerContext;
        return { ctx, triggered, edits, lastPushActionRef, getPreventCount: () => preventCount };
      }

      // 1. 光标位于内嵌指令边界或内部 + Ctrl/Cmd+Enter -> 优先触发指令且不插行
      const onBoundary = makeDispatchCtx(line, hit.endIndex, hit.endIndex, { isMod: true });
      assert.equal(dispatchEditorKeyDown(onBoundary.ctx), true);
      assert.equal(onBoundary.getPreventCount(), 1);
      assert.deepEqual(onBoundary.triggered, ['setting:showLineNumbers']);
      assert.equal(onBoundary.edits.length, 0);

      // 2. 光标位于普通文本 + Ctrl/Cmd+Enter -> 回落至 handleEditorShortcutKey 下方插行并保留推拉动效
      const plainText = makeDispatchCtx('普通文本行', 2, 2, { isMod: true });
      assert.equal(dispatchEditorKeyDown(plainText.ctx), true);
      assert.equal(plainText.triggered.length, 0);
      assert.equal(plainText.edits.length, 1);
      assert.equal(plainText.edits[0].nextVal, '普通文本行\n');
      assert.ok(plainText.lastPushActionRef.current);

      // 3. 光标位于内嵌指令内但按下 Shift (Ctrl/Cmd+Shift+Enter) -> 回落至上方插行
      const withShift = makeDispatchCtx(line, hit.index + 2, hit.index + 2, {
        isMod: true,
        shiftKey: true,
      });
      assert.equal(dispatchEditorKeyDown(withShift.ctx), true);
      assert.equal(withShift.triggered.length, 0);
      assert.equal(withShift.edits.length, 1);
      assert.equal(withShift.edits[0].nextVal, '\n' + line);

      // 4. 存在选区 + Ctrl/Cmd+Enter -> 回落至下方插行
      const withSelection = makeDispatchCtx(line, hit.index, hit.index + 4, { isMod: true });
      assert.equal(dispatchEditorKeyDown(withSelection.ctx), true);
      assert.equal(withSelection.triggered.length, 0);
      assert.equal(withSelection.edits.length, 1);
    });

    it('ShortcutsModal 文档编辑分组包含内嵌设置/动作链接键盘触发说明', () => {
      const shortcutsSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/ShortcutsModal.tsx'),
        'utf-8'
      );
      assert.match(shortcutsSrc, /内嵌设置 \/ 动作链接/);
      assert.match(shortcutsSrc, /Ctrl \/ Cmd \+ Enter · Space/);
    });
  });

  describe('「欢迎使用.txt」内容同步与全量链接校验', () => {
    it("TeRiRi's Home/欢迎使用.txt 与 server/config.ts 的 DEFAULT_WELCOME_CONTENT 完全一致", () => {
      const welcomeFilePath = path.resolve(
        process.cwd(),
        "TeRiRi's Home",
        '欢迎使用.txt'
      );
      assert.equal(fs.existsSync(welcomeFilePath), true);
      const diskContent = fs.readFileSync(welcomeFilePath, 'utf-8').replace(/\r\n/g, '\n');
      assert.equal(diskContent, DEFAULT_WELCOME_CONTENT);
    });

    it('欢迎文档内嵌的每一条 setting: / action: 链接均通过白名单校验', () => {
      const extracted = extractInlineProtocolUrls(DEFAULT_WELCOME_CONTENT);
      assert.ok(extracted.length >= 25, `期望至少 25 条协议链接，实际 ${extracted.length}`);
      const invalid = extracted.filter((item) => item.parsed === null);
      assert.deepEqual(invalid, []);
    });
  });

  describe('等宽防抖候选标签与槽位宽度纯函数计算', () => {
    it('按设置键返回全量候选中文展示标签（覆盖 ENUM_VALUE_LABELS 与主题模式标签）', () => {
      assert.deepEqual(getInlineSettingCandidateLabels('theme'), ['深色', '浅色', '跟随系统']);
      assert.deepEqual(getInlineSettingCandidateLabels('fontStyle'), ['无衬线', '衬线', '等宽']);
      assert.deepEqual(getInlineSettingCandidateLabels('tableVisualStyle'), ['极简', '线框', '斑马纹']);
      assert.deepEqual(getInlineSettingCandidateLabels('showLineNumbers'), []);

      for (const enumKey of Object.keys(ENUM_VALUE_LABELS) as InlineSettingKey[]) {
        const labels = getInlineSettingCandidateLabels(enumKey);
        if (enumKey === 'palette') {
          assert.equal(labels.length, 8);
          for (const darkLabel of Object.values(ENUM_VALUE_LABELS.palette)) {
            assert.ok(labels.includes(darkLabel), `palette candidate labels should include ${darkLabel}`);
          }
          for (const lightLabel of ['晴空微蓝', '晨雾极光', '暖纸手稿', '墨韵素白']) {
            assert.ok(labels.includes(lightLabel), `palette candidate labels should include ${lightLabel}`);
          }
        } else {
          assert.deepEqual(labels, Object.values(ENUM_VALUE_LABELS[enumKey]));
        }
      }
    });

    it('正确度量中英文标签宽度并计算轮换控件最大等宽槽位', () => {
      assert.equal(measureInlineLabelWidthEm('深色'), 2);
      assert.equal(measureInlineLabelWidthEm('无衬线'), 3);
      assert.equal(measureInlineLabelWidthEm('跟随系统'), 4);
      assert.equal(measureInlineLabelSlotWidthEm(['深色', '浅色', '跟随系统']), 4);
      assert.equal(measureInlineLabelSlotWidthEm(['极简', '线框', '斑马纹']), 3);

      const themeCmd = parseInlineProtocolUrl('setting:theme=toggle')!;
      const themeSpec = getInlineCycleSlotSpec(themeCmd, '深色');
      assert.deepEqual(themeSpec.candidateLabels, ['深色', '浅色', '跟随系统']);
      assert.equal(themeSpec.maxSlotWidthEm, 4);

      const fontCmd = parseInlineProtocolUrl('setting:fontStyle')!;
      const fontSpec = getInlineCycleSlotSpec(fontCmd, '衬线');
      assert.deepEqual(fontSpec.candidateLabels, ['无衬线', '衬线', '等宽']);
      assert.equal(fontSpec.maxSlotWidthEm, 3);

      const readModeCmd = parseInlineProtocolUrl('action:toggleReadMode')!;
      assert.deepEqual(getInlineCommandCandidateLabels(readModeCmd), ['阅读态', '编辑态']);
      const readModeSpec = getInlineCycleSlotSpec(readModeCmd, '阅读态');
      assert.equal(readModeSpec.maxSlotWidthEm, 3);
    });
  });

  describe('非激活行伪元素缩进隔离与激活行零偏移不变量', () => {
    it('index.css 为 .md-inline-cmd-inactive 及其 ::after 与 action::after 显式重置 text-indent: 0，且不触碰激活行 .md-inline-cmd', () => {
      const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8');

      const inactiveBase = css.match(/\.md-inline-cmd-inactive\s*\{[^}]*\}/);
      assert.ok(inactiveBase, '未找到 .md-inline-cmd-inactive 基础规则');
      assert.match(inactiveBase[0], /text-indent:\s*0\s*;/);

      const inactiveAfterBlocks = [
        ...css.matchAll(/\.md-inline-cmd-inactive::after\s*\{[^}]*\}/g),
      ].map((m) => m[0]);
      assert.ok(
        inactiveAfterBlocks.some((block) => /text-indent:\s*0\s*;/.test(block)),
        '未找到声明 text-indent: 0 的 .md-inline-cmd-inactive::after 防御性规则'
      );

      const actionAfter = css.match(
        /\.md-inline-cmd-inactive\[data-inline-cmd-type="action"\]::after\s*\{[^}]*\}/
      );
      assert.ok(actionAfter, '未找到 .md-inline-cmd-inactive[data-inline-cmd-type="action"]::after 规则');
      assert.match(actionAfter[0], /text-indent:\s*0\s*;/);

      // 激活行 .md-inline-cmd 必须严格保持零 padding/margin/border 且不挂载伪元素
      const activeRule = css.match(/\.md-inline-cmd\s*\{[^}]*\}/);
      assert.ok(activeRule, '未找到 .md-inline-cmd 激活行规则');
      assert.match(activeRule[0], /padding:\s*0\s*;/);
      assert.match(activeRule[0], /margin:\s*0\s*;/);
      assert.match(activeRule[0], /border:\s*0\s*;/);
      assert.doesNotMatch(css, /\.md-inline-cmd(?:\[[^\]]+\])?::(?:before|after)\b/);
    });
  });

  describe('新增白名单协议、浅色模式 4 套调色盘动态中文标签与欢迎文档双端字节级同步', () => {
    it('支持 4 项新增 setting 键与 2 项新增 action 的解析、状态解析与执行', () => {
      const newSettingUrls = [
        'setting:expOpticalSlideProjector',
        'setting:expExcerptCardStudio',
        'setting:showMermaidDiagrams',
        'setting:showWikilinkEmbeds',
      ];
      for (const url of newSettingUrls) {
        const parsed = parseInlineProtocolUrl(url);
        assert.ok(parsed && parsed.kind === 'setting', `Expected valid setting URL: ${url}`);
      }

      const openSlide = parseInlineProtocolUrl('action:openSlideProjector');
      const openCard = parseInlineProtocolUrl('action:openExcerptCardStudio');
      assert.deepEqual(openSlide, {
        kind: 'action',
        rawUrl: 'action:openSlideProjector',
        action: 'openSlideProjector',
      });
      assert.deepEqual(openCard, {
        kind: 'action',
        rawUrl: 'action:openExcerptCardStudio',
        action: 'openExcerptCardStudio',
      });

      const snapshot = createSnapshot({
        expOpticalSlideProjector: false,
        expExcerptCardStudio: true,
        showMermaidDiagrams: true,
        showWikilinkEmbeds: true,
      });
      const { handlers } = createRecordedHandlers();
      let slideEnabled = false;
      let slideOpened = false;
      let cardOpened = false;
      let mermaidVal = true;
      let embedVal = true;
      handlers.setExpOpticalSlideProjector = (v: boolean) => { slideEnabled = v; };
      handlers.openSlideProjectorShowcase = () => { slideOpened = true; };
      handlers.openExcerptCardStudio = () => { cardOpened = true; };
      handlers.setShowMermaidDiagrams = (v: boolean) => { mermaidVal = v; };
      handlers.setShowWikilinkEmbeds = (v: boolean) => { embedVal = v; };

      const r1 = executeInlineProtocolCommand('action:openSlideProjector', snapshot, handlers);
      assert.equal(r1.executed, true);
      assert.equal(slideEnabled, true);
      assert.equal(slideOpened, true);

      const r2 = executeInlineProtocolCommand('action:openExcerptCardStudio', snapshot, handlers);
      assert.equal(r2.executed, true);
      assert.equal(cardOpened, true);

      const r3 = executeInlineProtocolCommand('setting:showMermaidDiagrams=false', snapshot, handlers);
      assert.equal(r3.executed, true);
      assert.equal(mermaidVal, false);

      const r4 = executeInlineProtocolCommand('setting:showWikilinkEmbeds=false', snapshot, handlers);
      assert.equal(r4.executed, true);
      assert.equal(embedVal, false);
    });

    it('浅色模式下内嵌调色盘控件与 Toast 准确显示 4 套浅色中文名称', () => {
      assert.equal(getPaletteDisplayName('aistudio', false), '晴空微蓝');
      assert.equal(getPaletteDisplayName('aurora', false), '晨雾极光');
      assert.equal(getPaletteDisplayName('editorial', false), '暖纸手稿');
      assert.equal(getPaletteDisplayName('mono', false), '墨韵素白');

      const lightSnap = createSnapshot({ darkMode: false, colorPreset: 'aistudio' });
      const cycleCmd = parseInlineProtocolUrl('setting:palette')!;
      const visual = resolveInlineCommandVisualState(cycleCmd, lightSnap);
      assert.equal(visual.stateText, '晴空微蓝');
      assert.match(visual.tooltip, /晴空微蓝/);

      const optCmd = parseInlineProtocolUrl('setting:palette=editorial')!;
      const optVisual = resolveInlineCommandVisualState(optCmd, lightSnap);
      assert.equal(optVisual.stateText, '暖纸手稿');

      const { handlers, calls } = createRecordedHandlers();
      const execRes = executeInlineProtocolCommand('setting:palette=aurora', lightSnap, handlers);
      assert.equal(execRes.executed, true);
      const toastCall = calls.find((c) => c.name === 'showToast');
      assert.equal(toastCall?.args[0], '已切换调色盘：晨雾极光');
    });

    it('欢迎文档与 server/config.ts DEFAULT_WELCOME_CONTENT 保持字节级一致并涵盖全部新增入口', () => {
      const welcomePath = path.resolve(process.cwd(), "TeRiRi's Home/欢迎使用.txt");
      const welcomeContent = fs.readFileSync(welcomePath, 'utf-8');
      assert.equal(
        welcomeContent,
        DEFAULT_WELCOME_CONTENT,
        "TeRiRi's Home/欢迎使用.txt 必须与 server/config.ts 中的 DEFAULT_WELCOME_CONTENT 保持字节级一致"
      );
      assert.doesNotMatch(welcomeContent, /五座按需光学微仪器/);
      assert.match(welcomeContent, /action:openSlideProjector/);
      assert.match(welcomeContent, /action:openExcerptCardStudio/);
      assert.match(welcomeContent, /setting:expOpticalSlideProjector/);
      assert.match(welcomeContent, /setting:expExcerptCardStudio/);
      assert.match(welcomeContent, /setting:showMermaidDiagrams/);
      assert.match(welcomeContent, /setting:showWikilinkEmbeds/);
    });
  });
});
