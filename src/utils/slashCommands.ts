import { safeGetJSON, safeSetJSON } from './safeStorage';

export type SlashCommandGroup = 'structure' | 'rich' | 'template' | 'action';

export type SlashCommandFilterTab = 'all' | 'recent' | SlashCommandGroup;

export type SlashCommandActionId =
  | 'open-daily-note'
  | 'create-milestone-snapshot'
  | 'toggle-focus-mode'
  | 'open-command-palette';

export type SlashCommandIconName =
  | 'heading-1'
  | 'heading-2'
  | 'heading-3'
  | 'heading-4'
  | 'list'
  | 'list-ordered'
  | 'check-square'
  | 'quote'
  | 'chevron-down-square'
  | 'minus'
  | 'file-cog'
  | 'info'
  | 'lightbulb'
  | 'alert-circle'
  | 'alert-triangle'
  | 'flame'
  | 'code'
  | 'file-code'
  | 'terminal'
  | 'braces'
  | 'table'
  | 'table-2'
  | 'sigma'
  | 'git-branch'
  | 'arrow-left-right'
  | 'link'
  | 'image'
  | 'link-2'
  | 'layers'
  | 'bookmark'
  | 'calendar'
  | 'clock'
  | 'calendar-days'
  | 'users'
  | 'file-text'
  | 'book-open'
  | 'sun'
  | 'history'
  | 'maximize-2'
  | 'command';

export const SLASH_GROUP_ORDER: readonly SlashCommandGroup[] = [
  'structure',
  'rich',
  'template',
  'action',
] as const;

export const SLASH_GROUP_LABELS: Record<SlashCommandGroup, string> = {
  structure: '结构',
  rich: '富块',
  template: '模板',
  action: '动作',
};

export const SLASH_FILTER_TAB_ORDER: readonly SlashCommandFilterTab[] = [
  'all',
  'recent',
  'structure',
  'rich',
  'template',
  'action',
] as const;

export const SLASH_FILTER_TAB_LABELS: Record<SlashCommandFilterTab, string> = {
  all: '全部',
  recent: '常用',
  structure: '结构',
  rich: '富块',
  template: '模板',
  action: '动作',
};

export interface SlashCommandItem {
  id: string;
  group: SlashCommandGroup;
  label: string;
  description: string;
  icon: SlashCommandIconName;
  hint: string | (() => string);
  keywords: string;
  pinyin: string;
  insert: string | (() => string);
  cursorOffset?: number | ((inserted: string) => number);
  actionId?: SlashCommandActionId;
}

export interface SlashCommandUsageEntry {
  count: number;
  lastUsedAt: number;
}

export type SlashCommandUsageMap = Record<string, SlashCommandUsageEntry>;

export interface FilterSlashCommandsOptions {
  group?: SlashCommandFilterTab;
  usage?: SlashCommandUsageMap;
  recentLimit?: number;
}

export const SLASH_USAGE_STORAGE_KEY = 'teriri_slash_usage_v1';
const MAX_TRACKED_USAGE_IDS = 80;
const DEFAULT_RECENT_LIMIT = 5;

const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatCurrentDateTime(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = pad2(now.getMonth() + 1);
  const d = pad2(now.getDate());
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export function formatCurrentTimeShort(now: Date = new Date()): string {
  return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

export function formatCurrentDateTemplate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = pad2(now.getMonth() + 1);
  const d = pad2(now.getDate());
  const weekday = WEEKDAYS_ZH[now.getDay()];
  return `## ${y}-${m}-${d} ${weekday}\n- [ ] `;
}

export function formatCurrentDateShort(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function sanitizeUsageMap(raw: unknown): SlashCommandUsageMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: SlashCommandUsageMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || typeof key !== 'string' || !value || typeof value !== 'object') continue;
    const entry = value as { count?: unknown; lastUsedAt?: unknown };
    const count = typeof entry.count === 'number' && Number.isFinite(entry.count) && entry.count > 0
      ? Math.floor(entry.count)
      : 0;
    const lastUsedAt =
      typeof entry.lastUsedAt === 'number' && Number.isFinite(entry.lastUsedAt) && entry.lastUsedAt > 0
        ? Math.floor(entry.lastUsedAt)
        : 0;
    if (count > 0) {
      result[key] = { count, lastUsedAt };
    }
  }
  return result;
}

