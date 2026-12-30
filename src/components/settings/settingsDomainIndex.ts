import type { SettingsCategoryId } from './types';

export type SettingsDomainId = Exclude<SettingsCategoryId, 'all'>;

/**
 * 全部 7 个设置域的规范顺序，用于保持设置中心分类与卡片渲染顺序一致。
 */
export const ALL_SETTINGS_DOMAINS: readonly SettingsDomainId[] = [
  'typography',
  'appearance',
  'animation',
  'cursor-motion',
  'smart-editing',
  'workspace',
  'experimental',
];

/**
 * 轻量静态索引映射：将全部 setting card ID 与 item ID 映射到所属设置域，
 * 使快捷设置浮层仅按需动态加载 pinnedQuickSettingIds 实际引用的设置域。
 */
export const SETTING_ENTRY_DOMAIN_MAP: Readonly<Record<string, SettingsDomainId>> = {
  // 1. typography（排版与字体）
  'card:font-family': 'typography',
  'card:typography-scale': 'typography',

  // 2. appearance（外观与组件样式）
  'item:dark-mode': 'appearance',
  'card:color-preset': 'appearance',
  'card:component-styles': 'appearance',

  // 3. animation（动效引擎）
  'card:animation-engine': 'animation',

  // 4. cursor-motion（光标与运动）
  'item:smooth-caret': 'cursor-motion',
  'item:caret-trail': 'cursor-motion',
  'item:caret-beacon': 'cursor-motion',
  'card:caret-engine': 'cursor-motion',

  // 5. smart-editing（智能编辑）
  'item:cn-to-en-punct': 'smart-editing',
  'item:auto-format-on-save': 'smart-editing',
  'item:slash-command': 'smart-editing',
  'item:tag-autocomplete': 'smart-editing',
  'item:inline-math': 'smart-editing',
  'item:url-quick-open': 'smart-editing',
  'item:selection-bar': 'smart-editing',
  'item:table-align': 'smart-editing',
  'item:table-toolbar': 'smart-editing',
  'item:word-highlight': 'smart-editing',
  'item:smart-paste': 'smart-editing',
  'item:clean-copy': 'smart-editing',
  'card:smart-input': 'smart-editing',
  'card:selection-table': 'smart-editing',

  // 6. workspace（工作区与界面）
  'item:live-markdown': 'workspace',
  'item:typewriter-scroll': 'workspace',
  'item:focus-dimming': 'workspace',
  'item:outline-rail': 'workspace',
  'item:zen-width': 'workspace',
  'item:line-numbers': 'workspace',
  'item:word-wrap': 'workspace',
  'item:tab-size': 'workspace',
  'item:auto-pair': 'workspace',
  'item:daily-note': 'workspace',
  'item:auto-update-wikilinks': 'workspace',
  'item:version-history': 'workspace',
  'item:key-sound': 'workspace',
  'item:topbar-cloud-sync': 'workspace',
  'item:topbar-split-toggle': 'workspace',
  'item:topbar-focus-toggle': 'workspace',
  'item:statusbar-mode': 'workspace',
  'item:heading-collapse-hint': 'workspace',
  'item:footnote-preview': 'workspace',
  'item:rich-preview-dock': 'workspace',
  'item:wikilink-embeds': 'workspace',
  'item:mermaid-diagrams': 'workspace',
  'item:frontmatter-display': 'workspace',
  'card:cloud-sync': 'workspace',
  'card:core-workspace': 'workspace',
  'card:interface-display': 'workspace',
  'card:key-sound': 'workspace',

  // 7. experimental（实验性功能）
  'item:push-anim': 'experimental',
  'item:split-view': 'experimental',
  'item:wikilink-preview': 'experimental',
  'item:wikilink-astrolabe': 'experimental',
  'item:prose-cadence': 'experimental',
  'item:long-sentence-hint': 'experimental',
  'item:soundscape-resonator': 'experimental',
  'item:writing-heatmap-matrix': 'experimental',
  'item:optical-slide-projector': 'experimental',
  'item:serendipity-compass': 'experimental',
  'item:excerpt-card-studio': 'experimental',
  'item:word-goal-vial': 'experimental',
  'item:focus-prism': 'experimental',
  'item:sentence-focus': 'experimental',
  'card:experimental-lab': 'experimental',
};

