import type { SemanticPalette } from '../types/editor';

export type NormalizedCodeLang =
  | 'ts'
  | 'python'
  | 'rust'
  | 'go'
  | 'sql'
  | 'bash'
  | 'json'
  | 'css'
  | 'html'
  | 'mermaid'
  | 'plain';

export type CodeTokenType =
  | 'keyword'
  | 'comment'
  | 'string'
  | 'number'
  | 'type'
  | 'decorator'
  | 'operator'
  | 'property'
  | 'punctuation'
  | 'plain';

export interface CodeToken {
  type: CodeTokenType;
  text: string;
}

const LANG_ALIAS_MAP: Record<string, NormalizedCodeLang> = {
  ts: 'ts',
  tsx: 'ts',
  typescript: 'ts',
  js: 'ts',
  jsx: 'ts',
  javascript: 'ts',
  mjs: 'ts',
  cjs: 'ts',
  py: 'python',
  python: 'python',
  python3: 'python',
  rs: 'rust',
  rust: 'rust',
  go: 'go',
  golang: 'go',
  sql: 'sql',
  mysql: 'sql',
  postgres: 'sql',
  postgresql: 'sql',
  sqlite: 'sql',
  plsql: 'sql',
  bash: 'bash',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  shellscript: 'bash',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  css: 'css',
  scss: 'css',
  less: 'css',
  sass: 'css',
  html: 'html',
  htm: 'html',
  xml: 'html',
  svg: 'html',
  xhtml: 'html',
  mermaid: 'mermaid',
  mmd: 'mermaid',
};

export function normalizeCodeLanguage(rawLang?: string | null): NormalizedCodeLang {
  if (!rawLang) return 'plain';
  const cleaned = rawLang
    .trim()
    .toLowerCase()
    .replace(/^[.{]/, '')
    .split(/[\s,{;(]/)[0];
  if (!cleaned) return 'plain';
  return LANG_ALIAS_MAP[cleaned] ?? 'plain';
}

export function getCodeTokenColor(type: CodeTokenType, palette: SemanticPalette): string {
  switch (type) {
    case 'keyword':
      return palette.bracket;
    case 'comment':
      return palette.comment;
    case 'string':
      return palette.dialogue;
    case 'number':
      return palette.number;
    case 'type':
      return palette.heading;
    case 'decorator':
      return palette.emphasis;
    case 'property':
      return palette.label;
    case 'operator':
      return palette.listMarker;
    case 'punctuation':
      return palette.aside;
    case 'plain':
    default:
      return palette.text;
  }
}

const TS_KEYWORDS = new Set([
  'abstract', 'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const',
  'continue', 'debugger', 'declare', 'default', 'delete', 'do', 'else', 'enum',
  'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'get', 'if',
  'implements', 'import', 'in', 'infer', 'instanceof', 'interface', 'is', 'keyof',
  'let', 'module', 'namespace', 'new', 'null', 'of', 'override', 'package',
  'private', 'protected', 'public', 'readonly', 'return', 'satisfies', 'set',
  'static', 'super', 'switch', 'this', 'throw', 'true', 'try', 'type', 'typeof',
  'undefined', 'var', 'void', 'while', 'with', 'yield',
]);

const TS_TYPES = new Set([
  'any', 'bigint', 'boolean', 'never', 'number', 'object', 'string', 'symbol',
  'unknown', 'Array', 'Promise', 'Record', 'Partial', 'Required', 'Readonly',
  'Pick', 'Omit', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'RegExp', 'Error',
  'Uint8Array', 'Blob', 'File', 'Response', 'Request', 'React', 'JSX',
]);

const PYTHON_KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
  'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for',
  'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'match', 'case',
  'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with',
  'yield',
]);

const PYTHON_TYPES = new Set([
  'int', 'float', 'str', 'bool', 'bytes', 'list', 'dict', 'set', 'tuple',
  'object', 'type', 'Any', 'Optional', 'Union', 'List', 'Dict', 'Tuple', 'Set',
  'Callable', 'Iterable', 'Sequence', 'Mapping', 'Self', 'Protocol',
]);

const RUST_KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else',
  'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop',
  'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self', 'static',
  'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while',
]);

const RUST_TYPES = new Set([
  'bool', 'char', 'str', 'i8', 'i16', 'i32', 'i64', 'i128', 'isize',
  'u8', 'u16', 'u32', 'u64', 'u128', 'usize', 'f32', 'f64',
  'String', 'Vec', 'Option', 'Result', 'Box', 'Rc', 'Arc', 'HashMap', 'HashSet',
  'BTreeMap', 'BTreeSet', 'Pin', 'Future', 'Some', 'None', 'Ok', 'Err',
]);