/** 从本地存储读取斜杠指令轻量使用频次（仅存指令 ID、计数与时间戳，不存任何正文） */
export function loadSlashCommandUsage(): SlashCommandUsageMap {
  const raw = safeGetJSON<unknown>(SLASH_USAGE_STORAGE_KEY, {});
  return sanitizeUsageMap(raw);
}

/** 记录一次斜杠指令使用并持久化到本地存储 */
export function recordSlashCommandUsage(
  id: string,
  now: number = Date.now(),
  currentUsage?: SlashCommandUsageMap
): SlashCommandUsageMap {
  if (!id) return currentUsage ? { ...currentUsage } : loadSlashCommandUsage();
  const base = currentUsage ? { ...currentUsage } : loadSlashCommandUsage();
  const prev = base[id];
  base[id] = {
    count: (prev?.count ?? 0) + 1,
    lastUsedAt: now,
  };

  const keys = Object.keys(base);
  if (keys.length > MAX_TRACKED_USAGE_IDS) {
    keys
      .sort((a, b) => {
        const ea = base[a];
        const eb = base[b];
        if (eb.lastUsedAt !== ea.lastUsedAt) return eb.lastUsedAt - ea.lastUsedAt;
        return eb.count - ea.count;
      })
      .slice(MAX_TRACKED_USAGE_IDS)
      .forEach((staleKey) => {
        delete base[staleKey];
      });
  }

  safeSetJSON(SLASH_USAGE_STORAGE_KEY, base);
  return base;
}

/** 提取最近高频使用的前 N 项指令，用于「常用」分组展示 */
export function getRecentSlashCommands(
  items: readonly SlashCommandItem[],
  usage: SlashCommandUsageMap,
  limit: number = DEFAULT_RECENT_LIMIT
): SlashCommandItem[] {
  const byId = new Map<string, SlashCommandItem>();
  for (const item of items) {
    byId.set(item.id, item);
  }

  const ranked = Object.entries(usage)
    .filter(([id, entry]) => entry.count > 0 && byId.has(id))
    .sort((a, b) => {
      if (b[1].count !== a[1].count) return b[1].count - a[1].count;
      return b[1].lastUsedAt - a[1].lastUsedAt;
    })
    .slice(0, Math.max(0, limit))
    .map(([id]) => byId.get(id)!)
    .filter(Boolean);

  return ranked;
}

