import { describe, it, expect, vi } from 'vitest';
import { createRegistry } from '../src/registry.js';
import { audioResultToDataUrl, silentWav } from '../src/tts/wav.js';
import { MOCK_VOICES, createMockTTSAdapter } from '../src/tts/mock.js';
import { COSYVOICE_ENDPOINT, createCosyVoiceAdapter, parseVoicesPayload } from '../src/tts/cosyvoice.js';
import { GPT_SOVITS_ENDPOINT, createGPTSoVITSAdapter, parseGPTSoVITSVoices } from '../src/tts/gpt-sovits.js';

/** 二进制音频响应（本地模拟，不联网） */
function audioResponse(bytes: ArrayBuffer, mime = 'audio/wav'): Response {
  return new Response(bytes, { status: 200, headers: { 'content-type': mime } });
}

const header = (buf: ArrayBuffer, offset: number, len: number): string =>
  String.fromCharCode(...new Uint8Array(buf, offset, len));

describe('mock tts adapter', () => {
  it('synthesize 返回合法 WAV（RIFF/WAVE 头 + PCM 静音）', async () => {
    const tts = createMockTTSAdapter();
    expect(tts.meta.id).toBe('mock-tts');
    expect(tts.meta.kind).toBe('tts');

    const result = await tts.synthesize({ text: '今天的夕阳很好看呢。', voiceId: 'mock-female-1' });
    expect(result.mime).toBe('audio/wav');
    expect(result.durationMs).toBe(100);
    expect(header(result.audio, 0, 4)).toBe('RIFF');
    expect(header(result.audio, 8, 4)).toBe('WAVE');
    // 0.1 秒 @8kHz 16bit 单声道 = 44 头 + 800 采样 * 2 字节
    expect(result.audio.byteLength).toBe(44 + 1600);
  });

  it('listVoices 返回 3 个预置声线；空文本报错', async () => {
    const tts = createMockTTSAdapter();
    const voices = await tts.listVoices();
    expect(voices).toEqual(MOCK_VOICES);
    expect(voices).toHaveLength(3);
    await expect(tts.synthesize({ text: '  ', voiceId: 'mock-female-1' })).rejects.toThrow();
  });

  it('audioResultToDataUrl 产出可解码回原字节的 data-url', async () => {
    const result = await createMockTTSAdapter().synthesize({ text: 'hi', voiceId: 'v' });
    const dataUrl = audioResultToDataUrl(result);
    expect(dataUrl.startsWith('data:audio/wav;base64,')).toBe(true);
    const decoded = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
    expect(decoded.length).toBe(result.audio.byteLength);
    expect(decoded.slice(0, 4)).toBe('RIFF');
  });
});

describe('cosyvoice adapter (mock fetch, offline)', () => {
  it('synthesize POST /api/tts，携带 text/voice/emotion', async () => {
    const fetchImpl = vi.fn(async () => audioResponse(silentWav(100)));
    const tts = createCosyVoiceAdapter({ defaultVoice: '中文女' }, { fetchImpl: fetchImpl as unknown as typeof fetch });

    const result = await tts.synthesize({ text: '你好', voiceId: '中文男', emotion: 'happy' });
    expect(result.mime).toBe('audio/wav');
    expect(header(result.audio, 0, 4)).toBe('RIFF');

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${COSYVOICE_ENDPOINT}/api/tts`);
    expect(url).toBe('http://localhost:50000/api/tts');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ text: '你好', voice: '中文男', emotion: 'happy' });
  });

  it('voiceId 缺省回落 defaultVoice；baseUrl 可覆盖；HTTP 错误抛错', async () => {
    const fetchImpl = vi.fn(async () => audioResponse(silentWav(100)));
    const tts = createCosyVoiceAdapter(
      { baseUrl: 'http://10.0.0.2:50000/', defaultVoice: '中文女' },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    await tts.synthesize({ text: '你好', voiceId: '' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://10.0.0.2:50000/api/tts');
    expect(JSON.parse(String(init.body))).toEqual({ text: '你好', voice: '中文女' });

    const failing = createCosyVoiceAdapter({}, {
      fetchImpl: (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch,
    });
    await expect(failing.synthesize({ text: 'x', voiceId: 'v' })).rejects.toThrow(/HTTP 500/);
  });

  it('listVoices GET /api/voices，兼容字符串/对象/包裹三种负载', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify(['中文女', '中文男']), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const tts = createCosyVoiceAdapter({}, { fetchImpl: fetchImpl as unknown as typeof fetch });
    const voices = await tts.listVoices();
    const [voicesUrl] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(voicesUrl).toBe('http://localhost:50000/api/voices');
    expect(voices).toEqual([
      { id: '中文女', name: '中文女' },
      { id: '中文男', name: '中文男' },
    ]);

    expect(parseVoicesPayload({ voices: [{ id: 'v1', name: '女声', language: 'zh', gender: 'female' }] })).toEqual([
      { id: 'v1', name: '女声', language: 'zh', gender: 'female' },
    ]);
  });
});

describe('gpt-sovits adapter (mock fetch, offline)', () => {
  const VOICES_CONF = 'yuki|小雪|/data/refs/yuki.wav\nrei|小玲|/data/refs/rei.wav';

  it('synthesize POST /，参数 { text, text_language, refer_wav_path }', async () => {
    const fetchImpl = vi.fn(async () => audioResponse(silentWav(100)));
    const tts = createGPTSoVITSAdapter({ voices: VOICES_CONF }, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(tts.meta.id).toBe('gpt-sovits');

    await tts.synthesize({ text: '早上好', voiceId: 'yuki' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${GPT_SOVITS_ENDPOINT}/`);
    expect(url).toBe('http://localhost:9880/');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      text: '早上好',
      text_language: 'zh',
      refer_wav_path: '/data/refs/yuki.wav',
    });
  });

  it('voiceId 未命中配置时按参考音频路径直用；textLanguage 可配置', async () => {
    const fetchImpl = vi.fn(async () => audioResponse(silentWav(100)));
    const tts = createGPTSoVITSAdapter(
      { textLanguage: 'ja', voices: VOICES_CONF },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    await tts.synthesize({ text: 'おはよう', voiceId: '/tmp/custom_ref.wav' });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      text: 'おはよう',
      text_language: 'ja',
      refer_wav_path: '/tmp/custom_ref.wav',
    });
  });

  it('listVoices 返回配置的声线列表（格式不完整的行忽略）', async () => {
    const tts = createGPTSoVITSAdapter({ voices: `${VOICES_CONF}\n\nbroken-line` });
    expect(await tts.listVoices()).toEqual([
      { id: 'yuki', name: '小雪', referWavPath: '/data/refs/yuki.wav' },
      { id: 'rei', name: '小玲', referWavPath: '/data/refs/rei.wav' },
    ]);
    expect(parseGPTSoVITSVoices(undefined)).toEqual([]);
  });
});

describe('registry (kind=tts)', () => {
  it('TTS 适配器注册后可按 kind 解析，首个注册者为默认', () => {
    const registry = createRegistry();
    registry.register(createMockTTSAdapter());
    registry.register(createGPTSoVITSAdapter());
    expect(registry.resolve('tts').meta.id).toBe('mock-tts');
    expect(registry.list('tts').map((m) => m.id)).toEqual(['mock-tts', 'gpt-sovits']);
    registry.setDefault('tts', 'gpt-sovits');
    expect(registry.resolve('tts').meta.id).toBe('gpt-sovits');
  });
});
