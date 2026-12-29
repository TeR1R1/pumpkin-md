export const DEFAULT_DAILY_NOTE_FOLDER = 'Daily';
export const DEFAULT_DAILY_NOTE_DATE_FORMAT = 'YYYY-MM-DD';
export const MAX_DAILY_NOTE_CUSTOM_TEMPLATE_LENGTH = 4000;

export const DAILY_NOTE_DATE_FORMAT_PRESETS = [
  'YYYY-MM-DD',
  'YYYY/MM/YYYY-MM-DD',
  'YYYYMMDD',
] as const;

// 禁止在跨平台文件名或路径段中出现的非法字符与控制字符
const ILLEGAL_SEGMENT_CHAR_RE = /[<>:"|?*\x00-\x1f]/;
const DATE_TOKEN_RE = /(YYYY|MM|DD)/;

export interface DailyNotePathValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

/**
 * 校验相对路径分段是否安全：禁止前导斜杠、反斜杠、空段、`..`/`.` 越权段及非法文件名字符。
 */
function validateRelativeSegments(
  raw: string,
  options: { allowEmpty: boolean; label: string }
): DailyNotePathValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (options.allowEmpty) {
      return { valid: true, normalized: '' };
    }
    return {
      valid: false,
      normalized: '',
      error: `${options.label}不能为空`,
    };
  }

  if (trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    return {
      valid: false,
      normalized: '',
      error: `${options.label}不能以斜杠开头`,
    };
  }

  if (trimmed.includes('\\')) {
    return {
      valid: false,
      normalized: '',
      error: `${options.label}请使用正斜杠 / 分隔子目录`,
    };
  }

  if (trimmed.endsWith('/')) {
    const withoutTrailing = trimmed.replace(/\/+$/, '');
    if (!withoutTrailing) {
      return {
        valid: false,
        normalized: '',
        error: `${options.label}格式无效`,
      };
    }
  }

  const normalizedInput = trimmed.replace(/\/+$/, '');
  const segments = normalizedInput.split('/');

  for (const seg of segments) {
    if (!seg) {
      return {
        valid: false,
        normalized: '',
        error: `${options.label}不能包含连续斜杠`,
      };
    }
    if (seg === '.' || seg === '..') {
      return {
        valid: false,
        normalized: '',
        error: `${options.label}禁止包含 . 或 .. 路径段`,
      };
    }
    if (ILLEGAL_SEGMENT_CHAR_RE.test(seg)) {
      return {
        valid: false,
        normalized: '',
        error: `${options.label}包含非法字符`,
      };
    }
    if (seg.endsWith('.') || seg.endsWith(' ')) {
      return {
        valid: false,
        normalized: '',
        error: `${options.label}段尾不能以点号或空格结尾`,
      };
    }
  }

  return {
    valid: true,
    normalized: segments.join('/'),
  };
}

/**
 * 校验今日笔记存放子目录配置（允许为空字符串表示工作区根目录）。
 */
export function validateDailyNoteFolder(raw: string): DailyNotePathValidationResult {
  return validateRelativeSegments(raw, { allowEmpty: true, label: '存放目录' });
}

/**
 * 规范化持久化的今日笔记存放目录偏好，非法时安全回退为默认值 `Daily`。
 */
export function normalizeDailyNoteFolderPref(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return DEFAULT_DAILY_NOTE_FOLDER;
  const check = validateDailyNoteFolder(raw);
  return check.valid ? check.normalized : DEFAULT_DAILY_NOTE_FOLDER;
}

/**
 * 校验今日笔记日期命名格式（支持包含子目录的格式如 `YYYY/MM/YYYY-MM-DD`）。
 */
export function validateDailyNoteDateFormat(raw: string): DailyNotePathValidationResult {
  const base = validateRelativeSegments(raw, { allowEmpty: false, label: '日期格式' });
  if (!base.valid) return base;
  if (!DATE_TOKEN_RE.test(base.normalized)) {
    return {
      valid: false,
      normalized: '',
      error: '日期格式需包含 YYYY、MM 或 DD 占位符',
    };
  }
  return base;
}

/**
 * 规范化持久化的日期命名格式偏好，非法时安全回退为默认值 `YYYY-MM-DD`。
 */
export function normalizeDailyNoteDateFormatPref(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return DEFAULT_DAILY_NOTE_DATE_FORMAT;
  const check = validateDailyNoteDateFormat(raw);
  return check.valid ? check.normalized : DEFAULT_DAILY_NOTE_DATE_FORMAT;
}

/**
 * 按本地时区将日期模板中的 YYYY / MM / DD 替换为当日数字。
 */
export function formatLocalDatePattern(pattern: string, date: Date = new Date()): string {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return pattern
    .replace(/YYYY/g, year)
    .replace(/MM/g, month)
    .replace(/DD/g, day);
}

export interface ResolveDailyNoteTargetParams {
  rootPath: string;
  folder: string;
  dateFormat: string;
  date?: Date;
}

