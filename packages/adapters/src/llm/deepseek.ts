import { z } from 'zod';
import type { LLMAdapter } from '../types.js';
import { createOpenAICompatAdapter, type OpenAICompatDeps } from './openai-compat.js';

/** DeepSeek 官方端点预置配置：只需填 apiKey（model 默认 deepseek-chat） */
export const DeepSeekConfigSchema = z.object({
  apiKey: z.string(),
  model: z.string().default('deepseek-chat'),
});
export type DeepSeekConfig = z.infer<typeof DeepSeekConfigSchema>;

export const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com';

/** DeepSeek 适配器 = openai-compat 预置 endpoint/model */
export function createDeepSeekAdapter(config: DeepSeekConfig, deps: OpenAICompatDeps = {}): LLMAdapter {
  const cfg = DeepSeekConfigSchema.parse(config);
  const inner = createOpenAICompatAdapter(
    { endpoint: DEEPSEEK_ENDPOINT, apiKey: cfg.apiKey, model: cfg.model },
    deps,
    { id: 'deepseek', displayName: 'DeepSeek' },
  );
  // configSchema 对用户暴露 DeepSeek 自己的精简配置
  return { ...inner, meta: { ...inner.meta, configSchema: DeepSeekConfigSchema } };
}
