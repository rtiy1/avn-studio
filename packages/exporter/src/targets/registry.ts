/**
 * 导出目标注册表：按 id 注册/解析 ExportTarget（技术方案 §6.1）。
 */
import type { ExportTarget } from './types.js';

export class TargetRegistry {
  private readonly targets = new Map<string, ExportTarget>();

  /** 注册目标；同 id 重复注册视为程序错误，直接抛出 */
  register(target: ExportTarget): void {
    if (this.targets.has(target.id)) {
      throw new Error(`export target already registered: ${target.id}`);
    }
    this.targets.set(target.id, target);
  }

  /** 全部已注册目标（按注册顺序） */
  list(): ExportTarget[] {
    return [...this.targets.values()];
  }

  /** 按 id 解析；未注册时抛出（错误信息与旧 bundleStory 保持一致） */
  resolve(id: string): ExportTarget {
    const target = this.targets.get(id);
    if (!target) throw new Error(`unsupported bundle target: ${id}`);
    return target;
  }
}