export type ResolveDailyNoteTargetResult =
  | {
      ok: true;
      filePath: string;
      relativePath: string;
      parentDirs: string[];
      dateTitle: string;
      fileName: string;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * 根据工作区根路径、今日笔记目录与日期格式生成规范化目标路径与待创建的父目录层级。
 */
export function resolveDailyNoteTarget({
  rootPath,
  folder,
  dateFormat,
  date = new Date(),
}: ResolveDailyNoteTargetParams): ResolveDailyNoteTargetResult {
  const cleanRoot = rootPath.replace(/\/+$/, '');
  if (!cleanRoot) {
    return { ok: false, error: '工作区根路径无效' };
  }

  const folderCheck = validateDailyNoteFolder(folder);
  if (!folderCheck.valid) {
    return { ok: false, error: folderCheck.error || '存放目录无效' };
  }

  const formatCheck = validateDailyNoteDateFormat(dateFormat);
  if (!formatCheck.valid) {
    return { ok: false, error: formatCheck.error || '日期格式无效' };
  }

  const formattedPattern = formatLocalDatePattern(formatCheck.normalized, date);
  const formattedSegments = formattedPattern.split('/');
  const folderSegments = folderCheck.normalized ? folderCheck.normalized.split('/') : [];

  const allSegments = [...folderSegments, ...formattedSegments];
  const rawLeaf = allSegments[allSegments.length - 1];
  const fileName = /\.(md|markdown|txt)$/i.test(rawLeaf) ? rawLeaf : `${rawLeaf}.md`;
  allSegments[allSegments.length - 1] = fileName;

  const dirSegments = allSegments.slice(0, -1);
  const parentDirs: string[] = [];
  let acc = cleanRoot;
  for (const seg of dirSegments) {
    acc = `${acc}/${seg}`;
    parentDirs.push(acc);
  }

  const relativePath = allSegments.join('/');
  const filePath = `${cleanRoot}/${relativePath}`;
  const dateTitle = formatLocalDatePattern('YYYY-MM-DD', date);

  return {
    ok: true,
    filePath,
    relativePath,
    parentDirs,
    dateTitle,
    fileName,
  };
}

export interface DailyNoteInitialContent {
  content: string;
  cursorLine: number;
  cursorOffset: number;
}

/**
 * 规范化持久化的今日笔记自定义模板内容：
 * - 非字符串或缺失时回退为空字符串（使用内置默认模板）；
 * - 统一换行符为 LF 并钳位至 4000 字符上限，防止 localStorage 配额溢出。
 */
export function normalizeDailyNoteCustomTemplatePref(
  raw: string | null | undefined
): string {
  if (typeof raw !== 'string') return '';
  const normalized = raw.replace(/\r\n?/g, '\n');
  if (normalized.length > MAX_DAILY_NOTE_CUSTOM_TEMPLATE_LENGTH) {
    return normalized.slice(0, MAX_DAILY_NOTE_CUSTOM_TEMPLATE_LENGTH);
  }
  return normalized;
}

/**
 * 检测当前 URL 是否通过显式深链参数指定了目标文档（例如 `?doc=...`、`?file=...`、`?path=...`、`?note=...` 或对应 hash）。
 */
export function hasExplicitDocDeepLink(
  locationLike?: { search?: string; hash?: string } | null
): boolean {
  const loc =
    locationLike !== undefined
      ? locationLike
      : typeof window !== 'undefined'
      ? window.location
      : null;
  if (!loc) return false;
  const search = typeof loc.search === 'string' ? loc.search : '';
  if (search) {
    try {
      const params = new URLSearchParams(search);
      for (const key of ['doc', 'file', 'path', 'note']) {
        const val = params.get(key);
        if (val && val.trim().length > 0) {
          return true;
        }
      }
    } catch {
      // ignore malformed search string
    }
  }
  const hash = typeof loc.hash === 'string' ? loc.hash : '';
  if (hash && /^#(?:(?:doc|file|path|note)=.+|\/.+)/i.test(hash.trim())) {
    return true;
  }
  return false;
}

function computeLineNumberAtOffset(content: string, offset: number): number {
  const clamped = Math.max(0, Math.min(content.length, offset));
  let line = 1;
  for (let i = 0; i < clamped; i++) {
    if (content.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

/**
 * 生成新建今日笔记的初始 Markdown 内容及正文初始光标位置。
 * 当 `useTemplate` 为 true 且 `customTemplate` 非空时，渲染自定义模板并替换 `{{date}}` 占位符；
 * 留空时平滑回退至内置默认模板。
 */
export function buildDailyNoteInitialContent(
  dateTitle: string,
  useTemplate: boolean,
  customTemplate?: string
): DailyNoteInitialContent {
  if (!useTemplate) {
    const content = `# ${dateTitle}\n\n`;
    return {
      content,
      cursorLine: 3,
      cursorOffset: content.length,
    };
  }

  const sanitizedCustom = normalizeDailyNoteCustomTemplatePref(customTemplate);
  if (sanitizedCustom.trim().length > 0) {
    const content = sanitizedCustom.replace(/\{\{date\}\}/g, dateTitle);
    const taskMarker = '- [ ] ';
    const taskIdx = content.indexOf(taskMarker);
    const cursorOffset = taskIdx >= 0 ? taskIdx + taskMarker.length : content.length;
    return {
      content,
      cursorLine: computeLineNumberAtOffset(content, cursorOffset),
      cursorOffset,
    };
  }

  const content = `# ${dateTitle}\n\n## 今日待办\n\n- [ ] \n\n## 随手记录\n\n`;
  const taskMarker = '- [ ] ';
  const cursorOffset = content.indexOf(taskMarker) + taskMarker.length;
  return {
    content,
    cursorLine: 5,
    cursorOffset,
  };
}
