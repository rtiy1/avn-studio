/**
 * 插件状态管理（设置页「插件」tab）：
 * - 持久化：manifest + 插件目录 URL + 启用状态（storage driver，Web 存 IndexedDB）
 * - 运行时：PluginLoader 动态 import 入口模块，按 type 挂到 pluginModules 容器
 *
 * MVP 边界：只支持手动放置插件目录后填其可访问 URL（Web 模式经静态服务；
 * Tauri 模式后续改为真实 fs scan），不做在线安装。
 */
import { create } from 'zustand';
import {
  PluginLoader,
  parsePluginManifest,
  type PluginManifest,
  type PluginRegistrar,
  type PluginType,
} from '@avn-studio/core';
import { getStorageDriver } from '../../storage';

const PLUGINS_KEY = 'installed-plugins';

/** 持久化记录 */
export interface InstalledPlugin {
  manifest: PluginManifest;
  /** 插件目录 URL（entry 相对它解析） */
  baseUrl: string;
  enabled: boolean;
}

/**
 * 各类型插件模块的宿主侧容器（启用即入、禁用即出）。
 * adapter / export-target 的模块后续由 adapter-catalog、导出页在此取用并注入
 * AdapterRegistry / TargetRegistry；style-preset / perform-effect 供工坊与播放器读取。
 */
export const pluginModules: Record<PluginType, Map<string, unknown>> = {
  adapter: new Map(),
  'export-target': new Map(),
  'style-preset': new Map(),
  'perform-effect': new Map(),
};

function registrarFor(type: PluginType): PluginRegistrar {
  return {
    register: (inst) => pluginModules[type].set(inst.manifest.id, inst.module),
    unregister: (inst) => pluginModules[type].delete(inst.manifest.id),
  };
}

export const pluginLoader = new PluginLoader({
  registrars: {
    adapter: registrarFor('adapter'),
    'export-target': registrarFor('export-target'),
    'style-preset': registrarFor('style-preset'),
    'perform-effect': registrarFor('perform-effect'),
  },
});

interface PluginsState {
  plugins: InstalledPlugin[];
  /** 插件 id → 模块加载失败原因（URL 失效等；仍保留在列表里便于排查/移除） */
  loadErrors: Record<string, string>;
  loaded: boolean;

  load(): Promise<void>;
  addFromUrl(baseUrl: string): Promise<void>;
  toggle(id: string): Promise<void>;
  remove(id: string): Promise<void>;
}

async function persist(plugins: InstalledPlugin[]): Promise<void> {
  await getStorageDriver().setSetting(PLUGINS_KEY, plugins);
}

/** 加载模块并纳入 loader 管理；按持久化的 enabled 恢复启用状态 */
async function loadIntoLoader(p: InstalledPlugin): Promise<void> {
  if (pluginLoader.get(p.manifest.id)) return; // HMR / StrictMode 二次挂载防重
  const instance = await pluginLoader.load(p.manifest, p.baseUrl);
  pluginLoader.register(instance);
  if (!p.enabled) pluginLoader.disable(p.manifest.id);
}

export const usePluginsStore = create<PluginsState>()((set, get) => ({
  plugins: [],
  loadErrors: {},
  loaded: false,

  async load() {
    if (get().loaded) return;
    const saved = (await getStorageDriver().getSetting<InstalledPlugin[]>(PLUGINS_KEY)) ?? [];
    const loadErrors: Record<string, string> = {};
    for (const p of saved) {
      try {
        await loadIntoLoader(p);
      } catch (e) {
        loadErrors[p.manifest.id] = e instanceof Error ? e.message : String(e);
      }
    }
    set({ plugins: saved, loadErrors, loaded: true });
  },

  async addFromUrl(baseUrl) {
    const base = baseUrl.trim().replace(/\/(manifest\.json)?$/, '');
    const res = await fetch(`${base}/manifest.json`);
    if (!res.ok) throw new Error(`获取 manifest.json 失败：HTTP ${res.status}`);
    const manifest = parsePluginManifest(await res.json());
    if (get().plugins.some((p) => p.manifest.id === manifest.id)) {
      throw new Error(`插件已存在：${manifest.id}`);
    }
    const record: InstalledPlugin = { manifest, baseUrl: base, enabled: true };
    await loadIntoLoader(record); // 加载失败（入口 import 报错）直接抛给 UI，不入列表
    const plugins = [...get().plugins, record];
    set({ plugins });
    await persist(plugins);
  },

  async toggle(id) {
    const plugins = get().plugins.map((p) =>
      p.manifest.id === id ? { ...p, enabled: !p.enabled } : p,
    );
    const target = plugins.find((p) => p.manifest.id === id);
    if (!target) return;
    if (pluginLoader.get(id)) {
      // 已成功加载的实例：同步 registry 注册/注销
      if (target.enabled) pluginLoader.enable(id);
      else pluginLoader.disable(id);
    }
    set({ plugins });
    await persist(plugins);
  },

  async remove(id) {
    pluginLoader.remove(id);
    const plugins = get().plugins.filter((p) => p.manifest.id !== id);
    const { [id]: _dropped, ...loadErrors } = get().loadErrors;
    set({ plugins, loadErrors });
    await persist(plugins);
  },
}));
