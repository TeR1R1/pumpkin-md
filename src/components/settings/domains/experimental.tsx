import type { Transition } from 'motion/react';
import { Sparkles } from 'lucide-react';
import type { StatusBarMode } from '../../../types/editor';
import { renderSearchableItemList } from '../SettingToggleRow';
import {
  ExperimentalPrefs,
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  SettingsCategoryId,
  UpdatePrefFn,
} from '../types';
import { buildMotionAndNavigationItems } from './experimental/motionAndNavigation';
import { buildProseAndAudioItems } from './experimental/proseAndAudio';
import { buildPresentationAndExcerptItems } from './experimental/presentationAndExcerpt';
import { buildFocusAndGoalItems } from './experimental/focusAndGoal';

const EXPERIMENTAL_ITEM_IDS = [
  'item:push-anim',
  'item:split-view',
  'item:wikilink-preview',
  'item:wikilink-astrolabe',
  'item:serendipity-compass',
  'item:prose-cadence',
  'item:long-sentence-hint',
  'item:soundscape-resonator',
  'item:writing-heatmap-matrix',
  'item:optical-slide-projector',
  'item:excerpt-card-studio',
  'item:word-goal-vial',
  'item:focus-prism',
  'item:sentence-focus',
];

export interface ExperimentalDomainParams {
  experimental: ExperimentalPrefs;
  darkMode: boolean;
  uiSpring: Transition;
  updatePref: UpdatePrefFn;
  expFocusDimming: boolean;
  statusBarMode: StatusBarMode;
  onJumpToSettingItem?: (
    category: Exclude<SettingsCategoryId, 'all'>,
    itemId: string
  ) => void;
  onOpenWritingHeatmap?: () => void;
  onOpenSerendipityCompass?: () => void;
}

export function buildExperimentalItems(
  params: ExperimentalDomainParams
): SettingItemDescriptor[] {
  return [
    ...buildMotionAndNavigationItems(params),
    ...buildProseAndAudioItems(params),
    ...buildPresentationAndExcerptItems(params),
    ...buildFocusAndGoalItems(params),
  ];
}

export function buildExperimentalCards(
  renderToggleItemRow: RenderToggleItemRowFn
): SettingCardDescriptor[] {
  return [
    // Card 11: Experimental Options ("实验选项")
    {
      id: 'card:experimental-lab',
      category: 'experimental',
      title: '实验选项',
      subtitle: '拟物焦点、聚光与对照视图',
      keywords: '实验 实验室 测试 探索 功能 experimental lab beta',
      icon: <Sparkles className="w-3.5 h-3.5 text-[var(--accent-purple)]" />,
      accentColor: 'text-[var(--accent-purple)]',
      isExperimental: true,
      itemIds: EXPERIMENTAL_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu, searchContext) =>
        renderSearchableItemList(
          EXPERIMENTAL_ITEM_IDS,
          renderToggleItemRow,
          scopePrefix,
          onItemContextMenu,
          searchContext,
          'space-y-1.5'
        ),
    },
  ];
}
