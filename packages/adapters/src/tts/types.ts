// TTSAdapter / AudioResult / VoiceInfo 接口定义在 ../types.ts（技术方案 §3.1），此处集中转出
export type { AudioResult, TTSAdapter, VoiceInfo } from '../types.js';

/** TTS 适配器可注入依赖（测试用本地 fetch 模拟，不真实联网） */
export interface TTSDeps {
  fetchImpl?: typeof fetch;
}
