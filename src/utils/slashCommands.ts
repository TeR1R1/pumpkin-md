export type SlashCommandGroup = 'structure' | 'rich' | 'efficiency';

export const SLASH_GROUP_ORDER: readonly SlashCommandGroup[] = [
  'structure',
  'rich',
  'efficiency',
] as const;

export const SLASH_GROUP_LABELS: Record<SlashCommandGroup, string> = {
  structure: '结构',
  rich: '富块',
  efficiency: '效率',
};

export interface SlashCommandItem {
  id: string;
  group: SlashCommandGroup;
  label: string;
  hint: string | (() => string);
  keywords: string;
  insert: string | (() => string);
  cursorOffset?: number | ((inserted: string) => number);
}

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

export function createSlashCommandItems(
  getNow: () => Date = () => new Date()
): SlashCommandItem[] {
  return [
    // 结构 (Structure)
    {
      id: 'h1',
      group: 'structure',
      label: '一级标题',
      hint: '# ',
      keywords: 'h1 heading1 title 标题1 一级标题',
      insert: '# ',
      cursorOffset: 2,
    },
    {
      id: 'h2',
      group: 'structure',
      label: '二级标题',
      hint: '## ',
      keywords: 'h2 heading2 标题2 二级标题',
      insert: '## ',
      cursorOffset: 3,
    },
    {
      id: 'h3',
      group: 'structure',
      label: '三级标题',
      hint: '### ',
      keywords: 'h3 heading3 标题3 三级标题',
      insert: '### ',
      cursorOffset: 4,
    },
    {
      id: 'quote',
      group: 'structure',
      label: '引用段落',
      hint: '> ',
      keywords: 'quote blockquote 引用',
      insert: '> ',
      cursorOffset: 2,
    },
    {
      id: 'hr',
      group: 'structure',
      label: '分割线',
      hint: '---',
      keywords: 'hr divider line 分割线',
      insert: '---\n',
      cursorOffset: 4,
    },
    {
      id: 'frontmatter',
      group: 'structure',
      label: '前置属性',
      hint: '--- YAML ---',
      keywords: 'frontmatter yaml meta properties header 属性 前置属性 元数据',
      insert: () =>
        `---\ntitle: \ndate: ${formatCurrentDateShort(getNow())}\ntags:\n  - \n---\n`,
      cursorOffset: 11,
    },

    // 富块 (Rich Blocks)
    {
      id: 'callout-note',
      group: 'rich',
      label: '提示块 · 说明',
      hint: '[!NOTE]',
      keywords: 'callout note info 提示块 说明 注释',
      insert: '> [!NOTE]\n> ',
      cursorOffset: 12,
    },
    {
      id: 'callout-tip',
      group: 'rich',
      label: '提示块 · 技巧',
      hint: '[!TIP]',
      keywords: 'callout tip idea 提示块 技巧 建议',
      insert: '> [!TIP]\n> ',
      cursorOffset: 11,
    },
    {
      id: 'callout-warning',
      group: 'rich',
      label: '提示块 · 警告',
      hint: '[!WARNING]',
      keywords: 'callout warning alert 提示块 警告 注意',
      insert: '> [!WARNING]\n> ',
      cursorOffset: 15,
    },
    {
      id: 'math',
      group: 'rich',
      label: '数学公式块',
      hint: '$$',
      keywords: 'math latex katex formula 公式 数学',
      insert: '$$\n\n$$',
      cursorOffset: 3,
    },
    {
      id: 'code',
      group: 'rich',
      label: '代码块',
      hint: '```',
      keywords: 'code block 代码块',
      insert: '```\n\n```',
      cursorOffset: 4,
    },
    {
      id: 'table',
      group: 'rich',
      label: '双列对照表',
      hint: '| 表头 |',
      keywords: 'table 表格 对照表',
      insert: '| 项目 | 说明 |\n| --- | --- |\n| 内容 | 详情 |',
      cursorOffset: 2,
    },

    // 效率 (Efficiency)
    {
      id: 'wikilink',
      group: 'efficiency',
      label: '双向链接',
      hint: '[[文档]]',
      keywords: 'wikilink link backlink 双链 双向链接 链接',
      insert: '[[]]',
      cursorOffset: 2,
    },
    {
      id: 'wikilink-embed',
      group: 'efficiency',
      label: '嵌入文档片段',
      hint: '![[文档]]',
      keywords: 'embed transclude wikilink 嵌入 引用 片段 嵌入文档',
      insert: '![[]]',
      cursorOffset: 3,
    },
    {
      id: 'footnote',
      group: 'efficiency',
      label: '脚注引用',
      hint: '[^1]',
      keywords: 'footnote note ref citation 脚注 注释 引用',
      insert: '[^1]\n\n[^1]: ',
      cursorOffset: 12,
    },
    {
      id: 'todo',
      group: 'efficiency',
      label: '待办可选项',
      hint: '- [ ] ',
      keywords: 'todo task check daiban 待办 勾选',
      insert: '- [ ] ',
      cursorOffset: 6,
    },
    {
      id: 'time',
      group: 'efficiency',
      label: '当前日期时间',
      hint: () => formatCurrentTimeShort(getNow()),
      keywords: 'time now clock 时间 当前时间 时间戳',
      insert: () => `${formatCurrentDateTime(getNow())} `,
    },
    {
      id: 'date',
      group: 'efficiency',
      label: '日期模板',
      hint: () => formatCurrentDateShort(getNow()),
      keywords: 'date daily template 日期 日报 日期模板',
      insert: () => formatCurrentDateTemplate(getNow()),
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

export function filterSlashCommands(
  items: readonly SlashCommandItem[],
  query: string
): SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  return items.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q) ||
      item.keywords.toLowerCase().includes(q) ||
      SLASH_GROUP_LABELS[item.group].includes(q)
  );
}
