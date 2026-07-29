import { describe, it, expect, vi } from 'vitest';
import { createOpenAICompatAdapter, SSEParser } from '../src/llm/openai-compat.js';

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

describe('SSEParser', () => {
  it('parses events split across arbitrary chunk boundaries', () => {
    const parser = new SSEParser();
    // 一个事件被拆成两块喂入
    let r = parser.push('data: {"a"');
    expect(r.payloads).toEqual([]);
    r = parser.push(':1}\n\ndata: {"b":2}\n\n');
    expect(r.payloads).toEqual(['{"a":1}', '{"b":2}']);
    expect(r.done).toBe(false);
  });

  it('handles [DONE], comments and non-data lines', () => {
    const parser = new SSEParser();
    const r = parser.push(': keep-alive\nevent: message\ndata: {"x":1}\n\ndata: [DONE]\n\n');
    expect(r.payloads).toEqual(['{"x":1}']);
    expect(r.done).toBe(true);
  });

  it('supports CRLF line endings', () => {
    const parser = new SSEParser();
    const r = parser.push('data: {"y":2}\r\n\r\ndata: [DONE]\r\n\r\n');
    expect(r.payloads).toEqual(['{"y":2}']);
    expect(r.done).toBe(true);
  });
});

describe('openai-compat adapter (simulated stream, offline)', () => {
  const config = { endpoint: 'https://llm.example.com', apiKey: 'sk-test', model: 'test-model' };

  it('streams SSE deltas via onDelta and returns full text', async () => {
    const fetchImpl = vi.fn(async () =>
      sseResponse([
        delta('少女'),
        // 故意把一个事件拆成两个网络块，验证跨块缓冲
        'data: {"choices":[{"delta":{"content":"抬起头，"}',
        '}]}\n\n',
        delta('望向远方。'),
        data({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
        'data: [DONE]\n\n',
      ]),
    );
    const llm = createOpenAICompatAdapter(config, { fetchImpl: fetchImpl as unknown as typeof fetch });

    const deltas: string[] = [];
    const result = await llm.chat({ messages: [{ role: 'user', content: '续写' }], temperature: 0.7 }, (d) => deltas.push(d));

    expect(deltas).toEqual(['少女', '抬起头，', '望向远方。']);
    expect(result.text).toBe('少女抬起头，望向远方。');
    expect(result.finishReason).toBe('stop');

    // 请求体验证：流式开启、鉴权头、端点拼接
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://llm.example.com/v1/chat/completions');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body['stream']).toBe(true);
    expect(body['model']).toBe('test-model');
    expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer sk-test');
  });

  it('does non-streaming request when onDelta is absent', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '完整回复' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const llm = createOpenAICompatAdapter(config, { fetchImpl: fetchImpl as unknown as typeof fetch });
    const result = await llm.chat({ messages: [{ role: 'user', content: 'hi' }] });
    expect(result.text).toBe('完整回复');
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 5 });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((JSON.parse(String(init.body)) as Record<string, unknown>)['stream']).toBe(false);
  });

  it('throws a descriptive error on HTTP failure', async () => {
    const fetchImpl = vi.fn(async () => new Response('unauthorized', { status: 401 }));
    const llm = createOpenAICompatAdapter(config, { fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(llm.chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow(/HTTP 401/);
  });

  it('appends /v1 correctly for endpoints already ending with /v1', async () => {
    const fetchImpl = vi.fn(async () => sseResponse(['data: [DONE]\n\n']));
    const llm = createOpenAICompatAdapter(
      { ...config, endpoint: 'http://localhost:11434/v1' },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    await llm.chat({ messages: [{ role: 'user', content: 'hi' }] }, () => {});
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
  });
});