const GO_KEYWORDS = new Set([
  'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else',
  'fallthrough', 'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map',
  'package', 'range', 'return', 'select', 'struct', 'switch', 'type', 'var',
  'true', 'false', 'nil', 'iota',
]);

const GO_TYPES = new Set([
  'any', 'bool', 'byte', 'comparable', 'complex64', 'complex128', 'error',
  'float32', 'float64', 'int', 'int8', 'int16', 'int32', 'int64', 'rune',
  'string', 'uint', 'uint8', 'uint16', 'uint32', 'uint64', 'uintptr',
]);

const SQL_KEYWORDS = new Set([
  'ADD', 'ALL', 'ALTER', 'AND', 'AS', 'ASC', 'BETWEEN', 'BY', 'CASE', 'CAST',
  'CHECK', 'COALESCE', 'COLUMN', 'COMMIT', 'CONSTRAINT', 'CREATE', 'CROSS',
  'CURRENT_TIMESTAMP', 'DATABASE', 'DEFAULT', 'DELETE', 'DESC', 'DISTINCT',
  'DROP', 'ELSE', 'END', 'EXCEPT', 'EXISTS', 'EXPLAIN', 'FALSE', 'FETCH', 'FIRST',
  'FOREIGN', 'FROM', 'FULL', 'GROUP', 'HAVING', 'IF', 'ILIKE', 'IN', 'INDEX',
  'INNER', 'INSERT', 'INTERSECT', 'INTO', 'IS', 'JOIN', 'KEY', 'LEFT', 'LIKE',
  'LIMIT', 'NOT', 'NULL', 'OFFSET', 'ON', 'OR', 'ORDER', 'OUTER', 'OVER',
  'PARTITION', 'PRIMARY', 'REFERENCES', 'RETURNING', 'RIGHT', 'ROLLBACK',
  'SELECT', 'SET', 'TABLE', 'THEN', 'TOP', 'TRANSACTION', 'TRUE', 'TRUNCATE',
  'UNION', 'UNIQUE', 'UPDATE', 'USING', 'VALUES', 'VIEW', 'WHEN', 'WHERE', 'WITH',
]);

const SQL_TYPES = new Set([
  'BIGINT', 'BINARY', 'BIT', 'BLOB', 'BOOL', 'BOOLEAN', 'CHAR', 'CLOB', 'DATE',
  'DATETIME', 'DECIMAL', 'DOUBLE', 'FLOAT', 'INT', 'INTEGER', 'JSON', 'JSONB',
  'NUMERIC', 'REAL', 'SERIAL', 'SMALLINT', 'TEXT', 'TIME', 'TIMESTAMP', 'UUID',
  'VARBINARY', 'VARCHAR', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'NOW',
]);

const BASH_KEYWORDS = new Set([
  'case', 'do', 'done', 'elif', 'else', 'esac', 'fi', 'for', 'function', 'if',
  'in', 'select', 'then', 'time', 'until', 'while', 'export', 'local', 'readonly',
  'unset', 'return', 'exit', 'break', 'continue', 'source', 'eval', 'exec',
  'shift', 'trap', 'true', 'false', 'set', 'declare', 'typeset',
]);

const BASH_BUILTINS = new Set([
  'echo', 'printf', 'cd', 'pwd', 'ls', 'cat', 'grep', 'sed', 'awk', 'find',
  'xargs', 'mkdir', 'rm', 'cp', 'mv', 'chmod', 'chown', 'curl', 'wget', 'tar',
  'zip', 'unzip', 'git', 'npm', 'npx', 'node', 'python', 'python3', 'cargo',
  'go', 'docker', 'kubectl', 'sudo', 'test', 'read',
]);

const CSS_KEYWORDS = new Set([
  'important', 'inherit', 'initial', 'unset', 'revert', 'none', 'auto', 'block',
  'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid',
  'relative', 'absolute', 'fixed', 'sticky', 'static', 'hidden', 'visible',
  'scroll', 'solid', 'dashed', 'dotted', 'transparent', 'currentColor', 'and',
  'not', 'only', 'from', 'to',
]);

function isWordStart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
}

function isWordPart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    (c >= 48 && c <= 57) ||
    c === 95 ||
    c === 36
  );
}

function isDigit(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function isHexDigit(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
}

function scanQuoted(line: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '\\' && i + 1 < line.length) {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i++;
  }
  return line.length;
}

