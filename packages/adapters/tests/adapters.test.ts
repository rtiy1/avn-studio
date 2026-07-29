import { describe, it, expect } from 'vitest';
import {
  createMockLLMAdapter,
  createMockImageAdapter,
  createRegistry,
  createDeepSeekAdapter,
} from '../src/index.js';

describe('mock LLM adapter', () => {
  it('returns configured text with fixed delay', async () => {
    const llm = createMockLLMAdapter({ responseText: '你好，旅行者。', delayMs: 20 });
    const t0 = Date.now();
    const result = await llm.chat({ messages: [{ role: 'user', content: 'hi' }] });
    expect(result.text).toBe('你好，旅行者。');
    expect(result.finishReason).toBe('stop');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(15);
  });

  it('streams deltas that concatenate to the full text', async () => {
    const llm = createMockLLMAdapter({ responseText: 'abcdefghij', chunkSize: 3 });
    const deltas: string[] = [];
    const result = await llm.chat({ messages: [{ role: 'user', content: 'hi' }] }, (d) => deltas.push(d));
    expect(deltas).toEqual(['abc', 'def', 'ghi', 'j']);
    expect(deltas.join('')).toBe(result.text);
  });

  it('estimates cost in tokens', () => {
    const llm = createMockLLMAdapter();
    const est = llm.estimate({ messages: [{ role: 'user', content: 'hello world!' }] });
    expect(est.unit).toBe('token');
    expect(est.amount).toBeGreaterThan(0);
  });
});

describe('mock image adapter', () => {
  it('returns svg data-url placeholders of requested count', async () => {
    const img = createMockImageAdapter();
    const result = await img.generate({ prompt: '樱花树下的少女', size: { w: 640, h: 360 }, count: 2 });
    expect(result.images).toHaveLength(2);
    for (const image of result.images) {
      expect(image.mime).toBe('image/svg+xml');
      expect(image.url.startsWith('data:image/svg+xml')).toBe(true);
      const svg = decodeURIComponent(image.url.split(',')[1]!);
      expect(svg).toContain('width="640"');
      expect(svg).toContain('height="360"');
    }
  });
});

describe('AdapterRegistry', () => {
  it('registers, lists and resolves per-kind defaults', () => {
    const registry = createRegistry();
    const llmA = createMockLLMAdapter();
    const llmB = createDeepSeekAdapter({ apiKey: 'sk-test', model: 'deepseek-chat' });
    const img = createMockImageAdapter();
    registry.register(llmA);
    registry.register(llmB);
    registry.register(img);

    // 第一个注册者为默认
    expect(registry.resolve('llm').meta.id).toBe('mock');
    expect(registry.resolve('image').meta.id).toBe('mock-image');

    // 显式切换默认实例
    registry.setDefault('llm', 'deepseek');
    expect(registry.resolve('llm').meta.id).toBe('deepseek');

    // list 全量与按 kind 过滤
    expect(registry.list()).toHaveLength(3);
    expect(registry.list('llm').map((m) => m.id).sort()).toEqual(['deepseek', 'mock']);
    expect(registry.list('tts')).toEqual([]);
  });

  it('throws when resolving unregistered kind or setting unknown default', () => {
    const registry = createRegistry();
    expect(() => registry.resolve('tts')).toThrow(/no adapter registered/);
    expect(() => registry.setDefault('llm', 'nope')).toThrow(/not registered/);
  });
});
