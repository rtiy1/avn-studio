import type { AssetRecord, ProjectData, ProjectMeta, StorageDriver } from './types';

/**
 * Tauri 文件系统存储驱动（占位实现）。
 *
 * TODO(tauri)：桌面模式下通过 @tauri-apps/plugin-fs 将项目落盘为技术方案 §2 的
 * 项目文件夹格式（project.json / characters/*.json / chapters/<id>/graph.json + scenes/）。
 * TODO(stronghold)：适配器密钥改走 @tauri-apps/plugin-stronghold，不落 IndexedDB。
 * 当前仅做环境检测与接口占位，src-tauri/ 为脚手架配置，未接通 command。
 */
export class TauriFsDriver implements StorageDriver {
  private unavailable(): never {
    throw new Error('TauriFsDriver 尚未实现：桌面模式（Tauri）文件读写将在原生侧接通后提供');
  }

  listProjects(): Promise<ProjectMeta[]> {
    return this.unavailable();
  }
  loadProject(_id: string): Promise<ProjectData | null> {
    return this.unavailable();
  }
  saveProject(_data: ProjectData): Promise<void> {
    return this.unavailable();
  }
  deleteProject(_id: string): Promise<void> {
    return this.unavailable();
  }
  saveAsset(_projectId: string, _asset: AssetRecord): Promise<void> {
    return this.unavailable();
  }
  loadAsset(_projectId: string, _path: string): Promise<AssetRecord | null> {
    return this.unavailable();
  }
  listAssets(_projectId: string): Promise<AssetRecord[]> {
    return this.unavailable();
  }
  deleteAsset(_projectId: string, _path: string): Promise<void> {
    return this.unavailable();
  }
  getSetting<T>(_key: string): Promise<T | null> {
    return this.unavailable();
  }
  setSetting<T>(_key: string, _value: T): Promise<void> {
    return this.unavailable();
  }
}

/** 是否运行在 Tauri webview 内 */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
