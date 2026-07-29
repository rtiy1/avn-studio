import type { AdapterFor, AdapterMeta, AdapterRegistry, AnyAdapter } from './types.js';

/**
 * 默认注册中心实现。
 * - register：注册适配器；每类 kind 的第一个注册者自动成为默认实例
 * - setDefault：为某类能力显式绑定默认实例（接口之外的扩展方法）
 * - resolve：取某类能力当前默认实例，未注册时抛错
 * - list：列出（某类）全部已注册适配器的 meta
 */
export class DefaultAdapterRegistry implements AdapterRegistry {
  private readonly adapters = new Map<string, AnyAdapter>(); // key: `${kind}:${id}`
  private readonly defaults = new Map<AdapterMeta['kind'], string>(); // kind → id

  register(a: AnyAdapter): void {
    const { kind, id } = a.meta;
    this.adapters.set(`${kind}:${id}`, a);
    if (!this.defaults.has(kind)) this.defaults.set(kind, id);
  }

  setDefault(kind: AdapterMeta['kind'], id: string): void {
    if (!this.adapters.has(`${kind}:${id}`)) {
      throw new Error(`adapter not registered: kind=${kind} id=${id}`);
    }
    this.defaults.set(kind, id);
  }

  resolve<K extends AdapterMeta['kind']>(kind: K): AdapterFor<K> {
    const id = this.defaults.get(kind);
    const adapter = id !== undefined ? this.adapters.get(`${kind}:${id}`) : undefined;
    if (!adapter) throw new Error(`no adapter registered for kind=${kind}`);
    return adapter as AdapterFor<K>;
  }

  /** 按 id 精确获取（编辑器设置页测试连通时使用） */
  get(kind: AdapterMeta['kind'], id: string): AnyAdapter | undefined {
    return this.adapters.get(`${kind}:${id}`);
  }

  list(kind?: AdapterMeta['kind']): AdapterMeta[] {
    return [...this.adapters.values()]
      .map((a) => a.meta)
      .filter((m) => kind === undefined || m.kind === kind);
  }
}

export function createRegistry(): DefaultAdapterRegistry {
  return new DefaultAdapterRegistry();
}
