/**
 * 跨端无 DOM / 无 Node 专有 API 依赖的工作区路径与文件树排序纯工具：
 * 供前端 src/workspace/types 与服务端 server/fsUtils 共同复用。
 */

export interface SortableFileNode {
  name: string;
  type: 'file' | 'directory';
}

/**
 * 归一化虚拟工作区路径：
 * - 将 Windows 反斜杠转换为正斜杠；
 * - 按段压栈折叠 `.` 与 `..`（根路径外溢截断至 `/`）；
 * - 合并重复斜杠并去除非根尾部斜杠，与 `path.posix.normalize` 边界行为等价。
 */
export function normalizeVirtualPath(inputPath: string): string {
  const posixInput = inputPath.replace(/\\/g, '/');
  const segments = posixInput.split('/');
  const stack: string[] = [];

  for (const segment of segments) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (stack.length > 0) {
        stack.pop();
      }
      continue;
    }
    stack.push(segment);
  }

  return stack.length === 0 ? '/' : `/${stack.join('/')}`;
}

/**
 * 原地排序文件树节点列表并返回该数组：
 * - 目录始终优先于文件；
 * - 同类节点统一按 zh-CN 自然数字且忽略大小写排序。
 */
export function sortFileNodes<T extends SortableFileNode>(nodes: T[]): T[] {
  return nodes.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === 'directory' ? -1 : 1;
    }
    return a.name.localeCompare(b.name, 'zh-CN', {
      numeric: true,
      sensitivity: 'base',
    });
  });
}
