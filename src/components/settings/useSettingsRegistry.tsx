import React, { useMemo, useCallback } from 'react';
import {
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsSharedProps,
} from './types';
import { SettingToggleRow } from './SettingToggleRow';
import { buildTypographyCards } from './domains/typography';
import { buildAppearanceCards } from './domains/appearance';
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

export function useSettingsRegistry(
  props: SettingsSharedProps,
  punctDrawerOpen: boolean,
  setPunctDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>,
  autoPairDrawerOpen: boolean,
  setAutoPairDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
) {
  const {
    prefs,
    updatePref,
    onChangeThemeMode,
    activePalette,
    uiSpring,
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
  const themeMode = appearance.themeMode;

  // 1. Individual Toggle Items Registry (23 items across cursor-motion, smart-editing, workspace, experimental)
  const itemsMap = useMemo(() => {
    const list: SettingItemDescriptor[] = [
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
        themeMode,
        onChangeThemeMode,
        uiSpring,
        updatePref,
        autoPairDrawerOpen,
        setAutoPairDrawerOpen,
      }),
      ...buildExperimentalItems({ experimental, darkMode, uiSpring, updatePref }),
    ];

    const map: Record<string, SettingItemDescriptor> = {};
    for (const item of list) {
      map[item.id] = item;
    }
    return map;
  }, [
    cursorMotion,
    smartEditing,
    workspace,
    experimental,
    darkMode,
    themeMode,
    onChangeThemeMode,
    uiSpring,
    updatePref,
    punctDrawerOpen,
    setPunctDrawerOpen,
    autoPairDrawerOpen,
    setAutoPairDrawerOpen,
  ]);

  const renderToggleItemRow: RenderToggleItemRowFn = useCallback(
    (itemId, scopePrefix, onItemContextMenu) => {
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
        />
      );
    },
    [itemsMap, pinnedQuickSettingIds, darkMode, uiSpring]
  );

  // 2. Setting Cards Registry (11 cards in canonical order)
  const cardsList: SettingCardDescriptor[] = useMemo(
    () => [
      ...buildTypographyCards({ typography, darkMode, uiSpring, updatePref }),
      ...buildAppearanceCards({
        appearance,
        codeBlockLineHeight: typography.codeBlockLineHeight,
        activePalette,
        uiSpring,
        updatePref,
      }),
      ...buildAnimationCards({ animation, darkMode, uiSpring, updatePref }),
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
