import { z } from 'zod';

/**
 * 演出指令（不填走默认演出规则）。技术方案 §3.2
 * enter: none|fadeIn|slideLeft|slideRight|bounce；exit: none|fadeOut|slideLeft|slideRight；
 * transition（背景转场）: instant|fade|dissolve。均保留自由字符串以向后兼容。
 */
export const PerformSchema = z.object({
  position: z.enum(['left', 'center', 'right']).optional(),
  expression: z.string().optional(),
  enter: z.string().optional(),
  exit: z.string().optional(),
  bg: z.string().optional(), // 增量扩展：背景切换（素材相对路径），配合 transition 使用
  bgm: z.string().optional(),
  bgmLoop: z.boolean().optional(), // 增量扩展：BGM 是否循环（缺省视为循环）
  sfx: z.string().optional(),
  transition: z.string().optional(),
  /** 已生成配音的音频资产路径（TTS 产出，可选，向后兼容） */
  voice: z.string().optional(),
  /** 增量扩展：CG 事件图资产路径（全屏覆盖展示，可选，向后兼容） */
  cg: z.string().optional(),
});
export type Perform = z.infer<typeof PerformSchema>;

/** 剧本行：对白 / 旁白 / 舞台指示。技术方案 §3.2 */
export const LineSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('dialogue'),
    characterId: z.string(),
    text: z.string(),
    emotion: z.string().optional(),
    perform: PerformSchema.optional(),
  }),
  z.object({
    type: z.literal('narration'),
    text: z.string(),
  }),
  z.object({
    type: z.literal('direction'),
    note: z.string(), // 舞台指示（进场/切背景/音效），如 "bg assets/backgrounds/classroom.svg"
  }),
]);
export type Line = z.infer<typeof LineSchema>;

/** 场景剧本。技术方案 §3.2 */
export const SceneSchema = z.object({
  id: z.string(),
  title: z.string(),
  lines: z.array(LineSchema),
});
export type Scene = z.infer<typeof SceneSchema>;
