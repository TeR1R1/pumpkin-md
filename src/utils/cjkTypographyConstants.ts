export type TypographyRuleId =
  | 'panguSpacing'
  | 'headingSpace'
  | 'collapseBlankLines'
  | 'trimTrailingWhitespace';

export interface TypographyRuleItem {
  id: TypographyRuleId;
  label: string;
  desc: string;
}

export const TYPOGRAPHY_RULE_ITEMS: readonly TypographyRuleItem[] = [
  {
    id: 'panguSpacing',
    label: '盘古之白',
    desc: '中英文与数字间补齐半角空格',
  },
  {
    id: 'headingSpace',
    label: '标题空格',
    desc: '补齐 ATX 标题 # 后缺失空格',
  },
  {
    id: 'collapseBlankLines',
    label: '空行收敛',
    desc: '折叠 3 个及以上连续换行为单空行',
  },
  {
    id: 'trimTrailingWhitespace',
    label: '清理行尾空白',
    desc: '清除多余行尾空格与制表符（保留两空格硬换行）',
  },
];

export const DEFAULT_TYPOGRAPHY_FORMAT_RULES: Record<string, boolean> = Object.fromEntries(
  TYPOGRAPHY_RULE_ITEMS.map((item) => [item.id, true])
);

export interface TypographyFormatOptions {
  /** 子规则开关映射，缺省或未声明的规则默认开启 */
  rules?: Partial<Record<TypographyRuleId, boolean>> | Record<string, boolean>;
  /** 清理行尾空白时是否保留末尾恰好 2 个半角空格的 Markdown 硬换行（默认 true） */
  preserveHardLineBreak?: boolean;
  /** 是否将偏移 0 处的 `---` 块识别为 YAML Frontmatter（默认 true） */
  isFullDocument?: boolean;
}

export interface TypographyChangeCounts {
  panguSpacing: number;
  headingSpace: number;
  collapseBlankLines: number;
  trimTrailingWhitespace: number;
}

export interface TypographyFormatResult {
  content: string;
  changed: boolean;
  changeCount: number;
  counts: TypographyChangeCounts;
}

export interface TypographySelectionFormatResult extends TypographyFormatResult {
  selectionStart: number;
  selectionEnd: number;
}
