import { beforeEach, describe, expect, it } from 'vitest';
import { buildRegistry, EMPTY_ADAPTER_SETTINGS, type AdapterSettings } from '../src/services/adapter-catalog';
import { useSettingsStore } from '../src/stores/settingsStore';
import { setStorageDriver } from '../src/storage';
import type { AssetRecord, ProjectData, ProjectMeta, StorageDriver } from '../src/storage/types';

/** 内存版 StorageDriver 替身（设置读写用） */
function memoryDriver() {
  const settings = new Map<string, unknown>();
  const driver: StorageDriver = {
    listProjects: async (): Promise<ProjectMeta[]> => [],
    loadProject: async (): Promise<ProjectData | null> => null,
    saveProject: async () => {},
    deleteProject: async () => {},
    saveAsset: async () => {},
    loadAsset: async (): Promise<AssetRecord | null> => null,
    listAssets: async (): Promise<AssetRecord[]> => [],
    deleteAsset: async () => {},
    getSetting: async <T>(key: string) => (settings.get(key) as T | undefined) ?? null,
    setSetting: async (key, value) => {
      settings.set(key, value);
    },
  };
  return { driver, settings };
}

describe('settingsStore', () => {
  beforeEach(() => {
    setStorageDriver(memoryDriver().driver);
    useSettingsStore.setState({ settings: EMPTY_ADAPTER_SETTINGS, loaded: false });
  });

  it('load：无持久化数据时回落空设置', async () => {
    await useSettingsStore.getState().load();
    expect(useSettingsStore.getState().loaded).toBe(true);
    expect(useSettingsStore.getState().settings).toEqual(EMPTY_ADAPTER_SETTINGS);
  });

  it('saveConfig / setDefault 持久化并可重新 load 读回', async () => {
    const { driver } = memoryDriver();
    setStorageDriver(driver);
    const store = useSettingsStore.getState();
    await store.saveConfig('deepseek', { apiKey: 'sk-test', model: 'deepseek-chat' });
    await useSettingsStore.getState().setDefault('llm', 'deepseek');

    // 落库内容完整
    const saved = await driver.getSetting<AdapterSettings>('adapter-settings');
    expect(saved?.configs['deepseek']).toEqual({ apiKey: 'sk-test', model: 'deepseek-chat' });
    expect(saved?.defaults.llm).toBe('deepseek');

    // 清空内存态后重新 load 读回
    useSettingsStore.setState({ settings: EMPTY_ADAPTER_SETTINGS, loaded: false });
    await useSettingsStore.getState().load();
    expect(useSettingsStore.getState().settings.defaults.llm).toBe('deepseek');
  });
});

describe('buildRegistry', () => {
  it('mock 类无需配置恒注册（保证无 Key 全流程可体验）', () => {
    const registry = buildRegistry(EMPTY_ADAPTER_SETTINGS);
    expect(registry.get('llm', 'mock')).toBeDefined();
    expect(registry.get('image', 'mock-image')).toBeDefined();
    // 首个注册者自动成为默认
    expect(registry.resolve('llm').meta.id).toBe('mock');
    expect(registry.resolve('image').meta.id).toBe('mock-image');
  });

  it('需配置的适配器仅在配置合法时注册', () => {
    const invalid = buildRegistry({ configs: { deepseek: { model: 'deepseek-chat' } }, defaults: {} });
    expect(invalid.get('llm', 'deepseek')).toBeUndefined();

    const valid = buildRegistry({ configs: { deepseek: { apiKey: 'sk-test' } }, defaults: {} });
    expect(valid.get('llm', 'deepseek')).toBeDefined();
  });

  it('defaults 绑定默认实例；指向未注册实例时忽略', () => {
    const settings: AdapterSettings = {
      configs: { deepseek: { apiKey: 'sk-test' } },
      defaults: { llm: 'deepseek' },
    };
    expect(buildRegistry(settings).resolve('llm').meta.id).toBe('deepseek');

    // openai-compat 未配置 → 注册失败 → 默认回落首个注册者（mock）
    const dangling: AdapterSettings = { configs: {}, defaults: { llm: 'openai-compat' } };
    expect(buildRegistry(dangling).resolve('llm').meta.id).toBe('mock');
  });
});
