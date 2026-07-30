import { useMemo, useState } from 'react';
import type { ImageResult } from '@avn-studio/adapters';
import { useProjectStore } from '../../stores/projectStore';
import { useRegistry } from '../../stores/settingsStore';
import type { AssetRecord } from '../../storage/types';
import { Badge, Field, SectionTitle } from '../../shared/ui';
import {
  buildCgPrompt,
  cgAssetPath,
  CG_SIZE,
  COMPOSITION_PRESETS,
  type CompositionId,
} from './cg';

/**
 * CG 事件图生成面板：场景描述 + 参与角色（多选） + 构图预设 → ImageGen 适配器 →
 * 结果入素材库 assets/cg/，剧本 direction 行以 `showCG 路径` 引用全屏展示。
 */
export function CgGenerator() {
  const current = useProjectStore((s) => s.current);
  const addAsset = useProjectStore((s) => s.addAsset);
  const registry = useRegistry();

  const imageGen = useMemo(() => {
    try {
      return registry.resolve('image');
    } catch {
      return null;
    }
  }, [registry]);

  const [sceneDesc, setSceneDesc] = useState('');
  const [castIds, setCastIds] = useState<Set<string>>(new Set());
  const [compositionId, setCompositionId] = useState<CompositionId>('wide');
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ImageResult['images']>([]);
  const [savedPaths, setSavedPaths] = useState<Set<string>>(new Set());

  if (!current) return null;

  const toggleCast = (id: string) => {
    setCastIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleGenerate = async () => {
    if (!imageGen) return;
    setBusy(true);
    setError(null);
    setResults([]);
    setSavedPaths(new Set());
    try {
      const stylePresetId = current.project.stylePresetId;
      const cast = current.characters.filter((c) => castIds.has(c.id));
      const prompt = buildCgPrompt({ sceneDesc, characters: cast, compositionId });
      const result = await imageGen.generate({
        prompt: prompt || 'CG 事件图',
        size: { w: CG_SIZE.w, h: CG_SIZE.h },
        count,
        ...(stylePresetId ? { stylePresetId } : {}),
      });
      setResults(result.images);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (img: ImageResult['images'][number], index: number) => {
    const path = cgAssetPath(sceneDesc, img.mime, index, count);
    const record: AssetRecord = { path, mime: img.mime, dataUrl: img.url };
    await addAsset(record);
    setSavedPaths((prev) => new Set(prev).add(img.url));
  };

  return (
    <div>
      <p className="mb-3 text-xs text-ink-400">适配器：{imageGen ? imageGen.meta.displayName : '未配置（去设置页）'}</p>

      <Field label="场景描述" hint="入库文件名取自该描述">
        <textarea
          className="input min-h-[80px] resize-y"
          value={sceneDesc}
          placeholder="天台告白：夕阳下两人相视，樱花飘落…"
          onChange={(e) => setSceneDesc(e.target.value)}
        />
      </Field>

      <Field label="参与角色" hint="多选，自动拼入外貌描述">
        {current.characters.length === 0 ? (
          <p className="text-xs text-ink-400">暂无角色（去「设定集」页创建）。</p>
        ) : (
          <div className="space-y-1 rounded border border-ink-700 p-2">
            {current.characters.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-xs text-ink-200">
                <input type="checkbox" checked={castIds.has(c.id)} onChange={() => toggleCast(c.id)} />
                {c.name}
                <span className="truncate text-ink-400">{c.appearance ?? ''}</span>
              </label>
            ))}
          </div>
        )}
      </Field>

      <Field label="构图指示">
        <div className="grid grid-cols-3 gap-1 rounded-md border border-ink-700 p-0.5 text-xs">
          {COMPOSITION_PRESETS.map((p) => (
            <button
              key={p.id}
              className={`rounded px-2 py-1 ${
                compositionId === p.id ? 'bg-accent-500/20 text-accent-400' : 'text-ink-300 hover:text-ink-100'
              }`}
              title={p.prompt}
              onClick={() => setCompositionId(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </Field>

      <Field label="张数">
        <select className="input" value={count} onChange={(e) => setCount(Number(e.target.value))}>
          {[1, 2, 3, 4].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </Field>
      <p className="mb-3 text-xs text-ink-400">
        尺寸 {CG_SIZE.w}×{CG_SIZE.h}（16:9 横图，全屏展示）
      </p>

      <button className="btn-primary w-full" disabled={busy || !imageGen} onClick={() => void handleGenerate()}>
        {busy ? '生成中…' : '🖼️ 生成 CG'}
      </button>
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}

      {results.length > 0 && (
        <div className="mt-4 space-y-3">
          <SectionTitle>结果</SectionTitle>
          {results.map((img, i) => (
            <div key={i} className="card p-2">
              <img src={img.url} alt="" className="max-h-48 w-full rounded object-contain" />
              <div className="mt-2 flex items-center gap-2">
                {savedPaths.has(img.url) ? (
                  <Badge level="ok">已入库 assets/cg/</Badge>
                ) : (
                  <button className="btn-secondary flex-1" onClick={() => void handleSave(img, i)}>
                    存入素材库
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
