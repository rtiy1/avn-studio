/**
 * 编译核心（纯函数，无 Node API）：内存态项目数据 → CompiledStory。
 * Node 侧 compile.ts 负责读盘后委托本模块；浏览器端（apps/desktop）经
 * `@avn-studio/exporter/browser` 直接调用。
 */
import { graphValidator, type GraphIssue, type Character, type Project, type Scene, type StoryGraph } from '@avn-studio/core';
import type { CompiledGraph, CompiledStory, Scene as PlayerScene } from '@avn-studio/player';

/** 编译失败（存在 error 级校验问题或项目文件非法）时抛出，携带全部问题清单 */
export class CompileError extends Error {
  constructor(message: string, public readonly issues: GraphIssue[]) {
    super(message);
    this.name = 'CompileError';
  }
}

/** 单章输入：图 + 场景剧本 */
export interface ChapterInput {
  id: string;
  graph: StoryGraph;
  scenes: Scene[];
}

/** 内存态项目输入（与磁盘项目文件夹结构一一对应） */
export interface ProjectInput {
  project: Project;
  characters: Character[];
  chapters: ChapterInput[];
  /** 资产索引：作品内相对路径 → 打包产物内路径/可寻址 URL（默认空表） */
  assets?: Record<string, string>;
}

export interface CompileCoreOutput {
  story: CompiledStory;
  /** warning 级问题（error 级会直接抛 CompileError） */
  issues: GraphIssue[];
}

/**
 * 编译内存态项目 → 运行时数据（技术方案 §3.4 compile 的纯逻辑部分）：
 * 1. 校验每章 StoryGraph（复用 GraphValidator），存在 error 级问题时拒绝导出；
 * 2. 内联场景剧本到图（CompiledGraph.scenes）。
 */
export function compileProjectInput(input: ProjectInput): CompileCoreOutput {
  const { project } = input;
  const chapterIds = input.chapters.map((c) => c.id);
  if (!chapterIds.includes(project.entryChapter)) {
    throw new CompileError(`entry chapter "${project.entryChapter}" not found under chapters/`, []);
  }

  const graphs: Record<string, CompiledGraph> = {};
  const allIssues: GraphIssue[] = [];
  for (const chapter of input.chapters) {
    allIssues.push(...graphValidator.validate(chapter.graph));

    const scenes: Record<string, PlayerScene> = {};
    for (const scene of chapter.scenes) scenes[scene.id] = scene;
    // 图引用的场景必须都已内联
    for (const node of chapter.graph.nodes) {
      if (node.type === 'scene' && !scenes[node.sceneId]) {
        allIssues.push({ level: 'error', kind: 'dangling-edge', nodeId: node.id });
      }
    }
    graphs[chapter.id] = { ...chapter.graph, scenes };
  }

  const errors = allIssues.filter((i) => i.level === 'error');
  if (errors.length > 0) {
    throw new CompileError(`project has ${errors.length} blocking issue(s), export refused`, allIssues);
  }

  const characters: CompiledStory['characters'] = {};
  for (const character of input.characters) {
    characters[character.id] = {
      id: character.id,
      name: character.name,
      ...(character.portraits ? { portraits: character.portraits } : {}),
    };
  }

  const story: CompiledStory = {
    manifest: {
      title: project.title,
      version: project.version,
      entryChapter: project.entryChapter,
      aigcLabel: project.aigcLabel,
    },
    graphs,
    assets: input.assets ?? {},
    characters,
  };
  return { story, issues: allIssues };
}

/**
 * 与编译解耦的校验入口：返回全部问题（含 error 级），不抛错。
 * 供编辑器导出前展示问题清单使用。
 */
export function collectProjectIssues(input: ProjectInput): GraphIssue[] {
  const issues: GraphIssue[] = [];
  for (const chapter of input.chapters) {
    issues.push(...graphValidator.validate(chapter.graph));
    const sceneIds = new Set(chapter.scenes.map((s) => s.id));
    for (const node of chapter.graph.nodes) {
      if (node.type === 'scene' && !sceneIds.has(node.sceneId)) {
        issues.push({ level: 'error', kind: 'dangling-edge', nodeId: node.id });
      }
    }
  }
  return issues;
}
