import { z } from 'zod';

/** 变量运算：set / add / toggle。技术方案 §3.3 */
export const VariableOpSchema = z.object({
  var: z.string(),
  op: z.enum(['set', 'add', 'toggle']),
  value: z.union([z.number(), z.boolean(), z.string()]),
});
export type VariableOp = z.infer<typeof VariableOpSchema>;

/** 变量定义。技术方案 §3.3 */
export const VariableDefSchema = z.object({
  name: z.string(),
  type: z.enum(['number', 'bool', 'string']),
  initial: z.union([z.number(), z.boolean(), z.string()]),
});
export type VariableDef = z.infer<typeof VariableDefSchema>;

/** 选项分支的单个选项 */
export const ChoiceOptionSchema = z.object({
  text: z.string(),
  effects: z.array(VariableOpSchema),
  toEdgeId: z.string(),
});
export type ChoiceOption = z.infer<typeof ChoiceOptionSchema>;

/** 条件分流规则，expr 如 "affection.yuki >= 5" */
export const ConditionRuleSchema = z.object({
  expr: z.string(),
  toEdgeId: z.string(),
});
export type ConditionRule = z.infer<typeof ConditionRuleSchema>;

/** 五类图节点。技术方案 §3.3 */
export const GraphNodeSchema = z.discriminatedUnion('type', [
  z.object({ id: z.string(), type: z.literal('scene'), sceneId: z.string() }),
  z.object({
    id: z.string(),
    type: z.literal('choice'),
    prompt: z.string(),
    options: z.array(ChoiceOptionSchema),
  }),
  z.object({
    id: z.string(),
    type: z.literal('branch'),
    conditions: z.array(ConditionRuleSchema),
  }),
  z.object({
    id: z.string(),
    type: z.literal('setVar'),
    ops: z.array(VariableOpSchema),
  }),
  z.object({
    id: z.string(),
    type: z.literal('ending'),
    endingId: z.string(),
    title: z.string(),
  }),
]);
export type GraphNode = z.infer<typeof GraphNodeSchema>;

/**
 * 图边。技术方案 §3.3 为 { from, to, label?, condition? }；
 * 此处额外要求 id 字段——ChoiceOption.toEdgeId / ConditionRule.toEdgeId 需要按 id 引用边。
 */
export const GraphEdgeSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
  condition: z.string().optional(),
});
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

/**
 * 章节剧情图。技术方案 §3.3。
 * 约定：nodes[0] 为本章入口节点（起点）。
 */
export const StoryGraphSchema = z.object({
  chapterId: z.string(),
  nodes: z.array(GraphNodeSchema),
  edges: z.array(GraphEdgeSchema),
  variables: z.array(VariableDefSchema),
});
export type StoryGraph = z.infer<typeof StoryGraphSchema>;
