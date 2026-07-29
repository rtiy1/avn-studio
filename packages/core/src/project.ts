import { z } from 'zod';

/** 角色卡：外貌/性格/口癖/声线/立绘引用（项目文件 characters/*.json） */
export const CharacterSchema = z.object({
  id: z.string(),
  name: z.string(),
  appearance: z.string().optional(),
  personality: z.string().optional(),
  catchphrase: z.string().optional(),
  voiceId: z.string().optional(),
  /** 表情名 → 立绘资产相对路径，如 { normal: "assets/portraits/yuki_normal.svg" } */
  portraits: z.record(z.string(), z.string()).optional(),
});
export type Character = z.infer<typeof CharacterSchema>;

/** 设定集（Story Bible）：世界观/时间线/自由条目 */
export const StoryBibleSchema = z.object({
  world: z.string().optional(),
  timeline: z.string().optional(),
  entries: z
    .array(z.object({ title: z.string(), content: z.string() }))
    .optional(),
});
export type StoryBible = z.infer<typeof StoryBibleSchema>;

/** 项目元信息（项目文件 project.json） */
export const ProjectSchema = z.object({
  title: z.string(),
  version: z.string().default('0.1.0'),
  /** 入口章节 id，对应 chapters/<id>/graph.json */
  entryChapter: z.string(),
  /** 导出时是否附加 AIGC 标识 */
  aigcLabel: z.boolean().default(true),
  /** 项目全局风格预设 id（用于文生图） */
  stylePresetId: z.string().optional(),
  bible: StoryBibleSchema.optional(),
});
export type Project = z.infer<typeof ProjectSchema>;
