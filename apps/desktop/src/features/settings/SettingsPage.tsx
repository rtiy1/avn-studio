import { useState } from 'react';
import type { AdapterMeta, ImageGenAdapter, LLMAdapter, TTSAdapter } from '@avn-studio/adapters';
import { useRegistry, useSettingsStore } from '../../stores/settingsStore';
import { PROVIDERS, type ProviderSpec } from '../../services/adapter-catalog';
import { Badge, SectionTitle } from '../../shared/ui';
import { PluginsTab } from './PluginsTab';

const KIND_LABEL: Record<AdapterMeta['kind'], string> = {
  llm: '文本生成（LLM）',
  image: '文生图',
  tts: '语音合成（TTS）',
  music: '音乐生成',
};

const TABS = [
  { id: 'models', label: '模型服务' },
  { id: 'plugins', label: '插件' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** 设置页：「模型服务」（BYOK 适配器目录）与「插件」（插件管理）两个 tab */
export function SettingsPage() {
  const [tab, setTab] = useState<TabId>('models');

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mb-5 flex gap-1 border-b border-ink-800">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors ${
              tab === t.id
                ? 'border-accent-400 text-accent-400'
                : 'border-transparent text-ink-300 hover:text-ink-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'models' ? <ModelsTab /> : <PluginsTab />}
    </div>
  );
}

/** 「模型服务」tab（BYOK）：按能力类别列出适配器目录，配置 / 设默认 / 测试连通 */
function ModelsTab() {
  const kinds = [...new Set(PROVIDERS.map((p) => p.kind))];

  return (
    <div>
      <SectionTitle>模型服务（BYOK）</SectionTitle>
      <p className="mb-5 text-xs text-ink-400">
        密钥仅保存在本机（Web 模式存 IndexedDB；桌面版将迁移至 Stronghold 加密存储），不会上传任何服务器。
      </p>
      <div className="space-y-8">
        {kinds.map((kind) => (
          <section key={kind}>
            <h3 className="mb-3 text-sm font-semibold text-ink-200">{KIND_LABEL[kind]}</h3>
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {PROVIDERS.filter((p) => p.kind === kind).map((spec) => (
                <ProviderCard key={spec.id} spec={spec} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/** 表单值（全字符串）→ 适配器配置对象：空值剔除（走 schema 默认），number 字段转数字 */
function formToConfig(spec: ProviderSpec, form: Record<string, string>): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  for (const field of spec.fields) {
    const raw = (form[field.key] ?? '').trim();
    if (!raw) continue;
    config[field.key] = field.type === 'number' ? Number(raw) : raw;
  }
  return config;
}

type TestState = { status: 'idle' | 'busy' | 'ok' | 'fail'; message?: string };

function ProviderCard({ spec }: { spec: ProviderSpec }) {
  const settings = useSettingsStore((s) => s.settings);
  const saveConfig = useSettingsStore((s) => s.saveConfig);
  const setDefault = useSettingsStore((s) => s.setDefault);
  const registry = useRegistry();

  const saved = settings.configs[spec.id] ?? {};
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(spec.fields.map((f) => [f.key, saved[f.key] === undefined ? '' : String(saved[f.key])])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [savedFlash, setSavedFlash] = useState(false);
  const [test, setTest] = useState<TestState>({ status: 'idle' });

  // 注册中心里存在实例 = 配置合法可用；默认实例按 kind 比对
  const usable = registry.get(spec.kind, spec.id) !== undefined;
  const isDefault = usable && registry.resolve(spec.kind).meta.id === spec.id;

  const handleSave = async () => {
    const config = formToConfig(spec, form);
    const parsed = spec.schema.safeParse(config);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '');
        if (key && !next[key]) next[key] = issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    await saveConfig(spec.id, config);
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 1500);
  };

  const handleTest = async () => {
    setTest({ status: 'busy' });
    try {
      const config = formToConfig(spec, form);
      const adapter = spec.create(spec.optionalConfig ? config : spec.schema.parse(config));
      if (spec.kind === 'llm') {
        const result = await (adapter as LLMAdapter).chat({
          messages: [{ role: 'user', content: '连通测试：请回复任意内容。' }],
        });
        setTest({ status: 'ok', message: `回复：${result.text.slice(0, 40)}` });
      } else if (spec.kind === 'image') {
        const result = await (adapter as ImageGenAdapter).generate({ prompt: '连通测试', size: { w: 64, h: 64 } });
        setTest({ status: 'ok', message: `返回 ${result.images.length} 张图片` });
      } else if (spec.kind === 'tts') {
        const voices = await (adapter as TTSAdapter).listVoices();
        setTest({ status: 'ok', message: `返回 ${voices.length} 个声线` });
      } else {
        setTest({ status: 'ok' });
      }
    } catch (e) {
      setTest({ status: 'fail', message: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className={`card ${isDefault ? 'border-accent-500/60' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-medium">
            {spec.displayName}{' '}
            {isDefault && <Badge level="ok">默认</Badge>}
          </p>
          <p className="mt-1 text-xs text-ink-400">{spec.description}</p>
        </div>
        <button
          className="btn-secondary shrink-0"
          disabled={!usable || isDefault}
          title={usable ? '' : '先保存合法配置'}
          onClick={() => void setDefault(spec.kind, spec.id)}
        >
          设为默认
        </button>
      </div>

      <div className="mt-3 space-y-2.5">
        {spec.fields.map((field) => (
          <div key={field.key}>
            <label className="label">{field.label}</label>
            {field.type === 'select' ? (
              <select
                className="input"
                value={form[field.key] ?? ''}
                onChange={(e) => setForm((prev) => ({ ...prev, [field.key]: e.target.value }))}
              >
                <option value="">{field.placeholder ? `默认（${field.placeholder}）` : '默认'}</option>
                {(field.options ?? []).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                type={field.type === 'password' ? 'password' : 'text'}
                inputMode={field.type === 'number' ? 'numeric' : undefined}
                placeholder={field.placeholder ?? ''}
                value={form[field.key] ?? ''}
                onChange={(e) => setForm((prev) => ({ ...prev, [field.key]: e.target.value }))}
              />
            )}
            {errors[field.key] && <p className="mt-1 text-xs text-red-400">{errors[field.key]}</p>}
          </div>
        ))}
      </div>

      <div className="mt-3 flex items-center gap-2">
        <button className="btn-primary" onClick={() => void handleSave()}>
          保存配置
        </button>
        <button className="btn-secondary" disabled={test.status === 'busy'} onClick={() => void handleTest()}>
          {test.status === 'busy' ? '测试中…' : '测试连通'}
        </button>
        {savedFlash && <Badge level="ok">已保存</Badge>}
        {test.status === 'ok' && <Badge level="ok">连通成功</Badge>}
        {test.status === 'fail' && <Badge level="error">失败</Badge>}
      </div>
      {test.message && (
        <p className={`mt-2 break-all text-xs ${test.status === 'fail' ? 'text-red-400' : 'text-ink-400'}`}>{test.message}</p>
      )}
    </div>
  );
}
