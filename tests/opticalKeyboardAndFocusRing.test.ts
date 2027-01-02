import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getAstrolabeNodeDomId,
  resolveAstrolabeKeyAction,
} from '../src/utils/wikilinkAstrolabeHelpers';
import {
  FOCUS_PRISM_PRESETS,
  resolveFocusPrismKeyAction,
} from '../src/utils/focusPrismHelpers';
import { UI_TOKEN_CLASSES } from '../src/theme/surfaces';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

describe('光学双链星盘仪全键盘分派与无 Tab 劫持契约', () => {
  it('彻底放行 Tab / Shift+Tab，不劫持弹窗标准焦点陷阱循环', () => {
    const base = {
      isTextInputFocused: false,
      isNativeControlFocused: false,
      isStageOrDialogRootFocused: true,
    };
    assert.deepEqual(resolveAstrolabeKeyAction({ ...base, key: 'Tab' }), { type: 'none' });
    assert.deepEqual(
      resolveAstrolabeKeyAction({ ...base, key: 'Tab', isNativeControlFocused: true }),
      { type: 'none' }
    );
  });

  it('方向键与 Home/End 正确导航星盘节点，输入态/IME/修饰键下自动忽略', () => {
    const base = {
      isTextInputFocused: false,
      isNativeControlFocused: false,
      isStageOrDialogRootFocused: true,
    };
    assert.deepEqual(resolveAstrolabeKeyAction({ ...base, key: 'ArrowRight' }), {
      type: 'select-next',
    });
    assert.deepEqual(resolveAstrolabeKeyAction({ ...base, key: 'ArrowDown' }), {
      type: 'select-next',
    });
    assert.deepEqual(resolveAstrolabeKeyAction({ ...base, key: 'ArrowLeft' }), {
      type: 'select-prev',
    });
    assert.deepEqual(resolveAstrolabeKeyAction({ ...base, key: 'ArrowUp' }), {
      type: 'select-prev',
    });
    assert.deepEqual(resolveAstrolabeKeyAction({ ...base, key: 'Home' }), {
      type: 'select-first',
    });
    assert.deepEqual(resolveAstrolabeKeyAction({ ...base, key: 'End' }), {
      type: 'select-last',
    });

    assert.deepEqual(
      resolveAstrolabeKeyAction({ ...base, key: 'ArrowRight', isTextInputFocused: true }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveAstrolabeKeyAction({ ...base, key: 'ArrowRight', isComposing: true }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveAstrolabeKeyAction({ ...base, key: 'ArrowRight', keyCode: 229 }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveAstrolabeKeyAction({ ...base, key: 'ArrowRight', ctrlKey: true }),
      { type: 'none' }
    );
  });

  it('Space 与 Enter 仅在星盘舞台或弹窗根容器生效，聚焦原生按钮时放行原生激活', () => {
    assert.deepEqual(
      resolveAstrolabeKeyAction({
        key: ' ',
        isTextInputFocused: false,
        isNativeControlFocused: false,
        isStageOrDialogRootFocused: true,
      }),
      { type: 'recenter' }
    );
    assert.deepEqual(
      resolveAstrolabeKeyAction({
        key: 'Enter',
        isTextInputFocused: false,
        isNativeControlFocused: false,
        isStageOrDialogRootFocused: true,
      }),
      { type: 'activate' }
    );

    // 焦点位于原生按钮（筛选胶囊、2-hop、双栏对照、关闭按钮等）时放行
    assert.deepEqual(
      resolveAstrolabeKeyAction({
        key: ' ',
        isTextInputFocused: false,
        isNativeControlFocused: true,
        isStageOrDialogRootFocused: false,
      }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveAstrolabeKeyAction({
        key: 'Enter',
        isTextInputFocused: false,
        isNativeControlFocused: true,
        isStageOrDialogRootFocused: false,
      }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveAstrolabeKeyAction({
        key: 'Enter',
        isTextInputFocused: false,
        isNativeControlFocused: true,
        isStageOrDialogRootFocused: true,
      }),
      { type: 'none' }
    );
  });

  it('WikilinkAstrolabeDialog 源码契约：启用焦点陷阱、无 Tab 劫持、更新提示文案并关联 aria-activedescendant', () => {
    const dialogSrc = readSrc('src/components/optical/WikilinkAstrolabeDialog.tsx');
    const svgSrc = readSrc('src/components/optical/WikilinkAstrolabeSvg.tsx');

    assert.doesNotMatch(dialogSrc, /trapTab:\s*false/);
    assert.doesNotMatch(dialogSrc, /e\.key\s*===\s*'Tab'/);
    assert.doesNotMatch(dialogSrc, /方向键\s*\/\s*Tab/);
    assert.match(dialogSrc, /useOverlayLayer\(/);
    assert.match(dialogSrc, /useFocusTrapAndRestore\(/);
    assert.match(dialogSrc, /resolveAstrolabeKeyAction\(/);
    assert.match(dialogSrc, /aria-activedescendant=/);
    assert.match(dialogSrc, /Home\/End/);

    assert.match(svgSrc, /getAstrolabeNodeDomId\(/);
    assert.match(svgSrc, /role="option"/);
    assert.match(svgSrc, /aria-selected=\{isSelected\}/);
    assert.equal(getAstrolabeNodeDomId('doc:notes/a.md'), 'astrolabe-node-opt-doc-notes-a-md');
  });
});

describe('光学心流计时棱镜台快捷热键与焦点闭环', () => {
  it('非输入/非按钮态支持 Space、R、M 与 1-4 预设档位热键', () => {
    const base = {
      isTextInputFocused: false,
      isButtonOrLinkFocused: false,
    };

    assert.deepEqual(resolveFocusPrismKeyAction({ ...base, key: ' ' }), {
      type: 'toggle-start-pause',
    });
    assert.deepEqual(resolveFocusPrismKeyAction({ ...base, key: 'r' }), { type: 'reset' });
    assert.deepEqual(resolveFocusPrismKeyAction({ ...base, key: 'R' }), { type: 'reset' });
    assert.deepEqual(resolveFocusPrismKeyAction({ ...base, key: 'm' }), { type: 'toggle-mute' });
    assert.deepEqual(resolveFocusPrismKeyAction({ ...base, key: 'M' }), { type: 'toggle-mute' });

    FOCUS_PRISM_PRESETS.forEach((minutes, index) => {
      assert.deepEqual(resolveFocusPrismKeyAction({ ...base, key: String(index + 1) }), {
        type: 'select-preset',
        presetMinutes: minutes,
      });
    });

    // 焦点位于原生按钮时 Space 放行原生按钮点击
    assert.deepEqual(
      resolveFocusPrismKeyAction({ ...base, key: ' ', isButtonOrLinkFocused: true }),
      { type: 'none' }
    );
    // 输入态 / 修饰键 / IME 下全部放行
    assert.deepEqual(
      resolveFocusPrismKeyAction({ ...base, key: 'r', isTextInputFocused: true }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveFocusPrismKeyAction({ ...base, key: 'r', ctrlKey: true }),
      { type: 'none' }
    );
    assert.deepEqual(
      resolveFocusPrismKeyAction({ ...base, key: '1', isComposing: true }),
      { type: 'none' }
    );
  });

  it('FocusPrismDialog 保留重置旋转动效并受浮层栈顶守卫', () => {
    const src = readSrc('src/components/optical/FocusPrismDialog.tsx');
    assert.match(src, /role="dialog"/);
    assert.match(src, /aria-modal="true"/);
    assert.match(src, /useOverlayLayer\(/);
    assert.match(src, /useFocusTrapAndRestore\(/);
    assert.match(src, /overlayStackManager\.isTopMost\('focus-prism-dialog'\)/);
    assert.match(src, /resolveFocusPrismKeyAction\(/);
    assert.match(src, /handleResetClick\(\)/);
    assert.match(src, /setResetSpinCount\(\(c\) => c \+ 1\)/);
  });
});

describe('全部光学器件弹窗、富媒体灯箱与大纲刻度无障碍闭环', () => {
  it('四台光学仪器弹窗与 ImageLightboxModal 均具备完整 dialog 语义与焦点闭环', () => {
    const dialogFiles = [
      'src/components/optical/WikilinkAstrolabeDialog.tsx',
      'src/components/optical/FocusPrismDialog.tsx',
      'src/components/optical/WordGoalVialDialog.tsx',
      'src/components/optical/ProseCadenceSpectrometerDialog.tsx',
      'src/components/RichMediaBlocks.tsx',
    ];
    for (const file of dialogFiles) {
      const src = readSrc(file);
      assert.match(src, /role="dialog"/, `${file} 缺少 role="dialog"`);
      assert.match(src, /aria-modal="true"/, `${file} 缺少 aria-modal="true"`);
      assert.match(src, /useOverlayLayer\(/, `${file} 缺少 useOverlayLayer`);
      assert.match(src, /useFocusTrapAndRestore\(/, `${file} 缺少 useFocusTrapAndRestore`);
    }
  });

  it('ProseCadenceSpectrometer 支持频谱波段槽聚焦后按 Enter 跳转首条超长句', () => {
    const dialogSrc = readSrc('src/components/optical/ProseCadenceSpectrometerDialog.tsx');
    const svgSrc = readSrc('src/components/optical/ProseCadenceSpectrometerSvg.tsx');

    assert.match(dialogSrc, /handleActivateBand/);
    assert.match(dialogSrc, /bandId === 'veryLong' && report\.veryLongSentences\.length > 0/);
    assert.match(dialogSrc, /handleJumpAndClose\(report\.veryLongSentences\[0\]\.line\)/);
    assert.match(svgSrc, /onActivateBand\?\.\(col\.band\.id\)/);
    assert.match(svgSrc, /focus-ring-svg/);
    assert.doesNotMatch(svgSrc, /\boutline-none\b/);
  });

  it('RichMediaBlocks 提供纯键盘图片灯箱入口与焦点环，大纲刻度保留弹簧指示条动效', () => {
    const mediaSrc = readSrc('src/components/RichMediaBlocks.tsx');
    assert.match(mediaSrc, /data-testid="safe-image-lightbox-trigger"/);
    assert.match(mediaSrc, /group-focus-within:opacity-100/);
    assert.match(mediaSrc, /focus-visible:opacity-100/);
    assert.match(mediaSrc, /data-safe-video="true"[\s\S]{0,200}focus-ring-surface/);
    assert.doesNotMatch(mediaSrc, /data-safe-video="true"[\s\S]{0,200}\boutline-none\b/);

    const outlineSrc = readSrc('src/components/outline/OutlineRailView.tsx');
    assert.match(outlineSrc, /data-testid="outline-rail-ticks"/);
    assert.match(outlineSrc, /layoutId=\{reducedMotion \? undefined : 'activeOutlineRailTick'\}/);
    assert.match(outlineSrc, /rounded-full focus-ring-surface/);
  });
});

describe('同源轻雾化 8 套配色焦点光环与全站裸 outline-none 清零契约', () => {
  it('src/index.css 为 4 组调色盘 × 深浅双模式定义对称焦点光环令牌并保护主编辑器', () => {
    const css = readSrc('src/index.css');
    const palettes = ['aistudio', 'aurora', 'editorial', 'mono'] as const;

    for (const preset of palettes) {
      assert.match(
        css,
        new RegExp(`:root\\[data-palette="${preset}"\\][\\s\\S]*?--focus-ring-color:`),
        `缺少深色 ${preset} 焦点光环变量`
      );
      assert.match(
        css,
        new RegExp(`:root\\.light-mode\\[data-palette="${preset}"\\][\\s\\S]*?--focus-ring-color:`),
        `缺少浅色 ${preset} 焦点光环变量`
      );
    }

    assert.match(css, /--focus-ring-color:/);
    assert.match(css, /--focus-ring-glow:/);
    assert.match(css, /--focus-ring-offset-color:/);
    assert.match(css, /\.focus-ring-surface:focus-visible/);
    assert.match(
      css,
      /\.focus-ring-inset:focus-visible\s*\{[\s\S]*?outline:\s*1\.5px solid var\(--focus-ring-color\);[\s\S]*?outline-offset:\s*-1\.5px;[\s\S]*?box-shadow:\s*inset 0 0 0 3px var\(--focus-ring-glow\);/
    );
    assert.match(css, /:not\(\.focus-ring-inset\)/);
    assert.match(css, /\.focus-ring-within:focus-within/);
    assert.match(css, /\.focus-ring-svg:focus-visible/);

    // 主编辑器透明输入层豁免规则完整保留
    assert.match(
      css,
      /\.editor-sync-layer :focus-visible,\s*\.editor-sync-layer textarea:focus-visible,\s*textarea\[data-editor-proxy="true"\]:focus-visible\s*\{[\s\S]*?outline:\s*none;\s*box-shadow:\s*none;/
    );

    // 同步 data-palette 至 documentElement
    const themeHookSrc = readSrc('src/hooks/editorState/useThemeAndPaletteState.ts');
    assert.match(themeHookSrc, /document\.documentElement\.dataset\.palette = colorPreset/);
  });

  it('全站目标修复点清零裸 outline-none 并改用语义焦点光环令牌', () => {
    assert.doesNotMatch(UI_TOKEN_CLASSES.inlineInput, /\boutline-none\b/);
    assert.match(UI_TOKEN_CLASSES.inlineInput, /focus-ring-surface/);

    const cleanFiles = [
      'src/components/optical/ProseCadenceSpectrometerSvg.tsx',
      'src/components/optical/WritingHeatmapMatrixSvg.tsx',
      'src/components/settings/domains/workspace.tsx',
      'src/components/settings/domains/workspace/coreWorkspaceItems.tsx',
      'src/components/settings/domains/workspace/interfaceDisplayItems.tsx',
      'src/components/settings/domains/workspace/keySoundItem.tsx',
      'src/theme/surfaces.ts',
    ];
    for (const file of cleanFiles) {
      assert.doesNotMatch(readSrc(file), /\boutline-none\b/, `${file} 不应存在残留 outline-none`);
    }

    const vialSrc = readSrc('src/components/optical/WordGoalVialDialog.tsx');
    assert.match(vialSrc, /data-testid="word-goal-custom-input"[\s\S]{0,600}focus-ring-surface/);
    assert.doesNotMatch(vialSrc, /data-testid="word-goal-custom-input"[\s\S]{0,600}\boutline-none\b/);

    const settingsSrc = readSrc('src/components/settings/MaximizedSettingsView.tsx');
    assert.match(settingsSrc, /focus-ring-within[\s\S]{0,360}data-testid="settings-search-input"[\s\S]{0,160}focus-ring-inner/);
    assert.doesNotMatch(settingsSrc, /data-testid="settings-search-input"[\s\S]{0,160}\boutline-none\b/);

    const treeSrc = readSrc('src/components/explorer/ExplorerFileTree.tsx');
    assert.match(treeSrc, /ring-\[var\(--focus-ring-color\)\] focus-ring-surface/);
    assert.doesNotMatch(treeSrc, /focus:outline-none/);

    const workspaceSrc = [
      readSrc('src/components/settings/domains/workspace.tsx'),
      readSrc('src/components/settings/domains/workspace/coreWorkspaceItems.tsx'),
      readSrc('src/components/settings/domains/workspace/interfaceDisplayItems.tsx'),
      readSrc('src/components/settings/domains/workspace/keySoundItem.tsx'),
    ].join('\n');
    assert.doesNotMatch(workspaceSrc, /focus:ring-\[#A8C7FA\]|focus:ring-\[#0B57D0\]/);
    assert.match(workspaceSrc, /setting-daily-note-folder-input[\s\S]{0,500}focus-ring-surface/);
    assert.match(workspaceSrc, /setting-daily-note-format-input[\s\S]{0,500}focus-ring-surface/);
    assert.match(workspaceSrc, /focus-ring-within[\s\S]{0,400}打字音效音量百分比[\s\S]{0,1200}focus-ring-inner/);

    // 溢出裁剪容器消费 .focus-ring-inset
    assert.match(readSrc('src/components/VersionHistoryDialog.tsx'), /\bfocus-ring-inset\b/);
    assert.match(readSrc('src/components/EditorTopBar.tsx'), /\bfocus-ring-inset\b/);
    assert.match(readSrc('src/components/explorer/ExplorerPanelContent.tsx'), /\bfocus-ring-inset\b/);
  });

  it('全站交互组件禁止手写 focus-visible:ring-1 / focus-visible:ring-2 绕过全局双层焦点光环', () => {
    const collectTsx = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          out.push(...collectTsx(full));
        } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
          out.push(full);
        }
      }
      return out;
    };

    const componentsDir = path.resolve(process.cwd(), 'src/components');
    const ringViolations: string[] = [];
    const outlineBypassViolations: string[] = [];

    for (const file of collectTsx(componentsDir)) {
      const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
      const content = fs.readFileSync(file, 'utf-8');

      if (/\bfocus-visible:ring-[12]\b/.test(content)) {
        ringViolations.push(rel);
      }
      if (/\b(?:focus|focus-visible):outline-none\b/.test(content)) {
        outlineBypassViolations.push(rel);
      }
    }

    assert.deepEqual(
      ringViolations,
      [],
      `发现组件手写 focus-visible:ring-1/2 绕过全局双层焦点光环:\n${ringViolations.join('\n')}`
    );
    assert.deepEqual(
      outlineBypassViolations,
      [],
      `发现非豁免组件手写 focus/focus-visible:outline-none 绕过全局双层焦点光环:\n${outlineBypassViolations.join('\n')}`
    );
  });

  it('内嵌交互胶囊豁免全局 button:focus-visible 并具备三类复合焦点光环与图标聚焦微动效', () => {
    const indexCss = readSrc('src/index.css');
    assert.match(
      indexCss,
      /button:focus-visible[^,{]*:not\(\[data-inline-cmd-type\]\)/,
      'src/index.css 全局 button:focus-visible 必须豁免内嵌指令按钮 [data-inline-cmd-type]'
    );

    const inlineCss = readSrc('src/styles/readableInlineControls.css');
    assert.match(
      inlineCss,
      /\.md-inline-cmd-pill:focus-visible\s*\{[\s\S]*?outline:\s*1\.5px solid var\(--focus-ring-color\);[\s\S]*?outline-offset:\s*1\.5px;[\s\S]*?box-shadow:\s*0 0 0 3px var\(--focus-ring-glow\);/
    );

    const compositeSelectors = [
      /\.md-inline-cmd-toggle:focus-visible\s*\{[\s\S]*?box-shadow:[\s\S]*?inset 0 0 0 1px[\s\S]*?0 0 0 3px var\(--focus-ring-glow\);/,
      /\.md-inline-cmd-toggle\[data-inline-cmd-active="true"\]:focus-visible\s*\{[\s\S]*?box-shadow:[\s\S]*?inset 0 0 0 1px[\s\S]*?0 0 0 3px var\(--focus-ring-glow\);/,
      /\.md-inline-cmd-cycle:focus-visible\s*\{[\s\S]*?box-shadow:[\s\S]*?inset 0 0 0 1px[\s\S]*?0 0 0 3px var\(--focus-ring-glow\);/,
      /\.md-inline-cmd-cycle\[data-inline-cmd-variant="option"\]\[data-inline-cmd-active="false"\]:focus-visible\s*\{[\s\S]*?box-shadow:[\s\S]*?inset 0 0 0 1px[\s\S]*?0 0 0 3px var\(--focus-ring-glow\);/,
      /\.md-inline-cmd-cycle\[data-inline-cmd-variant="option"\]\[data-inline-cmd-active="true"\]:focus-visible\s*\{[\s\S]*?box-shadow:[\s\S]*?inset 0 0 0 1px[\s\S]*?0 0 0 3px var\(--focus-ring-glow\);/,
      /\.md-inline-cmd-action:focus-visible\s*\{[\s\S]*?box-shadow:[\s\S]*?inset 0 -1px 0[\s\S]*?0 0 0 3px var\(--focus-ring-glow\);/,
    ];
    for (const pattern of compositeSelectors) {
      assert.match(
        inlineCss,
        pattern,
        `readableInlineControls.css 缺少复合 :focus-visible 规则: ${pattern}`
      );
    }

    assert.match(inlineCss, /\.md-inline-cmd-cycle:focus-visible\s+\.md-inline-cycle-icon/);
    assert.match(inlineCss, /\.md-inline-cmd-action:focus-visible\s+\.md-inline-action-icon/);
    assert.match(inlineCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });
});
