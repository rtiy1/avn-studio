import { z } from 'zod';
import {
  DeepSeekConfigSchema,
  MockImageConfigSchema,
  MockLLMConfigSchema,
  OpenAICompatConfigSchema,
  QWEN_MODELS,
  QwenConfigSchema,
  createDeepSeekAdapter,
  createMockImageAdapter,
  createMockLLMAdapter,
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
