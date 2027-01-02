import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ColorPresetId } from '../src/types/editor';
import {
  computeBacklinksForDoc,
  extractWikilinksFromContent,
} from '../src/utils/wikilinkHelpers';
import {
  ASTROLABE_THEME_TOKENS,
  MAX_ASTROLABE_RING2_NODES,
  buildWikilinkAstrolabeGraph,
  computeAlidadeAzimuthDeg,
  computeAstrolabeDomeOptics,
  computeMagneticOffset,
  filterAstrolabeGraph,
  getAstrolabeThemeTokens,
  getRelationColor,
  getRelationSoftBg,
  type IndexedWikilinkDoc,
} from '../src/utils/wikilinkAstrolabeHelpers';
import { DEFAULT_EDITOR_PREFS } from '../src/components/settings/defaultPrefs';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

function makeDoc(docPath: string, content: string): IndexedWikilinkDoc {
  return {
    path: docPath,
    links: extractWikilinksFromContent(content),
  };
}

describe('Optical Wikilink Astrolabe: graph builder & backlinks parity', () => {
  it('classifies 1-hop mutual, outbound, inbound, missing nodes, skips self-links, and matches computeBacklinksForDoc', () => {
    const docs: IndexedWikilinkDoc[] = [
      makeDoc(
        "/TeRiRi's Home/Center.md",
        [
          'See [[MutualNote]] and [[OutboundNote]] and [[OutboundNote|Alias]].',
          'Self reference [[Center]] should be ignored.',
          'Uncreated idea [[GhostIdea]] and [[GhostIdea|duplicate]].',
        ].join('\n')
      ),
      makeDoc(
        "/TeRiRi's Home/MutualNote.md",
        'Links back to [[Center]] and out to [[SecondHopA]].'
      ),
      makeDoc(
        "/TeRiRi's Home/OutboundNote.md",
        'Points onward to [[SecondHopA]] and [[SecondHopB]].'
      ),
      makeDoc(
        "/TeRiRi's Home/InboundNote.md",
        'References [[Center]] once.'
      ),
      makeDoc(
        "/TeRiRi's Home/SecondHopA.md",
        'Deep note connected via MutualNote & OutboundNote.'
      ),
      makeDoc(
        "/TeRiRi's Home/SecondHopB.md",
        'Deep note connected via OutboundNote.'
      ),
      makeDoc(
        "/TeRiRi's Home/SecondHopInbound.md",
        'Points into [[InboundNote]] so it is a 2-hop neighbor.'
      ),
    ];

    const graph = buildWikilinkAstrolabeGraph("/TeRiRi's Home/Center.md", docs);
    assert.ok(graph.centerNode);
    assert.equal(graph.centerNode.title, 'Center');
    assert.equal(graph.counts.mutual, 1);
    assert.equal(graph.counts.outbound, 1);
    assert.equal(graph.counts.inbound, 1);
    assert.equal(graph.counts.missing, 1);
    assert.equal(graph.counts.totalRing1, 4);

    // Self-link must not appear in ring1
    assert.equal(
      graph.ring1Nodes.some((n) => n.path === "/TeRiRi's Home/Center.md"),
      false
    );

    const mutual = graph.ring1Nodes.find((n) => n.relation === 'mutual');
    const outbound = graph.ring1Nodes.find((n) => n.relation === 'outbound');
    const inbound = graph.ring1Nodes.find((n) => n.relation === 'inbound');
    const missing = graph.ring1Nodes.find((n) => n.relation === 'missing');
    assert.equal(mutual?.title, 'MutualNote');
    assert.equal(outbound?.title, 'OutboundNote');
    assert.equal(outbound?.linkCount, 2);
    assert.equal(inbound?.title, 'InboundNote');
    assert.equal(missing?.title, 'GhostIdea');
    assert.equal(missing?.linkCount, 2);

    // Parity with computeBacklinksForDoc: all unique backlink source paths must be mutual or inbound
    const backlinks = computeBacklinksForDoc("/TeRiRi's Home/Center.md", docs);
    const backlinkSources = new Set(backlinks.map((b) => b.sourcePath));
    const astrolabeInboundSources = new Set(
      graph.ring1Nodes
        .filter((n) => n.relation === 'mutual' || n.relation === 'inbound')
        .map((n) => n.path)
    );
    assert.deepEqual(astrolabeInboundSources, backlinkSources);

    // 2-hop outer ring includes SecondHopA, SecondHopB, SecondHopInbound
    const ring2Titles = new Set(graph.ring2Nodes.map((n) => n.title));
    assert.deepEqual(
      ring2Titles,
      new Set(['SecondHopA', 'SecondHopB', 'SecondHopInbound'])
    );
  });

  it('caps 2-hop outer ring nodes at MAX_ASTROLABE_RING2_NODES (24) ranked by bridge relevance', () => {
    const docs: IndexedWikilinkDoc[] = [
      makeDoc("/TeRiRi's Home/Root.md", '[[Bridge1]] [[Bridge2]]'),
      makeDoc(
        "/TeRiRi's Home/Bridge1.md",
        Array.from({ length: 30 }, (_, i) => `[[Leaf${i}]]`).join(' ')
      ),
      makeDoc("/TeRiRi's Home/Bridge2.md", '[[Leaf0]] [[Leaf1]]'),
      ...Array.from({ length: 30 }, (_, i) =>
        makeDoc(`/TeRiRi's Home/Leaf${i}.md`, `Content of leaf ${i}`)
      ),
    ];

    const graph = buildWikilinkAstrolabeGraph("/TeRiRi's Home/Root.md", docs);
    assert.equal(graph.ring2Nodes.length, MAX_ASTROLABE_RING2_NODES);
    assert.equal(graph.counts.ring2, 24);

    // Leaf0 and Leaf1 are linked by BOTH Bridge1 and Bridge2, so they must survive the cap
    const titles = new Set(graph.ring2Nodes.map((n) => n.title));
    assert.ok(titles.has('Leaf0'));
    assert.ok(titles.has('Leaf1'));
  });

  it('filters by relation type and toggles 2-hop outer ring cleanly', () => {
    const docs: IndexedWikilinkDoc[] = [
      makeDoc("/TeRiRi's Home/A.md", '[[B]] [[MissingX]]'),
      makeDoc("/TeRiRi's Home/B.md", '[[C]]'),
      makeDoc("/TeRiRi's Home/C.md", 'Leaf'),
    ];

    const graph = buildWikilinkAstrolabeGraph("/TeRiRi's Home/A.md", docs);
    const allWith2Hop = filterAstrolabeGraph(graph, 'all', true);
    assert.equal(allWith2Hop.visibleNodes.length, 4); // A, B, MissingX, C

    const allWithout2Hop = filterAstrolabeGraph(graph, 'all', false);
    assert.equal(allWithout2Hop.visibleNodes.length, 3); // A, B, MissingX
    assert.equal(
      allWithout2Hop.visibleEdges.some((e) => e.hop === 2),
      false
    );

    const missingOnly = filterAstrolabeGraph(graph, 'missing', true);
    assert.equal(missingOnly.visibleNodes.length, 2); // A, MissingX
    assert.equal(missingOnly.visibleEdges.length, 1);
  });

  it('handles isolated documents and null center path gracefully', () => {
    const empty = buildWikilinkAstrolabeGraph(null, []);
    assert.equal(empty.centerNode, null);
    assert.equal(empty.allNodes.length, 0);

    const isolated = buildWikilinkAstrolabeGraph("/TeRiRi's Home/Solo.md", [
      makeDoc("/TeRiRi's Home/Solo.md", 'No links here.'),
    ]);
    assert.ok(isolated.centerNode);
    assert.equal(isolated.ring1Nodes.length, 0);
    assert.equal(isolated.ring2Nodes.length, 0);
    assert.equal(isolated.edges.length, 0);
  });
});

