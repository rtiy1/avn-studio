import { z } from 'zod';
import type { TTSAdapter, VoiceInfo } from '../types.js';
import type { TTSDeps } from './types.js';

/**
 * GPT-SoVITS 适配器（api.py 推理服务，本地部署）。
 * POST / 合成：{ text, text_language, refer_wav_path } → WAV 字节。
 * 声线来自用户配置（每条声线 = 一段参考音频），listVoices 直接返回配置列表。
 */
export const GPTSoVITSConfigSchema = z.object({
  baseUrl: z.string().url().optional(),
  /** 合成文本语种（api.py 的 text_language） */
  textLanguage: z.string().default('zh'),
  /**
   * 声线列表，一行一条：`声线id|显示名|参考音频路径`
   * 例：yuki|小雪|/data/refs/yuki_calm.wav
   */
  voices: z.string().optional(),
});
export type GPTSoVITSConfig = z.input<typeof GPTSoVITSConfigSchema>;

export const GPT_SOVITS_ENDPOINT = 'http://localhost:9880';

export interface GPTSoVITSVoice extends VoiceInfo {
  referWavPath: string;
}

/** 解析配置声线文本（空行/格式不完整的行忽略） */
export function parseGPTSoVITSVoices(text: string | undefined): GPTSoVITSVoice[] {
  if (!text) return [];
  const voices: GPTSoVITSVoice[] = [];
  for (const raw of text.split('\n')) {
    const [id, name, referWavPath] = raw.split('|').map((s) => s.trim());
    if (id && referWavPath) voices.push({ id, name: name || id, referWavPath });
  }
  return voices;
}

export function createGPTSoVITSAdapter(config: GPTSoVITSConfig = {}, deps: TTSDeps = {}): TTSAdapter {
  const cfg = GPTSoVITSConfigSchema.parse(config);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const base = (cfg.baseUrl ?? GPT_SOVITS_ENDPOINT).replace(/\/+$/, '');
  const voices = parseGPTSoVITSVoices(cfg.voices);

  return {
    meta: {
      id: 'gpt-sovits',
      kind: 'tts',
      displayName: 'GPT-SoVITS（本地部署）',
      configSchema: GPTSoVITSConfigSchema,
    },

    async synthesize(req) {
      // voiceId 优先匹配配置声线；未命中时按参考音频路径直接使用
      const referWavPath = voices.find((v) => v.id === req.voiceId)?.referWavPath ?? req.voiceId;
      if (!referWavPath) throw new Error('未指定声线（voiceId 需为配置的声线 id 或参考音频路径）');
      const res = await fetchImpl(`${base}/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: req.text, text_language: cfg.textLanguage, refer_wav_path: referWavPath }),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`GPT-SoVITS 合成失败: HTTP ${res.status} ${detail.slice(0, 300)}`);
      }
      const mime = res.headers.get('content-type')?.split(';')[0] || 'audio/wav';
      return { audio: await res.arrayBuffer(), mime };
    },

    async listVoices() {
      return voices;
    },
  };
}
