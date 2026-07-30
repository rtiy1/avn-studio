import { describe, it, expect, vi } from 'vitest';
import { QWEN_ENDPOINT, QwenConfigSchema, createQwenAdapter } from '../src/llm/qwen.js';

/** 把若干字符串块组装成一个 SSE 字节流 Response（本地模拟，不联网） */
function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const data = (obj: object): string => `data: ${JSON.stringify(obj)}\n\n`;
const delta = (content: string): string => data({ choices: [{ delta: { content } }] });

describe('qwen adapter (simulated stream, offline)', () => {
  it('streams SSE deltas via onDelta and hits DashScope compatible-mode endpoint', async () => {
    const fetchImpl = vi.fn(async () =>
      sseResponse([
        delta('夜色'),
        // 故意把一个事件拆成两个网络块，验证跨块缓冲
        'data: {"choices":[{"delta":{"content":"渐深，"}',
        '}]}\n\n',
        delta('灯火初上。'),
        data({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
        'data: [DONE]\n\n',
      ]),
    );
    const llm = createQwenAdapter({ apiKey: 'sk-qwen-test' }, { fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(llm.meta.id).toBe('qwen');
    expect(llm.meta.kind).toBe('llm');

    const deltas: string[] = [];
    const result = await llm.chat({ messages: [{ role: 'user', content: '续写' }] }, (d) => deltas.push(d));

    expect(deltas).toEqual(['夜色', '渐深，', '灯火初上。']);
    expect(result.text).toBe('夜色渐深，灯火初上。');
    expect(result.finishReason).toBe('stop');

    // 请求体验证：流式开启、鉴权头、DashScope 端点拼接（/v1 不重复）
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${QWEN_ENDPOINT}/chat/completions`);
    expect(url).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body['stream']).toBe(true);
    expect(body['model']).toBe('qwen-plus'); // 未指定时默认 qwen-plus
    expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer sk-qwen-test');
  });

  it('uses the selected enum model in request body', async () => {
    const fetchImpl = vi.fn(async () => sseResponse(['data: [DONE]\n\n']));
    const llm = createQwenAdapter(
      { apiKey: 'sk-qwen-test', model: 'qwen-max' },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    await llm.chat({ messages: [{ role: 'user', content: 'hi' }] }, () => {});
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((JSON.parse(String(init.body)) as Record<string, unknown>)['model']).toBe('qwen-max');
  });

  it('validates config: apiKey required, model restricted to enum', () => {
    expect(QwenConfigSchema.safeParse({}).success).toBe(false);
    expect(QwenConfigSchema.safeParse({ apiKey: '' }).success).toBe(false);
    expect(QwenConfigSchema.safeParse({ apiKey: 'sk-x', model: 'gpt-4o' }).success).toBe(false);
    const parsed = QwenConfigSchema.parse({ apiKey: 'sk-x' });
    expect(parsed.model).toBe('qwen-plus');
  });
});