describe('Optical Wikilink Astrolabe: 8-theme optical tokens & magnetic physics', () => {
  it('defines complete dark/light symmetric optical tokens across all 8 built-in palettes', () => {
    const presets: readonly ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];
    const relations = ['center', 'mutual', 'outbound', 'inbound', 'missing', 'two-hop'] as const;

    for (const mode of ['dark', 'light'] as const) {
      for (const preset of presets) {
        const tokens = ASTROLABE_THEME_TOKENS[mode][preset];
        assert.equal(getAstrolabeThemeTokens(mode === 'dark', preset), tokens);

        assert.match(tokens.bezelStart, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.bezelMid, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.bezelEnd, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.discCenter, /^#[0-9A-Fa-f]{6}$/);
        assert.match(tokens.centerCore, /^#[0-9A-Fa-f]{6}$/);
        assert.ok(tokens.fresnelRim.length > 0);
        assert.ok(tokens.tickMajor.length > 0);
        assert.ok(tokens.reticle.length > 0);
        assert.ok(tokens.chassisOuter.length > 0);
        assert.match(tokens.screwHead, /^#[0-9A-Fa-f]{6}$/);
        assert.ok(tokens.innerShadow.length > 0);
        assert.ok(tokens.causticRim.length > 0);
        assert.ok(tokens.alidadeStroke.length > 0);
        assert.match(tokens.alidadeGlow, /^#[0-9A-Fa-f]{6}$/);

        for (const rel of relations) {
          assert.ok(getRelationColor(rel, tokens).length > 0);
          assert.ok(getRelationSoftBg(rel, tokens).length > 0);
        }
      }
    }

    // Dark vs light discs should be genuinely distinct (dark vs light symmetry)
    assert.notEqual(
      ASTROLABE_THEME_TOKENS.dark.aistudio.discCenter,
      ASTROLABE_THEME_TOKENS.light.aistudio.discCenter
    );
  });

  it('computes damped magnetic hover pull and zeroes displacement under reducedMotion', () => {
    const reduced = computeMagneticOffset(100, 100, 110, 100, true);
    assert.deepEqual(reduced, { dx: 0, dy: 0 });

    const outOfRange = computeMagneticOffset(100, 100, 300, 300, false);
    assert.deepEqual(outOfRange, { dx: 0, dy: 0 });

    const nearRight = computeMagneticOffset(100, 100, 114, 100, false);
    assert.ok(nearRight.dx > 0 && nearRight.dx <= 6);
    assert.equal(nearRight.dy, 0);
  });

  it('computes sapphire dome specular parallax & alidade azimuth degrees with clean reducedMotion fallback', () => {
    const neutral = computeAstrolabeDomeOptics(330, 110, 440, true);
    assert.deepEqual(neutral, { specularShiftX: 0, specularShiftY: 0, bezelParallaxDeg: 0 });

    const missingPtr = computeAstrolabeDomeOptics(null, null, 440, false);
    assert.deepEqual(missingPtr, { specularShiftX: 0, specularShiftY: 0, bezelParallaxDeg: 0 });

    const rightTop = computeAstrolabeDomeOptics(380, 60, 440, false);
    assert.ok(rightTop.specularShiftX > 0);
    assert.ok(rightTop.specularShiftY < 0);
    assert.ok(rightTop.bezelParallaxDeg > 0);

    // Azimuth: North (-PI/2) => 0°, East (0) => 90°, South (PI/2) => 180°, center => null
    const docs: IndexedWikilinkDoc[] = [
      makeDoc("/TeRiRi's Home/Center.md", '[[N1]] [[N2]] [[N3]] [[N4]]'),
      makeDoc("/TeRiRi's Home/N1.md", 'x'),
      makeDoc("/TeRiRi's Home/N2.md", 'x'),
      makeDoc("/TeRiRi's Home/N3.md", 'x'),
      makeDoc("/TeRiRi's Home/N4.md", 'x'),
    ];
    const graph = buildWikilinkAstrolabeGraph("/TeRiRi's Home/Center.md", docs);
    assert.equal(computeAlidadeAzimuthDeg(graph.centerNode), null);
    assert.equal(computeAlidadeAzimuthDeg(null), null);
    assert.equal(computeAlidadeAzimuthDeg(graph.ring1Nodes[0]), 0);
    assert.equal(computeAlidadeAzimuthDeg(graph.ring1Nodes[1]), 90);
    assert.equal(computeAlidadeAzimuthDeg(graph.ring1Nodes[2]), 180);
    assert.equal(computeAlidadeAzimuthDeg(graph.ring1Nodes[3]), 270);
  });
});

describe('Optical Wikilink Astrolabe: non-persistent & lazy chunk guardrails', () => {
  it('defaults expWikilinkAstrolabe to false in DEFAULT_EDITOR_PREFS and useEditorStateAndPrefs', () => {
    assert.equal(DEFAULT_EDITOR_PREFS.experimental.expWikilinkAstrolabe, false);
    const prefsSrc = readSrc('src/hooks/useEditorStateAndPrefs.ts');
    assert.match(
      prefsSrc,
      /safeGetItem\('teriri_exp_wikilink_astrolabe'\)\s*===\s*'true'/
    );
    assert.match(
      prefsSrc,
      /\['teriri_exp_wikilink_astrolabe',\s*String\(expWikilinkAstrolabe\)\]/
    );
    assert.match(
      prefsSrc,
      /if\s*\(!expWikilinkAstrolabe\)\s*\{\s*setAstrolabeShowcaseOpen\(false\);/
    );
  });

  it('isolates SVG and graph helpers behind React.lazy and keeps App.tsx free of static astrolabe imports', () => {
    const shellSrc = readSrc('src/components/WikilinkAstrolabe.tsx');
    const appSrc = readSrc('src/App.tsx');

    assert.match(
      shellSrc,
      /lazy\(\(\)\s*=>[\s\S]*import\('\.\/optical\/WikilinkAstrolabeDialog'\)/
    );
    assert.match(shellSrc, /<Suspense fallback=\{null\}>/);
    assert.doesNotMatch(shellSrc, /WikilinkAstrolabeSvg/);
    assert.doesNotMatch(shellSrc, /wikilinkAstrolabeHelpers/);
    assert.doesNotMatch(appSrc, /wikilinkAstrolabeHelpers/);
    assert.doesNotMatch(appSrc, /WikilinkAstrolabeDialog/);
  });

  it('registers summon-wikilink-astrolabe in commandRegistry with mutual exclusion and adds zero persistent topbar/statusbar buttons', () => {
    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    assert.match(registrySrc, /id:\s*'summon-wikilink-astrolabe'/);
    assert.match(registrySrc, /光学双链星盘仪/);
    assert.match(registrySrc, /setWordGoalShowcaseOpen\(false\)/);
    assert.match(registrySrc, /setFocusPrismShowcaseOpen\(false\)/);
    assert.match(registrySrc, /setAstrolabeShowcaseOpen\(false\)/);

    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    const statusSrc = readSrc('src/components/statusBar/StatusBarMetadata.tsx');
    assert.doesNotMatch(topBarSrc, /astrolabe/i);
    assert.doesNotMatch(statusSrc, /status-summon-astrolabe/);
    assert.doesNotMatch(statusSrc, /WikilinkAstrolabe/);
  });

  it('uses centralized Z_CLASS.modal, panel surface, FLOATING_RADIUS_CLASSES.panel, tabular-nums, and reducedMotion degradation in dialog & SVG', () => {
    const dialogSrc = readSrc('src/components/optical/WikilinkAstrolabeDialog.tsx');
    const svgSrc = readSrc('src/components/optical/WikilinkAstrolabeSvg.tsx');

    assert.match(dialogSrc, /Z_CLASS\.modal/);
    assert.match(dialogSrc, /getSurfaceClass\('panel',\s*darkMode\)/);
    assert.match(dialogSrc, /FLOATING_RADIUS_CLASSES\.panel/);
    assert.match(dialogSrc, /font-editorial-mono tabular-nums/);
    assert.match(dialogSrc, /SmoothSwap/);
    assert.match(dialogSrc, /layoutId="astrolabeFilterActivePill"/);
    assert.match(dialogSrc, /data-testid="astrolabe-azimuth-readout"/);
    assert.match(svgSrc, /getOpticalBeamTransition\(reducedMotion,\s*animDurationScale\)/);
    assert.match(svgSrc, /computeMagneticOffset/);
    assert.match(svgSrc, /computeAstrolabeDomeOptics/);
    assert.match(svgSrc, /computeAlidadeAzimuthDeg/);
    assert.match(svgSrc, /data-testid="astrolabe-chassis"/);
    assert.match(svgSrc, /data-testid="astrolabe-bezel-ring"/);
    assert.match(svgSrc, /data-testid="astrolabe-glass-dome"/);
    assert.match(svgSrc, /data-testid="astrolabe-alidade"/);
    assert.doesNotMatch(svgSrc, /requestAnimationFrame/);
  });
});
