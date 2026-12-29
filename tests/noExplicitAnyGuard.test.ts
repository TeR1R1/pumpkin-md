import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

interface ExplicitAnyViolation {
  file: string;
  line: number;
  snippet: string;
}

const EXPLICIT_ANY_PATTERN =
  /(?::\s*any\b|=>\s*any\b|\bas\s+any\b|<\s*any\s*[>,]|,\s*any\s*[>,])/g;

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'typeof',
  'void',
  'delete',
  'in',
  'of',
  'instanceof',
  'new',
  'yield',
  'await',
  'else',
  'do',
]);

function canPrecedeRegexLiteral(source: string, slashIndex: number): boolean {
  let j = slashIndex - 1;
  while (j >= 0 && /\s/.test(source[j])) {
    j--;
  }
  if (j < 0) return true;

  const ch = source[j];
  if ('([{:;,=!?&|+-*%^~>'.includes(ch)) {
    return true;
  }

  if (/[A-Za-z0-9_$]/.test(ch)) {
    let start = j;
    while (start > 0 && /[A-Za-z0-9_$]/.test(source[start - 1])) {
      start--;
    }
    const word = source.slice(start, j + 1);
    return REGEX_PRECEDING_KEYWORDS.has(word);
  }

  return false;
}

/**
 * 剥离 TypeScript / TSX 源码中的注释、字符串字面量、模板字符串静态片段及正则字面量，
 * 同时严格保留所有换行符以维持精确的 1-based 行号映射。
 * 模板字符串插值 `${ ... }` 内部的代码会被保留并继续扫描。
 */
function stripCommentsAndStringsPreserveLines(source: string): string {
  const out: string[] = [];
  const templateBraceDepthStack: number[] = [];
  let i = 0;
  const len = source.length;

  const consumeTemplateSegment = () => {
    while (i < len) {
      const ch = source[i];
      if (ch === '\\') {
        out.push(' ');
        i++;
        if (i < len) {
          out.push(source[i] === '\n' ? '\n' : ' ');
          i++;
        }
        continue;
      }
      if (ch === '`') {
        out.push(' ');
        i++;
        return;
      }
      if (ch === '$' && source[i + 1] === '{') {
        out.push(' ', ' ');
        i += 2;
        templateBraceDepthStack.push(0);
        return;
      }
      out.push(ch === '\n' ? '\n' : ' ');
      i++;
    }
  };

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // 1. 单行注释 // ...
    if (ch === '/' && next === '/') {
      out.push(' ', ' ');
      i += 2;
      while (i < len && source[i] !== '\n') {
        out.push(' ');
        i++;
      }
      continue;
    }

    // 2. 多行注释 /* ... */
    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < len) {
        if (source[i] === '*' && source[i + 1] === '/') {
          out.push(' ', ' ');
          i += 2;
          break;
        }
        out.push(source[i] === '\n' ? '\n' : ' ');
        i++;
      }
      continue;
    }

    // 3. 正则字面量 /.../（避免正则内引号被误判为字符串起始）
    if (ch === '/' && next !== '/' && next !== '*' && canPrecedeRegexLiteral(source, i)) {
      let j = i + 1;
      let inCharClass = false;
      let closed = false;
      while (j < len && source[j] !== '\n') {
        const rc = source[j];
        if (rc === '\\') {
          j += 2;
          continue;
        }
        if (rc === '[') {
          inCharClass = true;
        } else if (rc === ']') {
          inCharClass = false;
        } else if (rc === '/' && !inCharClass) {
          closed = true;
          j++;
          while (j < len && /[a-z]/i.test(source[j])) {
            j++;
          }
          break;
        }
        j++;
      }
      if (closed) {
        for (let k = i; k < j; k++) {
          out.push(' ');
        }
        i = j;
        continue;
      }
    }

    // 4. 单引号 / 双引号字符串（遇到未转义换行即退出，避免 TSX 文本中的英文撇号跨行吞噬）
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out.push(' ');
      i++;
      while (i < len) {
        const sc = source[i];
        if (sc === '\\') {
          out.push(' ');
          i++;
          if (i < len) {
            out.push(source[i] === '\n' ? '\n' : ' ');
            i++;
          }
          continue;
        }
        if (sc === '\n') {
          out.push('\n');
          i++;
          break;
        }
        out.push(' ');
        i++;
        if (sc === quote) {
          break;
        }
      }
      continue;
    }

    // 5. 模板字符串 `...`
    if (ch === '`') {
      out.push(' ');
      i++;
      consumeTemplateSegment();
      continue;
    }

    // 6. 追踪模板插值 `${ ... }` 内部的大括号层级
    if (templateBraceDepthStack.length > 0) {
      if (ch === '{') {
        templateBraceDepthStack[templateBraceDepthStack.length - 1]++;
      } else if (ch === '}') {
        const depth = templateBraceDepthStack[templateBraceDepthStack.length - 1];
        if (depth === 0) {
          templateBraceDepthStack.pop();
          out.push(' ');
          i++;
          consumeTemplateSegment();
          continue;
        }
        templateBraceDepthStack[templateBraceDepthStack.length - 1] = depth - 1;
      }
    }

    out.push(ch);
    i++;
  }

  return out.join('');
}