function scanNumber(line: string, start: number): number {
  let i = start;
  if (line[i] === '0' && i + 1 < line.length && /[xXbBoO]/.test(line[i + 1])) {
    i += 2;
    while (i < line.length && (isHexDigit(line[i]) || line[i] === '_')) {
      i++;
    }
    if (i < line.length && /[nLuUfF]/.test(line[i])) i++;
    return i;
  }
  while (i < line.length && (isDigit(line[i]) || line[i] === '_')) {
    i++;
  }
  if (i < line.length && line[i] === '.' && i + 1 < line.length && isDigit(line[i + 1])) {
    i++;
    while (i < line.length && (isDigit(line[i]) || line[i] === '_')) {
      i++;
    }
  }
  if (i < line.length && (line[i] === 'e' || line[i] === 'E')) {
    let expIdx = i + 1;
    if (expIdx < line.length && (line[expIdx] === '+' || line[expIdx] === '-')) {
      expIdx++;
    }
    if (expIdx < line.length && isDigit(line[expIdx])) {
      i = expIdx;
      while (i < line.length && (isDigit(line[i]) || line[i] === '_')) {
        i++;
      }
    }
  }
  // Optional suffix (Rust i32/u64/f64, JS BigInt n, CSS unit handled separately)
  if (i < line.length && line[i] === 'n') {
    i++;
  }
  return i;
}

function pushToken(tokens: CodeToken[], type: CodeTokenType, text: string): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === type) {
    last.text += text;
  } else {
    tokens.push({ type, text });
  }
}

