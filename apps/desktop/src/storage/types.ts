import type { Character, Project, Scene, StoryGraph } from '@avn-studio/core';

/**
 * 应用级角色卡：在 core Character 之上扩展「情绪标签」。
 * 该字段仅用于编辑器（AI 提示词与立绘生成候选），导出时被忽略。
 */
export type CharacterEx = Character & { emotionTags?: string[] };

/** 章节数据 = 图 + 场景剧本 + 画布布局（layout 为编辑器元数据，不参与导出） */
export interface ChapterData {
  id: string;
  title: string;
  graph: StoryGraph;
  scenes: Scene[];
  layout: Record<string, { x: number; y: number }>;
}

/** 素材记录：Web 模式统一存 data-url（IndexedDB 内） */
export interface AssetRecord {
  path: string; // 作品内相对路径，如 assets/portraits/yuki_normal.svg
  mime: string;
  dataUrl: string;
}

export interface ProjectMeta {
  id: string;
  title: string;
  updatedAt: string;
}

/** 内存态项目（对应磁盘项目文件夹；Web 模式整体存 IndexedDB） */
export interface ProjectData {
  id: string;
  project: Project;
  characters: CharacterEx[];
  chapters: ChapterData[];
  updatedAt: string;
}

/**
 * 存储抽象：Web 模式 IndexedDB 实现；Tauri 模式为文件系统实现（占位，见 tauri.ts）。
 * 设置/密钥也走本接口（web 存 IndexedDB；Tauri 下密钥将改走 Stronghold）。
 */
export interface StorageDriver {
  listProjects(): Promise<ProjectMeta[]>;
  loadProject(id: string): Promise<ProjectData | null>;
  saveProject(data: ProjectData): Promise<void>;
  deleteProject(id: string): Promise<void>;

  saveAsset(projectId: string, asset: AssetRecord): Promise<void>;
  loadAsset(projectId: string, path: string): Promise<AssetRecord | null>;
  listAssets(projectId: string): Promise<AssetRecord[]>;
  deleteAsset(projectId: string, path: string): Promise<void>;

  getSetting<T>(key: string): Promise<T | null>;
  setSetting<T>(key: string, value: T): Promise<void>;
}

/** 简易 id 生成（时间戳 + 随机段，够编辑器内唯一） */
export function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
