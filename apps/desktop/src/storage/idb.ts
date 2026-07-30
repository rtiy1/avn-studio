import type { AssetRecord, ProjectData, ProjectMeta, StorageDriver } from './types';

/**
 * IndexedDB 存储驱动（Web 模式）。
 * 库结构：projects（项目整体 JSON）/ assets（[projectId, path] 复合键）/ settings（kv）。
 * 注意：适配器密钥在 Web 模式下也存这里；Tauri 模式将改走 Stronghold（见 tauri.ts TODO）。
 */
export class IdbStorageDriver implements StorageDriver {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly dbName = 'avn-studio') {}

  private open(): Promise<IDBDatabase> {
    this.dbPromise ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: ['projectId', 'path'] });
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('indexedDB open failed'));
    });
    return this.dbPromise;
  }

  private async tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = run(t.objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error(`indexedDB ${mode} on ${store} failed`));
    });
  }

  // ---------- 项目 ----------

  async listProjects(): Promise<ProjectMeta[]> {
    const all = await this.tx<ProjectData[]>('projects', 'readonly', (s) => s.getAll() as IDBRequest<ProjectData[]>);
    return all
      .map((p) => ({ id: p.id, title: p.project.title, updatedAt: p.updatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async loadProject(id: string): Promise<ProjectData | null> {
    const data = await this.tx<ProjectData | undefined>('projects', 'readonly', (s) => s.get(id) as IDBRequest<ProjectData | undefined>);
    return data ?? null;
  }

  async saveProject(data: ProjectData): Promise<void> {
    await this.tx('projects', 'readwrite', (s) => s.put(data));
  }

  async deleteProject(id: string): Promise<void> {
    await this.tx('projects', 'readwrite', (s) => s.delete(id));
    // 级联清理该项目的全部素材
    for (const asset of await this.listAssets(id)) {
      await this.deleteAsset(id, asset.path);
    }
  }

  // ---------- 素材 ----------

  async saveAsset(projectId: string, asset: AssetRecord): Promise<void> {
    await this.tx('assets', 'readwrite', (s) => s.put({ projectId, ...asset }));
  }

  async loadAsset(projectId: string, path: string): Promise<AssetRecord | null> {
    const rec = await this.tx<(AssetRecord & { projectId: string }) | undefined>(
      'assets',
      'readonly',
      (s) => s.get([projectId, path]) as IDBRequest<(AssetRecord & { projectId: string }) | undefined>,
    );
    return rec ? { path: rec.path, mime: rec.mime, dataUrl: rec.dataUrl } : null;
  }

  async listAssets(projectId: string): Promise<AssetRecord[]> {
    const range = IDBKeyRange.bound([projectId, ''], [projectId, '\uffff']);
    const all = await this.tx<(AssetRecord & { projectId: string })[]>(
      'assets',
      'readonly',
      (s) => s.getAll(range) as IDBRequest<(AssetRecord & { projectId: string })[]>,
    );
    return all.map((r) => ({ path: r.path, mime: r.mime, dataUrl: r.dataUrl }));
  }

  async deleteAsset(projectId: string, path: string): Promise<void> {
    await this.tx('assets', 'readwrite', (s) => s.delete([projectId, path]));
  }

  // ---------- 设置（含 BYOK 密钥；Tauri 下密钥将迁往 Stronghold） ----------

  async getSetting<T>(key: string): Promise<T | null> {
    const value = await this.tx<T | undefined>('settings', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
    return value ?? null;
  }

  async setSetting<T>(key: string, value: T): Promise<void> {
    await this.tx('settings', 'readwrite', (s) => s.put(value, key));
  }
}
