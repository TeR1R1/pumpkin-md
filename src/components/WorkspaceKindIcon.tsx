import { Cloud, HardDrive, Archive } from 'lucide-react';
import type { WorkspaceDescriptor } from '../workspace/types';

/**
 * 轻量工作区类型图标组件：
 * 从 WorkspaceSwitcher 独立抽离，避免顶栏静态依赖完整的工作区切换器与资源管理器模块。
 */
export function WorkspaceKindIcon({
  kind,
  className = 'w-3.5 h-3.5 shrink-0',
}: {
  kind: WorkspaceDescriptor['kind'];
  className?: string;
}) {
  if (kind === 'local-fs') {
    return <HardDrive className={`${className} text-[var(--accent-success)]`} />;
  }
  if (kind === 'local-idb') {
    return <Archive className={`${className} text-[var(--accent-warning)]`} />;
  }
  return <Cloud className={`${className} text-[var(--accent-primary)]`} />;
}
