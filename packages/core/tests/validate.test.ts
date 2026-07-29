import { describe, it, expect } from 'vitest';
import { validateGraph, DefaultGraphValidator } from '../src/validate.js';
import type { StoryGraph } from '../src/graph.js';

/** 合法基准图：scene → choice → scene → branch → 2 endings */
function validGraph(): StoryGraph {
  return {
    chapterId: 'ch01',
    nodes: [
      { id: 'n1', type: 'scene', sceneId: 's1' },
      {
        id: 'n2',
        type: 'choice',
        prompt: '要一起回家吗？',
        options: [
          { text: '一起走', effects: [{ var: 'affection.yuki', op: 'add', value: 1 }], toEdgeId: 'e2a' },
          { text: '先走一步', effects: [], toEdgeId: 'e2b' },
        ],
      },
      { id: 'n3', type: 'scene', sceneId: 's2' },
      {
        id: 'n4',
        type: 'branch',
        conditions: [
          { expr: 'affection.yuki >= 1', toEdgeId: 'e4a' },
          { expr: 'affection.yuki < 1', toEdgeId: 'e4b' },
        ],
      },
      { id: 'n5', type: 'ending', endingId: 'good', title: '好结局' },
      { id: 'n6', type: 'ending', endingId: 'bad', title: '普通结局' },
    ],
    edges: [
      { id: 'e1', from: 'n1', to: 'n2' },
      { id: 'e2a', from: 'n2', to: 'n3' },
      { id: 'e2b', from: 'n2', to: 'n3' },
      { id: 'e3', from: 'n3', to: 'n4' },
      { id: 'e4a', from: 'n4', to: 'n5' },
      { id: 'e4b', from: 'n4', to: 'n6' },
    ],
    variables: [{ name: 'affection.yuki', type: 'number', initial: 0 }],
  };
}

describe('GraphValidator', () => {
  it('reports no issues for a valid graph', () => {
    expect(validateGraph(validGraph())).toEqual([]);
  });

  it('is exposed as a GraphValidator implementation', () => {
    const v = new DefaultGraphValidator();
    expect(v.validate(validGraph())).toEqual([]);
  });

  it('detects dead-end (non-ending node without outgoing edge)', () => {
    const g = validGraph();
    g.edges = g.edges.filter((e) => e.id !== 'e3'); // n3 没有出边了
    const issues = validateGraph(g);
    expect(issues).toContainEqual({ level: 'error', kind: 'dead-end', nodeId: 'n3' });
  });

  it('detects unreachable nodes', () => {
    const g = validGraph();
    g.nodes.push({ id: 'n7', type: 'scene', sceneId: 's_orphan' });
    g.nodes.push({ id: 'n8', type: 'ending', endingId: 'secret', title: '隐藏结局' });
    g.edges.push({ id: 'e7', from: 'n7', to: 'n8' });
    const issues = validateGraph(g);
    expect(issues).toContainEqual({ level: 'error', kind: 'unreachable', nodeId: 'n7' });
    expect(issues).toContainEqual({ level: 'error', kind: 'unreachable', nodeId: 'n8' });
  });

  it('detects dangling edges (edge endpoints missing)', () => {
    const g = validGraph();
    g.edges.push({ id: 'eX', from: 'n1', to: 'nope' });
    const issues = validateGraph(g);
    expect(issues.some((i) => i.level === 'error' && i.kind === 'dangling-edge')).toBe(true);
  });

  it('detects dangling toEdgeId references from choice/branch nodes', () => {
    const g = validGraph();
    const choice = g.nodes.find((n) => n.id === 'n2');
    if (choice?.type !== 'choice') throw new Error('unexpected');
    choice.options[0]!.toEdgeId = 'missing-edge';
    const issues = validateGraph(g);
    expect(issues).toContainEqual({ level: 'error', kind: 'dangling-edge', nodeId: 'n2' });
  });

  it('detects bad-condition on branch nodes and edge conditions', () => {
    const g = validGraph();
    const branch = g.nodes.find((n) => n.id === 'n4');
    if (branch?.type !== 'branch') throw new Error('unexpected');
    branch.conditions[0]!.expr = 'affection.yuki >='; // 非法
    g.edges[0]!.condition = '((broken'; // 非法
    const issues = validateGraph(g);
    expect(issues).toContainEqual({ level: 'error', kind: 'bad-condition', nodeId: 'n4' });
    expect(issues).toContainEqual({ level: 'error', kind: 'bad-condition', nodeId: 'n1' });
  });

  it('warns about ending coverage when no ending exists', () => {
    const g = validGraph();
    // 把两个结局换成普通场景（并补出边避免只测 dead-end）
    g.nodes = g.nodes.map((n) => (n.type === 'ending' ? { id: n.id, type: 'scene' as const, sceneId: 's_x' } : n));
    g.edges.push({ id: 'e5', from: 'n5', to: 'n1' });
    g.edges.push({ id: 'e6', from: 'n6', to: 'n1' });
    const issues = validateGraph(g);
    expect(issues.some((i) => i.level === 'warning' && i.kind === 'ending-coverage')).toBe(true);
  });

  it('warns about unreachable endings via ending-coverage', () => {
    const g = validGraph();
    g.nodes.push({ id: 'n9', type: 'ending', endingId: 'lost', title: '迷失结局' });
    const issues = validateGraph(g);
    const warning = issues.find((i) => i.level === 'warning' && i.kind === 'ending-coverage');
    expect(warning).toBeDefined();
    expect(warning && 'detail' in warning ? warning.detail : '').toContain('n9');
  });

  it('warns about unused variables', () => {
    const g = validGraph();
    g.variables.push({ name: 'neverUsed', type: 'bool', initial: false });
    const issues = validateGraph(g);
    expect(issues).toContainEqual({
      level: 'warning',
      kind: 'unused-variable',
      detail: 'variable "neverUsed" is declared but never used',
    });
    // 已使用的变量不应误报
    expect(issues.filter((i) => i.kind === 'unused-variable')).toHaveLength(1);
  });
});