export function createSlashCommandItems(
  getNow: () => Date = () => new Date()
): SlashCommandItem[] {
  return [
    // ==================== 结构 (Structure) ====================
    {
      id: 'h1',
      group: 'structure',
      label: '一级标题',
      description: '文档主标题，最大字号层级',
      icon: 'heading-1',
      hint: '# ',
      keywords: 'h1 heading1 title 标题 标题1 一级标题',
      pinyin: 'bt yjbt biaoti yijibiaoti',
      insert: '# ',
      cursorOffset: 2,
    },
    {
      id: 'h2',
      group: 'structure',
      label: '二级标题',
      description: '主要章节标题',
      icon: 'heading-2',
      hint: '## ',
      keywords: 'h2 heading2 section 标题 标题2 二级标题',
      pinyin: 'ejbt bt biaoti erjibiaoti',
      insert: '## ',
      cursorOffset: 3,
    },
    {
      id: 'h3',
      group: 'structure',
      label: '三级标题',
      description: '子章节小标题',
      icon: 'heading-3',
      hint: '### ',
      keywords: 'h3 heading3 subsection 标题 标题3 三级标题',
      pinyin: 'sjbt bt biaoti sanjibiaoti',
      insert: '### ',
      cursorOffset: 4,
    },
    {
      id: 'h4',
      group: 'structure',
      label: '四级标题',
      description: '细粒度段落标题',
      icon: 'heading-4',
      hint: '#### ',
      keywords: 'h4 heading4 标题 标题4 四级标题',
      pinyin: 'sjbt4 sijibt bt biaoti sijibiaoti',
      insert: '#### ',
      cursorOffset: 5,
    },
    {
      id: 'ul',
      group: 'structure',
      label: '无序列表',
      description: '项目符号要点列表',
      icon: 'list',
      hint: '- ',
      keywords: 'ul bullet list 列表 无序列表 要点',
      pinyin: 'wxlb lb liebiao wuxuliebiao',
      insert: '- ',
      cursorOffset: 2,
    },
    {
      id: 'ol',
      group: 'structure',
      label: '有序列表',
      description: '数字编号步骤列表',
      icon: 'list-ordered',
      hint: '1. ',
      keywords: 'ol ordered numbered list 列表 有序列表 编号 步骤',
      pinyin: 'yxlb lb liebiao youxuliebiao',
      insert: '1. ',
      cursorOffset: 3,
    },
    {
      id: 'todo',
      group: 'structure',
      label: '待办清单',
      description: '可勾选的任务清单项',
      icon: 'check-square',
      hint: '- [ ] ',
      keywords: 'todo task checkbox check checklist 待办 清单 勾选 任务',
      pinyin: 'db dbqd qd daiban qingdan',
      insert: '- [ ] ',
      cursorOffset: 6,
    },
    {
      id: 'quote',
      group: 'structure',
      label: '引用段落',
      description: '摘录或强调一段引言',
      icon: 'quote',
      hint: '> ',
      keywords: 'quote blockquote cite 引用 摘录 段落',
      pinyin: 'yy yydl yinyong duanluo',
      insert: '> ',
      cursorOffset: 2,
    },
    {
      id: 'details',
      group: 'structure',
      label: '折叠详情块',
      description: '可展开收起的 HTML 详情区块',
      icon: 'chevron-down-square',
      hint: '<details>',
      keywords: 'details summary collapse toggle fold 折叠 详情 展开 收起',
      pinyin: 'zd zdxq zdk zhedie xiangqingkuai',
      insert: '<details>\n<summary>点击展开</summary>\n\n\n</details>',
      cursorOffset: 19,
    },
    {
      id: 'hr',
      group: 'structure',
      label: '分割线',
      description: '插入水平视觉分隔线',
      icon: 'minus',
      hint: '---',
      keywords: 'hr divider separator line 分割线 分隔线 横线',
      pinyin: 'fgx fg fengexian',
      insert: '---\n',
      cursorOffset: 4,
    },
    {
      id: 'frontmatter',
      group: 'structure',
      label: 'YAML 前置属性',
      description: '文档标题、日期与标签元数据',
      icon: 'file-cog',
      hint: '--- YAML ---',
      keywords: 'frontmatter yaml meta properties header 属性 前置属性 元数据',
      pinyin: 'qzsx sx yaml qianzhishuxing yuanshuju',
      insert: () =>
        `---\ntitle: \ndate: ${formatCurrentDateShort(getNow())}\ntags:\n  - \n---\n`,
      cursorOffset: 11,
    },

    // ==================== 富块 (Rich Blocks) ====================
    {
      id: 'callout-note',
      group: 'rich',
      label: '提示块 · 说明',
      description: '蓝色说明型 Callout 区块',
      icon: 'info',
      hint: '[!NOTE]',
      keywords: 'callout note info 提示块 说明 注释 备注',
      pinyin: 'tsk sm tishikuai shuoming',
      insert: '> [!NOTE]\n> ',
      cursorOffset: 12,
    },
    {
      id: 'callout-tip',
      group: 'rich',
      label: '提示块 · 技巧',
      description: '实用建议与最佳实践提示',
      icon: 'lightbulb',
      hint: '[!TIP]',
      keywords: 'callout tip idea hint 提示块 技巧 建议',
      pinyin: 'tsk jq tishikuai jiqiao',
      insert: '> [!TIP]\n> ',
      cursorOffset: 11,
    },
    {
      id: 'callout-important',
      group: 'rich',
      label: '提示块 · 重要',
      description: '关键结论与核心前提强调',
      icon: 'alert-circle',
      hint: '[!IMPORTANT]',
      keywords: 'callout important key highlight 提示块 重要 关键',
      pinyin: 'tsk zy tishikuai zhongyao',
      insert: '> [!IMPORTANT]\n> ',
      cursorOffset: 17,
    },
    {
      id: 'callout-warning',
      group: 'rich',
      label: '提示块 · 警告',
      description: '潜在风险与注意事项提醒',
      icon: 'alert-triangle',
      hint: '[!WARNING]',
      keywords: 'callout warning alert 提示块 警告 注意',
      pinyin: 'tsk jg tishikuai jinggao',
      insert: '> [!WARNING]\n> ',
      cursorOffset: 15,
    },
    {
      id: 'callout-caution',
      group: 'rich',
      label: '提示块 · 警示',
      description: '高危或不可逆操作警示',
      icon: 'flame',
      hint: '[!CAUTION]',
      keywords: 'callout caution danger critical 提示块 警示 危险',
      pinyin: 'tsk js tishikuai jingshi',
      insert: '> [!CAUTION]\n> ',
      cursorOffset: 15,
    },
    {
      id: 'code',
      group: 'rich',
      label: '代码块',
      description: '通用多行围栏代码块',
      icon: 'code',
      hint: '```',
      keywords: 'code block fence snippet 代码 代码块',
      pinyin: 'dm dmk daima daimakuai',
      insert: '```\n\n```',
      cursorOffset: 4,
    },
    {
      id: 'code-ts',
      group: 'rich',
      label: 'TypeScript 代码块',
      description: '带 ts 语法高亮的代码块',
      icon: 'file-code',
      hint: '```ts',
      keywords: 'typescript ts code block 代码 代码块',
      pinyin: 'dmts ts dm dmk typescript daima',
      insert: '```ts\n\n```',
      cursorOffset: 6,
    },
    {
      id: 'code-py',
      group: 'rich',
      label: 'Python 代码块',
      description: '带 python 语法高亮的代码块',
      icon: 'file-code',
      hint: '```python',
      keywords: 'python py code block 代码 代码块',
      pinyin: 'dmpy py dm dmk python daima',
      insert: '```python\n\n```',
      cursorOffset: 10,
    },
    {
      id: 'code-bash',
      group: 'rich',
      label: 'Bash 命令块',
      description: '终端脚本与 Shell 命令块',
      icon: 'terminal',
      hint: '```bash',
      keywords: 'bash shell sh terminal cli code 命令 终端 脚本',
      pinyin: 'dmsh bash sh mlk dm dmk minglin',
      insert: '```bash\n\n```',
      cursorOffset: 8,
    },
    {
      id: 'code-json',
      group: 'rich',
      label: 'JSON 代码块',
      description: '结构化 JSON 数据片段',
      icon: 'braces',
      hint: '```json',
      keywords: 'json config data code block 配置 数据 代码块',
      pinyin: 'dmjson json dm dmk',
      insert: '```json\n{\n  \n}\n```',
      cursorOffset: 12,
    },
    {
      id: 'table',
      group: 'rich',
      label: '双列对照表',
      description: '两列 Markdown 对照表格',
      icon: 'table',
      hint: '| 2列 |',
      keywords: 'table grid matrix 表格 双列 对照表',
      pinyin: 'bg slbg biaoge shuanglie',
      insert: '| 项目 | 说明 |\n| --- | --- |\n| 内容 | 详情 |',
      cursorOffset: 2,
    },
    {
      id: 'table-3',
      group: 'rich',
      label: '三列对照表',
      description: '三列 Markdown 对比表格',
      icon: 'table-2',
      hint: '| 3列 |',
      keywords: 'table3 table three columns 表格 三列 对比表',
      pinyin: 'bg3 sanliebg bg biaoge sanlie',
      insert: '| 项目 | 维度 | 说明 |\n| --- | --- | --- |\n| 内容 | 详情 | 备注 |',
      cursorOffset: 2,
    },
    {
      id: 'math',
      group: 'rich',
      label: 'LaTeX 数学公式',
      description: 'KaTeX 块级数学公式区块',
      icon: 'sigma',
      hint: '$$',
      keywords: 'math latex katex formula equation 公式 数学',
      pinyin: 'gs sxgs latex katex gongshi shuxue',
      insert: '$$\n\n$$',
      cursorOffset: 3,
    },
    {
      id: 'mermaid-flow',
      group: 'rich',
      label: 'Mermaid 流程图',
      description: '自上而下的节点流程示意图',
      icon: 'git-branch',
      hint: 'graph TD',
      keywords: 'mermaid flowchart graph diagram 流程图 图表',
      pinyin: 'lct mermaid liuchengtu',
      insert: '```mermaid\ngraph TD\n  A[开始] --> B[处理]\n  B --> C[结束]\n```',
      cursorOffset: 24,
    },
    {
      id: 'mermaid-seq',
      group: 'rich',
      label: 'Mermaid 时序图',
      description: '多角色交互时序图模板',
      icon: 'arrow-left-right',
      hint: 'sequence',
      keywords: 'mermaid sequence diagram 时序图 交互图 图表',
      pinyin: 'sxt mermaid shixutu',
      insert:
        '```mermaid\nsequenceDiagram\n  participant A as 客户端\n  participant B as 服务端\n  A->>B: 请求\n  B-->>A: 响应\n```',
      cursorOffset: 46,
    },
    {
      id: 'link',
      group: 'rich',
      label: '行内链接',
      description: '插入 Markdown 超链接语法',
      icon: 'link',
      hint: '[文本](url)',
      keywords: 'link url href anchor 链接 超链接 网址',
      pinyin: 'lj hnlj lianjie hangneilianjie',
      insert: '[链接文本](https://)',
      cursorOffset: 1,
    },
    {
      id: 'image',
      group: 'rich',
      label: '图片占位',
      description: '插入 Markdown 图片引用语法',
      icon: 'image',
      hint: '![alt](url)',
      keywords: 'image img picture photo media 图片 插图 占位',
      pinyin: 'tp tpzw tupian zhanwei',
      insert: '![图片描述](https://)',
      cursorOffset: 2,
    },

    // ==================== 模板 (Templates & Knowledge) ====================
    {
      id: 'wikilink',
      group: 'template',
      label: '双向链接',
      description: '链接至库内文档并唤起补全',
      icon: 'link-2',
      hint: '[[文档]]',
      keywords: 'wikilink link backlink 双链 双向链接 链接 文档',
      pinyin: 'sl sxlj shuanglian shuangxianglianjie',
      insert: '[[]]',
      cursorOffset: 2,
    },
    {
      id: 'wikilink-embed',
      group: 'template',
      label: '嵌入文档片段',
      description: '嵌入其他文档或章节内容',
      icon: 'layers',
      hint: '![[文档]]',
      keywords: 'embed transclude wikilink 嵌入 引用 片段 嵌入文档',
      pinyin: 'qr qrwd qianru qianruwendang',
      insert: '![[]]',
      cursorOffset: 3,
    },
    {
      id: 'footnote',
      group: 'template',
      label: '脚注引用',
      description: '插入正文脚注与底部释义',
      icon: 'bookmark',
      hint: '[^1]',
      keywords: 'footnote note ref citation 脚注 注释 引用',
      pinyin: 'jz jzyy jiaozhu yinyong',
      insert: '[^1]\n\n[^1]: ',
      cursorOffset: 12,
    },
    {
      id: 'date-short',
      group: 'template',
      label: '当前日期',
      description: '插入今日 ISO 日期戳',
      icon: 'calendar',
      hint: () => formatCurrentDateShort(getNow()),
      keywords: 'today date short iso 日期 今天 当前日期',
      pinyin: 'rq dqrq riqi dangqianriqi',
      insert: () => `${formatCurrentDateShort(getNow())} `,
    },
    {
      id: 'time',
      group: 'template',
      label: '当前时间',
      description: '插入精确到分钟的日期时间',
      icon: 'clock',
      hint: () => formatCurrentTimeShort(getNow()),
      keywords: 'time now clock timestamp 时间 当前时间 时间戳',
      pinyin: 'sj dqsj shijian dangqianshijian',
      insert: () => `${formatCurrentDateTime(getNow())} `,
    },
    {
      id: 'date',
      group: 'template',
      label: '日报片段',
      description: '带日期星期与待办的日报头',
      icon: 'calendar-days',
      hint: () => formatCurrentDateShort(getNow()),
      keywords: 'date daily log template 日期 日报 日期模板',
      pinyin: 'rb rbpd rqmb ribao',
      insert: () => formatCurrentDateTemplate(getNow()),
    },
    {
      id: 'template-meeting',
      group: 'template',
      label: '会议纪要模板',
      description: '参会人、议题讨论与行动项',
      icon: 'users',
      hint: '会议模板',
      keywords: 'meeting minutes notes template 会议 纪要 会议纪要 模板',
      pinyin: 'hy hyjy huiyi jiyao',
      insert: () =>
        `## 会议纪要 · ${formatCurrentDateShort(getNow())}\n\n- **时间**：${formatCurrentDateTime(getNow())}\n- **参会**：\n\n### 核心议题\n- \n\n### 结论与行动项\n- [ ] \n`,
      cursorOffset: (text) => {
        const idx = text.indexOf('- **参会**：');
        return idx >= 0 ? idx + '- **参会**：'.length : text.length;
      },
    },
    {
      id: 'template-rfc',
      group: 'template',
      label: '技术方案提纲',
      description: '背景、方案设计与验证计划',
      icon: 'file-text',
      hint: 'RFC 提纲',
      keywords: 'rfc design spec proposal tech 技术方案 方案 提纲 设计文档',
      pinyin: 'jsfa fatg rfc jishufangan tigang',
      insert: () =>
        `# 技术方案：\n\n## 1. 背景与目标\n- \n\n## 2. 核心设计\n- \n\n## 3. 风险与回滚\n- \n\n## 4. 验证计划\n- [ ] \n`,
      cursorOffset: 7,
    },
    {
      id: 'template-book',
      group: 'template',
      label: '读书笔记模板',
      description: '书目元信息、核心摘录与思考',
      icon: 'book-open',
      hint: '读书模板',
      keywords: 'book reading notes review template 读书 笔记 书评 模板',
      pinyin: 'dsbj ds book dushu biji',
      insert: () =>
        `# 读书笔记：《》\n\n- **作者**：\n- **日期**：${formatCurrentDateShort(getNow())}\n\n## 核心观点\n- \n\n## 精彩摘录\n> \n\n## 个人思考\n- \n`,
      cursorOffset: 8,
    },

    // ==================== 动作 (Actions) ====================
    {
      id: 'action-daily-note',
      group: 'action',
      label: '打开今日笔记',
      description: '直达或自动创建今天的日记',
      icon: 'sun',
      hint: 'Alt+D',
      keywords: 'daily note today journal 日记 今日笔记 打开今日笔记',
      pinyin: 'jinri jrbj jr dkjrbj jinribiji',
      insert: '',
      actionId: 'open-daily-note',
    },
    {
      id: 'action-milestone',
      group: 'action',
      label: '创建里程碑快照',
      description: '为当前文档保存版本历史快照',
      icon: 'history',
      hint: '版本快照',
      keywords: 'snapshot milestone version history backup 快照 里程碑 版本',
      pinyin: 'kuaizhao lcb kz cjlcb lichengbei',
      insert: '',
      actionId: 'create-milestone-snapshot',
    },
    {
      id: 'action-focus-mode',
      group: 'action',
      label: '切换专注模式',
      description: '进入或退出沉浸式无干扰写作',
      icon: 'maximize-2',
      hint: '专注模式',
      keywords: 'focus zen distraction free 专注 沉浸 专注模式 切换',
      pinyin: 'zhuanzhu zz qhzz zhuanzhumoshi',
      insert: '',
      actionId: 'toggle-focus-mode',
    },
    {
      id: 'action-command-palette',
      group: 'action',
      label: '打开全库命令面板',
      description: '呼出全局文件、指令与全文检索',
      icon: 'command',
      hint: 'Ctrl+K',
      keywords: 'command palette quick open search 命令面板 全库 搜索',
      pinyin: 'mlmb ml dkmlmb minglingmianban',
      insert: '',
      actionId: 'open-command-palette',
    },
  ];
}

