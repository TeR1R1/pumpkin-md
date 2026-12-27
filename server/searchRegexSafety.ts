export const MAX_SEARCH_REGEX_LENGTH = 256;
export const MAX_REGEX_GROUP_DEPTH = 8;
export const MAX_REGEX_QUANTIFIER_COUNT = 100;

export type SearchRegexErrorCode = 'REGEX_TOO_LONG' | 'UNSAFE_REGEX';

export type SearchRegexValidationResult =
  | { safe: true }
  | { safe: false; code: SearchRegexErrorCode; error: string };

interface CharSet {
  wildcard: boolean;
  chars: Set<number>;
}

interface BranchAtom {
  firstSet: CharSet;
  nullable: boolean;
}

interface GroupFrame {
  hasVariableQuantifier: boolean;
  branches: BranchAtom[][];
}

interface ParsedQuantifier {
  endIndex: number;
  min: number;
  max: number;
  isVariable: boolean;
  isRepeating: boolean;
}

function createEmptyCharSet(): CharSet {
  return { wildcard: false, chars: new Set<number>() };
}

function createWildcardCharSet(): CharSet {
  return { wildcard: true, chars: new Set<number>() };
}

function createSingleCharSet(ch: string): CharSet {
  const cs = createEmptyCharSet();
  addCharFolded(cs, ch);
  return cs;
}

function addCharFolded(cs: CharSet, ch: string): void {
  if (cs.wildcard || ch.length === 0) return;
  const lower = ch.toLowerCase();
  const upper = ch.toUpperCase();
  cs.chars.add(lower.charCodeAt(0));
  if (upper.length > 0) {
    cs.chars.add(upper.charCodeAt(0));
  }
}

function addRangeFolded(cs: CharSet, startCode: number, endCode: number): void {
  if (cs.wildcard) return;
  if (endCode < startCode) return;
  if (endCode - startCode > 128) {
    cs.wildcard = true;
    cs.chars.clear();
    return;
  }
  for (let code = startCode; code <= endCode; code++) {
    addCharFolded(cs, String.fromCharCode(code));
  }
}

function mergeCharSet(target: CharSet, source: CharSet): void {
  if (target.wildcard) return;
  if (source.wildcard) {
    target.wildcard = true;
    target.chars.clear();
    return;
  }
  for (const code of source.chars) {
    target.chars.add(code);
  }
}

function isCharSetEmpty(cs: CharSet): boolean {
  return !cs.wildcard && cs.chars.size === 0;
}

function charSetsOverlap(a: CharSet, b: CharSet): boolean {
  if (isCharSetEmpty(a) || isCharSetEmpty(b)) return false;
  if (a.wildcard || b.wildcard) return true;
  const [smaller, larger] = a.chars.size <= b.chars.size ? [a.chars, b.chars] : [b.chars, a.chars];
  for (const code of smaller) {
    if (larger.has(code)) return true;
  }
  return false;
}

function addShorthandClass(cs: CharSet, escapeChar: string): void {
  if (escapeChar === 'd') {
    addRangeFolded(cs, 48, 57); // 0-9
  } else if (escapeChar === 'w') {
    addRangeFolded(cs, 48, 57); // 0-9
    addRangeFolded(cs, 65, 90); // A-Z
    addRangeFolded(cs, 97, 122); // a-z
    cs.chars.add(95); // _
  } else if (escapeChar === 's') {
    for (const code of [9, 10, 11, 12, 13, 32, 160]) {
      cs.chars.add(code);
    }
  } else if (
    escapeChar === 'D' ||
    escapeChar === 'W' ||
    escapeChar === 'S' ||
    escapeChar === 'p' ||
    escapeChar === 'P'
  ) {
    cs.wildcard = true;
    cs.chars.clear();
  }
}

