import { z } from 'zod';
import type { AdapterMeta, ChatRequest, ChatResult, CostEstimate, LLMAdapter } from '../types.js';

/** OpenAI 兼容端点配置（DeepSeek/通义/Kimi/GLM/Ollama/vLLM 等均可用） */
export const OpenAICompatConfigSchema = z.object({
  endpoint: z.string().url().describe('API base，如 https://api.deepseek.com'),
  apiKey: z.string().optional(),
  model: z.string(),
  extraHeaders: z.record(z.string(), z.string()).optional(),
});
export type OpenAICompatConfig = z.infer<typeof OpenAICompatConfigSchema>;

export interface OpenAICompatDeps {
  /** 可注入 fetch 实现（测试用本地模拟流，不真实联网） */
  fetchImpl?: typeof fetch;
}

/**
 * 解析 OpenAI 风格的 SSE 字节流。
 * 逐块喂入 push()，按空行分隔事件，取 `data:` 行；`[DONE]` 结束。
 */
export class SSEParser {
  private buffer = '';

  /** 返回本块解析出的所有 data 负载（不含 [DONE]），done 表示流结束标记已出现 */
  push(text: string): { payloads: string[]; done: boolean } {
    this.buffer += text;
    const payloads: string[] = [];
    let done = false;
    // 事件以空行（\n\n 或 \r\n\r\n）分隔
    let idx: number;
    while ((idx = this.buffer.search(/\r?\n\r?\n/)) !== -1) {
      const rawEvent = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx).replace(/^\r?\n\r?\n/, '');
      for (const line of rawEvent.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue; // 忽略 event:/id:/注释行
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          done = true;
        } else if (data !== '') {
          payloads.push(data);
        }
      }
      if (done) break;
    }
    return { payloads, done };
  }
}

interface OpenAIStreamChunk {
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
}
interface OpenAIChatResponse {
  choices?: { message?: { content?: string | null }; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** 粗略 token 估算：CJK 约 1 字/Token，其余按 4 字符/Token */
export function roughTokenCount(text: string): number {
  const cjk = (text.match(/[\u3000-\u9fff\uf900-\ufaff]/g) ?? []).length;
  const rest = text.length - cjk;
  return cjk + Math.ceil(rest / 4);
}

export function createOpenAICompatAdapter(
  config: OpenAICompatConfig,
  deps: OpenAICompatDeps = {},
  metaOverrides: Partial<Pick<AdapterMeta, 'id' | 'displayName'>> = {},
): LLMAdapter {
  const cfg = OpenAICompatConfigSchema.parse(config);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const url = `${cfg.endpoint.replace(/\/+$/, '')}/v1/chat/completions`.replace('/v1/v1/', '/v1/');

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
    ...cfg.extraHeaders,
  };

  const buildBody = (req: ChatRequest, stream: boolean): object => ({
    model: cfg.model,
    messages: req.messages,
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.jsonSchema !== undefined
      ? { response_format: { type: 'json_schema', json_schema: { name: 'result', schema: req.jsonSchema } } }
      : {}),
    stream,
  });

  return {
    meta: {
      id: metaOverrides.id ?? 'openai-compat',
      kind: 'llm',
      displayName: metaOverrides.displayName ?? 'OpenAI 兼容端点',
      configSchema: OpenAICompatConfigSchema,
    },

    async chat(req, onDelta) {
      const stream = onDelta !== undefined;
      const res = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildBody(req, stream)),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`LLM request failed: HTTP ${res.status} ${detail.slice(0, 500)}`);
      }

      if (!stream) {
        const json = (await res.json()) as OpenAIChatResponse;
        const choice = json.choices?.[0];
        return {
          text: choice?.message?.content ?? '',
          finishReason: choice?.finish_reason ?? undefined,
          usage: json.usage
            ? { promptTokens: json.usage.prompt_tokens, completionTokens: json.usage.completion_tokens }
            : undefined,
        };
      }

      // ---- SSE 流式 ----
      if (!res.body) throw new Error('LLM response has no body for streaming');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SSEParser();
      let text = '';
      let finishReason: string | undefined;
      let streamDone = false;
      while (!streamDone) {
        const { value, done } = await reader.read();
        if (done) break;
        const { payloads, done: sseDone } = parser.push(decoder.decode(value, { stream: true }));
        streamDone = sseDone;
        for (const payload of payloads) {
          let chunk: OpenAIStreamChunk;
          try {
            chunk = JSON.parse(payload) as OpenAIStreamChunk;
          } catch {
            continue; // 忽略无法解析的心跳/异常块
          }
          const choice = chunk.choices?.[0];
          const delta = choice?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            text += delta;
            onDelta?.(delta);
          }
          if (choice?.finish_reason) finishReason = choice.finish_reason;
        }
      }
      return { text, finishReason };
    },

    estimate(req: ChatRequest): CostEstimate {
      const amount = req.messages.reduce((sum, m) => sum + roughTokenCount(m.content), 0);
      return { unit: 'token', amount, note: 'prompt tokens 粗估（CJK≈1字/token，其余≈4字符/token）' };
    },
  };
}