function findExplicitAnyViolations(filePath: string, source: string): ExplicitAnyViolation[] {
  const sanitized = stripCommentsAndStringsPreserveLines(source);
  const originalLines = source.split('\n');
  const sanitizedLines = sanitized.split('\n');
  const violations: ExplicitAnyViolation[] = [];

  for (let idx = 0; idx < sanitizedLines.length; idx++) {
    const lineText = sanitizedLines[idx];
    EXPLICIT_ANY_PATTERN.lastIndex = 0;
    if (EXPLICIT_ANY_PATTERN.test(lineText)) {
      violations.push({
        file: filePath,
        line: idx + 1,
        snippet: (originalLines[idx] ?? '').trim(),
      });
    }
  }

  return violations;
}

function collectTsFiles(targetPath: string): string[] {
  if (!fs.existsSync(targetPath)) return [];
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    return /\.(ts|tsx)$/.test(targetPath) ? [targetPath] : [];
  }
  const results: string[] = [];
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const fullPath = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('显式 any 静态源码守卫', () => {
  it('能准确识别代码中的 : any、as any、<any>、=> any 与模板插值内的显式 any，并忽略注释与字符串', () => {
    const sample = [
      '// 注释中的 : any、as any、<any> 应被忽略',
      '/* 多行注释中的',
      '   const x: any = y as any; */',
      "const msg1 = '字符串中的 : any 与 as any';",
      'const msg2 = "双引号中的 <any> 与 => any";',
      'const msg3 = `模板静态段中的 : any 与 ${value as any}`;',
      'const regex = /[\'"]/; const ok: number = 1;',
      'const safe1: anyValue = anything as anythingElse;',
      'function bad1(x: any) { return x; }',
      'const bad2 = foo as any;',
      'const bad3 = <any>bar;',
      'type Bad4 = Record<string, any>;',
      'type Bad5 = () => any;',
    ].join('\n');

    const violations = findExplicitAnyViolations('sample.ts', sample);
    assert.deepEqual(
      violations.map((v) => v.line),
      [6, 9, 10, 11, 12, 13]
    );
  });

  it('src/、server/ 与 server.ts 中所有 .ts/.tsx 文件均不得存在显式 any', () => {
    const rootDir = process.cwd();
    const scanTargets = [
      path.resolve(rootDir, 'src'),
      path.resolve(rootDir, 'server'),
      path.resolve(rootDir, 'server.ts'),
    ];

    const files = scanTargets.flatMap((target) => collectTsFiles(target));
    assert.ok(files.length > 0, '应至少扫描到一个 TypeScript 源文件');

    const allViolations: ExplicitAnyViolation[] = [];
    for (const absPath of files) {
      const relPath = path.relative(rootDir, absPath);
      const source = fs.readFileSync(absPath, 'utf-8');
      allViolations.push(...findExplicitAnyViolations(relPath, source));
    }

    assert.deepEqual(
      allViolations,
      [],
      `检测到显式 any 违规（请使用精确类型或 unknown 替代）：\n${allViolations
        .map((v) => `  - ${v.file}:${v.line} -> ${v.snippet}`)
        .join('\n')}`
    );
  });
});
