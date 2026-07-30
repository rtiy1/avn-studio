import { z } from 'zod';
import type { TTSAdapter, VoiceInfo } from '../types.js';
import { silentWav } from './wav.js';

/** Mock TTS 配置 */
export const MockTTSConfigSchema = z.object({
  delayMs: z.number().int().min(0).default(0),
  /** 生成静音片段时长（毫秒） */
  durationMs: z.number().int().min(20).default(100),
});
export type MockTTSConfig = z.input<typeof MockTTSConfigSchema>;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 预置声线（离线演示用） */
export const MOCK_VOICES: VoiceInfo[] = [
  { id: 'mock-female-1', name: '少女·晴', language: 'zh', gender: 'female' },
  { id: 'mock-male-1', name: '青年·澈', language: 'zh', gender: 'male' },
  { id: 'mock-neutral-1', name: '旁白·中性', language: 'zh', gender: 'neutral' },
];

/** Mock TTS 适配器：返回 0.1 秒合法 PCM 静音 WAV，无网可用 */
export function createMockTTSAdapter(config: MockTTSConfig = {}): TTSAdapter {
  const cfg = MockTTSConfigSchema.parse(config);
  return {
    meta: {
      id: 'mock-tts',
      kind: 'tts',
      displayName: 'Mock TTS（静音占位）',
      configSchema: MockTTSConfigSchema,
    },

    async synthesize(req) {
      if (!req.text.trim()) throw new Error('text 不能为空');
      if (cfg.delayMs > 0) await sleep(cfg.delayMs);
      return { audio: silentWav(cfg.durationMs), mime: 'audio/wav', durationMs: cfg.durationMs };
    },

    async listVoices() {
      return MOCK_VOICES;
    },
  };
}
