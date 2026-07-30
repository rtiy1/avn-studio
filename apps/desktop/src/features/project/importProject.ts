/**
 * 「导入已有项目」（技术方案 §6.4 反向导入）：
 * 目录选择器（input webkitdirectory）读出的引擎工程文件 → exporter 纯解析导入器 → ProjectData 入库。
 * 仅读取引擎脚本与配置（.txt / .rpy / config.json）；素材文件不随导入复制，
 * 导入器返回的 assets 路径清单进 report.warnings 提示用户手动补齐。
 */
import {
  detectEngineFromPaths,
  importRenpyFiles,
  importWebGALFiles,
  type EngineKind,
  type ImportResult,
} from '@avn-studio/exporter/browser';
import { getStorageDriver } from '../../storage';
import { genId, type ProjectData } from '../../storage/types';

export interface EngineImportOutcome {
  data: ProjectData;
  engine: Exclude<EngineKind, 'unknown'>;
  result: ImportResult;
}

/** 目录选择器读出的文件 → { 相对路径: 文本 }（仅引擎脚本与配置参与解析） */
async function readEngineFiles(fileList: FileList): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const file of Array.from(fileList)) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    if (!/\.(txt|rpy)$/i.test(rel) && !/(^|\/)config\.json$/.test(rel)) continue;
    files[rel] = await file.text();
  }
  return files;
}

/** 导入结果 → 内存态项目（单章；节点按网格自动布局，导入后可在节点图里再整理） */
export function toProjectData(result: ImportResult): ProjectData {
  const now = new Date().toISOString();
  return {
    id: genId('proj'),
    project: result.project,
    characters: result.characters ?? [],
    chapters: result.graphs.map((graph) => {
      const layout: Record<string, { x: number; y: number }> = {};
      graph.nodes.forEach((node, i) => {
        layout[node.id] = { x: (i % 4) * 300, y: Math.floor(i / 4) * 180 + 80 };
      });
      return { id: graph.chapterId, title: '导入章节', graph, scenes: result.scenes, layout };
    }),
    updatedAt: now,
  };
}

/** 选择的文件夹 → 识别引擎 → 解析 → 存为新项目；引擎不可识别或解析失败时抛错 */
export async function importEngineFolder(fileList: FileList): Promise<EngineImportOutcome> {
  const files = await readEngineFiles(fileList);
  const engine = detectEngineFromPaths(Object.keys(files));
  if (engine === 'unknown') {
    throw new Error("未能识别引擎类型：目录需包含 game/*.txt 与 config.json（WebGAL），或 .rpy 脚本（Ren'Py）");
  }
  const result = engine === 'webgal' ? importWebGALFiles(files) : importRenpyFiles(files);
  if (result.assets.length > 0) {
    result.report.warnings.push(`工程引用了 ${result.assets.length} 个素材（未随导入复制），请在素材库中手动补齐`);
  }
  const data = toProjectData(result);
  await getStorageDriver().saveProject(data);
  return { data, engine, result };
}
