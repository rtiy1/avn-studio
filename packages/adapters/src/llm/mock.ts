import { z } from 'zod';
import type { ChatRequest, CostEstimate, LLMAdapter } from '../types.js';
import { roughTokenCount } from './openai-compat.js';

/** Mock LLM 配置：无网可用，固定延迟返回可配置文本（供前端联调与测试） */
export const MockLLMConfigSchema = z.object({
  /** 完整回复文本 */
  responseText: z.string().default('（mock）今天的夕阳很好看呢。'),
  /** 总延迟毫秒数 */
  delayMs: z.number().int().min(0).default(0),
  /** 流式回调时每块字符数 */
  chunkSize: z.number().int().min(1).default(4),
});
export type MockLLMConfig = z.input<typeof MockLLMConfigSchema>;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function createMockLLMAdapter(config: MockLLMConfig = {}): LLMAdapter {
  const cfg = MockLLMConfigSchema.parse(config);
  return {
    meta: {
      id: 'mock',
      kind: 'llm',
      displayName: 'Mock LLM（离线）',
      configSchema: MockLLMConfigSchema,
    },

    async chat(req: ChatRequest, onDelta?: (chunk: string) => void) {
      const text = cfg.responseText;
      if (onDelta) {
        const chunks: string[] = [];
        for (let i = 0; i < text.length; i += cfg.chunkSize) {
          chunks.push(text.slice(i, i + cfg.chunkSize));
        }
        const perChunk = chunks.length > 0 ? cfg.delayMs / chunks.length : 0;
        for (const chunk of chunks) {
          if (perChunk > 0) await sleep(perChunk);
          onDelta(chunk);
        }
      } else if (cfg.delayMs > 0) {
        await sleep(cfg.delayMs);
      }
      return { text, finishReason: 'stop' };
    },

    estimate(req: ChatRequest): CostEstimate {
      const amount = req.messages.reduce((sum, m) => sum + roughTokenCount(m.content), 0);
      return { unit: 'token', amount, note: 'mock 适配器，不产生真实费用' };
    },
  };
}
