import type { StoryGraph, GraphNode, GraphEdge } from './graph.js';
import { collectVariables, validateCondition } from './expression.js';

/** 图校验问题。技术方案 §3.3；target-compat 为导出目标兼容性告警（技术方案 §6.1 validate） */
export type GraphIssue =
  | { level: 'error'; kind: 'dead-end' | 'unreachable' | 'dangling-edge' | 'bad-condition'; nodeId: string }
  | { level: 'warning'; kind: 'ending-coverage' | 'unused-variable' | 'target-compat'; detail: string };

/** 图校验器接口。技术方案 §3.3 */
export interface GraphValidator {
  validate(g: StoryGraph): GraphIssue[];
}

/**
 * 默认图校验器：编辑器实时红线提示 + 导出前强制检查。
 * 约定 nodes[0] 为入口节点。
 */
export class DefaultGraphValidator implements GraphValidator {
  validate(g: StoryGraph): GraphIssue[] {
    const issues: GraphIssue[] = [];
    const nodeById = new Map<string, GraphNode>(g.nodes.map((n) => [n.id, n]));
    const edgeById = new Map<string, GraphEdge>(g.edges.map((e) => [e.id, e]));

    // ---- dangling-edge：边端点指向不存在的节点 ----
    for (const e of g.edges) {
      if (!nodeById.has(e.from) || !nodeById.has(e.to)) {
        issues.push({ level: 'error', kind: 'dangling-edge', nodeId: nodeById.has(e.from) ? e.from : e.to });
      }
    }
    // ---- dangling-edge：toEdgeId 引用不存在的边，或引用的边不从本节点出发 ----
    const refBroken = (nodeId: string, toEdgeId: string): boolean => {
      const edge = edgeById.get(toEdgeId);
      return !edge || edge.from !== nodeId;
    };
    for (const n of g.nodes) {
      if (n.type === 'choice') {
        for (const opt of n.options) {
          if (refBroken(n.id, opt.toEdgeId)) issues.push({ level: 'error', kind: 'dangling-edge', nodeId: n.id });
        }
      } else if (n.type === 'branch') {
        for (const rule of n.conditions) {
          if (refBroken(n.id, rule.toEdgeId)) issues.push({ level: 'error', kind: 'dangling-edge', nodeId: n.id });
        }
      }
    }

    // ---- bad-condition：branch 条件与边上 condition 的语法校验 ----
    for (const n of g.nodes) {
      if (n.type === 'branch') {
        for (const rule of n.conditions) {
          if (validateCondition(rule.expr) !== null) {
            issues.push({ level: 'error', kind: 'bad-condition', nodeId: n.id });
          }
        }
      }
    }
    for (const e of g.edges) {
      if (e.condition !== undefined && validateCondition(e.condition) !== null) {
        issues.push({ level: 'error', kind: 'bad-condition', nodeId: e.from });
      }
    }

    // ---- dead-end：非结局节点没有任何出边 ----
    const outgoing = new Map<string, GraphEdge[]>();
    for (const e of g.edges) {
      const list = outgoing.get(e.from) ?? [];
      list.push(e);
      outgoing.set(e.from, list);
    }
    for (const n of g.nodes) {
      if (n.type === 'ending') continue;
      if ((outgoing.get(n.id) ?? []).length === 0) {
        issues.push({ level: 'error', kind: 'dead-end', nodeId: n.id });
      }
    }

    // ---- unreachable：从入口（nodes[0]）出发不可达的节点 ----
    const entry = g.nodes[0];
    const reachable = new Set<string>();
    if (entry) {
      const queue = [entry.id];
      reachable.add(entry.id);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const e of outgoing.get(cur) ?? []) {
          if (nodeById.has(e.to) && !reachable.has(e.to)) {
            reachable.add(e.to);
            queue.push(e.to);
          }
        }
      }
      for (const n of g.nodes) {
        if (!reachable.has(n.id)) issues.push({ level: 'error', kind: 'unreachable', nodeId: n.id });
      }
    }

    // ---- ending-coverage（warning）：无结局节点 / 存在不可达结局 ----
    const endings = g.nodes.filter((n) => n.type === 'ending');
    if (endings.length === 0) {
      issues.push({ level: 'warning', kind: 'ending-coverage', detail: 'graph has no ending node' });
    } else {
      const unreachableEndings = endings.filter((n) => entry && !reachable.has(n.id));
      if (unreachableEndings.length > 0) {
        issues.push({
          level: 'warning',
          kind: 'ending-coverage',
          detail: `endings not reachable from entry: ${unreachableEndings.map((n) => n.id).join(', ')}`,
        });
      }
    }

    // ---- unused-variable（warning）：声明但从未在 ops / effects / 条件表达式中使用 ----
    const used = new Set<string>();
    for (const n of g.nodes) {
      if (n.type === 'setVar') for (const op of n.ops) used.add(op.var);
      else if (n.type === 'choice') for (const opt of n.options) for (const op of opt.effects) used.add(op.var);
      else if (n.type === 'branch') for (const rule of n.conditions) for (const v of collectVariables(rule.expr)) used.add(v);
    }
    for (const e of g.edges) {
      if (e.condition !== undefined) for (const v of collectVariables(e.condition)) used.add(v);
    }
    for (const def of g.variables) {
      if (!used.has(def.name)) {
        issues.push({
          level: 'warning',
          kind: 'unused-variable',
          detail: `variable "${def.name}" is declared but never used`,
        });
      }
    }

    return issues;
  }
}

/** 便捷单例与函数式入口 */
export const graphValidator: GraphValidator = new DefaultGraphValidator();

export function validateGraph(g: StoryGraph): GraphIssue[] {
  return graphValidator.validate(g);
}
