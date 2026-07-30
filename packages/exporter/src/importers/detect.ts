/**
 * 引擎类型识别（技术方案 §6.4）。纯函数，浏览器安全；
 * 按目录读文件的 detectEngine(dir) 见 importers/index.ts。
 */
import type { EngineKind } from './types.js';

/**
 * 由文件相对路径列表识别引擎：
 * - 存在 game/*.txt 且存在 config.json → 'webgal'
 * - 存在 .rpy（game/ 下或任意位置）→ 'renpy'
 * - 否则 'unknown'
 */
export function detectEngineFromPaths(paths: string[]): EngineKind {
  const norm = paths.map((p) => p.replace(/\\/g, '/'));
  const hasGameTxt = norm.some((p) => /(^|\/)game\/[^/]+\.txt$/.test(p));
  const hasConfig = norm.some((p) => /(^|\/)config\.json$/.test(p));
  if (hasGameTxt && hasConfig) return 'webgal';
  if (norm.some((p) => p.endsWith('.rpy'))) return 'renpy';
  return 'unknown';
}
