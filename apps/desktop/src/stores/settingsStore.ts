import { create } from 'zustand';
import type { AdapterMeta } from '@avn-studio/adapters';
import { getStorageDriver } from '../storage';
import {
  EMPTY_ADAPTER_SETTINGS,
  buildRegistry,
  type AdapterSettings,
} from '../services/adapter-catalog';

const SETTINGS_KEY = 'adapter-settings';

interface SettingsState {
  settings: AdapterSettings;
  loaded: boolean;

  load(): Promise<void>;
  saveConfig(providerId: string, config: Record<string, unknown>): Promise<void>;
  setDefault(kind: AdapterMeta['kind'], id: string): Promise<void>;
}

async function persist(settings: AdapterSettings): Promise<void> {
  // Web 模式：含 apiKey 一并存 IndexedDB。
  // TODO(stronghold)：Tauri 模式下 apiKey 拆出走 Stronghold 加密存储，IndexedDB 只留非敏感字段。
  await getStorageDriver().setSetting(SETTINGS_KEY, settings);
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  settings: EMPTY_ADAPTER_SETTINGS,
  loaded: false,

  async load() {
    const saved = await getStorageDriver().getSetting<AdapterSettings>(SETTINGS_KEY);
    set({ settings: saved ?? EMPTY_ADAPTER_SETTINGS, loaded: true });
  },

  async saveConfig(providerId, config) {
    const settings: AdapterSettings = {
      ...get().settings,
      configs: { ...get().settings.configs, [providerId]: config },
    };
    set({ settings });
    await persist(settings);
  },

  async setDefault(kind, id) {
    const settings: AdapterSettings = {
      ...get().settings,
      defaults: { ...get().settings.defaults, [kind]: id },
    };
    set({ settings });
    await persist(settings);
  },
}));

/** 取按当前设置组装的注册中心（构造成本低，直接按需重建） */
export function useRegistry() {
  const settings = useSettingsStore((s) => s.settings);
  return buildRegistry(settings);
}
