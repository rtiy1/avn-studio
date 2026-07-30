/**
 * H5 导出目标：CompiledStory → 零依赖可双击游玩的静态网页文件夹。
 * 产物结构（技术方案 §3.4 bundle）：
 *   outDir/
 *   ├── index.html   （内联 story，双击可玩）
 *   ├── player.js    （@avn-studio/player IIFE 单文件，MIT）
 *   ├── story.json
 *   └── assets/...
 */
import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { GraphIssue } from '@avn-studio/core';
import type { CompiledStory } from '@avn-studio/player';
import { renderIndexHtml } from '../html.js';
import type { ExportResult, ExportTarget, ExportTargetOptions } from './types.js';

const require = createRequire(import.meta.url);

/** 定位 @avn-studio/player 构建出的 IIFE 单文件产物 */
export function resolvePlayerBundle(): string {
  return require.resolve('@avn-studio/player/player.iife.js');
}

async function dirSize(path: string): Promise<number> {
  const entries = await readdir(path, { withFileTypes: true });
  let total = 0;
  for (const entry of entries) {
    const abs = join(path, entry.name);
    total += entry.isDirectory() ? await dirSize(abs) : (await stat(abs)).size;
  }
  return total;
}

export const h5Target: ExportTarget = {
  id: 'h5',
  displayName: 'H5 网页（零依赖，双击可玩）',

  /** H5 特有约束：入口章节必须已编入 graphs（否则 index.html 挂载后无处可跳） */
  validate(story: CompiledStory): GraphIssue[] {
    const issues: GraphIssue[] = [];
    if (!story.graphs[story.manifest.entryChapter]) {
      issues.push({ level: 'error', kind: 'dangling-edge', nodeId: story.manifest.entryChapter });
    }
    return issues;
  },

  async emit(story: CompiledStory, opts: ExportTargetOptions): Promise<ExportResult> {
    const outputDir = resolve(opts.outDir);
    await rm(outputDir, { recursive: true, force: true });
    await mkdir(outputDir, { recursive: true });

    await writeFile(join(outputDir, 'story.json'), JSON.stringify(story, null, 2), 'utf8');
    await cp(resolvePlayerBundle(), join(outputDir, 'player.js'));
    await writeFile(join(outputDir, 'index.html'), renderIndexHtml(story), 'utf8');

    if (opts.includeAssets) {
      for (const [rel, src] of Object.entries(opts.assetSources ?? {})) {
        const target = join(outputDir, story.assets[rel] ?? rel);
        await mkdir(dirname(target), { recursive: true });
        await cp(src, target);
      }
    }

    return { outputDir, sizeBytes: await dirSize(outputDir), issues: opts.issues ?? [] };
  },
};