export function resolveSlashCommandInsert(item: SlashCommandItem): {
  text: string;
  cursorOffset: number;
} {
  const text = typeof item.insert === 'function' ? item.insert() : item.insert;
  const cursorOffset =
    typeof item.cursorOffset === 'function'
      ? item.cursorOffset(text)
      : item.cursorOffset ?? text.length;
  return { text, cursorOffset };
}

export function resolveSlashCommandHint(item: SlashCommandItem): string {
  return typeof item.hint === 'function' ? item.hint() : item.hint;
}

/** 轻量模糊子序列打分：未匹配返回 0，越紧凑/越靠前分数越高 */
function fuzzySubsequenceScore(target: string, query: string): number {
  if (!target || !query || query.length > target.length) return 0;
  let qIdx = 0;
  let firstMatch = -1;
  let prevMatch = -1;
  let consecutive = 0;
  let maxConsecutive = 0;

  for (let i = 0; i < target.length && qIdx < query.length; i++) {
    if (target[i] === query[qIdx]) {
      if (firstMatch === -1) firstMatch = i;
      if (prevMatch === i - 1) {
        consecutive += 1;
        if (consecutive > maxConsecutive) maxConsecutive = consecutive;
      } else {
        consecutive = 1;
      }
      prevMatch = i;
      qIdx += 1;
    }
  }

  if (qIdx !== query.length) return 0;
  const span = Math.max(1, prevMatch - firstMatch + 1);
  const compactness = query.length / span; // (0, 1]
  const startBonus = firstMatch === 0 ? 24 : Math.max(0, 14 - firstMatch);
  return Math.round(220 + compactness * 60 + maxConsecutive * 12 + startBonus);
}

