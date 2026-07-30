/**
 * 插槽式导出目标接口（技术方案 §6.1）：
 * 每个导出目标（h5 / webgal / renpy / ...）实现 ExportTarget 并注册到 TargetRegistry，
 * 社区贡献新的导出目标 = 实现本接口并注册。
 */
import type { GraphIssue } from '@avn-studio/core';
import type { CompiledStory } from '@avn-studio/player';

/** 导出结果（技术方案 §3.4；由各 target 的 emit 产出） */
export interface ExportResult {
  outputDir: string;
  sizeBytes: number;
  issues: GraphIssue[];
}

/** emit 阶段选项（技术方案 §6.1） */
export interface ExportTargetOptions {
  /** 产物输出目录（绝对路径） */
  outDir: string;
  /** 是否将项目资产复制进产物 */
  includeAssets: boolean;
  /** 资产相对路径 → 源文件绝对路径（compile 阶段收集；includeAssets 时据此复制） */
  assetSources?: Record<string, string>;
  /** compile 阶段的 warning 级问题（透传到 ExportResult.issues） */
  issues?: GraphIssue[];
}

/** 导出目标（技术方案 §6.1） */
export interface ExportTarget {
  /** 目标 id：'h5' | 'webgal' | 'renpy' | ... */
  id: string;
  displayName: string;
  /** 目标特有的约束检查（error 级问题会阻止 emit） */
  validate(story: CompiledStory): GraphIssue[];
  /** 生成目标产物 */
  emit(story: CompiledStory, opts: ExportTargetOptions): Promise<ExportResult>;
}