/**
 * 查询单个设置条目（卡片或单项）所属的设置域。
 */
export function getSettingEntryDomain(entryId: string): SettingsDomainId | undefined {
  return SETTING_ENTRY_DOMAIN_MAP[entryId];
}

/**
 * 根据固定条目 ID 列表解析实际需要加载的设置域集合（按规范顺序去重，忽略未知 ID）。
 */
export function resolveDomainsForEntryIds(
  entryIds: readonly string[]
): SettingsDomainId[] {
  const needed = new Set<SettingsDomainId>();
  for (const id of entryIds) {
    const domain = SETTING_ENTRY_DOMAIN_MAP[id];
    if (domain) {
      needed.add(domain);
    }
  }
  return ALL_SETTINGS_DOMAINS.filter((domain) => needed.has(domain));
}

export interface SettingsDomainModuleMap {
  typography: typeof import('./domains/typography');
  appearance: typeof import('./domains/appearance');
  animation: typeof import('./domains/animation');
  'cursor-motion': typeof import('./domains/cursorMotion');
  'smart-editing': typeof import('./domains/smartEditing');
  workspace: typeof import('./domains/workspace');
  experimental: typeof import('./domains/experimental');
}

export type LoadedSettingsDomains = Partial<SettingsDomainModuleMap>;

const domainModuleCache: LoadedSettingsDomains = {};
const domainLoadPromises: Partial<
  Record<SettingsDomainId, Promise<SettingsDomainModuleMap[SettingsDomainId]>>
> = {};

/**
 * 同步读取已缓存的设置域模块映射快照（用于组件再次挂载时零闪烁同步渲染）。
 */
export function getLoadedSettingsDomainsSnapshot(
  domains: readonly SettingsDomainId[]
): LoadedSettingsDomains {
  const snapshot: LoadedSettingsDomains = {};
  for (const domain of domains) {
    const mod = domainModuleCache[domain];
    if (mod) {
      (snapshot as Record<string, unknown>)[domain] = mod;
    }
  }
  return snapshot;
}

/**
 * 动态加载指定设置域并写入模块级缓存；加载失败时自动清理失败 Promise 以允许重试。
 */
export function loadSettingsDomain<K extends SettingsDomainId>(
  domain: K
): Promise<SettingsDomainModuleMap[K]> {
  const cached = domainModuleCache[domain];
  if (cached) {
    return Promise.resolve(cached as SettingsDomainModuleMap[K]);
  }
  const pending = domainLoadPromises[domain];
  if (pending) {
    return pending as Promise<SettingsDomainModuleMap[K]>;
  }

  let loader: Promise<SettingsDomainModuleMap[SettingsDomainId]>;
  switch (domain) {
    case 'typography':
      loader = import('./domains/typography');
      break;
    case 'appearance':
      loader = import('./domains/appearance');
      break;
    case 'animation':
      loader = import('./domains/animation');
      break;
    case 'cursor-motion':
      loader = import('./domains/cursorMotion');
      break;
    case 'smart-editing':
      loader = import('./domains/smartEditing');
      break;
    case 'workspace':
      loader = import('./domains/workspace');
      break;
    case 'experimental':
      loader = import('./domains/experimental');
      break;
  }

  const tracked = loader
    .then((mod) => {
      (domainModuleCache as Record<string, unknown>)[domain] = mod;
      return mod;
    })
    .catch((err) => {
      delete domainLoadPromises[domain];
      throw err;
    });

  domainLoadPromises[domain] = tracked;
  return tracked as Promise<SettingsDomainModuleMap[K]>;
}
