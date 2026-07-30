import { IdbStorageDriver } from './idb';
import { TauriFsDriver } from './tauri';
import type { StorageDriver } from './types';

export * from './types';
export { IdbStorageDriver } from './idb';
export { TauriFsDriver, isTauri } from './tauri';

let driver: StorageDriver | null = null;

/**
 * 按运行环境选择存储驱动：
 * Tauri webview → TauriFsDriver（当前占位）；浏览器 → IndexedDB。
 * TauriFsDriver 未实现前即使在 Tauri 内也回退 IndexedDB，保证可用。
 */
export function getStorageDriver(): StorageDriver {
  if (driver) return driver;
  // TODO(tauri)：TauriFsDriver 实现后，isTauri() 时改用 new TauriFsDriver()；
  // 当前占位未实现，桌面壳内也回退 IndexedDB 保证可用
  void TauriFsDriver;
  driver = new IdbStorageDriver();
  return driver;
}

/** 测试用：注入替身驱动 */
export function setStorageDriver(d: StorageDriver | null): void {
  driver = d;
}
