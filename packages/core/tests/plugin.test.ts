import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  PluginLoader,
  parsePluginManifest,
  type PluginInstance,
  type PluginManifest,
  type PluginRegistrar,
} from '../src/index.js';

const EXAMPLES_PLUGINS_DIR = fileURLToPath(new URL('../../../examples/plugins', import.meta.url));

function manifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    id: 'community/test-plugin',
    name: '测试插件',
    version: '1.0.0',
    type: 'style-preset',
    entry: 'index.js',
    ...overrides,
  };
}

/** 记录 register/unregister 调用的 mock 注册器 */
function mockRegistrar(): PluginRegistrar & { registered: string[]; unregistered: string[] } {
  const registered: string[] = [];
  const unregistered: string[] = [];
  return {
    registered,
    unregistered,
    register: (inst: PluginInstance) => registered.push(inst.manifest.id),
    unregister: (inst: PluginInstance) => unregistered.push(inst.manifest.id),
  };
}

describe('parsePluginManifest（zod 校验）', () => {
  it('接受合法 manifest（含可选字段）', () => {
    const parsed = parsePluginManifest({ ...manifest(), description: '说明', author: '某人' });
    expect(parsed.id).toBe('community/test-plugin');
    expect(parsed.type).toBe('style-preset');
  });

  it('拒绝非法 manifest：坏 semver / 未知 type / 缺 entry', () => {
    expect(() => parsePluginManifest(manifest({ version: 'v1' }))).toThrow(/semver/);
    expect(() => parsePluginManifest({ ...manifest(), type: 'theme' })).toThrow();
    const { entry: _entry, ...noEntry } = manifest();
    expect(() => parsePluginManifest(noEntry)).toThrow();
  });
});

describe('PluginLoader.scan / scanManifests', () => {
  it('scanManifests：校验传入列表（浏览器路径），非法项抛错', () => {
    const loader = new PluginLoader();
    const list = loader.scanManifests([manifest(), manifest({ id: 'a/b', type: 'adapter' })]);
    expect(list.map((m) => m.id)).toEqual(['community/test-plugin', 'a/b']);
    expect(() => loader.scanManifests([manifest(), { id: 'bad' }])).toThrow();
  });

  it('scan：真实 fs 扫描 examples/plugins，发现示例插件', async () => {
    const loader = new PluginLoader();
    const found = await loader.scan(EXAMPLES_PLUGINS_DIR);
    const sample = found.find((m) => m.id === 'community/sample-style-preset');
    expect(sample).toBeDefined();
    expect(sample?.type).toBe('style-preset');
    expect(sample?.entry).toBe('index.ts');
  });

  it('scan：目录不存在时返回空数组', async () => {
    const loader = new PluginLoader();
    await expect(loader.scan('/nonexistent/plugins-dir')).resolves.toEqual([]);
  });
});

describe('PluginLoader.load + register 链路', () => {
  it('load 动态 import 入口模块（mock importer），register 派发到对应类型的 registrar', async () => {
    const styleRegistrar = mockRegistrar();
    const fakeModule = { stylePreset: { id: 'x', name: 'X', promptSuffix: 's', negativePrompt: 'n' } };
    const importModule = vi.fn().mockResolvedValue(fakeModule);
    const loader = new PluginLoader({ registrars: { 'style-preset': styleRegistrar }, importModule });

    const instance = await loader.load(manifest(), '/plugins/test-plugin');
    expect(importModule).toHaveBeenCalledWith(expect.stringMatching(/^file:\/\/.*\/plugins\/test-plugin\/index\.js$/));
    expect(instance.module).toBe(fakeModule);
    expect(instance.enabled).toBe(false); // 加载后默认未启用

    loader.register(instance);
    expect(instance.enabled).toBe(true);
    expect(styleRegistrar.registered).toEqual(['community/test-plugin']);
    expect(loader.list()).toHaveLength(1);
    // 同 id 重复注册视为错误
    expect(() => loader.register(instance)).toThrow(/already registered/);
  });

  it('baseDir 为 URL 时按 URL 解析 entry（浏览器路径）', async () => {
    const importModule = vi.fn().mockResolvedValue({});
    const loader = new PluginLoader({ importModule });
    await loader.load(manifest(), 'https://example.com/plugins/test-plugin');
    expect(importModule).toHaveBeenCalledWith('https://example.com/plugins/test-plugin/index.js');
  });

  it('scan → load → register 全链路：真实加载示例插件模块', async () => {
    const styleRegistrar = mockRegistrar();
    const loader = new PluginLoader({ registrars: { 'style-preset': styleRegistrar } });
    const [sample] = (await loader.scan(EXAMPLES_PLUGINS_DIR)).filter((m) => m.id === 'community/sample-style-preset');
    expect(sample).toBeDefined();

    const instance = await loader.load(sample!, `${EXAMPLES_PLUGINS_DIR}/sample-style-preset`);
    const mod = instance.module as { stylePreset: { id: string; promptSuffix: string; negativePrompt: string } };
    expect(mod.stylePreset.id).toBe('watercolor-soft');
    expect(mod.stylePreset.promptSuffix).toContain('watercolor');

    loader.register(instance);
    expect(styleRegistrar.registered).toEqual(['community/sample-style-preset']);
  });

  it('未注入对应类型 registrar 时，register 仅纳入管理不报错', async () => {
    const loader = new PluginLoader({ importModule: async () => ({}) });
    const instance = await loader.load(manifest({ type: 'perform-effect' }), 'https://example.com/p');
    loader.register(instance);
    expect(loader.get('community/test-plugin')?.enabled).toBe(true);
  });
});

describe('PluginLoader.enable / disable', () => {
  async function setup() {
    const registrar = mockRegistrar();
    const loader = new PluginLoader({ registrars: { adapter: registrar }, importModule: async () => ({}) });
    const instance = await loader.load(manifest({ type: 'adapter' }), 'https://example.com/p');
    loader.register(instance);
    return { loader, registrar };
  }

  it('disable 从 registry 注销，enable 重新注册；状态随之切换', async () => {
    const { loader, registrar } = await setup();
    loader.disable('community/test-plugin');
    expect(loader.get('community/test-plugin')?.enabled).toBe(false);
    expect(registrar.unregistered).toEqual(['community/test-plugin']);

    loader.enable('community/test-plugin');
    expect(loader.get('community/test-plugin')?.enabled).toBe(true);
    expect(registrar.registered).toEqual(['community/test-plugin', 'community/test-plugin']);
  });

  it('enable/disable 幂等；未知 id 抛错；remove 先注销再移出列表', async () => {
    const { loader, registrar } = await setup();
    loader.disable('community/test-plugin');
    loader.disable('community/test-plugin'); // 幂等
    expect(registrar.unregistered).toHaveLength(1);
    loader.enable('community/test-plugin');
    loader.enable('community/test-plugin'); // 幂等
    expect(registrar.registered).toHaveLength(2);

    expect(() => loader.enable('nope')).toThrow(/not found/);
    expect(() => loader.disable('nope')).toThrow(/not found/);

    loader.remove('community/test-plugin');
    expect(registrar.unregistered).toHaveLength(2);
    expect(loader.list()).toHaveLength(0);
  });
});
