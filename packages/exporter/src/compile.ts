import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CharacterSchema,
  ProjectSchema,
  SceneSchema,
  StoryGraphSchema,
  type Character,
  type GraphIssue,
  type Scene,
} from '@avn-studio/core';
import type { CompiledStory } from '@avn-studio/player';
import { CompileError, compileProjectInput, type ChapterInput } from './compile-core.js';

export { CompileError };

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
 * 读盘 + Zod 校验后委托 compile-core（纯逻辑：图校验、场景内联）。
 */
export async function compileProject(projectDir: string): Promise<CompileOutput> {
  const project = ProjectSchema.parse(await readJson(join(projectDir, 'project.json')));

  // ---- 章节图 + 场景 ----
  const chaptersDir = join(projectDir, 'chapters');
  const chapterIds = (await exists(chaptersDir))
    ? (await readdir(chaptersDir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name)
    : [];

  const chapters: ChapterInput[] = [];
  for (const chapterId of chapterIds) {
    const chapterDir = join(chaptersDir, chapterId);
    const graph = StoryGraphSchema.parse(await readJson(join(chapterDir, 'graph.json')));

    const scenes: Scene[] = [];
    const scenesDir = join(chapterDir, 'scenes');
    if (await exists(scenesDir)) {
      for (const file of await readdir(scenesDir)) {
        if (!file.endsWith('.json')) continue; // TODO：支持 scenes/*.yaml（人类可读格式）
        scenes.push(SceneSchema.parse(await readJson(join(scenesDir, file))));
      }
    }
    chapters.push({ id: chapterId, graph, scenes });
  }

  // ---- 角色 ----
  const characters: Character[] = [];
  const charactersDir = join(projectDir, 'characters');
  if (await exists(charactersDir)) {
    for (const file of await readdir(charactersDir)) {
      if (!file.endsWith('.json')) continue;
      characters.push(CharacterSchema.parse(await readJson(join(charactersDir, file))));
    }
  }

  // ---- 资产索引 ----
  const { index: assets, sources: assetSources } = await collectAssets(join(projectDir, 'assets'), 'assets');

  const { story, issues } = compileProjectInput({ project, characters, chapters, assets });
  return { story, issues, assetSources };
}
