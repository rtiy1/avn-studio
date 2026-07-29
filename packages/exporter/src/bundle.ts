import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { GraphIssue } from '@avn-studio/core';
import type { CompiledStory } from '@avn-studio/player';

/** 打包选项（技术方案 §3.4；outDir 为本实现新增的输出目录参数） */
export interface BundleOptions {
  target: 'h5'; // P1 再加 'renpy' | 'pc'
  compressImages: boolean; // png → webp（本期未实现，见 TODO）
  splitAssets: boolean; // 大于阈值时资产分包按章懒加载（本期未实现，见 TODO）
  /** 输出目录，默认 <cwd>/avn-export */
  outDir?: string;
}

export interface ExportResult {
  outputDir: string;
  sizeBytes: number;
  issues: GraphIssue[];
}

export interface BundleContext {
  /** 资产相对路径 → 源文件绝对路径（compile 阶段收集） */
  assetSources: Record<string, string>;
  /** compile 阶段的 warning 级问题 */
  issues: GraphIssue[];
}

const require = createRequire(import.meta.url);

/** 定位 @avn-studio/player 构建出的 IIFE 单文件产物 */
export function resolvePlayerBundle(): string {
  return require.resolve('@avn-studio/player/player.iife.js');
}

/** JSON 内联进 <script> 时防止 </script> 提前闭合 */
function inlineJson(json: string): string {
  return json.replace(/<\//g, '<\\/');
}

function renderIndexHtml(story: CompiledStory): string {
  const title = story.manifest.title;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${escapeHtml(title)}</title>
<style>html,body{margin:0;height:100%;background:#000}#app{width:100%;height:100%}</style>
</head>
<body>
<div id="app"></div>
<script src="player.js"></script>
<script>
// 故事数据同时以 story.json 提供；此处内联以支持 file:// 双击直接游玩
window.__AVN_STORY__ = ${inlineJson(JSON.stringify(story))};
AVNPlayer.mount(document.getElementById('app'), window.__AVN_STORY__);
</script>
</body>
</html>
`;
}

function escapeHtml(s: string): string {
  return s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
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

/**
 * 组装导出目录（技术方案 §3.4 bundle）：
 *   outDir/
 *   ├── index.html   （内联 story，双击可玩）
 *   ├── player.js    （@avn-studio/player IIFE 单文件，MIT）
 *   ├── story.json
 *   └── assets/...
 */
export async function bundleStory(
  story: CompiledStory,
  opts: BundleOptions,
  ctx: BundleContext,
): Promise<ExportResult> {
  if (opts.target !== 'h5') throw new Error(`unsupported bundle target: ${String(opts.target)}`);
  // TODO(webp)：opts.compressImages 为 true 时将 png/jpg 转 webp 并改写 story.assets 后缀
  // TODO(splitAssets)：opts.splitAssets 为 true 时按章节拆分资产实现懒加载

  const outputDir = resolve(opts.outDir ?? join(process.cwd(), 'avn-export'));
  await rm(outputDir, { recursive: true, force: true });
  await mkdir(outputDir, { recursive: true });

  await writeFile(join(outputDir, 'story.json'), JSON.stringify(story, null, 2), 'utf8');
  await cp(resolvePlayerBundle(), join(outputDir, 'player.js'));
  await writeFile(join(outputDir, 'index.html'), renderIndexHtml(story), 'utf8');

  for (const [rel, src] of Object.entries(ctx.assetSources)) {
    const target = join(outputDir, story.assets[rel] ?? rel);
    await mkdir(dirname(target), { recursive: true });
    await cp(src, target);
  }

  return { outputDir, sizeBytes: await dirSize(outputDir), issues: ctx.issues };
}