function tokenizeGenericCode(
  line: string,
  lang: 'ts' | 'python' | 'rust' | 'go' | 'sql'
): CodeToken[] {
  const tokens: CodeToken[] = [];
  const len = line.length;
  let i = 0;

  const isSlashCommentLang = lang === 'ts' || lang === 'rust' || lang === 'go';
  const isHashCommentLang = lang === 'python';
  const isDashCommentLang = lang === 'sql';

  while (i < len) {
    const ch = line[i];
    const next = i + 1 < len ? line[i + 1] : '';

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      const start = i;
      while (i < len && (line[i] === ' ' || line[i] === '\t' || line[i] === '\r')) i++;
      pushToken(tokens, 'plain', line.slice(start, i));
      continue;
    }

    // Line comments
    if (isSlashCommentLang && ch === '/' && next === '/') {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }
    if (isSlashCommentLang && ch === '/' && next === '*') {
      const closeIdx = line.indexOf('*/', i + 2);
      const end = closeIdx === -1 ? len : closeIdx + 2;
      pushToken(tokens, 'comment', line.slice(i, end));
      i = end;
      continue;
    }
    if (isHashCommentLang && ch === '#') {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }
    if (isDashCommentLang && ch === '-' && next === '-') {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }
    if (isDashCommentLang && ch === '/' && next === '*') {
      const closeIdx = line.indexOf('*/', i + 2);
      const end = closeIdx === -1 ? len : closeIdx + 2;
      pushToken(tokens, 'comment', line.slice(i, end));
      i = end;
      continue;
    }

    // Decorators & Attributes
    if ((lang === 'ts' || lang === 'python') && ch === '@' && i + 1 < len && isWordStart(line[i + 1])) {
      const start = i;
      i++;
      while (i < len && (isWordPart(line[i]) || line[i] === '.')) i++;
      pushToken(tokens, 'decorator', line.slice(start, i));
      continue;
    }
    if (lang === 'rust' && ch === '#' && (next === '[' || (next === '!' && line[i + 2] === '['))) {
      const closeIdx = line.indexOf(']', i + 2);
      const end = closeIdx === -1 ? len : closeIdx + 1;
      pushToken(tokens, 'decorator', line.slice(i, end));
      i = end;
      continue;
    }

    // Python triple-quoted strings (single-line portion)
    if (
      lang === 'python' &&
      (ch === '"' || ch === "'") &&
      line[i + 1] === ch &&
      line[i + 2] === ch
    ) {
      const quote3 = ch + ch + ch;
      const closeIdx = line.indexOf(quote3, i + 3);
      const end = closeIdx === -1 ? len : closeIdx + 3;
      pushToken(tokens, 'string', line.slice(i, end));
      i = end;
      continue;
    }

    // Rust lifetime vs char literal
    if (lang === 'rust' && ch === "'") {
      // Check char literal: 'a' or '\n' or '\u{...}'
      const charMatch = line.slice(i).match(/^'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\])'/);
      if (charMatch) {
        pushToken(tokens, 'string', charMatch[0]);
        i += charMatch[0].length;
        continue;
      }
      if (i + 1 < len && isWordStart(line[i + 1])) {
        const start = i;
        i++;
        while (i < len && isWordPart(line[i])) i++;
        pushToken(tokens, 'decorator', line.slice(start, i));
        continue;
      }
    }

    // Strings
    if (ch === '"' || ch === "'" || (ch === '`' && (lang === 'ts' || lang === 'go' || lang === 'sql'))) {
      const end = scanQuoted(line, i, ch);
      pushToken(tokens, 'string', line.slice(i, end));
      i = end;
      continue;
    }

    // Python prefixed strings (f"...", r'...', b"...")
    if (
      lang === 'python' &&
      /[fFrRbBuU]/.test(ch) &&
      (next === '"' || next === "'")
    ) {
      const end = scanQuoted(line, i + 1, next);
      pushToken(tokens, 'string', line.slice(i, end));
      i = end;
      continue;
    }

    // Numbers
    if (isDigit(ch)) {
      const end = scanNumber(line, i);
      pushToken(tokens, 'number', line.slice(i, end));
      i = end;
      continue;
    }

    // Identifiers, keywords, types, Rust macros
    if (isWordStart(ch)) {
      const start = i;
      i++;
      while (i < len && isWordPart(line[i])) i++;
      // Rust macro invocation like println!
      if (lang === 'rust' && i < len && line[i] === '!') {
        i++;
        pushToken(tokens, 'decorator', line.slice(start, i));
        continue;
      }
      const word = line.slice(start, i);
      if (lang === 'ts') {
        if (TS_KEYWORDS.has(word)) {
          pushToken(tokens, 'keyword', word);
        } else if (TS_TYPES.has(word) || /^[A-Z][A-Za-z0-9_]*$/.test(word)) {
          pushToken(tokens, 'type', word);
        } else {
          pushToken(tokens, 'plain', word);
        }
      } else if (lang === 'python') {
        if (PYTHON_KEYWORDS.has(word)) {
          pushToken(tokens, 'keyword', word);
        } else if (PYTHON_TYPES.has(word) || /^[A-Z][A-Za-z0-9_]*$/.test(word)) {
          pushToken(tokens, 'type', word);
        } else {
          pushToken(tokens, 'plain', word);
        }
      } else if (lang === 'rust') {
        if (RUST_KEYWORDS.has(word)) {
          pushToken(tokens, 'keyword', word);
        } else if (RUST_TYPES.has(word) || /^[A-Z][A-Za-z0-9_]*$/.test(word)) {
          pushToken(tokens, 'type', word);
        } else {
          pushToken(tokens, 'plain', word);
        }
      } else if (lang === 'go') {
        if (GO_KEYWORDS.has(word)) {
          pushToken(tokens, 'keyword', word);
        } else if (GO_TYPES.has(word)) {
          pushToken(tokens, 'type', word);
        } else {
          pushToken(tokens, 'plain', word);
        }
      } else if (lang === 'sql') {
        const upper = word.toUpperCase();
        if (SQL_KEYWORDS.has(upper)) {
          pushToken(tokens, 'keyword', word);
        } else if (SQL_TYPES.has(upper)) {
          pushToken(tokens, 'type', word);
        } else {
          pushToken(tokens, 'plain', word);
        }
      }
      continue;
    }

    // Multi-char & single-char operators
    const two = ch + next;
    const three = i + 2 < len ? two + line[i + 2] : '';
    if (
      three === '===' ||
      three === '!==' ||
      three === '>>>' ||
      three === '...' ||
      three === '..='
    ) {
      pushToken(tokens, 'operator', three);
      i += 3;
      continue;
    }
    if (
      two === '=>' ||
      two === '->' ||
      two === '::' ||
      two === ':=' ||
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>=' ||
      two === '&&' ||
      two === '||' ||
      two === '??' ||
      two === '?.' ||
      two === '<-' ||
      two === '<<' ||
      two === '>>' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/=' ||
      two === '..'
    ) {
      pushToken(tokens, 'operator', two);
      i += 2;
      continue;
    }
    if ('+-*/%=<>!&|^~?:'.includes(ch)) {
      pushToken(tokens, 'operator', ch);
      i++;
      continue;
    }
    if ('()[]{},.;'.includes(ch)) {
      pushToken(tokens, 'punctuation', ch);
      i++;
      continue;
    }

    pushToken(tokens, 'plain', ch);
    i++;
  }

  return tokens;
}

