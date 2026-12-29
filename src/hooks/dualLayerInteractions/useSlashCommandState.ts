import { useCallback, useEffect, useMemo, useState } from 'react';
import type React from 'react';
import type { OpenFileTab } from '../../types/editor';
import type {
  SlashCommandItem,
  SlashCommandUsageMap,
} from '../../utils/slashCommands';
import {
  getCachedSlashCommands,
  loadSlashCommands,
} from '../../utils/slashCommandsLoader';
import type { SlashMenuStateSnapshot } from '../editorKeyHandlers/types';

export interface UseSlashCommandStateDeps {
  expSlashCommand: boolean;
  currentDoc: OpenFileTab | null;
  slashMenuState: SlashMenuStateSnapshot | null;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  setSlashMenuState: React.Dispatch<React.SetStateAction<SlashMenuStateSnapshot | null>>;
  setWikilinkMenuState: React.Dispatch<React.SetStateAction<SlashMenuStateSnapshot | null>>;
  applyEditorEdit: (
    newContent: string,
    newSelectionStart?: number,
    newSelectionEnd?: number,
    immediateCursorRestore?: boolean
  ) => void;
  openDailyNote?: () => void | Promise<void>;
  createMilestoneSnapshot?: () => void | Promise<boolean>;
  toggleFocusMode?: () => void;
  openCommandPalette?: () => void;
}

/** 管理 `/` 斜杠菜单按需懒加载、拼音/模糊过滤、高频频次记录与动作/插值执行 */
export function useSlashCommandState({
  expSlashCommand,
  currentDoc,
  slashMenuState,
  textareaRef,
  setSlashMenuState,
  setWikilinkMenuState,
  applyEditorEdit,
  openDailyNote,
  createMilestoneSnapshot,
  toggleFocusMode,
  openCommandPalette,
}: UseSlashCommandStateDeps) {
  const [slashMod, setSlashMod] = useState<typeof import('../../utils/slashCommands') | null>(() =>
    getCachedSlashCommands()
  );
  const [slashUsage, setSlashUsage] = useState<SlashCommandUsageMap>(() => {
    const cached = getCachedSlashCommands();
    return cached ? cached.loadSlashCommandUsage() : {};
  });

  // 关闭斜杠指令开关时立即清空残留菜单状态，避免隐形菜单继续拦截键盘与浮层栈
  useEffect(() => {
    if (!expSlashCommand && slashMenuState !== null) {
      setSlashMenuState(null);
    }
  }, [expSlashCommand, slashMenuState, setSlashMenuState]);

  useEffect(() => {
    if (!expSlashCommand || !slashMenuState?.open || slashMod) return;
    let cancelled = false;
    void loadSlashCommands().then((mod) => {
      if (!cancelled) {
        setSlashMod(mod);
        setSlashUsage(mod.loadSlashCommandUsage());
      }
    });
    return () => {
      cancelled = true;
    };
  }, [expSlashCommand, slashMenuState?.open, slashMod]);

  const slashCommandItems = useMemo<SlashCommandItem[]>(
    () => (slashMod ? slashMod.createSlashCommandItems() : []),
    [slashMod]
  );

  const filteredSlashItems = useMemo(() => {
    if (!expSlashCommand || !slashMenuState?.open || !slashMod) return [];
    return slashMod.filterSlashCommands(slashCommandItems, slashMenuState.query, {
      group: slashMenuState.activeGroup ?? 'all',
      usage: slashUsage,
    });
  }, [expSlashCommand, slashMenuState, slashCommandItems, slashMod, slashUsage]);

  const executeSlashCommand = useCallback(
    (item: SlashCommandItem) => {
      if (!currentDoc || !textareaRef.current || !slashMenuState) return;
      const ta = textareaRef.current;
      const val = currentDoc.content;
      const replaceStart = slashMenuState.triggerIndex;
      const replaceEnd = ta.selectionStart;
      const prevMenuPos = { x: slashMenuState.x, y: slashMenuState.y };
      const applyResolved = (mod: typeof import('../../utils/slashCommands')) => {
        const nextUsage = mod.recordSlashCommandUsage(item.id, Date.now());
        setSlashUsage(nextUsage);

        if (item.actionId) {
          const nextVal = val.slice(0, replaceStart) + val.slice(replaceEnd);
          setSlashMenuState(null);
          applyEditorEdit(nextVal, replaceStart, replaceStart, true);
          switch (item.actionId) {
            case 'open-daily-note':
              void openDailyNote?.();
              break;
            case 'create-milestone-snapshot':
              void createMilestoneSnapshot?.();
              break;
            case 'toggle-focus-mode':
              toggleFocusMode?.();
              break;
            case 'open-command-palette':
              openCommandPalette?.();
              break;
          }
          return;
        }

        const { text: insertedText, cursorOffset } = mod.resolveSlashCommandInsert(item);
        const nextVal = val.slice(0, replaceStart) + insertedText + val.slice(replaceEnd);
        const nextCursor = replaceStart + cursorOffset;
        setSlashMenuState(null);
        applyEditorEdit(nextVal, nextCursor, nextCursor, true);
        if (item.id === 'wikilink' || item.id === 'wikilink-embed') {
          setWikilinkMenuState({
            open: true,
            x: prevMenuPos.x,
            y: prevMenuPos.y,
            triggerIndex: replaceStart,
            query: '',
            isEmbed: item.id === 'wikilink-embed',
            selectedIndex: 0,
          });
        }
      };
      const cached = slashMod ?? getCachedSlashCommands();
      if (cached) {
        applyResolved(cached);
        return;
      }
      void loadSlashCommands().then((mod) => {
        if (textareaRef.current?.value !== val) return;
        applyResolved(mod);
      });
    },
    [
      currentDoc,
      slashMenuState,
      slashMod,
      textareaRef,
      applyEditorEdit,
      setSlashMenuState,
      setWikilinkMenuState,
      openDailyNote,
      createMilestoneSnapshot,
      toggleFocusMode,
      openCommandPalette,
    ]
  );

  return {
    slashCommandItems,
    filteredSlashItems,
    executeSlashCommand,
  };
}
