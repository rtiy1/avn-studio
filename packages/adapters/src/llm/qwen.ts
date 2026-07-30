import { z } from 'zod';
import type { LLMAdapter } from '../types.js';
import { createOpenAICompatAdapter, type OpenAICompatDeps } from './openai-compat.js';

/** 通义千问模型枚举（DashScope 兼容模式常用文本模型） */
export const QWEN_MODELS = ['qwen-turbo', 'qwen-plus', 'qwen-max'] as const;

/** 通义千问预置配置：只需填 apiKey（model 默认 qwen-plus） */
export const QwenConfigSchema = z.object({
  apiKey: z.string().min(1, 'API Key 必填'),
  model: z.enum(QWEN_MODELS).default('qwen-plus'),
});
export type QwenConfig = z.infer<typeof QwenConfigSchema>;

/** 阿里云百炼 DashScope 的 OpenAI 兼容模式端点 */
export const QWEN_ENDPOINT = 'https://dashscope.aliyuncs.com/compatible-mode/v1';

/** 通义千问适配器 = openai-compat 预置 endpoint/model */
export function createQwenAdapter(config: z.input<typeof QwenConfigSchema>, deps: OpenAICompatDeps = {}): LLMAdapter {
  const cfg = QwenConfigSchema.parse(config);
  const inner = createOpenAICompatAdapter(
    { endpoint: QWEN_ENDPOINT, apiKey: cfg.apiKey, model: cfg.model },
    deps,
    { id: 'qwen', displayName: '通义千问' },
  );
  // configSchema 对用户暴露通义自己的精简配置
  return { ...inner, meta: { ...inner.meta, configSchema: QwenConfigSchema } };
}
