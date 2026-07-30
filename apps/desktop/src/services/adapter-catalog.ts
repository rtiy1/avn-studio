import { z } from 'zod';
import {
  ComfyUIConfigSchema,
  CosyVoiceConfigSchema,
  DeepSeekConfigSchema,
  GPTSoVITSConfigSchema,
  MockImageConfigSchema,
  MockLLMConfigSchema,
  MockTTSConfigSchema,
  OpenAICompatConfigSchema,
  QWEN_MODELS,
  QwenConfigSchema,
  createComfyUIAdapter,
  createCosyVoiceAdapter,
  createDeepSeekAdapter,
  createGPTSoVITSAdapter,
  createMockImageAdapter,
  createMockLLMAdapter,
  createMockTTSAdapter,
  createOpenAICompatAdapter,
  createQwenAdapter,
  createRegistry,
  type AdapterMeta,
  type AnyAdapter,
  type DefaultAdapterRegistry,
} from '@avn-studio/adapters';

/** 设置页表单字段描述（渲染用；校验以 schema 为准） */
export interface ProviderField {
  key: string;
  label: string;
  type: 'text' | 'password' | 'number' | 'select';
  placeholder?: string;
  /** type=select 时的候选项（源自 schema 枚举） */
  options?: readonly string[];
}

/** 可配置的适配器类别（BYOK 目录）。新增服务 = 在此登记 + adapters 包提供实现 */
export interface ProviderSpec {
  id: string;
  kind: AdapterMeta['kind'];
  displayName: string;
  description: string;
  /** 无需配置即可用（mock 类） */
  optionalConfig: boolean;
  schema: z.ZodTypeAny;
  fields: ProviderField[];
  create(config: Record<string, unknown>): AnyAdapter;
}

