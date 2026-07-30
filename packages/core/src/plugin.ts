/**
 * 插件体系基础定义（技术方案 §7）：
 * 插件 = 一个包含 manifest.json 与入口模块的目录，按 type 挂接到宿主的四类扩展点。
 * 本文件只含类型与 manifest 校验（zod），加载与注册逻辑见 plugin-loader.ts。
 */
import { z } from 'zod';

/** 四类插件扩展点：AI 适配器 / 导出目标 / 风格预设 / 演出效果 */
export const PLUGIN_TYPES = ['adapter', 'export-target', 'style-preset', 'perform-effect'] as const;
export type PluginType = (typeof PLUGIN_TYPES)[number];

/** 插件目录下 manifest.json 的结构 */
export interface PluginManifest {
  id: string; // 唯一标识，如 'community/renpy-extended'
  name: string; // 显示名
  version: string; // semver
  type: PluginType;
  entry: string; // 入口文件相对路径（相对插件目录）
  description?: string;
  author?: string;
}

/** 加载后的插件实例（module 为动态 import 的入口模块） */
export interface PluginInstance {
  manifest: PluginManifest;
  enabled: boolean;
  module: unknown;
}

/** semver 主体（可带 -prerelease / +build），够 MVP 校验用 */
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?(?:\+[0-9A-Za-z][0-9A-Za-z.-]*)?$/;

export const PluginManifestSchema: z.ZodType<PluginManifest> = z.object({
  id: z.string().min(1, 'id 不能为空'),
  name: z.string().min(1, 'name 不能为空'),
  version: z.string().regex(SEMVER_RE, 'version 必须是 semver（如 1.0.0）'),
  type: z.enum(PLUGIN_TYPES),
  entry: z.string().min(1, 'entry 不能为空'),
  description: z.string().optional(),
  author: z.string().optional(),
});

/** 校验并返回 manifest；非法输入抛 ZodError */
export function parsePluginManifest(input: unknown): PluginManifest {
  return PluginManifestSchema.parse(input);
}
