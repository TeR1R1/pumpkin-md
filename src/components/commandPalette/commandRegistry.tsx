import React from 'react';
import {
  Search,
  SlidersHorizontal,
  Moon,
  Sun,
  PanelLeft,
  ListTree,
  Columns2,
  FilePlus,
  Keyboard,
  Sparkles,
  Maximize2,
  BookOpen,
  Code2,
  AlignCenter,
  Focus,
  Cloud,
  FlaskConical,
  Compass,
  Activity,
  Waves,
  Radio,
  FileCode2,
  Printer,
  History,
  BookmarkPlus,
  CalendarDays,
  Grid2x2,
  Star,
  ListTodo,
  Hash,
  ChevronsUpDown,
  CheckSquare,
  Copy,
  Image as ImageIcon,
  Presentation,
} from 'lucide-react';
import type { CommandPaletteSlice } from '../../hooks/useAppSlices';
import { useFocusPrismSummary } from '../../stores/focusPrismStore';
import { useSoundscapeSummary } from '../../stores/soundscapeStore';
import { fuzzyScoreText } from '../../utils/searchHelpers';
import type { CommandItem } from './types';

export const SoundscapeCommandBadge = React.memo(function SoundscapeCommandBadge({
  soundscapeShowcaseOpen,
  expSoundscapeResonator,
}: {
  soundscapeShowcaseOpen: boolean;
  expSoundscapeResonator: boolean;
}) {
  const summary = useSoundscapeSummary();
  return (
    <span className="tabular-nums">
      {summary.status === 'playing'
        ? summary.muted
          ? '已静音'
          : `播放中 · ${summary.activeSummary}`
        : soundscapeShowcaseOpen
        ? '已展开'
        : expSoundscapeResonator
        ? '按需唤出'
        : '启用并唤出'}
    </span>
  );
});

export const FocusPrismCommandBadge = React.memo(function FocusPrismCommandBadge({
  focusPrismShowcaseOpen,
  expFocusPrism,
}: {
  focusPrismShowcaseOpen: boolean;
  expFocusPrism: boolean;
}) {
  const focusPrismLiveSummary = useFocusPrismSummary();
  return (
    <span className="tabular-nums">
      {focusPrismLiveSummary.status === 'running'
        ? `专注中 ${focusPrismLiveSummary.formattedTime}`
        : focusPrismLiveSummary.status === 'paused'
        ? `已暂停 ${focusPrismLiveSummary.formattedTime}`
        : focusPrismShowcaseOpen
        ? '已展开'
        : expFocusPrism
        ? '按需唤出'
        : '启用并唤出'}
    </span>
  );
});

export type BuildCommandItemsParams = Pick<
  CommandPaletteSlice,
  | 'darkMode'
  | 'activeTabPath'
  | 'starredFilePaths'
  | 'liveMarkdown'
  | 'readableMdMode'
  | 'zenWidth'
  | 'explorerPinned'
  | 'showOutlineRail'
  | 'expSplitView'
  | 'expWordGoalVial'
  | 'wordGoalShowcaseOpen'
  | 'expFocusPrism'
  | 'focusPrismShowcaseOpen'
  | 'expWikilinkAstrolabe'
  | 'astrolabeShowcaseOpen'
  | 'expProseCadenceSpectrometer'
  | 'cadenceShowcaseOpen'
  | 'expLongSentenceHint'
  | 'expSoundscapeResonator'
  | 'soundscapeShowcaseOpen'
  | 'expWritingHeatmapMatrix'
  | 'writingHeatmapShowcaseOpen'
  | 'expOpticalSlideProjector'
  | 'slideProjectorShowcaseOpen'
  | 'expSerendipityCompass'
  | 'serendipityCompassShowcaseOpen'
  | 'focusMode'
  | 'cloudSync'
  | 'toggleFocusMode'
  | 'openCloudSyncSettings'
  | 'setSettingsMaximized'
  | 'setControlCenterOpen'
  | 'setDarkMode'
  | 'setLiveMarkdown'
  | 'setReadableMdMode'
  | 'setZenWidth'
  | 'setExplorerPinned'
  | 'setExplorerPopoverOpen'
  | 'setShowOutlineRail'
  | 'setExpSplitView'
  | 'setExpWordGoalVial'
  | 'setWordGoalShowcaseOpen'
  | 'setExpFocusPrism'
  | 'setFocusPrismShowcaseOpen'
  | 'setExpWikilinkAstrolabe'
  | 'setAstrolabeShowcaseOpen'
  | 'setExpProseCadenceSpectrometer'
  | 'setCadenceShowcaseOpen'
  | 'setExpLongSentenceHint'
  | 'setExpSoundscapeResonator'
  | 'setSoundscapeShowcaseOpen'
  | 'setExpWritingHeatmapMatrix'
  | 'setWritingHeatmapShowcaseOpen'
  | 'setExpOpticalSlideProjector'
  | 'setSlideProjectorShowcaseOpen'
  | 'setExpSerendipityCompass'
  | 'setSerendipityCompassShowcaseOpen'
  | 'setExpandedDirs'
  | 'setCreatingItem'
  | 'setFindOpen'
  | 'setShortcutsOpen'
  | 'exportDocumentAsHtml'
  | 'printDocument'
  | 'openExcerptCardStudio'
  | 'openVersionHistory'
  | 'createMilestoneSnapshot'
  | 'formatDocumentTypography'
  | 'formatSelectionTypography'
  | 'toggleStarredFile'
  | 'openDailyNote'
  | 'showToast'
  | 'textareaRef'
