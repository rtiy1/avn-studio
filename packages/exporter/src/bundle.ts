import { join, resolve } from 'node:path';
import type { GraphIssue } from '@avn-studio/core';
import type { CompiledStory } from '@avn-studio/player';
import { h5Target, resolvePlayerBundle } from './targets/h5.js';
import { webgalTarget } from './targets/webgal.js';
import { renpyTarget } from './targets/renpy.js';
import { TargetRegistry } from './targets/registry.js';
import type { ExportResult } from './targets/types.js';

/** 打包选项（技术方案 §3.4；outDir 为本实现新增的输出目录参数） */
export interface BundleOptions {
  /** 导出目标 id（须已在 defaultTargetRegistry 注册），默认 'h5' */
  target?: string;
  compressImages: boolean; // png → webp（本期未实现，见 TODO）
  splitAssets: boolean; // 大于阈值时资产分包按章懒加载（本期未实现，见 TODO）
  /** 输出目录，默认 <cwd>/avn-export */
  outDir?: string;
}

export interface BundleContext {
  /** 资产相对路径 → 源文件绝对路径（compile 阶段收集） */
  assetSources: Record<string, string>;
  /** compile 阶段的 warning 级问题 */
  issues: GraphIssue[];
}

/** 内置目标注册表：默认注册 h5 / webgal；新导出目标（renpy/...）在此追加注册 */
export const defaultTargetRegistry = new TargetRegistry();
defaultTargetRegistry.register(h5Target);
defaultTargetRegistry.register(webgalTarget);
defaultTargetRegistry.register(renpyTarget);

/**
 * 组装导出产物（技术方案 §3.4 bundle / §6.1 插槽式目标）：
 * 按 opts.target 解析已注册的 ExportTarget → validate → emit。
 */
export async function bundleStory(
  story: CompiledStory,
  opts: BundleOptions,
  ctx: BundleContext,
): Promise<ExportResult> {
  const target = defaultTargetRegistry.resolve(opts.target ?? 'h5');
  // TODO(webp)：opts.compressImages 为 true 时将 png/jpg 转 webp 并改写 story.assets 后缀
  // TODO(splitAssets)：opts.splitAssets 为 true 时按章节拆分资产实现懒加载

  const targetIssues = target.validate(story);
  const errors = targetIssues.filter((i) => i.level === 'error');
  if (errors.length > 0) {
    throw new Error(`target "${target.id}" rejected the story: ${errors.length} blocking issue(s)`);
  }

  return target.emit(story, {
    outDir: resolve(opts.outDir ?? join(process.cwd(), 'avn-export')),
    includeAssets: true,
    assetSources: ctx.assetSources,
    issues: [...ctx.issues, ...targetIssues],
  });
}

export { resolvePlayerBundle };
export type { ExportResult };
