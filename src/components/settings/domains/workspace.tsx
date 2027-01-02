import React from 'react';
import type { Transition } from 'motion/react';
import { Cloud, LayoutTemplate, PanelTop, Volume2 } from 'lucide-react';
import type { CloudSyncController } from '../../../hooks/useCloudSync';

const CloudSyncCard = React.lazy(() =>
  import('../CloudSyncCard').then((m) => ({ default: m.CloudSyncCard }))
);
import type { FocusGranularity } from '../../../types/editor';
import { renderSearchableItemList } from '../SettingToggleRow';
import {
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
  UpdatePrefFn,
  WorkspacePrefs,
} from '../types';
import { buildCoreWorkspaceItems } from './workspace/coreWorkspaceItems';
import { buildKeySoundItem } from './workspace/keySoundItem';
import { buildInterfaceDisplayItems } from './workspace/interfaceDisplayItems';

const INTERFACE_DISPLAY_ITEM_IDS = [
  'item:topbar-cloud-sync',
  'item:topbar-split-toggle',
  'item:topbar-focus-toggle',
  'item:statusbar-mode',
  'item:heading-collapse-hint',
  'item:footnote-preview',
  'item:rich-preview-dock',
  'item:wikilink-embeds',
  'item:mermaid-diagrams',
  'item:frontmatter-display',
];

const CORE_WORKSPACE_ITEM_IDS = [
  'item:live-markdown',
  'item:typewriter-scroll',
  'item:focus-dimming',
  'item:outline-rail',
  'item:zen-width',
  'item:line-numbers',
  'item:word-wrap',
  'item:tab-size',
  'item:auto-pair',
  'item:daily-note',
  'item:version-history',
  'item:auto-update-wikilinks',
];

export interface WorkspaceDomainParams {
  workspace: WorkspacePrefs;
  darkMode: boolean;
  uiSpring: Transition;
  updatePref: UpdatePrefFn;
  autoPairDrawerOpen: boolean;
  setAutoPairDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  expSentenceFocus: boolean;
  sentenceFocusGranularity: FocusGranularity;
  onJumpToSettingItem?: (
    category: Exclude<SettingsCategoryId, 'all'>,
    itemId: string
  ) => void;
}

export function buildWorkspaceItems(
  params: WorkspaceDomainParams
): SettingItemDescriptor[] {
  return [
    ...buildCoreWorkspaceItems(params),
    buildKeySoundItem(params),
    ...buildInterfaceDisplayItems(params),
  ];
}

export function buildWorkspaceCards(
  renderToggleItemRow: RenderToggleItemRowFn,
  options?: {
    cloudSync?: CloudSyncController;
    darkMode: boolean;
    uiSpring: Transition;
  }
): SettingCardDescriptor[] {
  const cards: SettingCardDescriptor[] = [];

  if (options?.cloudSync) {
    const cloudSync = options.cloudSync;
    cards.push({
      id: 'card:cloud-sync',
      category: 'workspace',
      title: '云端同步',
      subtitle: 'WebDAV 云盘与 GitHub 仓库双向增量同步',
      keywords:
        '云端 同步 webdav github 坚果云 nextcloud alist infinicloud pat 冲突 离线',
      icon: <Cloud className="w-3.5 h-3.5 text-[var(--accent-primary)]" />,
      accentColor: 'text-[var(--accent-primary)]',
      renderCardBody: (scopePrefix) => (
        <React.Suspense
          fallback={<div className="min-h-[140px]" aria-hidden="true" />}
        >
          <CloudSyncCard
            cloudSync={cloudSync}
            darkMode={options.darkMode}
            uiSpring={options.uiSpring}
            scopePrefix={scopePrefix}
          />
        </React.Suspense>
      ),
    });
  }

  cards.push(
    // Card 9: Core Workspace View ("阅读与视图")
    {
      id: 'card:core-workspace',
      category: 'workspace',
      title: '阅读与视图',
      subtitle: '渲染、滚动、换行与缩进',
      keywords: '阅读 视图 排版 编辑器 工作区 workspace view editor',
      icon: <LayoutTemplate className="w-3.5 h-3.5 text-[var(--accent-warning)]" />,
      accentColor: 'text-[var(--accent-warning)]',
      itemIds: CORE_WORKSPACE_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu, searchContext) =>
        renderSearchableItemList(
          CORE_WORKSPACE_ITEM_IDS,
          renderToggleItemRow,
          scopePrefix,
          onItemContextMenu,
          searchContext,
          'space-y-1'
        ),
    },

    // Card 10: Interface & Status Display ("界面与信息展示")
    {
      id: 'card:interface-display',
      category: 'workspace',
      title: '界面与信息展示',
      subtitle: '顶栏快捷入口、状态栏与辅助浮层',
      keywords: '界面 信息 布局 展示 工作区 interface display layout ui',
      icon: <PanelTop className="w-3.5 h-3.5 text-[var(--accent-primary)]" />,
      accentColor: 'text-[var(--accent-primary)]',
      itemIds: INTERFACE_DISPLAY_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu, searchContext) =>
        renderSearchableItemList(
          INTERFACE_DISPLAY_ITEM_IDS,
          renderToggleItemRow,
          scopePrefix,
          onItemContextMenu,
          searchContext,
          'space-y-1'
        ),
    },

    // Card 11: Key Sound ("按键音效")
    {
      id: 'card:key-sound',
      category: 'workspace',
      title: '按键音效',
      subtitle: '音色与音量',
      keywords: '按键音效 机械键盘 麻将音 奶油轴 水滴音 木质音 音量',
      icon: <Volume2 className="w-3.5 h-3.5 text-[var(--accent-warning)]" />,
      accentColor: 'text-[var(--accent-warning)]',
      itemIds: ['item:key-sound'],
      renderCardBody: (scopePrefix, onItemContextMenu, searchContext) => (
        <div>
          {renderToggleItemRow('item:key-sound', scopePrefix, onItemContextMenu, {
            highlightQuery: searchContext?.query.trim() || undefined,
            isSearchMatched: Boolean(
              searchContext?.query.trim() &&
                searchContext.matchedItemIds.has('item:key-sound')
            ),
          })}
        </div>
      ),
    }
  );

  return cards;
}
