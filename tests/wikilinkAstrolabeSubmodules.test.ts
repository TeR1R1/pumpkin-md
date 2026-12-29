import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { extractWikilinksFromContent } from '../src/utils/wikilinkHelpers';
import * as astrolabeFacade from '../src/utils/wikilinkAstrolabeHelpers';
import {
  buildWikilinkAstrolabeGraph,
  computeCurvedControlPoint,
  getAstrolabeEdgeCurvature,
} from '../src/utils/wikilinkAstrolabe/graphBuilder';
import {
  ASTROLABE_THEME_TOKENS,
  getAstrolabeThemeTokens,
  getRelationColor,
  getRelationSoftBg,
} from '../src/utils/wikilinkAstrolabe/themeTokens';
import {
  computeAlidadeAzimuthDeg,
  computeAstrolabeDomeOptics,
  computeMagneticOffset,
  filterAstrolabeGraph,
  getAstrolabeNodeDomId,
  resolveAstrolabeKeyAction,
  unwrapShortestAngleDeg,
} from '../src/utils/wikilinkAstrolabe/interactionOptics';
import {
  ASTROLABE_CENTER,
  ASTROLABE_FILTER_OPTIONS,
  ASTROLABE_RELATION_LABELS,
  ASTROLABE_RING1_RADIUS,
  ASTROLABE_RING2_RADIUS,
  ASTROLABE_SVG_SIZE,
  MAX_ASTROLABE_RING2_NODES,
  type IndexedWikilinkDoc,
} from '../src/utils/wikilinkAstrolabe/types';

const MODULE_FILES = [
  'src/utils/wikilinkAstrolabeHelpers.ts',
  'src/utils/wikilinkAstrolabe/types.ts',
  'src/utils/wikilinkAstrolabe/themeTokens.ts',
  'src/utils/wikilinkAstrolabe/graphBuilder.ts',
  'src/utils/wikilinkAstrolabe/interactionOptics.ts',
] as const;

function readRel(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
}

function makeDoc(docPath: string, content: string): IndexedWikilinkDoc {
  return {
    path: docPath,
    links: extractWikilinksFromContent(content),
  };
}

