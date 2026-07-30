/**
 * 反向导入类型（技术方案 §6.4）：外部引擎工程 → 领域模型。
 * 支持子集：对白、分支选项、简单变量/条件、场景跳转、立绘/背景/BGM 指令；
 * 不支持的语法逐行记入 report.skipped，由用户导入后手动处理。
 */
import type { Character, Project, Scene, StoryGraph } from '@avn-studio/core';

/** 被跳过的不支持语法（定位到原始文件与行号，便于用户对照工程手动补齐） */
export interface ImportSkippedLine {
  file: string;
  /** 1-based 行号 */
  line: number;
  content: string;
  reason: string;
}

/** 导入报告：skipped 为逐行跳过明细，warnings 为全局性提示（如目标文件缺失） */
export interface ImportReport {
  skipped: ImportSkippedLine[];
  warnings: string[];
}

/** 导入结果：单章图 + 场景剧本 + 引用到的资产相对路径（资产文件本身不随导入复制） */
export interface ImportResult {
  project: Project;
  graphs: StoryGraph[];
  scenes: Scene[];
  assets: string[];
  report: ImportReport;
  /** 从对白说话人 / define Character 收集的角色卡（附加信息，接口消费方可选用） */
  characters?: Character[];
}

/** detectEngine 识别结果 */
export type EngineKind = 'webgal' | 'renpy' | 'unknown';