export const PROVIDERS: ProviderSpec[] = [
  {
    id: 'mock',
    kind: 'llm',
    displayName: 'Mock LLM（离线）',
    description: '内置演示用 LLM，无需密钥，固定文本流式返回。',
    optionalConfig: true,
    schema: MockLLMConfigSchema,
    fields: [
      { key: 'responseText', label: '回复文本', type: 'text', placeholder: '（mock）今天的夕阳很好看呢。' },
      { key: 'delayMs', label: '总延迟(ms)', type: 'number', placeholder: '600' },
    ],
    create: (config) => createMockLLMAdapter(MockLLMConfigSchema.parse(config)),
  },
  {
    id: 'openai-compat',
    kind: 'llm',
    displayName: 'OpenAI 兼容端点',
    description: '通义 / Kimi / GLM / Ollama / vLLM 等任意 OpenAI 兼容服务。',
    optionalConfig: false,
    schema: OpenAICompatConfigSchema,
    fields: [
      { key: 'endpoint', label: 'API Base', type: 'text', placeholder: 'https://dashscope.aliyuncs.com/compatible-mode' },
      { key: 'apiKey', label: 'API Key', type: 'password' },
      { key: 'model', label: '模型名', type: 'text', placeholder: 'qwen-plus' },
    ],
    create: (config) => createOpenAICompatAdapter(OpenAICompatConfigSchema.parse(config)),
  },
  {
    id: 'deepseek',
    kind: 'llm',
    displayName: 'DeepSeek',
    description: 'DeepSeek 官方端点（api.deepseek.com），只需填 API Key。',
    optionalConfig: false,
    schema: DeepSeekConfigSchema,
    fields: [
      { key: 'apiKey', label: 'API Key', type: 'password' },
      { key: 'model', label: '模型名', type: 'text', placeholder: 'deepseek-chat' },
      { key: 'baseUrl', label: 'API Base（可选覆盖）', type: 'text', placeholder: 'https://api.deepseek.com' },
    ],
    create: (config) => createDeepSeekAdapter(DeepSeekConfigSchema.parse(config)),
  },
  {
    id: 'qwen',
    kind: 'llm',
    displayName: '通义千问（Qwen）',
    description: '阿里云百炼 DashScope OpenAI 兼容模式，只需填 API Key。',
    optionalConfig: false,
    schema: QwenConfigSchema,
    fields: [
      { key: 'apiKey', label: 'API Key', type: 'password' },
      { key: 'model', label: '模型', type: 'select', options: QWEN_MODELS, placeholder: 'qwen-plus' },
    ],
    create: (config) => createQwenAdapter(QwenConfigSchema.parse(config)),
  },
  {
    id: 'mock-image',
    kind: 'image',
    displayName: 'Mock 文生图（占位图）',
    description: '内置演示用文生图，返回 SVG 占位图，无需密钥。',
    optionalConfig: true,
    schema: MockImageConfigSchema,
    fields: [
      { key: 'background', label: '占位底色', type: 'text', placeholder: '#3b4252' },
      { key: 'foreground', label: '文字颜色', type: 'text', placeholder: '#eceff4' },
    ],
    create: (config) => createMockImageAdapter(MockImageConfigSchema.parse(config)),
  },
  {
    id: 'comfyui',
    kind: 'image',
    displayName: 'ComfyUI（本地部署）',
    description: '本地 ComfyUI 深度集成：文生图、表情差分、角色一致性工作流。默认 http://localhost:8188。',
    optionalConfig: false,
    schema: ComfyUIConfigSchema,
    fields: [
      { key: 'baseUrl', label: '服务地址', type: 'text', placeholder: 'http://localhost:8188' },
      { key: 'defaultWorkflow', label: '默认工作流', type: 'select', options: ['txt2img', 'img2img-expression', 'consistent-character'] },
      { key: 'workflowTemplate', label: '自定义工作流路径（可选）', type: 'text', placeholder: '/path/to/workflow.json' },
    ],
    create: (config) => createComfyUIAdapter(ComfyUIConfigSchema.parse(config)),
  },
  {
    id: 'mock-tts',
    kind: 'tts',
    displayName: 'Mock TTS（静音占位）',
    description: '内置演示用 TTS，返回 0.1 秒静音 WAV，无需密钥。',
    optionalConfig: true,
    schema: MockTTSConfigSchema,
    fields: [
      { key: 'delayMs', label: '总延迟(ms)', type: 'number', placeholder: '0' },
      { key: 'durationMs', label: '静音时长(ms)', type: 'number', placeholder: '100' },
    ],
    create: (config) => createMockTTSAdapter(MockTTSConfigSchema.parse(config)),
  },
  {
    id: 'cosyvoice',
    kind: 'tts',
    displayName: 'CosyVoice（本地部署）',
    description: '阿里达摩院开源 TTS，预置 http://localhost:50000（POST /api/tts）。',
    optionalConfig: false,
    schema: CosyVoiceConfigSchema,
    fields: [
      { key: 'baseUrl', label: '服务地址（可选覆盖）', type: 'text', placeholder: 'http://localhost:50000' },
      { key: 'defaultVoice', label: '默认声线（可选）', type: 'text', placeholder: '中文女' },
    ],
    create: (config) => createCosyVoiceAdapter(CosyVoiceConfigSchema.parse(config)),
  },
  {
    id: 'gpt-sovits',
    kind: 'tts',
    displayName: 'GPT-SoVITS（本地部署）',
    description: '预置 http://localhost:9880（POST /）；声线在下方配置，一行一条。',
    optionalConfig: false,
    schema: GPTSoVITSConfigSchema,
    fields: [
      { key: 'baseUrl', label: '服务地址（可选覆盖）', type: 'text', placeholder: 'http://localhost:9880' },
      { key: 'textLanguage', label: '文本语种', type: 'text', placeholder: 'zh' },
      { key: 'voices', label: '声线列表（声线id|显示名|参考音频路径）', type: 'text', placeholder: 'yuki|小雪|/data/refs/yuki.wav' },
    ],
    create: (config) => createGPTSoVITSAdapter(GPTSoVITSConfigSchema.parse(config)),
  },
];

export interface AdapterSettings {
  /** providerId → 已保存配置 */
  configs: Record<string, Record<string, unknown>>;
  /** 每类能力的默认实例（适配器 meta.id） */
  defaults: Partial<Record<AdapterMeta['kind'], string>>;
}

export const EMPTY_ADAPTER_SETTINGS: AdapterSettings = { configs: {}, defaults: {} };

/** provider 目录 id → 实例化后适配器 meta.id（大多一致，mock-image 例外之类以 meta 为准） */
function instantiate(spec: ProviderSpec, config: Record<string, unknown>): AnyAdapter | null {
  const parsed = spec.schema.safeParse(config);
  if (!parsed.success) return null;
  try {
    return spec.create(config);
  } catch {
    return null;
  }
}

/**
 * 按当前设置组装 AdapterRegistry（复用 adapters 包 DefaultAdapterRegistry）。
 * mock 类无需配置恒注册（保证无 Key 全流程可体验）；其余按配置合法性注册；
 * 再按 defaults 调 setDefault 绑定默认实例。
 */
export function buildRegistry(settings: AdapterSettings): DefaultAdapterRegistry {
  const registry = createRegistry();
  for (const spec of PROVIDERS) {
    const config = settings.configs[spec.id] ?? {};
    if (spec.optionalConfig) {
      registry.register(instantiate(spec, config) ?? spec.create({}));
    } else {
      const adapter = instantiate(spec, config);
      if (adapter) registry.register(adapter);
    }
  }
  for (const [kind, id] of Object.entries(settings.defaults)) {
    if (id && registry.get(kind as AdapterMeta['kind'], id)) {
      registry.setDefault(kind as AdapterMeta['kind'], id);
    }
  }
  return registry;
}
