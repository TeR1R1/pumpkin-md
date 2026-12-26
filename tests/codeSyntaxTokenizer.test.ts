import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getCodeTokenColor,
  normalizeCodeLanguage,
  tokenizeCodeLine,
  type CodeTokenType,
} from '../src/utils/codeSyntaxTokenizer';
import { DARK_PALETTES, LIGHT_PALETTES } from '../src/theme/palettes';

function assertExactRoundtrip(line: string, lang: string) {
  const tokens = tokenizeCodeLine(line, lang);
  const reconstructed = tokens.map((t) => t.text).join('');
  assert.equal(
    reconstructed,
    line,
    `Tokenizer for "${lang}" broke 1:1 character preservation on: ${JSON.stringify(line)}`
  );
  return tokens;
}

function hasToken(
  tokens: ReturnType<typeof tokenizeCodeLine>,
  type: CodeTokenType,
  text: string
): boolean {
  return tokens.some((t) => t.type === type && t.text === text);
}

describe('codeSyntaxTokenizer', () => {
  it('normalizes language aliases for 9 mainstream language families and plain fallback', () => {
    assert.equal(normalizeCodeLanguage('ts'), 'ts');
    assert.equal(normalizeCodeLanguage('TSX'), 'ts');
    assert.equal(normalizeCodeLanguage('javascript'), 'ts');
    assert.equal(normalizeCodeLanguage('jsx'), 'ts');
    assert.equal(normalizeCodeLanguage('python'), 'python');
    assert.equal(normalizeCodeLanguage('py'), 'python');
    assert.equal(normalizeCodeLanguage('rust'), 'rust');
    assert.equal(normalizeCodeLanguage('rs'), 'rust');
    assert.equal(normalizeCodeLanguage('go'), 'go');
    assert.equal(normalizeCodeLanguage('golang'), 'go');
    assert.equal(normalizeCodeLanguage('sql'), 'sql');
    assert.equal(normalizeCodeLanguage('postgresql'), 'sql');
    assert.equal(normalizeCodeLanguage('bash'), 'bash');
    assert.equal(normalizeCodeLanguage('sh'), 'bash');
    assert.equal(normalizeCodeLanguage('shell'), 'bash');
    assert.equal(normalizeCodeLanguage('json'), 'json');
    assert.equal(normalizeCodeLanguage('jsonc'), 'json');
    assert.equal(normalizeCodeLanguage('css'), 'css');
    assert.equal(normalizeCodeLanguage('scss'), 'css');
    assert.equal(normalizeCodeLanguage('html'), 'html');
    assert.equal(normalizeCodeLanguage('xml'), 'html');
    assert.equal(normalizeCodeLanguage('svg'), 'html');
    assert.equal(normalizeCodeLanguage(''), 'plain');
    assert.equal(normalizeCodeLanguage('mermaid-unknown'), 'plain');
  });

  it('tokenizes TypeScript/JavaScript keywords, types, decorators, strings, numbers, operators, and comments', () => {
    const line1 = '@Injectable export async function load(id: number): Promise<User> => 42; // 注释';
    const t1 = assertExactRoundtrip(line1, 'tsx');
    assert.ok(hasToken(t1, 'decorator', '@Injectable'));
    assert.ok(hasToken(t1, 'keyword', 'export'));
    assert.ok(hasToken(t1, 'keyword', 'async'));
    assert.ok(hasToken(t1, 'keyword', 'function'));
    assert.ok(hasToken(t1, 'type', 'number'));
    assert.ok(hasToken(t1, 'type', 'Promise'));
    assert.ok(hasToken(t1, 'type', 'User'));
    assert.ok(hasToken(t1, 'operator', '=>'));
    assert.ok(hasToken(t1, 'number', '42'));
    assert.ok(hasToken(t1, 'comment', '// 注释'));

    const line2 = 'const msg = "hello \\"world\\"" + `tmpl`;';
    const t2 = assertExactRoundtrip(line2, 'js');
    assert.ok(hasToken(t2, 'keyword', 'const'));
    assert.ok(hasToken(t2, 'string', '"hello \\"world\\""'));
    assert.ok(hasToken(t2, 'string', '`tmpl`'));
  });

  it('tokenizes Python decorators, keywords, types, f-strings, and # comments', () => {
    const dec = assertExactRoundtrip('@dataclass', 'python');
    assert.ok(hasToken(dec, 'decorator', '@dataclass'));

    const line = 'def greet(name: str) -> str: return f"Hi {name}" # 问候';
    const tokens = assertExactRoundtrip(line, 'py');
    assert.ok(hasToken(tokens, 'keyword', 'def'));
    assert.ok(hasToken(tokens, 'type', 'str'));
    assert.ok(hasToken(tokens, 'operator', '->'));
    assert.ok(hasToken(tokens, 'keyword', 'return'));
    assert.ok(hasToken(tokens, 'string', 'f"Hi {name}"'));
    assert.ok(hasToken(tokens, 'comment', '# 问候'));
  });

  it('tokenizes Rust attributes, lifetimes, macros, keywords, types, and char literals', () => {
    const attr = assertExactRoundtrip('#[derive(Debug, Clone)]', 'rust');
    assert.ok(hasToken(attr, 'decorator', '#[derive(Debug, Clone)]'));

    const line = "pub fn parse<'a>(ch: char) -> Result<Vec<u8>, &'a str> { println!(\"ok\", 'x'); }";
    const tokens = assertExactRoundtrip(line, 'rs');
    assert.ok(hasToken(tokens, 'keyword', 'pub'));
    assert.ok(hasToken(tokens, 'keyword', 'fn'));
    assert.ok(hasToken(tokens, 'decorator', "'a"));
    assert.ok(hasToken(tokens, 'type', 'Result'));
    assert.ok(hasToken(tokens, 'type', 'Vec'));
    assert.ok(hasToken(tokens, 'decorator', 'println!'));
    assert.ok(hasToken(tokens, 'string', '"ok"'));
    assert.ok(hasToken(tokens, 'string', "'x'"));
  });

  it('tokenizes Go keywords, types, := operator, and raw strings', () => {
    const line = 'func main() { msg := `raw` // done }';
    const tokens = assertExactRoundtrip(line, 'go');
    assert.ok(hasToken(tokens, 'keyword', 'func'));
    assert.ok(hasToken(tokens, 'operator', ':='));
    assert.ok(hasToken(tokens, 'string', '`raw`'));
    assert.ok(hasToken(tokens, 'comment', '// done }'));
  });

  it('tokenizes SQL case-insensitive keywords, types, strings, numbers, and -- comments', () => {
    const line = "select count(id) FROM users WHERE age >= 18 AND status = 'active' -- filter";
    const tokens = assertExactRoundtrip(line, 'sql');
    assert.ok(hasToken(tokens, 'keyword', 'select'));
    assert.ok(hasToken(tokens, 'type', 'count'));
    assert.ok(hasToken(tokens, 'keyword', 'FROM'));
    assert.ok(hasToken(tokens, 'keyword', 'WHERE'));
    assert.ok(hasToken(tokens, 'operator', '>='));
    assert.ok(hasToken(tokens, 'number', '18'));
    assert.ok(hasToken(tokens, 'string', "'active'"));
    assert.ok(hasToken(tokens, 'comment', '-- filter'));
  });

  it('tokenizes Bash keywords, builtins, env vars, CLI flags, pipes, and comments', () => {
    const line = 'if export MODE="prod"; then echo $HOME --verbose | grep 2026 # run';
    const tokens = assertExactRoundtrip(line, 'bash');
    assert.ok(hasToken(tokens, 'keyword', 'if'));
    assert.ok(hasToken(tokens, 'keyword', 'export'));
    assert.ok(hasToken(tokens, 'property', 'MODE'));
    assert.ok(hasToken(tokens, 'string', '"prod"'));
    assert.ok(hasToken(tokens, 'type', 'echo'));
    assert.ok(hasToken(tokens, 'decorator', '$HOME'));
    assert.ok(hasToken(tokens, 'decorator', '--verbose'));
    assert.ok(hasToken(tokens, 'operator', '|'));
    assert.ok(hasToken(tokens, 'number', '2026'));
    assert.ok(hasToken(tokens, 'comment', '# run'));
  });

  it('tokenizes JSON keys vs string values, numbers, booleans, and JSONC comments', () => {
    const line = '  "version": "1.0.0", "count": -42, "ok": true // meta';
    const tokens = assertExactRoundtrip(line, 'json');
    assert.ok(hasToken(tokens, 'property', '"version"'));
    assert.ok(hasToken(tokens, 'string', '"1.0.0"'));
    assert.ok(hasToken(tokens, 'property', '"count"'));
    assert.ok(hasToken(tokens, 'number', '-42'));
    assert.ok(hasToken(tokens, 'keyword', 'true'));
    assert.ok(hasToken(tokens, 'comment', '// meta'));
  });

  it('tokenizes CSS at-rules, custom properties, properties, units, and hex colors', () => {
    const line = '@media (min-width: 768px) { color: #A8C7FA; --gap: 1.5rem; }';
    const tokens = assertExactRoundtrip(line, 'css');
    assert.ok(hasToken(tokens, 'decorator', '@media'));
    assert.ok(hasToken(tokens, 'property', 'min-width'));
    assert.ok(hasToken(tokens, 'number', '768px'));
    assert.ok(hasToken(tokens, 'property', 'color'));
    assert.ok(hasToken(tokens, 'number', '#A8C7FA'));
    assert.ok(hasToken(tokens, 'decorator', '--gap'));
    assert.ok(hasToken(tokens, 'number', '1.5rem'));
  });

  it('tokenizes HTML/XML tags, attributes, string values, and comments', () => {
    const line = '<div class="card" data-id="1">Hello <!-- note --></div>';
    const tokens = assertExactRoundtrip(line, 'html');
    assert.ok(hasToken(tokens, 'keyword', 'div'));
    assert.ok(hasToken(tokens, 'property', 'class'));
    assert.ok(hasToken(tokens, 'string', '"card"'));
    assert.ok(hasToken(tokens, 'comment', '<!-- note -->'));
  });

  it('maps every token type to valid semantic palette colors across all 8 dark & light themes', () => {
    const tokenTypes: CodeTokenType[] = [
      'keyword',
      'comment',
      'string',
      'number',
      'type',
      'decorator',
      'operator',
      'property',
      'punctuation',
      'plain',
    ];
    for (const palettes of [DARK_PALETTES, LIGHT_PALETTES]) {
      for (const palette of Object.values(palettes)) {
        for (const t of tokenTypes) {
          const color = getCodeTokenColor(t, palette);
          assert.match(color, /^#[0-9A-Fa-f]{6}$/, `Invalid hex color for ${t} in ${palette.name}`);
        }
      }
    }
  });
});
