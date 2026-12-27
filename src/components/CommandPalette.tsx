import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { getErrorMessage, getErrorName } from '../utils/errorHelpers';
import { getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { SmoothCollapse, SmoothPresence, SmoothSwap } from './MotionPrimitives';
import {
  Search,
  FileText,
  Terminal,
  TextSearch,
  X,
  CaseSensitive,
  Regex,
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
  CornerDownLeft,
  AlertCircle,
  Loader2,
  Focus,
  Cloud,
  FlaskConical,
} from 'lucide-react';
import type {
  CommandPaletteMode,
  FullTextSearchFileGroup,
  FullTextSearchMatch,
  FullTextSearchResponse,
} from '../types/editor';
import type { CommandPaletteSlice } from '../hooks/useAppSlices';
import { useFocusPrismSummary } from '../stores/focusPrismStore';
import { GEMINI_HUB_PATH } from '../constants/themes';
import {
  flattenFileTree,
  fuzzyScoreFile,
  fuzzyScoreText,
  searchTextContent,
} from '../utils/searchHelpers';

interface CommandItem {
  id: string;
  title: string;
  subtitle: string;
  keywords: string;
  shortcut?: string;
  badge?: React.ReactNode;
  icon: React.ReactNode;
  run: () => void;
}

const FocusPrismCommandBadge = React.memo(function FocusPrismCommandBadge({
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

interface SearchFlatRow {
  key: string;
  group: FullTextSearchFileGroup;
  match: FullTextSearchMatch;
}

const MODE_TABS: { id: CommandPaletteMode; label: string; prefix: string; icon: React.ReactNode }[] = [
  { id: 'files', label: '文件', prefix: '', icon: <FileText className="w-3.5 h-3.5" /> },
  { id: 'commands', label: '指令', prefix: '>', icon: <Terminal className="w-3.5 h-3.5" /> },
  { id: 'search', label: '全库搜索', prefix: '?', icon: <TextSearch className="w-3.5 h-3.5" /> },
];

export const CommandPalette = React.memo(function CommandPalette({
  slice,
}: {
  slice: CommandPaletteSlice;
}) {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteMode,
    setCommandPaletteMode,
    tree,
    tabs,
    hubTab,
    activeTabPath,
    isGeminiHubMode,
    recentFilePaths,
    darkMode,
    setDarkMode,
    liveMarkdown,
    setLiveMarkdown,
    readableMdMode,
    setReadableMdMode,
    zenWidth,
    setZenWidth,
    explorerPinned,
    setExplorerPinned,
    setExplorerPopoverOpen,
    showOutlineRail,
    setShowOutlineRail,
    expSplitView,
    setExpSplitView,
    expWordGoalVial,
    setExpWordGoalVial,
    wordGoalShowcaseOpen,
    setWordGoalShowcaseOpen,
    expFocusPrism,
    setExpFocusPrism,
    focusPrismShowcaseOpen,
    setFocusPrismShowcaseOpen,
    focusMode,
    toggleFocusMode,
    cloudSync,
    openCloudSyncSettings,
    setControlCenterOpen,
    setSettingsMaximized,
    setFindOpen,
    setShortcutsOpen,
    setCreatingItem,
    setExpandedDirs,
    setIsGeminiHubMode,
    openFile,
    openFileAtLocation,
    showToast,
    uiSpring,
    uiPopoverTransition,
  } = slice;

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchUseRegex, setSearchUseRegex] = useState(false);
  const [serverResponse, setServerResponse] = useState<FullTextSearchResponse | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const composingRef = useRef(false);
  const skipFocusRestoreRef = useRef(false);

  const closePalette = useCallback(
    (restoreFocus = true) => {
      skipFocusRestoreRef.current = !restoreFocus;
      setCommandPaletteOpen(false);
    },
    [setCommandPaletteOpen]
  );

  // Capture previous focus on open & restore on close if appropriate
  useEffect(() => {
    if (commandPaletteOpen) {
      skipFocusRestoreRef.current = false;
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      setQuery('');
      setSelectedIndex(0);
      setSearchError(null);
      setServerResponse(null);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (!skipFocusRestoreRef.current && previousFocusRef.current) {
      const el = previousFocusRef.current;
      previousFocusRef.current = null;
      if (el.isConnected && typeof el.focus === 'function') {
        requestAnimationFrame(() => {
          el.focus({ preventScroll: true });
        });
      }
    }
  }, [commandPaletteOpen]);

  // Reset selection when mode or query changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [commandPaletteMode, query, searchCaseSensitive, searchUseRegex]);

  // Keep input focused when switching modes via capsule buttons
  useEffect(() => {
    if (commandPaletteOpen) {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [commandPaletteMode, commandPaletteOpen]);

  // 1. Flattened workspace files with open-tab & recency priority
  const openTabMap = useMemo(() => {
    const map = new Map<string, { isDirty: boolean }>();
    for (const t of tabs) {
      map.set(t.path, { isDirty: t.content !== t.savedContent });
    }
    if (hubTab) {
      map.set(GEMINI_HUB_PATH, { isDirty: hubTab.content !== hubTab.savedContent });
    }
    return map;
  }, [tabs, hubTab]);

  const recentRankMap = useMemo(() => {
    const map = new Map<string, number>();
    recentFilePaths.forEach((p, idx) => map.set(p, idx));
    return map;
  }, [recentFilePaths]);

  const allFiles = useMemo(() => flattenFileTree(tree), [tree]);

  const filteredFiles = useMemo(() => {
    if (commandPaletteMode !== 'files') return [];
    const trimmed = query.trim();
    const currentActivePath = isGeminiHubMode ? GEMINI_HUB_PATH : activeTabPath;

    const scored = allFiles
      .map((item) => {
        const matchScore = trimmed ? fuzzyScoreFile(trimmed, item.name, item.path) : 0;
        if (trimmed && matchScore < 0) return null;
        const isCurrent = item.path === currentActivePath;
        const isOpen = openTabMap.has(item.path);
        const recentRank = recentRankMap.get(item.path);
        const priorityBonus =
          (isCurrent ? 220 : 0) +
          (isOpen ? 140 : 0) +
          (recentRank !== undefined ? Math.max(10, 120 - recentRank * 8) : 0);
        return {
          ...item,
          score: matchScore * 10 + priorityBonus,
          isCurrent,
          isOpen,
          isDirty: openTabMap.get(item.path)?.isDirty ?? false,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    });

    return scored.slice(0, 60);
  }, [
    commandPaletteMode,
    query,
    allFiles,
    activeTabPath,
    isGeminiHubMode,
    openTabMap,
    recentRankMap,
  ]);

  // 2. High-frequency editor & workspace commands
  const allCommands = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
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
          setFocusPrismShowcaseOpen((v) => !v);
          closePalette(false);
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

    if (hubTab) {
      items.push({
        id: 'toggle-gemini-hub',
        title: isGeminiHubMode ? '返回普通文档编辑视图' : '进入 Gemini 联动空间',
        subtitle: '在文档画布与 Gemini 问答协作空间之间切换',
        keywords: 'gemini 联动 空间 ai hub',
        badge: isGeminiHubMode ? '当前视图' : undefined,
        icon: <Sparkles className="w-4 h-4" />,
        run: () => {
          setSettingsMaximized(false);
          setIsGeminiHubMode((v) => !v);
          closePalette(false);
        },
      });
    }

    return items;
  }, [
    darkMode,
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
    focusMode,
    cloudSync,
    hubTab,
    isGeminiHubMode,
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
    setExpandedDirs,
    setCreatingItem,
    setFindOpen,
    setShortcutsOpen,
    setIsGeminiHubMode,
    showToast,
  ]);

  const filteredCommands = useMemo(() => {
    if (commandPaletteMode !== 'commands') return [];
    const trimmed = query.trim();
    if (!trimmed) return allCommands;
    return allCommands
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
  }, [commandPaletteMode, query, allCommands]);

  // 3. Debounced full-text workspace search via /api/fs/search with AbortController
  useEffect(() => {
    if (!commandPaletteOpen || commandPaletteMode !== 'search') {
      setSearchLoading(false);
      return;
    }

    const trimmed = query.trim();
    if (!trimmed) {
      setServerResponse(null);
      setSearchError(null);
      setSearchLoading(false);
      return;
    }

    // Immediate client-side regex syntax validation so user gets instant feedback
    if (searchUseRegex) {
      try {
        new RegExp(trimmed, searchCaseSensitive ? 'g' : 'gi');
      } catch (err: unknown) {
        setServerResponse(null);
        setSearchLoading(false);
        setSearchError(`正则表达式语法无效：${getErrorMessage(err, '请检查语法')}`);
        return;
      }
    }

    setSearchError(null);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchLoading(true);
      try {
        const params = new URLSearchParams({
          q: trimmed,
          caseSensitive: String(searchCaseSensitive),
          regex: String(searchUseRegex),
          limit: '200',
          perFileLimit: '20',
        });
        const res = await fetch(`/api/fs/search?${params.toString()}`, {
          signal: controller.signal,
          cache: 'no-store',
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setServerResponse(null);
          setSearchError(data?.error || '全库搜索请求失败，请稍后重试');
          return;
        }
        setServerResponse(data as FullTextSearchResponse);
        setSearchError(null);
      } catch (err: unknown) {
        if (getErrorName(err) === 'AbortError') return;
        setSearchError('全库搜索连接异常，请确认本地服务正常运行');
      } finally {
        if (!controller.signal.aborted) {
          setSearchLoading(false);
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [commandPaletteOpen, commandPaletteMode, query, searchCaseSensitive, searchUseRegex]);

  // Merge server search results with real-time in-memory matching of unsaved dirty tabs
  const mergedSearchResult = useMemo(() => {
    if (commandPaletteMode !== 'search') {
      return { groups: [] as FullTextSearchFileGroup[], totalMatches: 0, truncated: false, error: null as string | null };
    }
    const trimmed = query.trim();
    if (!trimmed) {
      return { groups: [] as FullTextSearchFileGroup[], totalMatches: 0, truncated: false, error: null as string | null };
    }
    if (searchError) {
      return { groups: [] as FullTextSearchFileGroup[], totalMatches: 0, truncated: false, error: searchError };
    }

    const dirtyTabs = [
      ...tabs.filter((t) => t.content !== t.savedContent),
      ...(hubTab && hubTab.content !== hubTab.savedContent ? [hubTab] : []),
    ];
    const dirtyPathSet = new Set(dirtyTabs.map((t) => t.path));

    const dirtyGroups: FullTextSearchFileGroup[] = [];
    let anyTruncated = Boolean(serverResponse?.truncated);

    for (const tab of dirtyTabs) {
      const localRes = searchTextContent(tab.content, trimmed, {
        caseSensitive: searchCaseSensitive,
        regex: searchUseRegex,
        maxMatches: 20,
      });
      if (localRes.error) {
        return { groups: [], totalMatches: 0, truncated: false, error: localRes.error };
      }
      if (localRes.truncated) anyTruncated = true;
      if (localRes.matches.length > 0) {
        dirtyGroups.push({
          path: tab.path,
          name: tab.name,
          matches: localRes.matches,
          isDirtyOverlay: true,
        });
      }
    }

    const serverGroups = (serverResponse?.groups || []).filter(
      (g) => !dirtyPathSet.has(g.path)
    );
    const combinedGroups = [...dirtyGroups, ...serverGroups];
    const totalMatches = combinedGroups.reduce((acc, g) => acc + g.matches.length, 0);

    return {
      groups: combinedGroups,
      totalMatches,
      truncated: anyTruncated,
      error: null as string | null,
    };
  }, [
    commandPaletteMode,
    query,
    searchError,
    tabs,
    hubTab,
    serverResponse,
    searchCaseSensitive,
    searchUseRegex,
  ]);

  const flatSearchRows = useMemo<SearchFlatRow[]>(() => {
    if (commandPaletteMode !== 'search') return [];
    const rows: SearchFlatRow[] = [];
    for (const group of mergedSearchResult.groups) {
      for (let i = 0; i < group.matches.length; i++) {
        const match = group.matches[i];
        rows.push({
          key: `${group.path}:${match.offset}:${i}`,
          group,
          match,
        });
      }
    }
    return rows;
  }, [commandPaletteMode, mergedSearchResult.groups]);

  const activeItemCount =
    commandPaletteMode === 'files'
      ? filteredFiles.length
      : commandPaletteMode === 'commands'
      ? filteredCommands.length
      : flatSearchRows.length;

  const clampedSelectedIndex =
    activeItemCount > 0 ? Math.max(0, Math.min(selectedIndex, activeItemCount - 1)) : 0;

  // Scroll selected row into view smoothly
  useEffect(() => {
    if (!commandPaletteOpen || !listRef.current) return;
    const activeEl = listRef.current.querySelector(
      `[data-palette-idx="${clampedSelectedIndex}"]`
    ) as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [clampedSelectedIndex, commandPaletteOpen, commandPaletteMode]);

  const executeActiveItem = useCallback(
    (index: number) => {
      if (commandPaletteMode === 'files') {
        const item = filteredFiles[index];
        if (!item) return;
        closePalette(false);
        openFile(item.path, true);
      } else if (commandPaletteMode === 'commands') {
        const cmd = filteredCommands[index];
        if (!cmd) return;
        cmd.run();
      } else {
        const row = flatSearchRows[index];
        if (!row) return;
        closePalette(false);
        openFileAtLocation(
          row.group.path,
          row.match.line,
          row.match.offset,
          row.match.length
        );
      }
    },
    [
      commandPaletteMode,
      filteredFiles,
      filteredCommands,
      flatSearchRows,
      closePalette,
      openFile,
      openFileAtLocation,
    ]
  );

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (!composingRef.current) {
      if (commandPaletteMode === 'files' && val.startsWith('>')) {
        setCommandPaletteMode('commands');
        setQuery(val.slice(1).trimStart());
        return;
      }
      if (commandPaletteMode === 'files' && val.startsWith('?')) {
        setCommandPaletteMode('search');
        setQuery(val.slice(1).trimStart());
        return;
      }
    }
    setQuery(val);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (composingRef.current || e.nativeEvent.isComposing) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      closePalette(true);
      return;
    }

    if (e.key === 'Backspace' && query === '' && commandPaletteMode !== 'files') {
      e.preventDefault();
      setCommandPaletteMode('files');
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (activeItemCount > 0) {
        setSelectedIndex((prev) => (prev + 1) % activeItemCount);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (activeItemCount > 0) {
        setSelectedIndex((prev) => (prev - 1 + activeItemCount) % activeItemCount);
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeItemCount > 0) {
        executeActiveItem(clampedSelectedIndex);
      }
      return;
    }
  };

  const placeholderText =
    commandPaletteMode === 'files'
      ? '输入文件名或路径快速跳转…（输入 > 切指令，? 切全库搜索）'
      : commandPaletteMode === 'commands'
      ? '搜索编辑器指令与设置项…（例如：主题、大纲、分屏、设置）'
      : searchUseRegex
      ? '输入正则表达式进行全库全文检索…'
      : '输入关键词进行全库全文检索…';

  const renderHighlightedSnippet = (match: FullTextSearchMatch) => {
    const { snippet, matchStartInSnippet, matchLengthInSnippet } = match;
    const safeStart = Math.max(0, Math.min(snippet.length, matchStartInSnippet));
    const safeEnd = Math.max(
      safeStart,
      Math.min(snippet.length, safeStart + Math.max(1, matchLengthInSnippet))
    );
    const before = snippet.slice(0, safeStart);
    const hit = snippet.slice(safeStart, safeEnd);
    const after = snippet.slice(safeEnd);

    return (
      <div className="truncate font-editorial-mono text-[12px] leading-relaxed">
        <span className={darkMode ? 'text-[#A0A4A8]' : 'text-[#5F6368]'}>{before}</span>
        <mark
          className={`rounded px-0.5 font-semibold ${
            darkMode
              ? 'bg-[#FDD663]/25 text-[#FDD663]'
              : 'bg-[#FEF08A] text-[#1F1F1F]'
          }`}
        >
          {hit}
        </mark>
        <span className={darkMode ? 'text-[#A0A4A8]' : 'text-[#5F6368]'}>{after}</span>
      </div>
    );
  };

  // Precompute flat index offset for each search group
  const searchGroupStartIndices = useMemo(() => {
    const starts: number[] = [];
    let acc = 0;
    for (const g of mergedSearchResult.groups) {
      starts.push(acc);
      acc += g.matches.length;
    }
    return starts;
  }, [mergedSearchResult.groups]);

  return (
    <AnimatePresence>
      {commandPaletteOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          onClick={() => closePalette(true)}
          className={`fixed inset-0 ${Z_CLASS.modal} flex items-start justify-center pt-[11vh] px-4 ${getSurfaceClass('scrim', darkMode)}`}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="全局命令面板"
            initial={{ opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -8 }}
            transition={uiPopoverTransition}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[640px] rounded-3xl overflow-hidden flex flex-col max-h-[72vh] ${getSurfaceClass('panel', darkMode)}`}
          >
            {/* Header: Mode Switcher Capsules + Close */}
            <div className="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2">
              <div
                className={`inline-flex items-center gap-0.5 p-1 rounded-full border ${
                  darkMode
                    ? 'bg-white/[0.04] border-white/[0.06]'
                    : 'bg-black/[0.035] border-black/[0.06]'
                }`}
              >
                {MODE_TABS.map((tab) => {
                  const isActive = commandPaletteMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCommandPaletteMode(tab.id)}
                      className={`relative inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer select-none ${
                        isActive
                          ? darkMode
                            ? 'text-[#062E6F]'
                            : 'text-[#0B57D0]'
                          : darkMode
                          ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                          : 'text-[#444746] hover:text-[#1F1F1F]'
                      }`}
                    >
                      {isActive && (
                        <motion.div
                          layoutId="commandPaletteModePill"
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-full ${
                            darkMode ? 'bg-[#A8C7FA]' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        {tab.icon}
                        <span>{tab.label}</span>
                        {tab.prefix && (
                          <span
                            className={`text-[11px] font-editorial-mono opacity-80 ${
                              isActive ? '' : ''
                            }`}
                          >
                            {tab.prefix}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <SmoothPresence show={commandPaletteMode === 'search'} as="div">
                  <div
                    className={`inline-flex items-center gap-0.5 p-0.5 rounded-full border ${
                      darkMode
                        ? 'bg-white/[0.04] border-white/[0.06]'
                        : 'bg-black/[0.035] border-black/[0.06]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSearchCaseSensitive((v) => !v)}
                      title="区分大小写"
                      className={`h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                        searchCaseSensitive
                          ? darkMode
                            ? 'bg-[#A8C7FA] text-[#062E6F]'
                            : 'bg-[#0B57D0] text-white'
                          : darkMode
                          ? 'text-[#C4C7C5] hover:bg-white/10'
                          : 'text-[#444746] hover:bg-black/[0.06]'
                      }`}
                    >
                      <CaseSensitive className="w-3.5 h-3.5" />
                      <span>大小写</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSearchUseRegex((v) => !v)}
                      title="启用正则表达式"
                      className={`h-6 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                        searchUseRegex
                          ? darkMode
                            ? 'bg-[#A8C7FA] text-[#062E6F]'
                            : 'bg-[#0B57D0] text-white'
                          : darkMode
                          ? 'text-[#C4C7C5] hover:bg-white/10'
                          : 'text-[#444746] hover:bg-black/[0.06]'
                      }`}
                    >
                      <Regex className="w-3.5 h-3.5" />
                      <span>正则</span>
                    </button>
                  </div>
                </SmoothPresence>

                <button
                  type="button"
                  onClick={() => closePalette(true)}
                  title="关闭 (Esc)"
                  className={`h-7 w-7 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer ${
                    darkMode
                      ? 'text-[var(--text-muted)] hover:bg-white/10 hover:text-[#E3E3E3]'
                      : 'text-[var(--text-muted)] hover:bg-black/[0.06] hover:text-[#1F1F1F]'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Unified Search Input */}
            <div className="px-4 pb-3">
              <div
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border transition-colors ${
                  mergedSearchResult.error
                    ? 'border-[var(--accent-danger)] ring-1 ring-[var(--accent-danger-ring)]'
                    : darkMode
                    ? 'bg-black/25 border-white/[0.08] focus-within:border-[#A8C7FA]/70 focus-within:ring-2 focus-within:ring-[var(--accent-primary-ring)]'
                    : 'bg-black/[0.03] border-black/[0.08] focus-within:border-[#0B57D0]/60 focus-within:ring-2 focus-within:ring-[var(--accent-primary-ring)]'
                }`}
              >
                <SmoothSwap
                  swapKey={`${commandPaletteMode}-${searchLoading ? 'loading' : 'idle'}`}
                  className="inline-flex shrink-0"
                >
                  {commandPaletteMode === 'commands' ? (
                    <Terminal
                      className={`w-4 h-4 shrink-0 ${
                        darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                      }`}
                    />
                  ) : commandPaletteMode === 'search' ? (
                    searchLoading ? (
                      <Loader2
                        className={`w-4 h-4 shrink-0 animate-spin ${
                          darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                        }`}
                      />
                    ) : (
                      <TextSearch
                        className={`w-4 h-4 shrink-0 ${
                          darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                        }`}
                      />
                    )
                  ) : (
                    <Search
                      className={`w-4 h-4 shrink-0 ${
                        darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                      }`}
                    />
                  )}
                </SmoothSwap>

                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={handleInputChange}
                  onKeyDown={handleInputKeyDown}
                  onCompositionStart={() => {
                    composingRef.current = true;
                  }}
                  onCompositionEnd={() => {
                    composingRef.current = false;
                  }}
                  placeholder={placeholderText}
                  spellCheck={false}
                  autoComplete="off"
                  className={`flex-1 bg-transparent text-sm outline-none ${
                    darkMode
                      ? 'text-[#E3E3E3] placeholder:text-[var(--text-muted)]'
                      : 'text-[#1F1F1F] placeholder:text-[var(--text-muted)]'
                  }`}
                />

                <SmoothPresence show={Boolean(query)} className="inline-flex shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      inputRef.current?.focus();
                    }}
                    title="清空输入"
                    className={`p-1 rounded-full transition-colors cursor-pointer ${
                      darkMode
                        ? 'text-[var(--text-muted)] hover:text-[#E3E3E3] hover:bg-white/10'
                        : 'text-[var(--text-muted)] hover:text-[#1F1F1F] hover:bg-black/[0.06]'
                    }`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </SmoothPresence>
              </div>

              {/* Search status / error strip */}
              <SmoothCollapse
                open={commandPaletteMode === 'search' && Boolean(mergedSearchResult.error)}
              >
                <div
                  className={`mt-2 px-3 py-2 rounded-xl text-xs flex items-center gap-2 ${
                    darkMode
                      ? 'bg-[#F28B82]/12 text-[#F28B82]'
                      : 'bg-red-50 text-red-700'
                  }`}
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{mergedSearchResult.error}</span>
                </div>
              </SmoothCollapse>

              <SmoothCollapse
                open={
                  commandPaletteMode === 'search' &&
                  !mergedSearchResult.error &&
                  Boolean(query.trim()) &&
                  !searchLoading
                }
              >
                <div
                  className={`mt-2 px-1 flex items-center justify-between text-[11px] tabular-nums ${
                    darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  <span>
                    找到{' '}
                    <strong
                      className={`font-editorial-mono tabular-nums ${
                        darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                      }`}
                    >
                      {mergedSearchResult.totalMatches}
                    </strong>{' '}
                    处匹配，分布在{' '}
                    <strong
                      className={`font-editorial-mono tabular-nums ${
                        darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                      }`}
                    >
                      {mergedSearchResult.groups.length}
                    </strong>{' '}
                    篇文档
                  </span>
                  <SmoothPresence show={Boolean(mergedSearchResult.truncated)}>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                        darkMode
                          ? 'bg-[#FDD663]/15 text-[#FDD663]'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      结果已截断，请细化关键词
                    </span>
                  </SmoothPresence>
                </div>
              </SmoothCollapse>
            </div>

            {/* Results List */}
            <div
              ref={listRef}
              className="flex-1 overflow-y-auto px-3 pb-3 space-y-0.5 min-h-[180px]"
            >
              <SmoothSwap swapKey={commandPaletteMode} as="div" y={4} scale={0.995} className="space-y-0.5">
              {/* MODE 1: FILES */}
              {commandPaletteMode === 'files' &&
                (filteredFiles.length > 0 ? (
                  filteredFiles.map((file, idx) => {
                    const isSelected = idx === clampedSelectedIndex;
                    return (
                      <button
                        key={file.path}
                        type="button"
                        data-palette-idx={idx}
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => executeActiveItem(idx)}
                        className="relative w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 cursor-pointer select-none transition-colors"
                      >
                        {isSelected && (
                          <motion.div
                            layoutId="commandPaletteActiveRow"
                            transition={uiSpring}
                            className={`absolute inset-0 rounded-xl ${
                              darkMode ? 'bg-white/[0.08]' : 'bg-[#D3E3FD]/55'
                            }`}
                          />
                        )}
                        <div className="relative z-10 flex items-center gap-3 min-w-0">
                          <FileText
                            className={`w-4 h-4 shrink-0 ${
                              file.isCurrent
                                ? darkMode
                                  ? 'text-[#A8C7FA]'
                                  : 'text-[#0B57D0]'
                                : darkMode
                                ? 'text-[var(--text-muted)]'
                                : 'text-[var(--text-muted)]'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-sm font-medium truncate ${
                                  darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                                }`}
                              >
                                {file.name}
                              </span>
                              {file.isDirty && (
                                <span
                                  title="有未保存修改"
                                  className="w-1.5 h-1.5 rounded-full bg-[var(--accent-warning)] shrink-0"
                                />
                              )}
                            </div>
                            <div
                              className={`text-[11px] truncate font-editorial-mono ${
                                darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {file.dirPath}
                            </div>
                          </div>
                        </div>

                        <div className="relative z-10 flex items-center gap-1.5 shrink-0">
                          {file.isCurrent ? (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                darkMode
                                  ? 'bg-[#A8C7FA]/18 text-[#A8C7FA]'
                                  : 'bg-[#0B57D0]/12 text-[#0B57D0]'
                              }`}
                            >
                              当前
                            </span>
                          ) : file.isOpen ? (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                darkMode
                                  ? 'bg-white/[0.07] text-[#C4C7C5]'
                                  : 'bg-black/[0.06] text-[#444746]'
                              }`}
                            >
                              已打开
                            </span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div
                    className={`py-12 text-center text-xs ${
                      darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {query.trim()
                      ? `未找到匹配「${query.trim()}」的工作区文档`
                      : '当前工作区暂无可打开文档'}
                  </div>
                ))}

              {/* MODE 2: COMMANDS */}
              {commandPaletteMode === 'commands' &&
                (filteredCommands.length > 0 ? (
                  filteredCommands.map((cmd, idx) => {
                    const isSelected = idx === clampedSelectedIndex;
                    return (
                      <button
                        key={cmd.id}
                        type="button"
                        data-palette-idx={idx}
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => executeActiveItem(idx)}
                        className="relative w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 cursor-pointer select-none"
                      >
                        {isSelected && (
                          <motion.div
                            layoutId="commandPaletteActiveRow"
                            transition={uiSpring}
                            className={`absolute inset-0 rounded-xl ${
                              darkMode ? 'bg-white/[0.08]' : 'bg-[#D3E3FD]/55'
                            }`}
                          />
                        )}
                        <div className="relative z-10 flex items-center gap-3 min-w-0">
                          <span
                            className={`w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 ${
                              darkMode
                                ? 'bg-white/[0.05] text-[#A8C7FA]'
                                : 'bg-black/[0.04] text-[#0B57D0]'
                            }`}
                          >
                            {cmd.icon}
                          </span>
                          <div className="min-w-0">
                            <div
                              className={`text-sm font-medium truncate ${
                                darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                              }`}
                            >
                              {cmd.title}
                            </div>
                            <div
                              className={`text-[11px] truncate ${
                                darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {cmd.subtitle}
                            </div>
                          </div>
                        </div>

                        <div className="relative z-10 flex items-center gap-1.5 shrink-0">
                          {cmd.badge && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                darkMode
                                  ? 'bg-white/[0.07] text-[#C4C7C5]'
                                  : 'bg-black/[0.06] text-[#444746]'
                              }`}
                            >
                              {cmd.badge}
                            </span>
                          )}
                          {cmd.shortcut && (
                            <kbd
                              className={`px-2 py-0.5 rounded-lg text-[11px] font-editorial-mono ${
                                darkMode
                                  ? 'bg-black/35 text-[#A8C7FA] border border-white/[0.06]'
                                  : 'bg-black/[0.05] text-[#0B57D0] border border-black/[0.06]'
                              }`}
                            >
                              {cmd.shortcut}
                            </kbd>
                          )}
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div
                    className={`py-12 text-center text-xs ${
                      darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    未找到匹配「{query.trim()}」的编辑器指令
                  </div>
                ))}

              {/* MODE 3: FULL-TEXT SEARCH */}
              {commandPaletteMode === 'search' &&
                (!query.trim() ? (
                  <div
                    className={`py-12 text-center text-xs space-y-1.5 ${
                      darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <p>输入任意关键词即可检索整个工作区的文档内容</p>
                    <p className="opacity-75">
                      支持实时融合已打开标签页的未保存修改 · 回车直达命中行
                    </p>
                  </div>
                ) : mergedSearchResult.error ? null : mergedSearchResult.groups.length > 0 ? (
                  <div className="space-y-3 pt-1">
                    {mergedSearchResult.groups.map((group, gIdx) => {
                      const baseIdx = searchGroupStartIndices[gIdx];
                      return (
                        <div key={group.path} className="space-y-0.5">
                          <div className="px-2.5 py-1 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <FileText
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                                }`}
                              />
                              <span
                                className={`text-xs font-semibold truncate ${
                                  darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                                }`}
                              >
                                {group.name}
                              </span>
                              <span
                                className={`text-[11px] truncate font-editorial-mono ${
                                  darkMode ? 'text-[#7A7E82]' : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {group.path}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {group.isDirtyOverlay && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-[11px] font-medium ${
                                    darkMode
                                      ? 'bg-[#FDD663]/15 text-[#FDD663]'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  未保存实时匹配
                                </span>
                              )}
                              <span
                                className={`text-[11px] font-editorial-mono tabular-nums ${
                                  darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {group.matches.length} 处
                              </span>
                            </div>
                          </div>

                          {group.matches.map((match, mIdx) => {
                            const flatIdx = baseIdx + mIdx;
                            const isSelected = flatIdx === clampedSelectedIndex;
                            return (
                              <button
                                key={`${group.path}:${match.offset}:${mIdx}`}
                                type="button"
                                data-palette-idx={flatIdx}
                                onMouseEnter={() => setSelectedIndex(flatIdx)}
                                onClick={() => executeActiveItem(flatIdx)}
                                className="relative w-full text-left px-3 py-2 rounded-xl flex items-center gap-2.5 cursor-pointer select-none"
                              >
                                {isSelected && (
                                  <motion.div
                                    layoutId="commandPaletteActiveRow"
                                    transition={uiSpring}
                                    className={`absolute inset-0 rounded-xl ${
                                      darkMode ? 'bg-white/[0.08]' : 'bg-[#D3E3FD]/55'
                                    }`}
                                  />
                                )}
                                <span
                                  className={`relative z-10 px-1.5 py-0.5 rounded-lg text-[11px] font-editorial-mono tabular-nums shrink-0 ${
                                    darkMode
                                      ? 'bg-white/[0.06] text-[#A8C7FA]'
                                      : 'bg-black/[0.05] text-[#0B57D0]'
                                  }`}
                                >
                                  L{match.line}
                                </span>
                                <div className="relative z-10 min-w-0 flex-1 overflow-hidden">
                                  {renderHighlightedSnippet(match)}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                ) : searchLoading ? (
                  <div
                    className={`py-12 text-center text-xs flex items-center justify-center gap-2 ${
                      darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>正在检索工作区文档…</span>
                  </div>
                ) : (
                  <div
                    className={`py-12 text-center text-xs ${
                      darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    全库未找到包含「{query.trim()}」的内容
                  </div>
                ))}
              </SmoothSwap>
            </div>

            {/* Footer Hints */}
            <div
              className={`px-4 py-2.5 flex items-center justify-between text-[11px] select-none ${
                darkMode
                  ? 'bg-black/20 text-[var(--text-muted)]'
                  : 'bg-black/[0.025] text-[var(--text-muted)]'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <kbd className="font-editorial-mono">↑↓</kbd> 选择
                </span>
                <span className="inline-flex items-center gap-1">
                  <CornerDownLeft className="w-3 h-3" /> 确认
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="font-editorial-mono">Esc</kbd> 关闭
                </span>
              </div>
              <div className="flex items-center gap-2 font-editorial-mono text-[11px]">
                <span>&gt; 指令</span>
                <span>·</span>
                <span>? 全库搜索</span>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  if (!prev.slice.commandPaletteOpen && !next.slice.commandPaletteOpen) {
    return true;
  }
  return prev.slice === next.slice;
});