function consumeEscapeInCharClass(
  pattern: string,
  backslashIdx: number
): { nextIndex: number; charCode: number | null; shorthand: string | null } {
  const nextIdx = backslashIdx + 1;
  if (nextIdx >= pattern.length) {
    return { nextIndex: pattern.length, charCode: null, shorthand: null };
  }
  const esc = pattern[nextIdx];

  if (esc === 'd' || esc === 'D' || esc === 'w' || esc === 'W' || esc === 's' || esc === 'S') {
    return { nextIndex: nextIdx + 1, charCode: null, shorthand: esc };
  }
  if ((esc === 'p' || esc === 'P') && pattern[nextIdx + 1] === '{') {
    const closeBrace = pattern.indexOf('}', nextIdx + 2);
    return {
      nextIndex: closeBrace === -1 ? pattern.length : closeBrace + 1,
      charCode: null,
      shorthand: esc,
    };
  }
  if (esc === 'x' && nextIdx + 2 < pattern.length) {
    const hex = pattern.slice(nextIdx + 1, nextIdx + 3);
    if (/^[0-9a-fA-F]{2}$/.test(hex)) {
      return { nextIndex: nextIdx + 3, charCode: parseInt(hex, 16), shorthand: null };
    }
  }
  if (esc === 'u') {
    if (pattern[nextIdx + 1] === '{') {
      const closeBrace = pattern.indexOf('}', nextIdx + 2);
      if (closeBrace !== -1) {
        const hex = pattern.slice(nextIdx + 2, closeBrace);
        if (/^[0-9a-fA-F]+$/.test(hex)) {
          return { nextIndex: closeBrace + 1, charCode: parseInt(hex, 16), shorthand: null };
        }
      }
    } else if (nextIdx + 4 < pattern.length) {
      const hex = pattern.slice(nextIdx + 1, nextIdx + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        return { nextIndex: nextIdx + 5, charCode: parseInt(hex, 16), shorthand: null };
      }
    }
  }
  if (esc === 'c' && nextIdx + 1 < pattern.length) {
    return { nextIndex: nextIdx + 2, charCode: pattern.charCodeAt(nextIdx + 1) % 32, shorthand: null };
  }
  if (esc === 'n') return { nextIndex: nextIdx + 1, charCode: 10, shorthand: null };
  if (esc === 'r') return { nextIndex: nextIdx + 1, charCode: 13, shorthand: null };
  if (esc === 't') return { nextIndex: nextIdx + 1, charCode: 9, shorthand: null };
  if (esc === 'f') return { nextIndex: nextIdx + 1, charCode: 12, shorthand: null };
  if (esc === 'v') return { nextIndex: nextIdx + 1, charCode: 11, shorthand: null };
  if (esc === '0') return { nextIndex: nextIdx + 1, charCode: 0, shorthand: null };

  return { nextIndex: nextIdx + 1, charCode: esc.charCodeAt(0), shorthand: null };
}

function parseCharacterClass(
  pattern: string,
  openBracketIdx: number
): { nextIndex: number; firstSet: CharSet } {
  let i = openBracketIdx + 1;
  const cs = createEmptyCharSet();
  let negated = false;

  if (i < pattern.length && pattern[i] === '^') {
    negated = true;
    i += 1;
  }

  let prevCharCode: number | null = null;

  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === ']') {
      return {
        nextIndex: i + 1,
        firstSet: negated ? createWildcardCharSet() : cs,
      };
    }

    if (ch === '-' && prevCharCode !== null && i + 1 < pattern.length && pattern[i + 1] !== ']') {
      // Character range: prevCharCode - nextToken
      i += 1;
      let endCode: number | null = null;
      if (pattern[i] === '\\') {
        const esc = consumeEscapeInCharClass(pattern, i);
        i = esc.nextIndex;
        if (esc.shorthand) {
          addShorthandClass(cs, esc.shorthand);
        } else {
          endCode = esc.charCode;
        }
      } else {
        endCode = pattern.charCodeAt(i);
        i += 1;
      }
      if (endCode !== null) {
        addRangeFolded(cs, prevCharCode, endCode);
      }
      prevCharCode = null;
      continue;
    }

    if (ch === '\\') {
      const esc = consumeEscapeInCharClass(pattern, i);
      i = esc.nextIndex;
      if (esc.shorthand) {
        addShorthandClass(cs, esc.shorthand);
        prevCharCode = null;
      } else if (esc.charCode !== null) {
        addCharFolded(cs, String.fromCharCode(esc.charCode));
        prevCharCode = esc.charCode;
      } else {
        prevCharCode = null;
      }
      continue;
    }

    addCharFolded(cs, ch);
    prevCharCode = ch.charCodeAt(0);
    i += 1;
  }

  // Unclosed character class — let RegExp constructor report INVALID_REGEX
  return {
    nextIndex: pattern.length,
    firstSet: negated ? createWildcardCharSet() : cs,
  };
}

function tryParseQuantifier(pattern: string, startIdx: number): ParsedQuantifier | null {
  if (startIdx >= pattern.length) return null;
  const ch = pattern[startIdx];
  let endIndex = startIdx + 1;
  let min = 0;
  let max = 0;

  if (ch === '*') {
    min = 0;
    max = Infinity;
  } else if (ch === '+') {
    min = 1;
    max = Infinity;
  } else if (ch === '?') {
    min = 0;
    max = 1;
  } else if (ch === '{') {
    const sub = pattern.slice(startIdx);
    const match = /^\{(\d+)(?:,(\d*))?\}/.exec(sub);
    if (!match) return null;
    endIndex = startIdx + match[0].length;
    min = Number(match[1]);
    if (match[2] === undefined) {
      max = min;
    } else if (match[2] === '') {
      max = Infinity;
    } else {
      max = Number(match[2]);
    }
  } else {
    return null;
  }

  // Consume optional lazy modifier '?' (e.g. +?, *?, ??, {1,3}?)
  if (endIndex < pattern.length && pattern[endIndex] === '?') {
    endIndex += 1;
  }

  return {
    endIndex,
    min,
    max,
    isVariable: min !== max,
    isRepeating: max > 1,
  };
}

