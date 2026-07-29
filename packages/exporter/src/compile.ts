import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CharacterSchema,
  ProjectSchema,
  SceneSchema,
  StoryGraphSchema,
  graphValidator,
  type GraphIssue,
} from '@avn-studio/core';
import type { CompiledGraph, CompiledStory, Scene } from '@avn-studio/player';

/** 编译失败（存在 error 级校验问题或项目文件非法）时抛出，携带全部问题清单 */
export class CompileError extends Error {
  constructor(message: string, public readonly issues: GraphIssue[]) {
    super(message);
    this.name = 'CompileError';
  }
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/** 递归收集 assets/ 目录，产出「作品内相对路径 → 相对路径」索引与源文件绝对路径表 */
async function collectAssets(
  assetsDir: string,
  prefix: string,
): Promise<{ index: Record<string, string>; sources: Record<string, string> }> {
  const index: Record<string, string> = {};
  const sources: Record<string, string> = {};
  if (!(await exists(assetsDir))) return { index, sources };
  const entries = await readdir(assetsDir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = join(assetsDir, entry.name);
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      const sub = await collectAssets(abs, rel);
      Object.assign(index, sub.index);
      Object.assign(sources, sub.sources);
    } else {
      // TODO(webp)：图片压缩（png → webp）后此处改写目标路径后缀
      index[rel] = rel;
      sources[rel] = abs;
    }
  }
  return { index, sources };
}

export interface CompileOutput {
  story: CompiledStory;
  /** warning 级问题（error 级会直接抛 CompileError） */
  issues: GraphIssue[];
  /** 资产相对路径 → 源文件绝对路径（bundle 复制用） */
  assetSources: Record<string, string>;
}

/**
 * 编译项目文件夹 → 运行时数据（技术方案 §3.4 compile）：
 * 1. 校验每章 StoryGraph（复用 GraphValidator），存在 error 级问题时拒绝导出；
 * 2. 内联场景剧本到图（CompiledGraph.scenes）；
 * 3. 收集资产索引。
 */
export async function compileProject(projectDir: string): Promise<CompileOutput> {
  const project = ProjectSchema.parse(await readJson(join(projectDir, 'project.json')));

  // ---- 章节图 + 场景内联 ----
  const graphs: Record<string, CompiledGraph> = {};
  const allIssues: GraphIssue[] = [];
  const chaptersDir = join(projectDir, 'chapters');
  const chapterIds = (await exists(chaptersDir))
    ? (await readdir(chaptersDir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name)
    : [];
  if (!chapterIds.includes(project.entryChapter)) {
    throw new CompileError(`entry chapter "${project.entryChapter}" not found under chapters/`, []);
  }

  for (const chapterId of chapterIds) {
    const chapterDir = join(chaptersDir, chapterId);
    const graph = StoryGraphSchema.parse(await readJson(join(chapterDir, 'graph.json')));
    allIssues.push(...graphValidator.validate(graph));

    const scenes: Record<string, Scene> = {};
    const scenesDir = join(chapterDir, 'scenes');
    if (await exists(scenesDir)) {
      for (const file of await readdir(scenesDir)) {
        if (!file.endsWith('.json')) continue; // TODO：支持 scenes/*.yaml（人类可读格式）
        const scene = SceneSchema.parse(await readJson(join(scenesDir, file)));
        scenes[scene.id] = scene;
      }
    }
    // 图引用的场景必须都已内联
    for (const node of graph.nodes) {
      if (node.type === 'scene' && !scenes[node.sceneId]) {
        allIssues.push({ level: 'error', kind: 'dangling-edge', nodeId: node.id });
      }
    }
    graphs[chapterId] = { ...graph, scenes };
  }

  const errors = allIssues.filter((i) => i.level === 'error');
  if (errors.length > 0) {
    throw new CompileError(`project has ${errors.length} blocking issue(s), export refused`, allIssues);
  }

  // ---- 角色 ----
  const characters: CompiledStory['characters'] = {};
  const charactersDir = join(projectDir, 'characters');
  if (await exists(charactersDir)) {
    for (const file of await readdir(charactersDir)) {
      if (!file.endsWith('.json')) continue;
      const character = CharacterSchema.parse(await readJson(join(charactersDir, file)));
      characters[character.id] = {
        id: character.id,
        name: character.name,
        ...(character.portraits ? { portraits: character.portraits } : {}),
      };
    }
  }

  // ---- 资产索引 ----
  const { index: assets, assetSources } = await (async () => {
    const { index, sources } = await collectAssets(join(projectDir, 'assets'), 'assets');
    return { index, assetSources: sources };
  })();

  const story: CompiledStory = {
    manifest: {
      title: project.title,
      version: project.version,
      entryChapter: project.entryChapter,
      aigcLabel: project.aigcLabel,
    },
    graphs,
    assets,
    characters,
  };
  return { story, issues: allIssues, assetSources };
}
