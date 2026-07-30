import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { getStorageDriver } from '../storage';
import type { AssetRecord, ProjectData, ProjectMeta } from '../storage/types';
import { createBlankProject, createDemoProject, demoAssets, type TemplateId } from '../services/template';

interface ProjectState {
  list: ProjectMeta[];
  current: ProjectData | null;
  /** 当前项目素材（IndexedDB 的内存镜像） */
  assets: AssetRecord[];
  saving: boolean;

  refreshList(): Promise<void>;
  createProject(title: string, template: TemplateId): Promise<string>;
  openProject(id: string): Promise<void>;
  closeProject(): void;
  deleteProject(id: string): Promise<void>;
  /** 修改当前项目（immer draft），自动防抖持久化 */
  update(mutator: (draft: ProjectData) => void): void;
  addAsset(asset: AssetRecord): Promise<void>;
  removeAsset(path: string): Promise<void>;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** 防抖落库：编辑操作停止 600ms 后写入 IndexedDB */
function scheduleSave(get: () => ProjectState, set: (partial: Partial<ProjectState>) => void): void {
  if (saveTimer) clearTimeout(saveTimer);
  set({ saving: true });
  saveTimer = setTimeout(() => {
    const data = get().current;
    if (!data) {
      set({ saving: false });
      return;
    }
    void getStorageDriver()
      .saveProject(JSON.parse(JSON.stringify(data)) as ProjectData)
      .finally(() => set({ saving: false }));
  }, 600);
}

export const useProjectStore = create<ProjectState>()(
  immer((set, get) => ({
    list: [],
    current: null,
    assets: [],
    saving: false,

    async refreshList() {
      const list = await getStorageDriver().listProjects();
      set({ list });
    },

    async createProject(title, template) {
      const driver = getStorageDriver();
      const data = template === 'demo' ? createDemoProject() : createBlankProject(title || '未命名作品');
      if (template === 'demo' && title) data.project.title = title;
      await driver.saveProject(data);
      const assets = template === 'demo' ? demoAssets() : [];
      for (const asset of assets) await driver.saveAsset(data.id, asset);
      set({ current: data, assets });
      await get().refreshList();
      return data.id;
    },

    async openProject(id) {
      const driver = getStorageDriver();
      const data = await driver.loadProject(id);
      if (!data) throw new Error(`project not found: ${id}`);
      const assets = await driver.listAssets(id);
      set({ current: data, assets });
    },

    closeProject() {
      if (saveTimer) clearTimeout(saveTimer);
      set({ current: null, assets: [], saving: false });
    },

    async deleteProject(id) {
      await getStorageDriver().deleteProject(id);
      if (get().current?.id === id) get().closeProject();
      await get().refreshList();
    },

    update(mutator) {
      set((state) => {
        if (!state.current) return;
        mutator(state.current);
        state.current.updatedAt = new Date().toISOString();
      });
      scheduleSave(get, set);
    },

    async addAsset(asset) {
      const projectId = get().current?.id;
      if (!projectId) return;
      await getStorageDriver().saveAsset(projectId, asset);
      set((state) => {
        const idx = state.assets.findIndex((a) => a.path === asset.path);
        if (idx >= 0) state.assets[idx] = asset;
        else state.assets.push(asset);
      });
    },

    async removeAsset(path) {
      const projectId = get().current?.id;
      if (!projectId) return;
      await getStorageDriver().deleteAsset(projectId, path);
      set((state) => {
        state.assets = state.assets.filter((a) => a.path !== path);
      });
    },
  })),
);
