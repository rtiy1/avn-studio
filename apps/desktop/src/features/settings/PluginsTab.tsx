import { useEffect, useState } from 'react';
import type { PluginType } from '@avn-studio/core';
import { Badge, SectionTitle } from '../../shared/ui';
import { usePluginsStore, type InstalledPlugin } from './pluginsStore';

const TYPE_LABEL: Record<PluginType, string> = {
  adapter: 'AI 适配器',
  'export-target': '导出目标',
  'style-preset': '风格预设',
  'perform-effect': '演出效果',
};

/** 设置页「插件」tab：列出已安装插件，启用/禁用/移除；手动添加插件目录 URL（MVP，无在线安装） */
export function PluginsTab() {
  const plugins = usePluginsStore((s) => s.plugins);
  const loadErrors = usePluginsStore((s) => s.loadErrors);
  const load = usePluginsStore((s) => s.load);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <SectionTitle>插件</SectionTitle>
      <p className="mb-5 text-xs text-ink-400">
        当前版本只支持手动放置插件目录（不提供在线安装）。插件是一个含 manifest.json 与入口模块的文件夹，
        开发方法见仓库 docs/plugin-development.md。
      </p>

      <AddPluginForm />

      {plugins.length === 0 ? (
        <p className="mt-6 text-sm text-ink-400">尚未安装任何插件。</p>
      ) : (
        <div className="mt-5 space-y-3">
          {plugins.map((p) => (
            <PluginCard key={p.manifest.id} plugin={p} loadError={loadErrors[p.manifest.id]} />
          ))}
        </div>
      )}
    </div>
  );
}

function AddPluginForm() {
  const addFromUrl = usePluginsStore((s) => s.addFromUrl);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleAdd = async () => {
    if (!url.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await addFromUrl(url);
      setUrl('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <label className="label">插件目录 URL（该目录下需有 manifest.json）</label>
      <div className="flex gap-2">
        <input
          className="input flex-1"
          placeholder="如 http://localhost:8080/plugins/sample-style-preset"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void handleAdd()}
        />
        <button className="btn-primary shrink-0" disabled={busy || !url.trim()} onClick={() => void handleAdd()}>
          {busy ? '加载中…' : '添加'}
        </button>
      </div>
      {error && <p className="mt-2 break-all text-xs text-red-400">{error}</p>}
    </div>
  );
}

function PluginCard({ plugin, loadError }: { plugin: InstalledPlugin; loadError?: string }) {
  const toggle = usePluginsStore((s) => s.toggle);
  const remove = usePluginsStore((s) => s.remove);
  const { manifest } = plugin;

  return (
    <div className="card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">
            {manifest.name}{' '}
            <span className="text-xs font-normal text-ink-400">v{manifest.version}</span>
          </p>
          <p className="mt-1 truncate text-xs text-ink-400">
            {manifest.id}
            {manifest.author ? ` · ${manifest.author}` : ''}
          </p>
          {manifest.description && <p className="mt-1 text-xs text-ink-400">{manifest.description}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge level="warning">{TYPE_LABEL[manifest.type]}</Badge>
            {loadError ? (
              <Badge level="error">加载失败</Badge>
            ) : plugin.enabled ? (
              <Badge level="ok">已启用</Badge>
            ) : (
              <Badge level="warning">已禁用</Badge>
            )}
          </div>
          {loadError && <p className="mt-2 break-all text-xs text-red-400">{loadError}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/* 启用/禁用开关：禁用时从 registry 注销；模块加载失败的插件不可启用 */}
          <button
            role="switch"
            aria-checked={plugin.enabled}
            disabled={Boolean(loadError)}
            title={loadError ? '模块加载失败，无法启用' : plugin.enabled ? '点击禁用' : '点击启用'}
            onClick={() => void toggle(manifest.id)}
            className={`relative h-5 w-9 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              plugin.enabled && !loadError ? 'bg-accent-500' : 'bg-ink-700'
            }`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${
                plugin.enabled && !loadError ? 'left-[18px]' : 'left-0.5'
              }`}
            />
          </button>
          <button className="btn-secondary" onClick={() => void remove(manifest.id)}>
            移除
          </button>
        </div>
      </div>
    </div>
  );
}
