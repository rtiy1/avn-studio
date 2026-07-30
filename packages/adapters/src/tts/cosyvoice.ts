import { z } from 'zod';
import type { TTSAdapter, VoiceInfo } from '../types.js';
import type { TTSDeps } from './types.js';

/**
 * CosyVoice 适配器（阿里达摩院开源 TTS，本地部署）。
 * 约定 HTTP 服务：POST /api/tts 合成（返回音频字节）、GET /api/voices 列声线。
 */
export const CosyVoiceConfigSchema = z.object({
  baseUrl: z.string().url().optional(),
  defaultVoice: z.string().optional(),
});
export type CosyVoiceConfig = z.input<typeof CosyVoiceConfigSchema>;

export const COSYVOICE_ENDPOINT = 'http://localhost:50000';

interface RawVoice {
  id?: string;
  name?: string;
  language?: string;
  gender?: string;
}

/** 声线响应兼容三种形态：字符串数组 / 对象数组 / { voices: [...] } */
export function parseVoicesPayload(payload: unknown): VoiceInfo[] {
  const list = Array.isArray(payload) ? payload : ((payload as { voices?: unknown[] })?.voices ?? []);
  return list.map((v): VoiceInfo => {
    if (typeof v === 'string') return { id: v, name: v };
    const raw = v as RawVoice;
    const id = raw.id ?? raw.name ?? '';
    return {
      id,
      name: raw.name ?? id,
      ...(raw.language ? { language: raw.language } : {}),
      ...(raw.gender === 'male' || raw.gender === 'female' || raw.gender === 'neutral' ? { gender: raw.gender } : {}),
    };
  });
}

export function createCosyVoiceAdapter(config: CosyVoiceConfig = {}, deps: TTSDeps = {}): TTSAdapter {
  const cfg = CosyVoiceConfigSchema.parse(config);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const base = (cfg.baseUrl ?? COSYVOICE_ENDPOINT).replace(/\/+$/, '');

  return {
    meta: {
      id: 'cosyvoice',
      kind: 'tts',
      displayName: 'CosyVoice（本地部署）',
      configSchema: CosyVoiceConfigSchema,
    },

    async synthesize(req) {
      const voice = req.voiceId || cfg.defaultVoice;
      if (!voice) throw new Error('未指定声线（voiceId 或 defaultVoice）');
      const res = await fetchImpl(`${base}/api/tts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: req.text, voice, ...(req.emotion ? { emotion: req.emotion } : {}) }),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`CosyVoice 合成失败: HTTP ${res.status} ${detail.slice(0, 300)}`);
      }
      const mime = res.headers.get('content-type')?.split(';')[0] || 'audio/wav';
      return { audio: await res.arrayBuffer(), mime };
    },

    async listVoices() {
      const res = await fetchImpl(`${base}/api/voices`);
      if (!res.ok) throw new Error(`CosyVoice 声线列表失败: HTTP ${res.status}`);
      return parseVoicesPayload(await res.json());
    },
  };
}
