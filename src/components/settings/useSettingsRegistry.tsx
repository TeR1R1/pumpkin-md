import React, { useMemo, useCallback, useState, useEffect } from 'react';
import {
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
  SettingsSharedProps,
} from './types';
import { SettingToggleRow } from './SettingToggleRow';
import {
  ALL_SETTINGS_DOMAINS,
  getLoadedSettingsDomainsSnapshot,
  loadSettingsDomain,
  type LoadedSettingsDomains,
  type SettingsDomainId,
} from './settingsDomainIndex';

export interface SettingsRegistryExtraOptions {
  onJumpToSettingItem?: (
    category: Exclude<SettingsCategoryId, 'all'>,
    itemId: string
  ) => void;
  highlightedItemId?: string | null;
  /** 按需加载的目标设置域列表；缺省时并行加载全部 7 个设置域（供全屏设置中心全量搜索与跳转） */
  requiredDomains?: readonly SettingsDomainId[];
}

export function useSettingsRegistry(
  props: SettingsSharedProps,
  punctDrawerOpen: boolean,
  setPunctDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>,
  autoPairDrawerOpen: boolean,
  setAutoPairDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>,
  extraOptions?: SettingsRegistryExtraOptions
) {
  const {
    prefs,
    updatePref,
    onChangeThemeMode,
    activePalette,
    uiSpring,
    reducedMotion,
    osReducedMotion,
    pinnedQuickSettingIds,
    togglePinQuickSetting,
    showToast,
    onOpenWritingHeatmap,
    onOpenSerendipityCompass,
  } = props;

  const {
    typography,
    appearance,
    animation,
    cursorMotion,
    smartEditing,
    workspace,
    experimental,
  } = prefs;

  const darkMode = appearance.darkMode;
  const onJumpToSettingItem = extraOptions?.onJumpToSettingItem;
  const highlightedItemId = extraOptions?.highlightedItemId ?? null;
  const requiredDomains = extraOptions?.requiredDomains ?? ALL_SETTINGS_DOMAINS;

  const requiredDomainsKey = requiredDomains.join(',');
  const normalizedDomains = useMemo<readonly SettingsDomainId[]>(
    () => (requiredDomainsKey ? (requiredDomainsKey.split(',') as SettingsDomainId[]) : []),
    [requiredDomainsKey]
  );

  // 优先同步读取模块级缓存，避免再次打开设置浮层/设置中心时闪烁
  const [loadedDomains, setLoadedDomains] = useState<LoadedSettingsDomains>(() =>
    getLoadedSettingsDomainsSnapshot(normalizedDomains)
  );
  const [typographyDrawerOpen, setTypographyDrawerOpen] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    const snapshot = getLoadedSettingsDomainsSnapshot(normalizedDomains);
    const missing = normalizedDomains.filter((domain) => !snapshot[domain]);

    setLoadedDomains((prev) => {
      let changed = false;
      const next: LoadedSettingsDomains = { ...prev };
      for (const domain of normalizedDomains) {
        const mod = snapshot[domain];
        if (mod && next[domain] !== mod) {
          (next as Record<string, unknown>)[domain] = mod;
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    if (missing.length === 0) {
      return undefined;
    }

    void Promise.all(
      missing.map((domain) =>
        loadSettingsDomain(domain).then((mod) => [domain, mod] as const)
      )
    )
      .then((entries) => {
        if (cancelled) return;
        setLoadedDomains((prev) => {
          const next: LoadedSettingsDomains = { ...prev };
          for (const [domain, mod] of entries) {
            (next as Record<string, unknown>)[domain] = mod;
          }
          return next;
        });
      })
      .catch(() => {
        // 单个域加载异常时交由后续交互重试，不阻塞其它已就绪设置域渲染
      });

    return () => {
      cancelled = true;
    };
  }, [normalizedDomains]);

  const isLoadingDomains = useMemo(
    () => normalizedDomains.some((domain) => !loadedDomains[domain]),
    [normalizedDomains, loadedDomains]
  );

  // 1. 按已加载设置域构建单项开关注册表
  const itemsMap = useMemo(() => {
    const list: SettingItemDescriptor[] = [];

    if (loadedDomains.appearance) {
      list.push(
        ...loadedDomains.appearance.buildAppearanceItems({
          appearance,
          onChangeThemeMode,
          uiSpring,
          updatePref,
        })
      );
    }
    if (loadedDomains['cursor-motion']) {
      list.push(
        ...loadedDomains['cursor-motion'].buildCursorMotionItems({
          cursorMotion,
          darkMode,
          uiSpring,
          updatePref,
        })
      );
    }
    if (loadedDomains['smart-editing']) {
      list.push(
        ...loadedDomains['smart-editing'].buildSmartEditingItems({
          smartEditing,
          darkMode,
          uiSpring,
          updatePref,
          punctDrawerOpen,
          setPunctDrawerOpen,
          typographyDrawerOpen,
          setTypographyDrawerOpen,
        })
      );
    }
    if (loadedDomains.workspace) {
      list.push(
        ...loadedDomains.workspace.buildWorkspaceItems({
          workspace,
          darkMode,
          uiSpring,
          updatePref,
          autoPairDrawerOpen,
          setAutoPairDrawerOpen,
          expSentenceFocus: experimental.expSentenceFocus,
          sentenceFocusGranularity: experimental.sentenceFocusGranularity,
          onJumpToSettingItem,
        })
      );
    }
    if (loadedDomains.experimental) {
      list.push(
        ...loadedDomains.experimental.buildExperimentalItems({
          experimental,
          darkMode,
          uiSpring,
          updatePref,
          expFocusDimming: workspace.expFocusDimming,
          statusBarMode: workspace.statusBarMode,
          onJumpToSettingItem,
          onOpenWritingHeatmap,
          onOpenSerendipityCompass,
        })
      );
    }

    const map: Record<string, SettingItemDescriptor> = {};
    for (const item of list) {
      map[item.id] = item;
    }
    return map;
  }, [
    loadedDomains,
    appearance,
    cursorMotion,
    smartEditing,
    workspace,
    experimental,
    darkMode,
    onChangeThemeMode,
    uiSpring,
    updatePref,
    punctDrawerOpen,
    setPunctDrawerOpen,
    typographyDrawerOpen,
    setTypographyDrawerOpen,
    autoPairDrawerOpen,
    setAutoPairDrawerOpen,
    onJumpToSettingItem,
    onOpenWritingHeatmap,
    onOpenSerendipityCompass,
  ]);

  const handleTogglePinItem = useCallback(
    (item: SettingItemDescriptor) => {
      const currentlyPinned = pinnedQuickSettingIds.includes(item.id);
      togglePinQuickSetting(item.id);
      showToast(
        currentlyPinned ? `已移除「${item.label}」` : `已固定「${item.label}」`
      );
    },
    [pinnedQuickSettingIds, togglePinQuickSetting, showToast]
  );

  const renderToggleItemRow: RenderToggleItemRowFn = useCallback(
    (itemId, scopePrefix, onItemContextMenu, options) => {
      const item = itemsMap[itemId];
      if (!item) return null;
      return (
        <SettingToggleRow
          key={item.id}
          item={item}
          isPinned={pinnedQuickSettingIds.includes(item.id)}
          darkMode={darkMode}
          uiSpring={uiSpring}
          scopePrefix={scopePrefix}
          onItemContextMenu={onItemContextMenu}
          onTogglePinItem={handleTogglePinItem}
          highlightQuery={options?.highlightQuery}
          isSearchMatched={options?.isSearchMatched}
          isHighlightedTarget={
            options?.isHighlightedTarget ?? highlightedItemId === item.id
          }
          hidePinnedBadge={options?.hidePinnedBadge}
          contextMenuTitle={options?.contextMenuTitle}
        />
      );
    },
    [
      itemsMap,
      pinnedQuickSettingIds,
      darkMode,
      uiSpring,
      highlightedItemId,
      handleTogglePinItem,
    ]
  );

  // 2. 按规范顺序构建已加载设置域的卡片注册表
  const cardsList: SettingCardDescriptor[] = useMemo(() => {
    const list: SettingCardDescriptor[] = [];

    if (loadedDomains.typography) {
      list.push(
        ...loadedDomains.typography.buildTypographyCards({
          typography,
          darkMode,
          uiSpring,
          updatePref,
          reducedMotion,
        })
      );
    }
    if (loadedDomains.appearance) {
      list.push(
        ...loadedDomains.appearance.buildAppearanceCards({
          appearance,
          activePalette,
          uiSpring,
          updatePref,
          renderToggleItemRow,
        })
      );
    }
    if (loadedDomains.animation) {
      list.push(
        ...loadedDomains.animation.buildAnimationCards({
          animation,
          darkMode,
          uiSpring,
          updatePref,
          reducedMotion,
          osReducedMotion,
        })
      );
    }
    if (loadedDomains['cursor-motion']) {
      list.push(
        ...loadedDomains['cursor-motion'].buildCursorMotionCards(renderToggleItemRow)
      );
    }
    if (loadedDomains['smart-editing']) {
      list.push(
        ...loadedDomains['smart-editing'].buildSmartEditingCards(renderToggleItemRow)
      );
    }
    if (loadedDomains.workspace) {
      list.push(
        ...loadedDomains.workspace.buildWorkspaceCards(renderToggleItemRow, {
          cloudSync: props.cloudSync,
          darkMode,
          uiSpring,
        })
      );
    }
    if (loadedDomains.experimental) {
      list.push(
        ...loadedDomains.experimental.buildExperimentalCards(renderToggleItemRow)
      );
    }

    return list;
  }, [
    loadedDomains,
    typography,
    appearance,
    activePalette,
    animation,
    darkMode,
    uiSpring,
    reducedMotion,
    osReducedMotion,
    updatePref,
    renderToggleItemRow,
    props.cloudSync,
  ]);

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
    isLoadingDomains,
  };
}
