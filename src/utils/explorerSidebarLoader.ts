type ExplorerSidebarModule = typeof import('../components/ExplorerSidebar');

let explorerSidebarPromise: Promise<ExplorerSidebarModule> | null = null;

/**
 * 按需加载并缓存资源管理器侧边栏模块，支持顶栏悬停/聚焦静默预取与 React.lazy 共享同一 Promise。
 */
export function loadExplorerSidebar(): Promise<ExplorerSidebarModule> {
  if (!explorerSidebarPromise) {
    explorerSidebarPromise = import('../components/ExplorerSidebar').catch((err) => {
      explorerSidebarPromise = null;
      throw err;
    });
  }
  return explorerSidebarPromise;
}
