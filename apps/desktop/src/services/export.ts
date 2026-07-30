import { strToU8, zipSync } from 'fflate';
import {
  CompileError,
  collectProjectIssues,
  compileProjectInput,
  renderIndexHtml,
  type ProjectInput,
} from '@avn-studio/exporter/browser';
import type { CompiledStory } from '@avn-studio/player';
import type { GraphIssue } from '@avn-studio/core';
// Vite 把 player IIFE 单文件当字符串内联（导出 zip 与预览共用同一运行时）
import playerJs from '@avn-studio/player/player.iife.js?raw';
import type { AssetRecord, ProjectData } from '../storage/types';

/** ProjectData → exporter 的内存态输入 */
export function toProjectInput(data: ProjectData, assets: AssetRecord[], assetIndex?: Record<string, string>): ProjectInput {
  return {
    project: data.project,
    // 角色卡剥离应用级扩展字段（emotionTags），与磁盘格式对齐
    characters: data.characters.map(({ emotionTags: _tags, ...c }) => c),
    chapters: data.chapters.map((ch) => ({ id: ch.id, graph: ch.graph, scenes: ch.scenes })),
    assets: assetIndex ?? Object.fromEntries(assets.map((a) => [a.path, a.path])),
  };
}

/** 预览用编译：资产索引直接映射到 data-url，渲染器无需落盘即可取图 */
export function compileForPreview(data: ProjectData, assets: AssetRecord[]): CompiledStory {
  const index = Object.fromEntries(assets.map((a) => [a.path, a.dataUrl]));
  return compileProjectInput(toProjectInput(data, assets, index)).story;
}

/** 导出前校验（不抛错，含 error 级；error 存在时 UI 阻断导出） */
export function validateForExport(data: ProjectData, assets: AssetRecord[]): GraphIssue[] {
  return collectProjectIssues(toProjectInput(data, assets));
}

/** data-url → 字节（支持 base64 与 percent-encoding 两种形态） */
export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const header = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  if (header.includes(';base64')) {
    const bin = atob(body);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  return strToU8(decodeURIComponent(body));
}

export interface ZipResult {
  bytes: Uint8Array;
  sizeBytes: number;
  fileCount: number;
}

/**
 * 浏览器端导出（exporter bundle 的 Web 等价物）：
 * compile（error 级问题抛 CompileError）→ index.html + player.js + story.json + assets/* → zip。
 */
export function buildExportZip(data: ProjectData, assets: AssetRecord[]): ZipResult {
  const { story } = compileProjectInput(toProjectInput(data, assets));

  const files: Record<string, Uint8Array> = {
    'index.html': strToU8(renderIndexHtml(story)),
    'player.js': strToU8(playerJs),
    'story.json': strToU8(JSON.stringify(story, null, 2)),
  };
  for (const asset of assets) {
    files[story.assets[asset.path] ?? asset.path] = dataUrlToBytes(asset.dataUrl);
  }

  const bytes = zipSync(files, { level: 6 });
  return { bytes, sizeBytes: bytes.byteLength, fileCount: Object.keys(files).length };
}

export { CompileError };

/** 触发浏览器下载 */
export function downloadZip(result: ZipResult, filename: string): void {
  const blob = new Blob([result.bytes.slice().buffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