function tokenizeBashLine(line: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const len = line.length;
  let i = 0;

  while (i < len) {
    const ch = line[i];
    const next = i + 1 < len ? line[i + 1] : '';

    if (ch === ' ' || ch === '\t' || ch === '\r') {
      const start = i;
      while (i < len && (line[i] === ' ' || line[i] === '\t' || line[i] === '\r')) i++;
      pushToken(tokens, 'plain', line.slice(start, i));
      continue;
    }

    // Comment (# not preceded by word char or $)
    if (ch === '#' && (i === 0 || /\s|;|&&|\|\|/.test(line[i - 1]))) {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === '`') {
      const end = scanQuoted(line, i, ch);
      pushToken(tokens, 'string', line.slice(i, end));
      i = end;
      continue;
    }

    // Environment variables: $VAR, ${VAR}, $1, $?
    if (ch === '$') {
      const start = i;
      if (next === '{') {
        const closeIdx = line.indexOf('}', i + 2);
        i = closeIdx === -1 ? len : closeIdx + 1;
        pushToken(tokens, 'decorator', line.slice(start, i));
        continue;
      }
      if (next === '(') {
        pushToken(tokens, 'operator', '$(');
        i += 2;
        continue;
      }
      if (next && (isWordPart(next) || /[?#@*!$0-9-]/.test(next))) {
        i += 2;
        while (i < len && isWordPart(line[i])) i++;
        pushToken(tokens, 'decorator', line.slice(start, i));
        continue;
      }
    }

    // CLI flags (--flag or -f)
    if (ch === '-' && (i === 0 || /\s/.test(line[i - 1])) && next && /[A-Za-z0-9-]/.test(next)) {
      const start = i;
      i++;
      while (i < len && /[A-Za-z0-9_-]/.test(line[i])) i++;
      pushToken(tokens, 'decorator', line.slice(start, i));
      continue;
    }

    // Numbers
    if (isDigit(ch) && (i === 0 || /[\s=([,]/.test(line[i - 1]))) {
      const end = scanNumber(line, i);
      pushToken(tokens, 'number', line.slice(i, end));
      i = end;
      continue;
    }

    // Operators
    const two = ch + next;
    if (two === '&&' || two === '||' || two === '>>' || two === '<<' || two === '2>' || two === '|&') {
      pushToken(tokens, 'operator', two);
      i += 2;
      continue;
    }
    if ('|&;<>='.includes(ch)) {
      pushToken(tokens, 'operator', ch);
      i++;
      continue;
    }

    // Words
    if (isWordStart(ch)) {
      const start = i;
      i++;
      while (i < len && (isWordPart(line[i]) || line[i] === '-')) i++;
      const word = line.slice(start, i);
      if (i < len && line[i] === '=') {
        pushToken(tokens, 'property', word);
      } else if (BASH_KEYWORDS.has(word)) {
        pushToken(tokens, 'keyword', word);
      } else if (BASH_BUILTINS.has(word)) {
        pushToken(tokens, 'type', word);
      } else {
        pushToken(tokens, 'plain', word);
      }
      continue;
    }

    pushToken(tokens, 'plain', ch);
    i++;
  }

  return tokens;
}

function tokenizeJsonLine(line: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const len = line.length;
  let i = 0;

  while (i < len) {
    const ch = line[i];
    const next = i + 1 < len ? line[i + 1] : '';

    if (ch === ' ' || ch === '\t' || ch === '\r') {
      const start = i;
      while (i < len && (line[i] === ' ' || line[i] === '\t' || line[i] === '\r')) i++;
      pushToken(tokens, 'plain', line.slice(start, i));
      continue;
    }

    // JSONC comments
    if (ch === '/' && next === '/') {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }
    if (ch === '/' && next === '*') {
      const closeIdx = line.indexOf('*/', i + 2);
      const end = closeIdx === -1 ? len : closeIdx + 2;
      pushToken(tokens, 'comment', line.slice(i, end));
      i = end;
      continue;
    }

    // String (check if followed by optional whitespace + ':' -> property key)
    if (ch === '"') {
      const end = scanQuoted(line, i, '"');
      let probe = end;
      while (probe < len && (line[probe] === ' ' || line[probe] === '\t')) probe++;
      const isKey = probe < len && line[probe] === ':';
      pushToken(tokens, isKey ? 'property' : 'string', line.slice(i, end));
      i = end;
      continue;
    }

    // Numbers (including negative numbers)
    if (isDigit(ch) || (ch === '-' && next && isDigit(next))) {
      const start = i;
      if (ch === '-') i++;
      const end = scanNumber(line, i);
      pushToken(tokens, 'number', line.slice(start, end));
      i = end;
      continue;
    }

    // Booleans & null
    if (isWordStart(ch)) {
      const start = i;
      i++;
      while (i < len && isWordPart(line[i])) i++;
      const word = line.slice(start, i);
      if (word === 'true' || word === 'false' || word === 'null') {
        pushToken(tokens, 'keyword', word);
      } else {
        pushToken(tokens, 'plain', word);
      }
      continue;
    }

    if ('{}[]:,'.includes(ch)) {
      pushToken(tokens, 'punctuation', ch);
      i++;
      continue;
    }

    pushToken(tokens, 'plain', ch);
    i++;
  }

  return tokens;
}

function tokenizeCssLine(line: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const len = line.length;
  let i = 0;

  while (i < len) {
    const ch = line[i];
    const next = i + 1 < len ? line[i + 1] : '';

    if (ch === ' ' || ch === '\t' || ch === '\r') {
      const start = i;
      while (i < len && (line[i] === ' ' || line[i] === '\t' || line[i] === '\r')) i++;
      pushToken(tokens, 'plain', line.slice(start, i));
      continue;
    }

    // Comments
    if (ch === '/' && next === '*') {
      const closeIdx = line.indexOf('*/', i + 2);
      const end = closeIdx === -1 ? len : closeIdx + 2;
      pushToken(tokens, 'comment', line.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '/' && next === '/') {
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }

    // At-rules (@media, @keyframes, @import)
    if (ch === '@' && next && /[A-Za-z-]/.test(next)) {
      const start = i;
      i++;
      while (i < len && /[A-Za-z0-9_-]/.test(line[i])) i++;
      pushToken(tokens, 'decorator', line.slice(start, i));
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'") {
      const end = scanQuoted(line, i, ch);
      pushToken(tokens, 'string', line.slice(i, end));
      i = end;
      continue;
    }

    // Hex colors (#fff, #A8C7FA)
    if (ch === '#' && next && isHexDigit(next)) {
      const start = i;
      i++;
      while (i < len && isHexDigit(line[i])) i++;
      pushToken(tokens, 'number', line.slice(start, i));
      continue;
    }

    // Numbers with optional CSS unit (12px, 1.5rem, 50%)
    if (isDigit(ch) || (ch === '.' && next && isDigit(next))) {
      const start = i;
      if (ch === '.') i++;
      i = scanNumber(line, i);
      while (i < len && /[A-Za-z%]/.test(line[i])) i++;
      pushToken(tokens, 'number', line.slice(start, i));
      continue;
    }

    // CSS custom property (--var-name) or property: value
    if (/[A-Za-z_-]/.test(ch)) {
      const start = i;
      i++;
      while (i < len && /[A-Za-z0-9_-]/.test(line[i])) i++;
      const word = line.slice(start, i);
      let probe = i;
      while (probe < len && (line[probe] === ' ' || line[probe] === '\t')) probe++;
      if (word.startsWith('--')) {
        pushToken(tokens, 'decorator', word);
      } else if (probe < len && line[probe] === ':' && line[probe + 1] !== ':') {
        pushToken(tokens, 'property', word);
      } else if (CSS_KEYWORDS.has(word)) {
        pushToken(tokens, 'keyword', word);
      } else {
        pushToken(tokens, 'type', word);
      }
      continue;
    }

    if ('{}();:,.>+~'.includes(ch)) {
      pushToken(tokens, 'punctuation', ch);
      i++;
      continue;
    }

    pushToken(tokens, 'plain', ch);
    i++;
  }

  return tokens;
}

function tokenizeHtmlLine(line: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const len = line.length;
  let i = 0;

  while (i < len) {
    // HTML comment <!-- ... -->
    if (line.startsWith('<!--', i)) {
      const closeIdx = line.indexOf('-->', i + 4);
      const end = closeIdx === -1 ? len : closeIdx + 3;
      pushToken(tokens, 'comment', line.slice(i, end));
      i = end;
      continue;
    }

    // Doctype <!DOCTYPE ...>
    if (line.startsWith('<!', i)) {
      const closeIdx = line.indexOf('>', i + 2);
      const end = closeIdx === -1 ? len : closeIdx + 1;
      pushToken(tokens, 'decorator', line.slice(i, end));
      i = end;
      continue;
    }

    // Tag <tag attr="val"> or </tag>
    if (line[i] === '<' && i + 1 < len && (line[i + 1] === '/' || /[A-Za-z]/.test(line[i + 1]))) {
      const isClosing = line[i + 1] === '/';
      pushToken(tokens, 'punctuation', isClosing ? '</' : '<');
      i += isClosing ? 2 : 1;

      // Tag name
      const tagStart = i;
      while (i < len && /[A-Za-z0-9:._-]/.test(line[i])) i++;
      if (i > tagStart) {
        pushToken(tokens, 'keyword', line.slice(tagStart, i));
      }

      // Tag attributes until '>'
      while (i < len) {
        const c = line[i];
        if (c === '>') {
          pushToken(tokens, 'punctuation', '>');
          i++;
          break;
        }
        if (c === '/' && line[i + 1] === '>') {
          pushToken(tokens, 'punctuation', '/>');
          i += 2;
          break;
        }
        if (c === ' ' || c === '\t') {
          const wsStart = i;
          while (i < len && (line[i] === ' ' || line[i] === '\t')) i++;
          pushToken(tokens, 'plain', line.slice(wsStart, i));
          continue;
        }
        if (c === '"' || c === "'") {
          const end = scanQuoted(line, i, c);
          pushToken(tokens, 'string', line.slice(i, end));
          i = end;
          continue;
        }
        if (c === '=') {
          pushToken(tokens, 'operator', '=');
          i++;
          continue;
        }
        if (/[A-Za-z0-9:@._-]/.test(c)) {
          const attrStart = i;
          while (i < len && /[A-Za-z0-9:@._-]/.test(line[i])) i++;
          pushToken(tokens, 'property', line.slice(attrStart, i));
          continue;
        }
        pushToken(tokens, 'plain', c);
        i++;
      }
      continue;
    }

    // Plain text between tags
    const nextTag = line.indexOf('<', i + 1);
    const end = nextTag === -1 ? len : nextTag;
    pushToken(tokens, 'plain', line.slice(i, end));
    i = end;
  }

  return tokens;
}

const MERMAID_DIAGRAM_KEYWORDS = new Set([
  'graph',
  'flowchart',
  'sequenceDiagram',
  'classDiagram',
  'stateDiagram',
  'stateDiagram-v2',
  'erDiagram',
  'gantt',
  'pie',
  'journey',
  'gitGraph',
  'mindmap',
  'timeline',
  'quadrantChart',
  'requirementDiagram',
  'C4Context',
  'C4Container',
  'C4Component',
  'sankey-beta',
  'xychart-beta',
  'block-beta',
]);

const MERMAID_KEYWORDS = new Set([
  'subgraph',
  'end',
  'participant',
  'actor',
  'loop',
  'alt',
  'else',
  'opt',
  'par',
  'and',
  'critical',
  'option',
  'break',
  'rect',
  'note',
  'Note',
  'over',
  'activate',
  'deactivate',
  'autonumber',
  'class',
  'classDef',
  'style',
  'linkStyle',
  'click',
  'direction',
  'section',
  'title',
  'dateFormat',
  'axisFormat',
  'state',
  'as',
  'left',
  'right',
  'of',
  'commit',
  'branch',
  'checkout',
  'merge',
]);

const MERMAID_DIRECTIONS = new Set(['TD', 'TB', 'BT', 'RL', 'LR']);

const MERMAID_ARROW_RE =
  /^(?:<-->|<->|o--o|x--x|-\.->|-\.-|==>|<==>|-->|-->>|--x|--\)|->>|-x|-\)|->|--o|--x|---|===|~~~|\|\|--o\{|\}o--\|\||\|\|--\|\||:::)/;

function tokenizeMermaidLine(line: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const len = line.length;
  let i = 0;

  while (i < len) {
    const ch = line[i];

    // Whitespace
    if (ch === ' ' || ch === '\t') {
      const start = i;
      while (i < len && (line[i] === ' ' || line[i] === '\t')) i++;
      pushToken(tokens, 'plain', line.slice(start, i));
      continue;
    }

    // Mermaid comments & %%{init:...}%% directives
    if (ch === '%' && line[i + 1] === '%') {
      if (line[i + 2] === '{') {
        const closeIdx = line.indexOf('}%%', i + 3);
        if (closeIdx !== -1) {
          pushToken(tokens, 'decorator', line.slice(i, closeIdx + 3));
          i = closeIdx + 3;
          continue;
        }
      }
      pushToken(tokens, 'comment', line.slice(i));
      break;
    }

    // Quoted string labels
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      while (i < len) {
        if (line[i] === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (line[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      pushToken(tokens, 'string', line.slice(start, i));
      continue;
    }

    // Edge label pipes: |label text|
    if (ch === '|') {
      const closePipe = line.indexOf('|', i + 1);
      if (closePipe > i + 1) {
        pushToken(tokens, 'punctuation', '|');
        pushToken(tokens, 'string', line.slice(i + 1, closePipe));
        pushToken(tokens, 'punctuation', '|');
        i = closePipe + 1;
        continue;
      }
      pushToken(tokens, 'operator', '|');
      i++;
      continue;
    }

    // Multi-character arrow / connector operators
    const arrowMatch = MERMAID_ARROW_RE.exec(line.slice(i));
    if (arrowMatch) {
      pushToken(tokens, 'operator', arrowMatch[0]);
      i += arrowMatch[0].length;
      continue;
    }

    // Node label containers: [text], (text), {text}
    if (ch === '[' || ch === '(' || ch === '{') {
      const openChar = ch;
      const closeChar = openChar === '[' ? ']' : openChar === '(' ? ')' : '}';
      let openCount = 1;
      while (i + openCount < len && line[i + openCount] === openChar && openCount < 2) {
        openCount++;
      }
      const closeSeq = closeChar.repeat(openCount);
      const closeIdx = line.indexOf(closeSeq, i + openCount);
      if (closeIdx > i + openCount) {
        pushToken(tokens, 'punctuation', line.slice(i, i + openCount));
        pushToken(tokens, 'string', line.slice(i + openCount, closeIdx));
        pushToken(tokens, 'punctuation', closeSeq);
        i = closeIdx + openCount;
        continue;
      }
      pushToken(tokens, 'punctuation', ch);
      i++;
      continue;
    }

    // Numbers
    if (ch >= '0' && ch <= '9') {
      const start = i;
      while (i < len && /[0-9._]/.test(line[i])) i++;
      pushToken(tokens, 'number', line.slice(start, i));
      continue;
    }

    // Identifiers, diagram headers & keywords (supports hyphenated headers like stateDiagram-v2)
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < len && /[A-Za-z0-9_-]/.test(line[i])) i++;
      const word = line.slice(start, i);
      if (MERMAID_DIAGRAM_KEYWORDS.has(word)) {
        pushToken(tokens, 'keyword', word);
      } else if (MERMAID_KEYWORDS.has(word)) {
        pushToken(tokens, 'keyword', word);
      } else if (MERMAID_DIRECTIONS.has(word)) {
        pushToken(tokens, 'type', word);
      } else {
        pushToken(tokens, 'plain', word);
      }
      continue;
    }

    // Punctuation & colons
    if (ch === ':' || ch === ';' || ch === ',' || ch === ']' || ch === ')' || ch === '}') {
      pushToken(tokens, 'punctuation', ch);
      i++;
      continue;
    }

    pushToken(tokens, 'plain', ch);
    i++;
  }

  return tokens;
}

const LINE_TOKEN_CACHE_MAX = 1024;
const lineTokenCache = new Map<string, CodeToken[]>();

/**
 * Zero-dependency, O(n) single-pass syntax tokenizer for fenced code blocks.
 * Guarantees strict 1:1 character preservation (`tokens.map(t => t.text).join('') === line`)
 * so the Dual-Layer Editor coordinate lock remains 100% exact.
 */
export function tokenizeCodeLine(line: string, rawLang?: string | null): CodeToken[] {
  if (!line) return [];
  const lang = normalizeCodeLanguage(rawLang);
  if (lang === 'plain') {
    return [{ type: 'plain', text: line }];
  }

  // Avoid caching huge lines to keep memory bounded
  const useCache = line.length <= 512;
  const cacheKey = useCache ? `${lang}\0${line}` : '';
  if (useCache) {
    const cached = lineTokenCache.get(cacheKey);
    if (cached) return cached;
  }

  let tokens: CodeToken[];
  switch (lang) {
    case 'ts':
    case 'python':
    case 'rust':
    case 'go':
    case 'sql':
      tokens = tokenizeGenericCode(line, lang);
      break;
    case 'bash':
      tokens = tokenizeBashLine(line);
      break;
    case 'json':
      tokens = tokenizeJsonLine(line);
      break;
    case 'css':
      tokens = tokenizeCssLine(line);
      break;
    case 'html':
      tokens = tokenizeHtmlLine(line);
      break;
    case 'mermaid':
      tokens = tokenizeMermaidLine(line);
      break;
  }

  if (useCache) {
    if (lineTokenCache.size >= LINE_TOKEN_CACHE_MAX) {
      const oldestKey = lineTokenCache.keys().next().value;
      if (oldestKey !== undefined) {
        lineTokenCache.delete(oldestKey);
      }
    }
    lineTokenCache.set(cacheKey, tokens);
  }

  return tokens;
}
