/**
 * 反向导入入口（技术方案 §6.4）：按工程目录读文件后转交纯解析实现。
 * 浏览器端请从包的 /browser 入口引用纯函数版（importWebGALFiles / importRenpyFiles / detectEngineFromPaths）。
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { detectEngineFromPaths } from './detect.js';
import { importRenpyFiles } from './renpy.js';
import { importWebGALFiles } from './webgal.js';
import type { EngineKind, ImportResult } from './types.js';

/** 递归列出目录下文件的相对路径（限深，跳过隐藏目录与 node_modules） */
async function listFiles(dir: string, prefix = '', depth = 4): Promise<string[]> {
  if (depth < 0) return [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(join(dir, entry.name), rel, depth - 1)));
    else out.push(rel);
  }
  return out;
}

/** 读取目录下匹配扩展名的文件为 { 相对路径: 文本 } */
async function readMatching(dir: string, match: (rel: string) => boolean): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const rel of await listFiles(dir)) {
    if (match(rel)) files[rel] = await readFile(join(dir, rel), 'utf8');
  }
  return files;
}

/** 自动识别工程目录的引擎类型（规则见 detectEngineFromPaths） */
export async function detectEngine(dir: string): Promise<EngineKind> {
  return detectEngineFromPaths(await listFiles(dir));
}

/** 导入 WebGAL 工程目录（game/*.txt + config.json；兼容直接传入 game 目录本身） */
export async function importWebGAL(dir: string): Promise<ImportResult> {
  const files = await readMatching(
    dir,
    (rel) => /(^|\/)game\/[^/]+\.txt$/.test(rel) || /^[^/]+\.txt$/.test(rel) || /(^|\/)config\.json$/.test(rel),
  );
  return importWebGALFiles(files);
}

/** 导入 Ren'Py 工程目录（game/ 下或任意位置的 .rpy） */
export async function importRenpy(dir: string): Promise<ImportResult> {
  const files = await readMatching(dir, (rel) => rel.endsWith('.rpy'));
  return importRenpyFiles(files);
}

export { detectEngineFromPaths } from './detect.js';
export { importWebGALFiles } from './webgal.js';
export { importRenpyFiles } from './renpy.js';
export type { EngineKind, ImportReport, ImportResult, ImportSkippedLine } from './types.js';