/**
 * 分级相关性评分：
 * 精确 ID 命中 > 拼音首字母精确/前缀命中 > ID/标题/关键词前缀命中 > 子串命中 > 模糊子序列命中
 * 并结合轻量本地使用频次微调同档位排序权重。
 */
export function scoreSlashCommand(
  item: SlashCommandItem,
  rawQuery: string,
  usage?: SlashCommandUsageMap
): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;

  const idLower = item.id.toLowerCase();
  const labelLower = item.label.toLowerCase();
  const descLower = item.description.toLowerCase();
  const groupLabelLower = SLASH_GROUP_LABELS[item.group].toLowerCase();
  const pinyinTokens = item.pinyin.toLowerCase().split(/\s+/).filter(Boolean);
  const keywordTokens = item.keywords.toLowerCase().split(/\s+/).filter(Boolean);

  let baseScore = 0;

  // 1. 精确 ID 命中
  if (idLower === q) {
    baseScore = 1000;
  }
  // 2. 拼音首字母 / 全拼精确命中
  else if (pinyinTokens.includes(q)) {
    const tokenIdx = pinyinTokens.indexOf(q);
    baseScore = 920 - Math.min(20, tokenIdx * 4);
  }
  // 3. 拼音首字母 / 全拼前缀命中
  else {
    const pinyinPrefixIdx = pinyinTokens.findIndex((t) => t.startsWith(q));
    if (pinyinPrefixIdx !== -1) {
      baseScore = 840 - Math.min(24, pinyinPrefixIdx * 4);
    }
    // 4. ID 前缀命中
    else if (idLower.startsWith(q)) {
      baseScore = 780;
    }
    // 5. 标题精确或前缀命中
    else if (labelLower === q) {
      baseScore = 760;
    } else if (labelLower.startsWith(q)) {
      baseScore = 720;
    }
    // 6. 关键词词首前缀命中
    else if (keywordTokens.some((t) => t.startsWith(q))) {
      baseScore = 660;
    }
    // 7. 标题 / ID / 关键词 / 分组名 / 简述子串命中
    else if (labelLower.includes(q)) {
      baseScore = 560;
    } else if (idLower.includes(q)) {
      baseScore = 540;
    } else if (keywordTokens.some((t) => t.includes(q)) || groupLabelLower.includes(q)) {
      baseScore = 480;
    } else if (descLower.includes(q)) {
      baseScore = 400;
    }
    // 8. 模糊子序列命中（优先 ID / 拼音，其次标题 / 关键词）
    else {
      let bestFuzzy = fuzzySubsequenceScore(idLower, q);
      for (const token of pinyinTokens) {
        const s = fuzzySubsequenceScore(token, q);
        if (s > bestFuzzy) bestFuzzy = s;
      }
      const labelFuzzy = fuzzySubsequenceScore(labelLower, q);
      if (labelFuzzy > bestFuzzy) bestFuzzy = labelFuzzy;
      for (const token of keywordTokens) {
        const s = fuzzySubsequenceScore(token, q);
        if (s > bestFuzzy) bestFuzzy = s;
      }
      baseScore = bestFuzzy;
    }
  }

  if (baseScore <= 0) return 0;

  // 本地使用频次微调：上限 +50，仅在同档位或相近匹配时起到“常用置顶”作用，不破坏精确/拼音前缀优先级
  const usageEntry = usage?.[item.id];
  const usageBoost = usageEntry ? Math.min(50, usageEntry.count * 6) : 0;

  return baseScore + usageBoost;
}

export function filterSlashCommands(
  items: readonly SlashCommandItem[],
  query: string,
  options?: FilterSlashCommandsOptions
): SlashCommandItem[] {
  const group = options?.group ?? 'all';
  const usage = options?.usage;
  const recentLimit = options?.recentLimit ?? DEFAULT_RECENT_LIMIT;

  let pool: SlashCommandItem[];
  if (group === 'recent') {
    pool = usage ? getRecentSlashCommands(items, usage, recentLimit) : [];
  } else if (group === 'all') {
    pool = [...items];
  } else {
    pool = items.filter((item) => item.group === group);
  }

  const q = query.trim().toLowerCase();
  if (!q) {
    return pool;
  }

  const scored: Array<{ item: SlashCommandItem; score: number; order: number }> = [];
  for (let i = 0; i < pool.length; i++) {
    const item = pool[i];
    const score = scoreSlashCommand(item, q, usage);
    if (score > 0) {
      scored.push({ item, score, order: i });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.order - b.order;
  });

  return scored.map((entry) => entry.item);
}