> & {
  closePalette: (restoreFocus?: boolean) => void;
  openTodosMode?: () => void;
  openTagsMode?: () => void;
  toggleCurrentHeadingFold?: () => void;
  toggleCurrentTaskLine?: () => void;
  copyCurrentCodeBlock?: () => void;
};

export function buildCommandItems({
  darkMode,
  activeTabPath,
  starredFilePaths,
  liveMarkdown,
  readableMdMode,
  zenWidth,
  explorerPinned,
  showOutlineRail,
  expSplitView,
  expWordGoalVial,
  wordGoalShowcaseOpen,
  expFocusPrism,
  focusPrismShowcaseOpen,
  expWikilinkAstrolabe,
  astrolabeShowcaseOpen,
  expProseCadenceSpectrometer,
  cadenceShowcaseOpen,
  expLongSentenceHint,
  expSoundscapeResonator,
  soundscapeShowcaseOpen,
  expWritingHeatmapMatrix,
  writingHeatmapShowcaseOpen,
  expOpticalSlideProjector,
  slideProjectorShowcaseOpen,
  expSerendipityCompass,
  serendipityCompassShowcaseOpen,
  focusMode,
  cloudSync,
  closePalette,
  toggleFocusMode,
  openCloudSyncSettings,
  setSettingsMaximized,
  setControlCenterOpen,
  setDarkMode,
  setLiveMarkdown,
  setReadableMdMode,
  setZenWidth,
  setExplorerPinned,
  setExplorerPopoverOpen,
  setShowOutlineRail,
  setExpSplitView,
  setExpWordGoalVial,
  setWordGoalShowcaseOpen,
  setExpFocusPrism,
  setFocusPrismShowcaseOpen,
  setExpWikilinkAstrolabe,
  setAstrolabeShowcaseOpen,
  setExpProseCadenceSpectrometer,
  setCadenceShowcaseOpen,
  setExpLongSentenceHint,
  setExpSoundscapeResonator,
  setSoundscapeShowcaseOpen,
  setExpWritingHeatmapMatrix,
  setWritingHeatmapShowcaseOpen,
  setExpOpticalSlideProjector,
  setSlideProjectorShowcaseOpen,
  setExpSerendipityCompass,
  setSerendipityCompassShowcaseOpen,
  setExpandedDirs,
  setCreatingItem,
  setFindOpen,
  setShortcutsOpen,
  exportDocumentAsHtml,
  printDocument,
  openExcerptCardStudio,
  openVersionHistory,
  createMilestoneSnapshot,
  formatDocumentTypography,
  formatSelectionTypography,
  toggleStarredFile,
  openDailyNote,
  showToast,
  textareaRef,
  openTodosMode,
  openTagsMode,
  toggleCurrentHeadingFold,
  toggleCurrentTaskLine,
  copyCurrentCodeBlock,
}: BuildCommandItemsParams): CommandItem[] {
  const isCurrentDocStarred = Boolean(activeTabPath && starredFilePaths.includes(activeTabPath));
  const currentDocName = activeTabPath ? activeTabPath.split('/').pop() || activeTabPath : '';

  const items: CommandItem[] = [
    {
      id: 'open-workspace-todos',
      title: '打开全库待办',
      subtitle: '跨文档聚合所有 Markdown 任务清单，支持一键勾选与精准跳行',
      keywords: '待办 任务 清单 复选框 todo tasks checklist checkbox',
      shortcut: 'Ctrl+Alt+T',
      icon: <ListTodo className="w-4 h-4" />,
      run: () => {
        openTodosMode?.();
      },
    },
    {
      id: 'open-workspace-tags',
      title: '打开全库标签',
      subtitle: '跨文档按层级浏览全部嵌套与 Frontmatter 标签，支持展开命中与精准跳行',
      keywords: '标签 全库标签 嵌套标签 分类 索引 tags tag hash #',
      icon: <Hash className="w-4 h-4" />,
      run: () => {
        openTagsMode?.();
      },
    },
    {
      id: 'open-daily-note',
      title: '打开今日笔记',
      subtitle: '按工作区配置直达当日笔记，不存在时自动创建',
      keywords: '今日笔记 日记 每日 随手记 daily note today journal',
      shortcut: 'Ctrl+Alt+D',
      icon: <CalendarDays className="w-4 h-4" />,
      run: () => {
        closePalette(false);
        void openDailyNote();
      },
    },
    {
      id: 'toggle-star-current-doc',
      title: '切换当前文档收藏状态',
      subtitle: activeTabPath
        ? isCurrentDocStarred
          ? `取消收藏「${currentDocName}」`
          : `收藏并置顶「${currentDocName}」`
        : '当前没有打开中的文档',
      keywords: '收藏 星标 置顶 取消收藏 star favorite pin bookmark',
      badge: activeTabPath ? (isCurrentDocStarred ? '已收藏' : '未收藏') : '无文档',
      icon: (
        <Star
          className={`w-4 h-4 ${
            isCurrentDocStarred
              ? darkMode
                ? 'text-[#FDD663] fill-[#FDD663]'
                : 'text-[#B45309] fill-[#B45309]'
              : ''
          }`}
        />
      ),
      run: () => {
        if (!activeTabPath) {
          showToast('当前没有可收藏的打开文档');
          closePalette(true);
          return;
        }
        toggleStarredFile(activeTabPath);
        closePalette(true);
      },
    },
    {
      id: 'open-quick-settings',
      title: '打开快捷设置面板',
      subtitle: '调整字体、配色、动效与编辑器偏好',
      keywords: '设置 settings preferences 偏好 control center 面板',
      shortcut: 'Ctrl+,',
      icon: <SlidersHorizontal className="w-4 h-4" />,
      run: () => {
        closePalette(false);
        setSettingsMaximized(false);
        setControlCenterOpen(true);
      },
    },
    {
      id: 'open-maximized-settings',
      title: '打开全屏设置中心',
      subtitle: '进入最大化设置视图进行深度自定义',
      keywords: '最大化 设置 全屏 settings maximized config',
      icon: <Maximize2 className="w-4 h-4" />,
      run: () => {
        closePalette(false);
        setControlCenterOpen(false);
        setSettingsMaximized(true);
      },
    },
    {
      id: 'toggle-theme',
      title: darkMode ? '切换为亮色主题' : '切换为暗色主题',
      subtitle: '在深色护眼画布与浅色日间画布间切换',
      keywords: '主题 暗色 亮色 深色 浅色 theme dark light mode',
      badge: darkMode ? '当前深色' : '当前浅色',
      icon: darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />,
      run: () => {
        setDarkMode((v) => !v);
        showToast(darkMode ? '已切换至亮色主题' : '已切换至暗色主题');
        closePalette(true);
      },
    },
    {
      id: 'toggle-live-markdown',
      title: '切换实时 Markdown 渲染',
      subtitle: '开关行内语义高亮与所见即所得折叠效果',
      keywords: 'markdown 渲染 实时 预览 live render syntax',
      badge: liveMarkdown ? '已开启' : '已关闭',
      icon: <Code2 className="w-4 h-4" />,
      run: () => {
        setLiveMarkdown((v) => {
          const next = !v;
          showToast(next ? '已开启实时 Markdown 渲染' : '已切换为纯文本高亮模式');
          return next;
        });
        closePalette(true);
      },
    },
    {
      id: 'toggle-readable-md',
      title: '切换深度易读排版视图 (M)',
      subtitle: '在阅读排版视图与双层同步编辑画布之间切换',
      keywords: '易读 排版 阅读 模式 readable markdown preview',
      badge: readableMdMode ? '已开启' : '已关闭',
      icon: <BookOpen className="w-4 h-4" />,
      run: () => {
        setReadableMdMode((v) => {
          const next = !v;
          showToast(
            next
              ? '已开启深度易读排版视图（双击任意段落可原位编辑）'
              : '已返回双层同步编辑画布'
          );
          return next;
        });
        closePalette(true);
      },
    },
    {
      id: 'toggle-zen-width',
      title: '开关禅模式居中宽度',
      subtitle: '限制正文栏宽以获得更舒适的沉浸阅读体验',
      keywords: '禅模式 居中 宽度 排版 zen width center',
      badge: zenWidth ? '已开启' : '已关闭',
      icon: <AlignCenter className="w-4 h-4" />,
      run: () => {
        setZenWidth((v) => {
          const next = !v;
          showToast(next ? '已开启禅模式居中宽度' : '已切换为全宽编辑画布');
          return next;
        });
        closePalette(true);
      },
    },
    {
      id: 'toggle-pinned-sidebar',
      title: explorerPinned ? '取消固定左侧文件侧边栏' : '固定左侧文件侧边栏',
      subtitle: '在画布左侧常驻或收起工作区目录树',
      keywords: '侧边栏 目录 文件树 固定 sidebar explorer pin',
      badge: explorerPinned ? '已固定' : '未固定',
      shortcut: 'Ctrl+B',
      icon: <PanelLeft className="w-4 h-4" />,
      run: () => {
        setExplorerPinned((v) => {
          const next = !v;
          if (next) setExplorerPopoverOpen(false);
          showToast(next ? '已固定左侧文件侧边栏' : '已取消固定左侧文件侧边栏');
          return next;
        });
        closePalette(true);
      },
    },
    {
      id: 'toggle-outline-rail',
      title: '开关右侧文档大纲轨道',
      subtitle: '显示或隐藏文档标题结构导航条',
      keywords: '大纲 目录 标题 导航 outline rail toc',
      badge: showOutlineRail ? '已开启' : '已关闭',
      icon: <ListTree className="w-4 h-4" />,
      run: () => {
        setShowOutlineRail((v) => {
          const next = !v;
          showToast(next ? '已开启右侧大纲轨道' : '已隐藏右侧大纲轨道');
          return next;
        });
        closePalette(true);
      },
    },
    {
      id: 'toggle-split-view',
      title: '切换分屏对照参考视图',
      subtitle: '在右侧并排打开另一篇文档用于对照写作',
      keywords: '分屏 拆分 对照 参考 split view reference',
      shortcut: 'Ctrl+\\',
      badge: expSplitView ? '已开启' : '已关闭',
      icon: <Columns2 className="w-4 h-4" />,
      run: () => {
        setExpSplitView((v) => {
          const next = !v;
          showToast(next ? '已开启分屏对照视图' : '已关闭分屏对照视图');
          return next;
        });
        closePalette(true);
      },
    },
    {
      id: 'summon-word-goal-vial',
      title: '写作目标试管（光学液位）',
      subtitle: '按需唤出桌面级实体玻璃试管，实时观测写作字数液位与目标进度',
      keywords: '写作 目标 试管 光学 液位 字数 进度 拟物 word goal vial liquid',
      badge: wordGoalShowcaseOpen
        ? '已展开'
        : expWordGoalVial
        ? '按需唤出'
        : '启用并唤出',
      icon: <FlaskConical className="w-4 h-4" />,
      run: () => {
        if (!expWordGoalVial) {
          setExpWordGoalVial(true);
        }
        setFocusPrismShowcaseOpen(false);
        setAstrolabeShowcaseOpen(false);
        setCadenceShowcaseOpen(false);
        setSoundscapeShowcaseOpen(false);
        setWritingHeatmapShowcaseOpen(false);
        setSlideProjectorShowcaseOpen(false);
        setSerendipityCompassShowcaseOpen(false);
        setWordGoalShowcaseOpen((v) => !v);
        closePalette(false);
      },
    },
    {
      id: 'summon-focus-prism',
      title: '心流专注棱镜（光学计时）',
      subtitle: '按需唤出桌面级多面体光学棱镜台，开启折射流光专注计时（收起后后台持续运行）',
      keywords: '心流 专注 棱镜 光学 计时 番茄钟 倒计时 拟物 focus prism timer',
      badge: (
        <FocusPrismCommandBadge
          focusPrismShowcaseOpen={focusPrismShowcaseOpen}
          expFocusPrism={expFocusPrism}
        />
      ),
      icon: <Sparkles className="w-4 h-4" />,
      run: () => {
        if (!expFocusPrism) {
          setExpFocusPrism(true);
        }
        setWordGoalShowcaseOpen(false);
        setAstrolabeShowcaseOpen(false);
        setCadenceShowcaseOpen(false);
        setSoundscapeShowcaseOpen(false);
        setWritingHeatmapShowcaseOpen(false);
        setSlideProjectorShowcaseOpen(false);
        setSerendipityCompassShowcaseOpen(false);
        setFocusPrismShowcaseOpen((v) => !v);
        closePalette(false);
      },
    },
    {
      id: 'summon-wikilink-astrolabe',
      title: '光学双链星盘仪（局部图谱）',
      subtitle: '按需唤出精密光学星盘，俯瞰当前文档 1-hop 互链/出链/入链/未创建与 2-hop 延伸脉络',
      keywords: '星盘 双链 图谱 关系 关联 脉络 光学 拟物 astrolabe graph wikilink',
      shortcut: 'Ctrl+Alt+G',
      badge: astrolabeShowcaseOpen
        ? '已展开'
        : expWikilinkAstrolabe
        ? '按需唤出'
        : '启用并唤出',
      icon: <Compass className="w-4 h-4" />,
      run: () => {
        if (!expWikilinkAstrolabe) {
          setExpWikilinkAstrolabe(true);
        }
        setWordGoalShowcaseOpen(false);
        setFocusPrismShowcaseOpen(false);
        setCadenceShowcaseOpen(false);
        setSoundscapeShowcaseOpen(false);
        setWritingHeatmapShowcaseOpen(false);
        setSlideProjectorShowcaseOpen(false);
        setSerendipityCompassShowcaseOpen(false);
        setAstrolabeShowcaseOpen((v) => !v);
        closePalette(false);
      },
    },
    {
      id: 'summon-prose-cadence-spectrometer',
      title: '光学写作韵律仪（句长频谱）',
      subtitle: '按需唤出精密光学分光韵律仪，检视四档句长光柱、韵律指数与超长句快捷跳行',
      keywords: '韵律 句长 频谱 光学 拟物 长句 节奏 润色 prose cadence spectrometer',
      shortcut: 'Ctrl+Alt+R',
      badge: cadenceShowcaseOpen
        ? '已展开'
        : expProseCadenceSpectrometer
        ? '按需唤出'
        : '启用并唤出',
      icon: <Activity className="w-4 h-4" />,
      run: () => {
        if (!expProseCadenceSpectrometer) {
          setExpProseCadenceSpectrometer(true);
        }
        setWordGoalShowcaseOpen(false);
        setFocusPrismShowcaseOpen(false);
        setAstrolabeShowcaseOpen(false);
        setSoundscapeShowcaseOpen(false);
        setWritingHeatmapShowcaseOpen(false);
        setSlideProjectorShowcaseOpen(false);
        setSerendipityCompassShowcaseOpen(false);
        setCadenceShowcaseOpen((v) => !v);
        closePalette(false);
      },
    },
    {
      id: 'summon-soundscape-resonator',
      title: '光学声景共鸣器（环境白噪音）',
      subtitle: '按需唤出透明悬浮精密光学声景共鸣器，自由混音细雨、棕噪、微风与壁炉（收起后后台持续播放）',
      keywords: '声景 白噪音 雨声 壁炉 微风 棕噪 共鸣器 光学 拟物 soundscape ambient white noise',
      shortcut: 'Ctrl+Alt+A',
      badge: (
        <SoundscapeCommandBadge
          soundscapeShowcaseOpen={soundscapeShowcaseOpen}
          expSoundscapeResonator={expSoundscapeResonator}
        />
      ),
      icon: <Radio className="w-4 h-4" />,
      run: () => {
        if (!expSoundscapeResonator) {
          setExpSoundscapeResonator(true);
        }
        setWordGoalShowcaseOpen(false);
        setFocusPrismShowcaseOpen(false);
        setAstrolabeShowcaseOpen(false);
        setCadenceShowcaseOpen(false);
        setWritingHeatmapShowcaseOpen(false);
        setSlideProjectorShowcaseOpen(false);
        setSerendipityCompassShowcaseOpen(false);
        setSoundscapeShowcaseOpen((v) => !v);
        closePalette(false);
      },
    },
    {
      id: 'summon-writing-heatmap-matrix',
      title: '光学写作热力晶阵（写作轨迹）',
      subtitle: '按需唤出近 12 周精密拟物光学热力晶阵，查看连续创作天数并单击晶格直达对应日期笔记',
      keywords: '热力 晶阵 轨迹 连续 打卡 日历 统计 光学 拟物 writing heatmap matrix streak',
      shortcut: 'Ctrl+Alt+H',
      badge: writingHeatmapShowcaseOpen
        ? '已展开'
        : expWritingHeatmapMatrix
        ? '按需唤出'
        : '启用并唤出',
      icon: <Grid2x2 className="w-4 h-4" />,
      run: () => {
        if (!expWritingHeatmapMatrix) {
          setExpWritingHeatmapMatrix(true);
        }
        setWordGoalShowcaseOpen(false);
        setFocusPrismShowcaseOpen(false);
        setAstrolabeShowcaseOpen(false);
        setCadenceShowcaseOpen(false);
        setSoundscapeShowcaseOpen(false);
        setSlideProjectorShowcaseOpen(false);
        setSerendipityCompassShowcaseOpen(false);
        setWritingHeatmapShowcaseOpen((v) => !v);
        closePalette(false);
      },
    },
    {
      id: 'summon-optical-slide-projector',
      title: '光学幻灯片放映器（全屏演示）',
      subtitle: '按需唤出全屏同源画布放映器，支持按 --- / ## 自动切页、总览网格与柔和激光指示点',
      keywords:
        '幻灯片 放映 演示 投影 激光 演示文稿 切页 总览 光学 拟物 PPT slide projector presentation deck laser',
      shortcut: 'Ctrl+Alt+P',
      badge: slideProjectorShowcaseOpen
        ? '已展开'
        : expOpticalSlideProjector
        ? '按需唤出'
        : '启用并唤出',
      icon: <Presentation className="w-4 h-4" />,
      run: () => {
        if (!expOpticalSlideProjector) {
          setExpOpticalSlideProjector(true);
        }
        setWordGoalShowcaseOpen(false);
        setFocusPrismShowcaseOpen(false);
        setAstrolabeShowcaseOpen(false);
        setCadenceShowcaseOpen(false);
        setSoundscapeShowcaseOpen(false);
        setWritingHeatmapShowcaseOpen(false);
        setSerendipityCompassShowcaseOpen(false);
        setSlideProjectorShowcaseOpen((v) => !v);
        closePalette(false);
      },
    },
    {
      id: 'summon-serendipity-compass',
      title: '光学漫游罗盘（旧笔记偶遇）',
      subtitle:
        '按需唤出精密拟物光学漫游罗盘，按全部文档、孤立文档、久未修改或标签随机偶遇沉睡笔记',
      keywords:
        '漫游 罗盘 旧笔记 偶遇 孤立 久未修改 随机 重温 标签 光学 拟物 serendipity compass random note orphan stale',
      shortcut: 'Ctrl+Alt+S',
      badge: serendipityCompassShowcaseOpen
        ? '已展开'
        : expSerendipityCompass
        ? '按需唤出'
        : '启用并唤出',
      icon: <Compass className="w-4 h-4" />,
      run: () => {
        if (!expSerendipityCompass) {
          setExpSerendipityCompass(true);
        }
        setWordGoalShowcaseOpen(false);
        setFocusPrismShowcaseOpen(false);
        setAstrolabeShowcaseOpen(false);
        setCadenceShowcaseOpen(false);
        setSoundscapeShowcaseOpen(false);
        setWritingHeatmapShowcaseOpen(false);
        setSlideProjectorShowcaseOpen(false);
        setSerendipityCompassShowcaseOpen((v) => !v);
        closePalette(false);
      },
    },
    {
      id: 'toggle-long-sentence-hint',
      title: '切换超长句柔和波浪提示',
      subtitle: '在编辑画布中以克制的低饱和波浪下划线轻柔标出超过阈值的超长句',
      keywords: '超长句 波浪 下划线 提示 润色 韵律 long sentence wave underline hint',
      badge: expLongSentenceHint ? '已开启' : '已关闭',
      icon: <Waves className="w-4 h-4" />,
      run: () => {
        setExpLongSentenceHint((v) => {
          const next = !v;
          showToast(
            next
              ? '已开启超长句柔和波浪提示'
              : '已关闭超长句柔和波浪提示'
          );
          return next;
        });
        closePalette(true);
      },
    },
    {
      id: 'toggle-focus-mode',
      title: focusMode ? '退出沉浸专注模式' : '进入沉浸专注模式',
      subtitle: '隐藏顶栏与大纲轨道，打造零打扰全屏写作画布',
      keywords: '专注 沉浸 全屏 禅 focus zen distraction free',
      shortcut: 'Ctrl+Alt+F',
      badge: focusMode ? '已开启' : '已关闭',
      icon: <Focus className="w-4 h-4" />,
      run: () => {
        toggleFocusMode();
        closePalette(true);
      },
    },
    {
      id: 'cloud-sync-action',
      title: cloudSync.isConfigured ? '立即执行云端增量同步' : '配置云端同步（WebDAV / GitHub）',
      subtitle: cloudSync.isConfigured
        ? '与已绑定的云端仓库同步当前工作区变更'
        : '打开设置中心配置 WebDAV 或 GitHub 云同步',
      keywords: '云同步 同步 webdav github cloud sync backup',
      badge: cloudSync.isConfigured
        ? cloudSync.status === 'synced'
          ? '已同步'
          : cloudSync.status === 'syncing'
          ? '同步中'
          : cloudSync.status === 'conflict'
          ? `冲突 (${cloudSync.conflicts.length})`
          : cloudSync.status === 'offline-pending'
          ? `待同步 (${cloudSync.pendingCount})`
          : cloudSync.status === 'error'
          ? '异常'
          : '已配置'
        : '未配置',
      icon: <Cloud className="w-4 h-4" />,
      run: () => {
        if (!cloudSync.isConfigured) {
          closePalette(false);
          openCloudSyncSettings();
          return;
        }
        if (cloudSync.conflicts.length > 0) {
          closePalette(false);
          cloudSync.setConflictModalOpen(true);
          return;
        }
        closePalette(true);
        void cloudSync.syncNow(false);
      },
    },
    {
      id: 'create-new-doc',
      title: '新建文档',
      subtitle: "在 TeRiRi's Home 目录下创建新的 Markdown 或文本文件",
      keywords: '新建 创建 文档 文件 new file create document',
      icon: <FilePlus className="w-4 h-4" />,
      run: () => {
        closePalette(false);
        setExpandedDirs((prev) => ({ ...prev, "/TeRiRi's Home": true }));
        if (!explorerPinned) {
          setExplorerPopoverOpen(true);
        }
        setCreatingItem({
          type: 'file',
          parentPath: "/TeRiRi's Home",
          name: '',
        });
      },
    },
    {
      id: 'toggle-current-heading-fold',
      title: '折叠 / 展开当前标题章节',
      subtitle: '免离手折叠或展开光标所在标题章节（光标位于折叠区时自动归位至标题行尾）',
      keywords: '折叠 展开 标题 章节 fold unfold collapse heading section',
      shortcut: 'Ctrl+Alt+[',
      icon: <ChevronsUpDown className="w-4 h-4" />,
      run: () => {
        closePalette(true);
        if (!activeTabPath) {
          showToast('当前没有打开中的文档');
          return;
        }
        toggleCurrentHeadingFold?.();
      },
    },
    {
      id: 'toggle-current-task-line',
      title: '切换当前行任务勾选状态',
      subtitle: '在编辑态快速勾选或取消勾选光标所在行的 Markdown 任务复选框',
      keywords: '任务 待办 勾选 复选框 切换 task todo checkbox toggle',
      shortcut: 'Ctrl+Alt+L',
      icon: <CheckSquare className="w-4 h-4" />,
      run: () => {
        closePalette(true);
        if (!activeTabPath) {
          showToast('当前没有打开中的文档');
          return;
        }
        toggleCurrentTaskLine?.();
      },
    },
    {
      id: 'copy-current-code-block',
      title: '复制当前代码块',
      subtitle: '复制光标所在围栏代码块的完整正文内容到剪贴板',
      keywords: '复制 代码块 代码 copy code block fence',
      shortcut: 'Ctrl+Alt+C',
      icon: <Copy className="w-4 h-4" />,
      run: () => {
        closePalette(true);
        if (!activeTabPath) {
          showToast('当前没有打开中的文档');
          return;
        }
        copyCurrentCodeBlock?.();
      },
    },
    {
      id: 'format-document-typography',
      title: '一键整理当前文档排版',
      subtitle: '自动补齐中英文与数字盘古之白、规整标题空格、收敛多余空行并清理行尾空白（跳过代码、公式、链接与 Frontmatter）',
      keywords: '排版 整理 盘古 盘古之白 格式化 中英文 空格 标题 空行 行尾 规整 typography pangu format',
      badge: (() => {
        const ta = textareaRef?.current;
        return ta && ta.selectionEnd > ta.selectionStart ? '整篇文档' : undefined;
      })(),
      icon: <Sparkles className="w-4 h-4" />,
      run: () => {
        closePalette(true);
        if (!activeTabPath) {
          showToast('当前没有打开中的文档');
          return;
        }
        const handleDocFormatResult = (
          res: Awaited<ReturnType<NonNullable<typeof formatDocumentTypography>>> | undefined
        ) => {
          if (!res) {
            showToast('当前没有打开中的文档');
            return;
          }
          if (res.changeCount > 0) {
            showToast(`已整理 ${res.changeCount} 处排版（按 Ctrl+Z 撤销）`);
          } else {
            showToast('当前文档排版整齐，无需调整');
          }
        };
        const maybeResult = formatDocumentTypography?.();
        if (maybeResult && typeof (maybeResult as PromiseLike<unknown>).then === 'function') {
          void Promise.resolve(maybeResult)
            .then(handleDocFormatResult)
            .catch(() => {
              showToast('排版引擎加载失败，请重试');
            });
        } else {
          handleDocFormatResult(
            maybeResult as unknown as
              | Awaited<ReturnType<NonNullable<typeof formatDocumentTypography>>>
              | undefined
          );
        }
      },
    },
    ...(() => {
      const ta = textareaRef?.current;
      const hasSelection = Boolean(activeTabPath && ta && ta.selectionEnd > ta.selectionStart);
      if (!hasSelection) return [];
      return [
        {
          id: 'format-selection-typography',
          title: '整理当前选区排版',
          subtitle: '仅对当前选中段落执行盘古之白与结构规整，保留所有 Markdown 语法',
          keywords: '选区 排版 整理 盘古 盘古之白 格式化 局部 typography pangu selection format',
          badge: '当前选区',
          icon: <Sparkles className="w-4 h-4" />,
          run: () => {
            closePalette(true);
            const handleSelFormatResult = (
              res: Awaited<ReturnType<NonNullable<typeof formatSelectionTypography>>> | undefined
            ) => {
              if (!res) {
                showToast('当前没有打开中的文档');
                return;
              }
              if (res.changeCount > 0) {
                showToast(`已整理选区 ${res.changeCount} 处排版（按 Ctrl+Z 撤销）`);
              } else {
                showToast('当前选区排版整齐，无需调整');
              }
            };
            const maybeResult = formatSelectionTypography?.();
            if (maybeResult && typeof (maybeResult as PromiseLike<unknown>).then === 'function') {
              void Promise.resolve(maybeResult)
                .then(handleSelFormatResult)
                .catch(() => {
                  showToast('排版引擎加载失败，请重试');
                });
            } else {
              handleSelFormatResult(
                maybeResult as unknown as
                  | Awaited<ReturnType<NonNullable<typeof formatSelectionTypography>>>
                  | undefined
              );
            }
          },
        },
      ];
    })(),
    {
      id: 'open-find-replace',
      title: '在当前文档中查找与替换',
      subtitle: '打开当前文档内嵌查找替换工具栏',
      keywords: '查找 替换 搜索 find replace',
      shortcut: 'Ctrl+F',
      icon: <Search className="w-4 h-4" />,
      run: () => {
        closePalette(false);
        setFindOpen(true);
      },
    },
    {
      id: 'open-version-history',
      title: '查看文档本地版本历史',
      subtitle: '回溯自动快照与里程碑版本，进行行级差异对比与安全恢复',
      keywords: '版本 历史 快照 差异 对比 回溯 恢复 version history snapshot diff restore',
      icon: <History className="w-4 h-4" />,
      run: () => {
        closePalette(false);
        openVersionHistory();
      },
    },
    {
      id: 'create-milestone-snapshot',
      title: '创建当前文档里程碑快照',
      subtitle: '立即将当前文档状态归档为一条本地里程碑版本快照',
      keywords: '里程碑 快照 备份 版本 保存 milestone snapshot backup version',
      icon: <BookmarkPlus className="w-4 h-4" />,
      run: () => {
        closePalette(true);
        void createMilestoneSnapshot();
      },
    },
    {
      id: 'open-excerpt-card-studio',
      title: '生成书摘长图卡片',
      subtitle: '唤出独立书摘卡片工坊，自定义 8 套色盘、出版字体与画幅，输出 2x 高清 PNG 或复制到剪贴板',
      keywords: '书摘 卡片 长图 导出 图片 分享 金句 png excerpt card studio share image',
      badge: '按需唤出',
      icon: <ImageIcon className="w-4 h-4" />,
      run: () => {
        closePalette(false);
        openExcerptCardStudio();
      },
    },
    {
      id: 'export-single-html',
      title: '导出当前文档为独立 HTML',
      subtitle: '生成离线自包含单文件 .html（保留当前色盘、字体、代码高亮与公式）',
      keywords: '导出 html 独立 单文件 离线 分享 export single html standalone',
      icon: <FileCode2 className="w-4 h-4" />,
      run: () => {
        closePalette(true);
        void exportDocumentAsHtml();
      },
    },
    {
      id: 'print-current-doc',
      title: '打印当前文档 / 导出 PDF',
      subtitle: '以出版级 A4 纸面排版打印全文或另存为 PDF（自动隐藏界面控件）',
      keywords: '打印 导出 pdf 纸面 排版 print export pdf',
      icon: <Printer className="w-4 h-4" />,
      run: () => {
        closePalette(true);
        void printDocument();
      },
    },
    {
      id: 'open-shortcuts-modal',
      title: '打开快捷键速查表',
      subtitle: '查看全局导航、编辑与视图排版的完整快捷键',
      keywords: '快捷键 帮助 键位 shortcuts keyboard help',
      icon: <Keyboard className="w-4 h-4" />,
      run: () => {
        closePalette(false);
        setShortcutsOpen(true);
      },
    },
  ];

  return items;
}

export function filterCommands(
  commands: readonly CommandItem[],
  query: string
): CommandItem[] {
  const trimmed = query.trim();
  if (!trimmed) return [...commands];
  return commands
    .map((cmd) => {
      const titleScore = fuzzyScoreText(trimmed, cmd.title);
      const subScore = fuzzyScoreText(trimmed, cmd.subtitle);
      const kwScore = fuzzyScoreText(trimmed, cmd.keywords);
      const best = Math.max(
        titleScore >= 0 ? titleScore + 300 : -1,
        kwScore >= 0 ? kwScore + 120 : -1,
        subScore
      );
      return best >= 0 ? { cmd, score: best } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.cmd);
}
