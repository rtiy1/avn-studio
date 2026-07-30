/**
 * 插件加载器（技术方案 §7）：scan（发现）→ load（动态 import）→ register（挂接宿主 registry）。
 *
 * 环境差异：
 * - Node / Tauri：scan(pluginsDir) 真实 fs 扫描子目录 manifest.json；load 按文件路径 import()
 * - 浏览器：无文件系统，用 scanManifests(list) 传入 manifest 列表；load 的 baseDir 传插件目录 URL
 *
 * 注册解耦：core 不依赖 adapters / exporter 包，宿主通过 PluginRegistrar 注入各类型的
 * 注册/注销回调（adapter → AdapterRegistry.register，export-target → TargetRegistry.register …）。
 */
import { parsePluginManifest, type PluginInstance, type PluginManifest, type PluginType } from './plugin.js';

/** 某一类插件的宿主侧注册器（依赖注入，避免 core 反向依赖上层包） */
export interface PluginRegistrar {
  register(instance: PluginInstance): void;
  /** 可选：禁用插件时从宿主 registry 注销；未提供时禁用仅改 enabled 标记 */
  unregister?(instance: PluginInstance): void;
}

export type PluginRegistrarMap = Partial<Record<PluginType, PluginRegistrar>>;

export interface PluginLoaderOptions {
  /** type → 宿主注册器；未提供的类型仅纳入 list() 管理，不做注册动作 */
  registrars?: PluginRegistrarMap;
  /** 自定义模块加载（测试注入 mock、宿主自定义解析）；缺省为动态 import() */
  importModule?: (specifier: string) => Promise<unknown>;
}

/** 是否运行在 Node（或 Tauri 的 Node 侧）环境 */
function isNodeRuntime(): boolean {
  return typeof process !== 'undefined' && Boolean(process.versions?.node);
}

/** 以变量形式动态 import，避免打包器静态解析 node 内置模块 */
function opaqueImport(specifier: string): Promise<unknown> {
  return import(/* @vite-ignore */ specifier);
}

/** entry 相对路径 + baseDir（fs 路径或 URL）→ 可 import 的模块标识符 */
async function resolveEntrySpecifier(entry: string, baseDir: string): Promise<string> {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(baseDir)) {
    // URL 形式（浏览器 / http 静态服务 / file://）
    return new URL(entry, baseDir.endsWith('/') ? baseDir : `${baseDir}/`).href;
  }
  if (!isNodeRuntime()) {
    throw new Error(`浏览器环境下 baseDir 必须是 URL：${baseDir}`);
  }
  const path = (await opaqueImport('node:path')) as typeof import('node:path');
  const url = (await opaqueImport('node:url')) as typeof import('node:url');
  return url.pathToFileURL(path.join(baseDir, entry)).href;
}

export class PluginLoader {
  private readonly registrars: PluginRegistrarMap;
  private readonly importModule: (specifier: string) => Promise<unknown>;
  private readonly instances = new Map<string, PluginInstance>(); // key: manifest.id

  constructor(options: PluginLoaderOptions = {}) {
    this.registrars = options.registrars ?? {};
    this.importModule = options.importModule ?? opaqueImport;
  }

  /**
   * 扫描插件根目录：每个含 manifest.json 的子文件夹视为一个插件。
   * 仅 Node / Tauri 可用；目录不存在返回空数组；manifest 非法直接抛错（便于插件开发排错）。
   */
  async scan(pluginsDir: string): Promise<PluginManifest[]> {
    if (!isNodeRuntime()) {
      throw new Error('scan 仅在 Node/Tauri 环境可用；浏览器请改用 scanManifests(list)');
    }
    const fs = (await opaqueImport('node:fs/promises')) as typeof import('node:fs/promises');
    const path = (await opaqueImport('node:path')) as typeof import('node:path');

    let entries;
    try {
      entries = await fs.readdir(pluginsDir, { withFileTypes: true });
    } catch {
      return []; // 插件目录不存在 = 未安装任何插件
    }
    const manifests: PluginManifest[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifestPath = path.join(pluginsDir, entry.name, 'manifest.json');
      let raw: string;
      try {
        raw = await fs.readFile(manifestPath, 'utf8');
      } catch {
        continue; // 无 manifest.json 的目录不是插件，跳过
      }
      try {
        manifests.push(parsePluginManifest(JSON.parse(raw)));
      } catch (e) {
        throw new Error(`插件 manifest 非法（${manifestPath}）：${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return manifests;
  }

  /** 浏览器环境的 scan 等价物：校验传入的 manifest 列表（任一非法即抛错） */
  scanManifests(list: unknown[]): PluginManifest[] {
    return list.map((item) => parsePluginManifest(item));
  }

  /** 动态 import 入口模块。baseDir 为插件目录（fs 路径或 URL）；加载后默认未启用 */
  async load(manifest: PluginManifest, baseDir: string): Promise<PluginInstance> {
    const specifier = await resolveEntrySpecifier(manifest.entry, baseDir);
    const module = await this.importModule(specifier);
    return { manifest, enabled: false, module };
  }

  /** 纳入管理并按 type 注册到宿主 registry；注册即启用。同 id 重复注册抛错 */
  register(instance: PluginInstance): void {
    const id = instance.manifest.id;
    if (this.instances.has(id)) {
      throw new Error(`plugin already registered: ${id}`);
    }
    this.instances.set(id, instance);
    instance.enabled = true;
    this.registrars[instance.manifest.type]?.register(instance);
  }

  /** 全部已纳入管理的插件（按注册顺序） */
  list(): PluginInstance[] {
    return [...this.instances.values()];
  }

  get(id: string): PluginInstance | undefined {
    return this.instances.get(id);
  }

  /** 启用：重新注册到宿主 registry。未知 id 抛错；已启用为幂等 no-op */
  enable(id: string): void {
    const instance = this.require(id);
    if (instance.enabled) return;
    instance.enabled = true;
    this.registrars[instance.manifest.type]?.register(instance);
  }

  /** 禁用：从宿主 registry 注销（registrar 提供 unregister 时）。已禁用为幂等 no-op */
  disable(id: string): void {
    const instance = this.require(id);
    if (!instance.enabled) return;
    instance.enabled = false;
    this.registrars[instance.manifest.type]?.unregister?.(instance);
  }

  /** 移除插件：先禁用（触发注销），再从管理列表删除 */
  remove(id: string): void {
    if (!this.instances.has(id)) return;
    this.disable(id);
    this.instances.delete(id);
  }

  private require(id: string): PluginInstance {
    const instance = this.instances.get(id);
    if (!instance) throw new Error(`plugin not found: ${id}`);
    return instance;
  }
}