function summarizeBranch(atoms: BranchAtom[]): { firstSet: CharSet; nullable: boolean } {
  const firstSet = createEmptyCharSet();
  let nullable = true;
  for (const atom of atoms) {
    mergeCharSet(firstSet, atom.firstSet);
    if (!atom.nullable) {
      nullable = false;
      break;
    }
  }
  return { firstSet, nullable };
}

function hasOverlappingBranches(branches: BranchAtom[][]): boolean {
  if (branches.length < 2) return false;
  const summaries = branches.map(summarizeBranch);
  for (const summary of summaries) {
    if (summary.nullable) {
      return true;
    }
  }
  for (let i = 0; i < summaries.length; i++) {
    for (let j = i + 1; j < summaries.length; j++) {
      if (charSetsOverlap(summaries[i].firstSet, summaries[j].firstSet)) {
        return true;
      }
    }
  }
  return false;
}

const UNSAFE_RESULT: SearchRegexValidationResult = {
  safe: false,
  code: 'UNSAFE_REGEX',
  error: '正则表达式包含高回溯风险模式，请简化后重试',
};

export function validateSearchRegex(pattern: string): SearchRegexValidationResult {
  if (pattern.length > MAX_SEARCH_REGEX_LENGTH) {
    return {
      safe: false,
      code: 'REGEX_TOO_LONG',
      error: `正则表达式过长，最多支持 ${MAX_SEARCH_REGEX_LENGTH} 个字符`,
    };
  }

  // Root frame represents the top-level pattern
  const stack: GroupFrame[] = [{ hasVariableQuantifier: false, branches: [[]] }];

  const currentFrame = () => stack[stack.length - 1];
  const currentBranch = () => {
    const frame = currentFrame();
    return frame.branches[frame.branches.length - 1];
  };

  let i = 0;
  let lastAtom: BranchAtom | null = null;
  let lastClosedGroup: GroupFrame | null = null;

  while (i < pattern.length) {
    const ch = pattern[i];

    // 1. Escape sequences outside character classes
    if (ch === '\\') {
      const nextIdx = i + 1;
      if (nextIdx >= pattern.length) {
        // Trailing backslash — let RegExp report INVALID_REGEX
        break;
      }
      const esc = pattern[nextIdx];

      // Numeric backreferences (\1 - \9, or multi-digit starting with 1-9)
      if (esc >= '1' && esc <= '9') {
        return UNSAFE_RESULT;
      }
      // Named backreference (\k<name>)
      if (esc === 'k' && pattern[nextIdx + 1] === '<') {
        return UNSAFE_RESULT;
      }

      // Word boundary assertions (\b, \B) are zero-width and non-quantifiable
      if (esc === 'b' || esc === 'B') {
        const atom: BranchAtom = { firstSet: createEmptyCharSet(), nullable: true };
        currentBranch().push(atom);
        lastAtom = null;
        lastClosedGroup = null;
        i = nextIdx + 1;
        continue;
      }

      const parsed = consumeEscapeInCharClass(pattern, i);
      const cs = createEmptyCharSet();
      if (parsed.shorthand) {
        addShorthandClass(cs, parsed.shorthand);
      } else if (parsed.charCode !== null) {
        addCharFolded(cs, String.fromCharCode(parsed.charCode));
      } else {
        cs.wildcard = true;
      }
      const atom: BranchAtom = { firstSet: cs, nullable: false };
      currentBranch().push(atom);
      lastAtom = atom;
      lastClosedGroup = null;
      i = parsed.nextIndex;
      continue;
    }

    // 2. Character classes [...]
    if (ch === '[') {
      const parsed = parseCharacterClass(pattern, i);
      const atom: BranchAtom = { firstSet: parsed.firstSet, nullable: false };
      currentBranch().push(atom);
      lastAtom = atom;
      lastClosedGroup = null;
      i = parsed.nextIndex;
      continue;
    }

    // 3. Group opening (...)
    if (ch === '(') {
      if (pattern[i + 1] === '?') {
        const next2 = pattern[i + 2];
        // Lookahead (?=...) / (?!...)
        if (next2 === '=' || next2 === '!') {
          return UNSAFE_RESULT;
        }
        // Lookbehind (?<=...) / (?<!...)
        if (next2 === '<' && (pattern[i + 3] === '=' || pattern[i + 3] === '!')) {
          return UNSAFE_RESULT;
        }
        // Non-capturing group (?:...)
        if (next2 === ':') {
          i += 3;
        } else if (next2 === '<') {
          // Named capturing group (?<name>...)
          const closeAngle = pattern.indexOf('>', i + 3);
          if (closeAngle === -1) {
            // Invalid syntax — let RegExp report INVALID_REGEX
            i += 2;
          } else {
            i = closeAngle + 1;
          }
        } else {
          // Other (?...) syntax — let RegExp handle or report INVALID_REGEX
          i += 2;
        }
      } else {
        i += 1;
      }

      // Check nesting depth (stack[0] is the root frame, so open groups = stack.length)
      if (stack.length >= MAX_REGEX_GROUP_DEPTH + 1) {
        return UNSAFE_RESULT;
      }

      stack.push({ hasVariableQuantifier: false, branches: [[]] });
      lastAtom = null;
      lastClosedGroup = null;
      continue;
    }

    // 4. Alternation '|'
    if (ch === '|') {
      currentFrame().branches.push([]);
      lastAtom = null;
      lastClosedGroup = null;
      i += 1;
      continue;
    }

    // 5. Group closing ')'
    if (ch === ')') {
      if (stack.length <= 1) {
        // Unmatched ')' — let RegExp report INVALID_REGEX
        lastAtom = null;
        lastClosedGroup = null;
        i += 1;
        continue;
      }
      const closed = stack.pop()!;
      const groupFirstSet = createEmptyCharSet();
      let groupNullable = false;
      for (const branch of closed.branches) {
        const summary = summarizeBranch(branch);
        mergeCharSet(groupFirstSet, summary.firstSet);
        if (summary.nullable) {
          groupNullable = true;
        }
      }
      if (closed.hasVariableQuantifier) {
        currentFrame().hasVariableQuantifier = true;
      }
      const atom: BranchAtom = { firstSet: groupFirstSet, nullable: groupNullable };
      currentBranch().push(atom);
      lastAtom = atom;
      lastClosedGroup = closed;
      i += 1;
      continue;
    }

    // 6. Quantifiers (*, +, ?, {m}, {m,}, {m,n})
    if (ch === '*' || ch === '+' || ch === '?' || ch === '{') {
      const q = tryParseQuantifier(pattern, i);
      if (q) {
        // Reject excessive repetition bounds (e.g. {1000})
        if (
          q.min > MAX_REGEX_QUANTIFIER_COUNT ||
          (Number.isFinite(q.max) && q.max > MAX_REGEX_QUANTIFIER_COUNT)
        ) {
          return UNSAFE_RESULT;
        }

        if (lastAtom !== null) {
          if (q.min === 0) {
            lastAtom.nullable = true;
          }
          if (q.isVariable) {
            currentFrame().hasVariableQuantifier = true;
          }

          if (lastClosedGroup !== null && q.isRepeating) {
            // Nested quantifier: e.g. (a+)+, (a*)*, ([a-z]+){2,}, ([a-z]+)*$, (a?)+
            if (lastClosedGroup.hasVariableQuantifier) {
              return UNSAFE_RESULT;
            }
            // Repeated group with overlapping alternation branches: e.g. (a|aa)+
            if (hasOverlappingBranches(lastClosedGroup.branches)) {
              return UNSAFE_RESULT;
            }
          }
        }

        // Prevent a subsequent quantifier from re-binding to the same atom
        lastAtom = null;
        lastClosedGroup = null;
        i = q.endIndex;
        continue;
      }
    }

    // 7. Anchors (^, $)
    if (ch === '^' || ch === '$') {
      const atom: BranchAtom = { firstSet: createEmptyCharSet(), nullable: true };
      currentBranch().push(atom);
      lastAtom = null;
      lastClosedGroup = null;
      i += 1;
      continue;
    }

    // 8. Wildcard '.'
    if (ch === '.') {
      const atom: BranchAtom = { firstSet: createWildcardCharSet(), nullable: false };
      currentBranch().push(atom);
      lastAtom = atom;
      lastClosedGroup = null;
      i += 1;
      continue;
    }

    // 9. Ordinary literal character
    const atom: BranchAtom = { firstSet: createSingleCharSet(ch), nullable: false };
    currentBranch().push(atom);
    lastAtom = atom;
    lastClosedGroup = null;
    i += 1;
  }

  return { safe: true };
}