describe('双链星盘辅助子模块拆分契约与结构守卫', () => {
  it('门面与 4 个子模块均低于 450 行且零显式 any', () => {
    for (const relPath of MODULE_FILES) {
      const content = readRel(relPath);
      const lineCount = content.split(/\r?\n/).length;
      assert.ok(
        lineCount < 450,
        `${relPath} 行数为 ${lineCount}，超出 450 行上限`
      );
      assert.doesNotMatch(
        content,
        /:\s*any\b|\bas\s+any\b|<any>/,
        `${relPath} 不得包含显式 any`
      );
    }
  });

  it('子模块之间严格无循环依赖，门面为纯再导出层', () => {
    const importRe = /from\s+['"]([^'"]+)['"]/g;
    const graph = new Map<string, string[]>();

    for (const relPath of MODULE_FILES) {
      const content = readRel(relPath);
      const dir = path.dirname(relPath);
      const deps: string[] = [];
      let match: RegExpExecArray | null;
      while ((match = importRe.exec(content)) !== null) {
        const spec = match[1];
        if (!spec.startsWith('.')) continue;
        const resolved = path.posix
          .normalize(path.posix.join(dir, `${spec}.ts`))
          .replace(/\.ts\.ts$/, '.ts');
        if (MODULE_FILES.includes(resolved as (typeof MODULE_FILES)[number])) {
          deps.push(resolved);
        }
      }
      graph.set(relPath, deps);
    }

    // DFS 环检测
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const dfs = (node: string) => {
      assert.ok(!visiting.has(node), `检测到循环依赖：${node}`);
      if (visited.has(node)) return;
      visiting.add(node);
      for (const next of graph.get(node) ?? []) {
        dfs(next);
      }
      visiting.delete(node);
      visited.add(node);
    };
    for (const relPath of MODULE_FILES) {
      dfs(relPath);
    }

    // 门面文件不包含任何函数或常量定义，仅做纯再导出
    const facadeSrc = readRel('src/utils/wikilinkAstrolabeHelpers.ts');
    assert.doesNotMatch(facadeSrc, /\bfunction\b|\bconst\b|\binterface\b|\bclass\b/);
  });

  it('门面完整保留所有运行时导出符号并与子模块引用严格一致', () => {
    assert.equal(astrolabeFacade.ASTROLABE_SVG_SIZE, ASTROLABE_SVG_SIZE);
    assert.equal(astrolabeFacade.ASTROLABE_CENTER, ASTROLABE_CENTER);
    assert.equal(astrolabeFacade.ASTROLABE_RING1_RADIUS, ASTROLABE_RING1_RADIUS);
    assert.equal(astrolabeFacade.ASTROLABE_RING2_RADIUS, ASTROLABE_RING2_RADIUS);
    assert.equal(astrolabeFacade.MAX_ASTROLABE_RING2_NODES, MAX_ASTROLABE_RING2_NODES);
    assert.equal(astrolabeFacade.ASTROLABE_FILTER_OPTIONS, ASTROLABE_FILTER_OPTIONS);
    assert.equal(astrolabeFacade.ASTROLABE_RELATION_LABELS, ASTROLABE_RELATION_LABELS);
    assert.equal(astrolabeFacade.ASTROLABE_THEME_TOKENS, ASTROLABE_THEME_TOKENS);
    assert.equal(astrolabeFacade.getAstrolabeThemeTokens, getAstrolabeThemeTokens);
    assert.equal(astrolabeFacade.getRelationColor, getRelationColor);
    assert.equal(astrolabeFacade.getRelationSoftBg, getRelationSoftBg);
    assert.equal(astrolabeFacade.getAstrolabeEdgeCurvature, getAstrolabeEdgeCurvature);
    assert.equal(astrolabeFacade.computeCurvedControlPoint, computeCurvedControlPoint);
    assert.equal(astrolabeFacade.buildWikilinkAstrolabeGraph, buildWikilinkAstrolabeGraph);
    assert.equal(astrolabeFacade.filterAstrolabeGraph, filterAstrolabeGraph);
    assert.equal(astrolabeFacade.computeMagneticOffset, computeMagneticOffset);
    assert.equal(astrolabeFacade.computeAstrolabeDomeOptics, computeAstrolabeDomeOptics);
    assert.equal(astrolabeFacade.computeAlidadeAzimuthDeg, computeAlidadeAzimuthDeg);
    assert.equal(astrolabeFacade.unwrapShortestAngleDeg, unwrapShortestAngleDeg);
    assert.equal(astrolabeFacade.getAstrolabeNodeDomId, getAstrolabeNodeDomId);
    assert.equal(astrolabeFacade.resolveAstrolabeKeyAction, resolveAstrolabeKeyAction);
  });

  it('拆分后的图谱构建器在二跳同锚点角距松弛与贝塞尔控制点计算上保持严格数值精度', () => {
    const docs: IndexedWikilinkDoc[] = [
      makeDoc("/TeRiRi's Home/Root.md", '[[Anchor]]'),
      makeDoc("/TeRiRi's Home/Anchor.md", '[[LeafA]] [[LeafB]] [[LeafC]]'),
      makeDoc("/TeRiRi's Home/LeafA.md", 'A'),
      makeDoc("/TeRiRi's Home/LeafB.md", 'B'),
      makeDoc("/TeRiRi's Home/LeafC.md", 'C'),
    ];
    const graph = buildWikilinkAstrolabeGraph("/TeRiRi's Home/Root.md", docs);
    assert.equal(graph.ring1Nodes.length, 1);
    assert.equal(graph.ring2Nodes.length, 3);

    // 三个共享同一锚点的二跳节点应被对称展开且无重叠
    const angles = graph.ring2Nodes.map((n) => n.angleRad);
    assert.ok(angles[1] - angles[0] >= 0.31);
    assert.ok(angles[2] - angles[1] >= 0.31);

    // 1-hop 与 2-hop 边控制点与 computeCurvedControlPoint + getAstrolabeEdgeCurvature 严格一致
    const e1 = graph.edges.find((e) => e.hop === 1);
    assert.ok(e1);
    const expectedE1Ctrl = computeCurvedControlPoint(
      e1.fromX,
      e1.fromY,
      e1.toX,
      e1.toY,
      getAstrolabeEdgeCurvature(e1.relation, 1)
    );
    assert.equal(e1.controlX, expectedE1Ctrl.controlX);
    assert.equal(e1.controlY, expectedE1Ctrl.controlY);

    const e2 = graph.edges.find((e) => e.hop === 2);
    assert.ok(e2);
    const expectedE2Ctrl = computeCurvedControlPoint(
      e2.fromX,
      e2.fromY,
      e2.toX,
      e2.toY,
      getAstrolabeEdgeCurvature('two-hop', 2)
    );
    assert.equal(e2.controlX, expectedE2Ctrl.controlX);
    assert.equal(e2.controlY, expectedE2Ctrl.controlY);
  });
});
