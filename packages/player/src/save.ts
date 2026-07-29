import type { SaveData } from './types.js';

/**
 * 存档存储接口：由宿主注入（浏览器可用 localStorage、桌面端可写文件）。
 * 存档本体是纯 JSON（SaveData），播放器不绑定任何具体存储。
 */
export interface SaveStorage {
  get(slot: number): SaveData | null;
  set(slot: number, data: SaveData): void;
  list?(): number[];
}

/** 默认内存存储（测试与预览用；页面刷新即失） */
export class MemorySaveStorage implements SaveStorage {
  private readonly slots = new Map<number, SaveData>();

  get(slot: number): SaveData | null {
    const data = this.slots.get(slot);
    // 深拷贝，保证存档与运行时状态互不影响（纯 JSON 可安全序列化）
    return data ? (JSON.parse(JSON.stringify(data)) as SaveData) : null;
  }

  set(slot: number, data: SaveData): void {
    this.slots.set(slot, JSON.parse(JSON.stringify(data)) as SaveData);
  }

  list(): number[] {
    return [...this.slots.keys()];
  }
}
