import type { ZodSchema } from 'zod';

// ---------------- 通用（技术方案 §3.1） ----------------

export interface AdapterMeta {
  id: string; // 'deepseek' | 'qwen' | 'comfyui' ...
  kind: 'llm' | 'image' | 'tts' | 'music';
  displayName: string;
  configSchema: ZodSchema; // 该服务需要的配置项（key、endpoint、model 等）
}

export interface CostEstimate {
  unit: 'token' | 'image' | 'second';
  amount: number;
  note?: string;
}

// ---------------- LLM ----------------

export interface ChatRequest {
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  temperature?: number;
  jsonSchema?: object; // 结构化输出（分支建议等场景强制 JSON）
}

/** 技术方案未给出字段定义，此处按最小必要设计 */
export interface ChatResult {
  text: string;
  finishReason?: string;
  usage?: { promptTokens?: number; completionTokens?: number };
}

export interface LLMAdapter {
  meta: AdapterMeta;
  /** SSE 流式：提供 onDelta 时按增量回调，Promise 返回完整结果 */
  chat(req: ChatRequest, onDelta?: (chunk: string) => void): Promise<ChatResult>;
  estimate(req: ChatRequest): CostEstimate;
}

// ---------------- 文生图 ----------------

export interface ImageRequest {
  prompt: string;
  negativePrompt?: string;
  stylePresetId?: string; // 项目全局风格预设
  referenceImages?: Blob[]; // 角色一致性参考图
  size: { w: number; h: number };
  count?: number;
}

/** 图片以 data-url 或可寻址 url 返回，宿主自行落盘 */
export interface ImageResult {
  images: { url: string; mime: string }[];
}

export interface ImageGenAdapter {
  meta: AdapterMeta;
  generate(req: ImageRequest): Promise<ImageResult>; // 异步任务轮询封装在实现内
  supports: { referenceImage: boolean; batchExpressions: boolean; transparent: boolean };
}

// ---------------- TTS ----------------

export interface AudioResult {
  audio: ArrayBuffer;
  mime: string;
  durationMs?: number;
}

export interface VoiceInfo {
  id: string;
  name: string;
  language?: string;
  gender?: 'male' | 'female' | 'neutral';
}

export interface TTSAdapter {
  meta: AdapterMeta;
  synthesize(req: { text: string; voiceId: string; emotion?: string }): Promise<AudioResult>;
  listVoices(): Promise<VoiceInfo[]>;
}

// ---------------- 注册中心 ----------------

export type AnyAdapter = LLMAdapter | ImageGenAdapter | TTSAdapter;

/** kind → 适配器类型映射（music 为 P1 规划，暂无接口） */
export type AdapterFor<K extends AdapterMeta['kind']> = K extends 'llm'
  ? LLMAdapter
  : K extends 'image'
    ? ImageGenAdapter
    : K extends 'tts'
      ? TTSAdapter
      : never;

/** 注册中心：设置页按 kind 列出可用服务，用户为每类能力绑定一个默认实例 */
export interface AdapterRegistry {
  register(a: LLMAdapter | ImageGenAdapter | TTSAdapter): void;
  resolve<K extends AdapterMeta['kind']>(kind: K): AdapterFor<K>; // 取当前默认
  list(kind?: AdapterMeta['kind']): AdapterMeta[];
}
