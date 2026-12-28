import React, { useMemo, useCallback } from 'react';
import {
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
  SettingsSharedProps,
} from './types';
import { SettingToggleRow } from './SettingToggleRow';
import { buildTypographyCards } from './domains/typography';
import {
  buildAppearanceItems,
  buildAppearanceCards,
} from './domains/appearance';
import { buildAnimationCards } from './domains/animation';
import {
  buildCursorMotionItems,
  buildCursorMotionCards,
} from './domains/cursorMotion';
import {
  buildSmartEditingItems,
  buildSmartEditingCards,
} from './domains/smartEditing';
import {
  buildWorkspaceItems,
  buildWorkspaceCards,
} from './domains/workspace';
import {
  buildExperimentalItems,
  buildExperimentalCards,
} from './domains/experimental';

export interface SettingsRegistryExtraOptions {
  onJumpToSettingItem?: (
    category: Exclude<SettingsCategoryId, 'all'>,
    itemId: string
  ) => void;
  highlightedItemId?: string | null;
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

  // 1. Individual Toggle Items Registry (across appearance, cursor-motion, smart-editing, workspace, experimental)
  const itemsMap = useMemo(() => {
    const list: SettingItemDescriptor[] = [
      ...buildAppearanceItems({
        appearance,
        onChangeThemeMode,
        uiSpring,
        updatePref,
      }),
      ...buildCursorMotionItems({ cursorMotion, darkMode, uiSpring, updatePref }),
      ...buildSmartEditingItems({
        smartEditing,
        darkMode,
        uiSpring,
        updatePref,
        punctDrawerOpen,
        setPunctDrawerOpen,
      }),
      ...buildWorkspaceItems({
        workspace,
        darkMode,
        uiSpring,
        updatePref,
        autoPairDrawerOpen,
        setAutoPairDrawerOpen,
        expSentenceFocus: experimental.expSentenceFocus,
        sentenceFocusGranularity: experimental.sentenceFocusGranularity,
        onJumpToSettingItem,
      }),
      ...buildExperimentalItems({
        experimental,
        darkMode,
        uiSpring,
        updatePref,
        expFocusDimming: workspace.expFocusDimming,
        statusBarMode: workspace.statusBarMode,
        onJumpToSettingItem,
      }),
    ];

    const map: Record<string, SettingItemDescriptor> = {};
    for (const item of list) {
      map[item.id] = item;
    }
    return map;
  }, [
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
    autoPairDrawerOpen,
    setAutoPairDrawerOpen,
    onJumpToSettingItem,
  ]);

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
    [itemsMap, pinnedQuickSettingIds, darkMode, uiSpring, highlightedItemId]
  );

  // 2. Setting Cards Registry (12 preference cards + optional cloud-sync card in canonical order)
  const cardsList: SettingCardDescriptor[] = useMemo(
    () => [
      ...buildTypographyCards({ typography, darkMode, uiSpring, updatePref }),
      ...buildAppearanceCards({
        appearance,
        activePalette,
        uiSpring,
        updatePref,
        renderToggleItemRow,
      }),
      ...buildAnimationCards({
        animation,
        darkMode,
        uiSpring,
        updatePref,
        reducedMotion,
        osReducedMotion,
      }),
      ...buildCursorMotionCards(renderToggleItemRow),
      ...buildSmartEditingCards(renderToggleItemRow),
      ...buildWorkspaceCards(renderToggleItemRow, {
        cloudSync: props.cloudSync,
        darkMode,
        uiSpring,
      }),
      ...buildExperimentalCards(renderToggleItemRow),
    ],
    [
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
    ]
  );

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
  };
}
