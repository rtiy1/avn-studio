import type { CompiledStory } from '@avn-studio/player';
import { compileProject, CompileError, type CompileOutput } from './compile.js';
import { bundleStory, type BundleContext, type BundleOptions } from './bundle.js';
import type { ExportResult } from './targets/types.js';

/** 导出器接口。技术方案 §3.4 */
export interface Exporter {
  compile(projectDir: string): Promise<CompiledStory>; // 校验 + 资产收集 +（TODO）压缩
  bundle(story: CompiledStory, opts: BundleOptions): Promise<ExportResult>;
}

/**
 * 默认导出器：compile 产出的 story 附带的资产来源/告警在实例内部缓存，
 * bundle 时按 story 对象取回（保持 Exporter 接口签名与技术方案一致）。
 */
export function createExporter(): Exporter {
  const contexts = new WeakMap<CompiledStory, BundleContext>();
  return {
    async compile(projectDir: string): Promise<CompiledStory> {
      const output = await compileProject(projectDir);
      contexts.set(output.story, { assetSources: output.assetSources, issues: output.issues });
      return output.story;
    },
    async bundle(story: CompiledStory, opts: BundleOptions): Promise<ExportResult> {
      const ctx = contexts.get(story) ?? { assetSources: {}, issues: [] };
      return bundleStory(story, opts, ctx);
    },
  };
}

export { compileProject, CompileError, bundleStory };
export { defaultTargetRegistry } from './bundle.js';
export { TargetRegistry } from './targets/registry.js';
export { h5Target } from './targets/h5.js';
export { webgalTarget } from './targets/webgal.js';
export { renpyTarget } from './targets/renpy.js';
export type { ExportTarget, ExportTargetOptions } from './targets/types.js';
export { compileProjectInput, collectProjectIssues } from './compile-core.js';
export type { ChapterInput, ProjectInput, CompileCoreOutput } from './compile-core.js';
export { renderIndexHtml } from './html.js';
// 反向导入（技术方案 §6.4）：WebGAL / Ren'Py 工程 → 领域模型
export {
  detectEngine,
  detectEngineFromPaths,
  importRenpy,
  importRenpyFiles,
  importWebGAL,
  importWebGALFiles,
} from './importers/index.js';
export type { EngineKind, ImportReport, ImportResult, ImportSkippedLine } from './importers/index.js';
export type { BundleContext, BundleOptions, CompileOutput, CompiledStory, ExportResult };
