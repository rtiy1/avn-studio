import { useMemo, useState } from 'react';
import type { ImageResult } from '@avn-studio/adapters';
import { useProjectStore } from '../../stores/projectStore';
import { useRegistry } from '../../stores/settingsStore';
import { genId, type AssetRecord } from '../../storage/types';
import { Badge, Field, SectionTitle } from '../../shared/ui';

type ArtKind = 'portrait' | 'background';

const KIND_PRESET: Record<ArtKind, { label: string; dir: string; size: { w: number; h: number } }> = {
  portrait: { label: '角色立绘', dir: 'assets/portraits', size: { w: 512, h: 768 } },
  background: { label: '场景背景', dir: 'assets/backgrounds', size: { w: 1024, h: 576 } },
};

/** 素材路径安全段：仅保留字母数字与连字符 */
function slug(s: string): string {
  const cleaned = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || genId('img').slice(4);
}

function extOf(mime: string): string {
  if (mime.includes('svg')) return 'svg';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('jpeg')) return 'jpg';
  return 'png';
}

/** 工坊：立绘/背景生成（默认 ImageGen 适配器）→ 素材库 → 角色卡/场景引用 */
export function WorkshopPage() {
  const current = useProjectStore((s) => s.current);
  const assets = useProjectStore((s) => s.assets);
  const addAsset = useProjectStore((s) => s.addAsset);
  const removeAsset = useProjectStore((s) => s.removeAsset);
  const update = useProjectStore((s) => s.update);
  const registry = useRegistry();

  const imageGen = useMemo(() => {
    try {
      return registry.resolve('image');
    } catch {
      return null;
    }
  }, [registry]);

  const [kind, setKind] = useState<ArtKind>('portrait');
  const [prompt, setPrompt] = useState('');
  const [count, setCount] = useState(1);
  const [characterId, setCharacterId] = useState('');
  const [emotion, setEmotion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ImageResult['images']>([]);
  const [savedPaths, setSavedPaths] = useState<Set<string>>(new Set());

  if (!current) return null;
  const character = current.characters.find((c) => c.id === characterId);
  const preset = KIND_PRESET[kind];

  const handleGenerate = async () => {
    if (!imageGen) return;
    setBusy(true);
    setError(null);
    setResults([]);
    setSavedPaths(new Set());
    try {
      const stylePresetId = current.project.stylePresetId;
      const fullPrompt = [kind === 'portrait' && character ? `${character.name}（${character.appearance ?? ''}）` : '', prompt]
        .filter(Boolean)
        .join('，');
      const result = await imageGen.generate({
        prompt: fullPrompt || preset.label,
        size: preset.size,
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

  /** 结果入素材库；立绘且选了角色+情绪时，顺带绑定角色卡 portraits */
  const handleSave = async (img: ImageResult['images'][number], index: number) => {
    const base =
      kind === 'portrait' && characterId
        ? `${characterId}_${emotion || 'normal'}${count > 1 ? `_${index + 1}` : ''}`
        : `${slug(prompt)}${count > 1 ? `_${index + 1}` : ''}`;
    const path = `${preset.dir}/${base}.${extOf(img.mime)}`;
    const record: AssetRecord = { path, mime: img.mime, dataUrl: img.url };
    await addAsset(record);
    if (kind === 'portrait' && characterId && emotion) {
      update((d) => {
        const c = d.characters.find((x) => x.id === characterId);
        if (c) c.portraits = { ...c.portraits, [emotion]: path };
      });
    }
    setSavedPaths((prev) => new Set(prev).add(img.url));
  };

  return (
    <div className="flex h-full">
      {/* ---- 生成表单 ---- */}
      <aside className="w-80 shrink-0 overflow-y-auto border-r border-ink-800 bg-ink-900/50 p-4">
        <SectionTitle>生成</SectionTitle>
        <p className="mb-3 text-xs text-ink-400">适配器：{imageGen ? imageGen.meta.displayName : '未配置（去设置页）'}</p>

        <Field label="类型">
          <div className="flex rounded-md border border-ink-700 p-0.5 text-xs">
            {(Object.keys(KIND_PRESET) as ArtKind[]).map((k) => (
              <button
                key={k}
                className={`flex-1 rounded px-2 py-1 ${kind === k ? 'bg-accent-500/20 text-accent-400' : 'text-ink-300 hover:text-ink-100'}`}
                onClick={() => setKind(k)}
              >
                {KIND_PRESET[k].label}
              </button>
            ))}
          </div>
        </Field>

        {kind === 'portrait' && (
          <>
            <Field label="角色" hint="选择后自动拼入外貌描述，入库时绑定角色卡">
              <select
                className="input"
                value={characterId}
                onChange={(e) => {
                  setCharacterId(e.target.value);
                  setEmotion('');
                }}
              >
                <option value="">（不关联角色）</option>
                {current.characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            {character && (
              <Field label="情绪表情">
                <select className="input" value={emotion} onChange={(e) => setEmotion(e.target.value)}>
                  <option value="">（不绑定表情）</option>
                  {(character.emotionTags ?? []).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </>
        )}

        <Field label="提示词">
          <textarea
            className="input min-h-[80px] resize-y"
            value={prompt}
            placeholder={kind === 'portrait' ? '银发少女，校服，微笑，全身立绘…' : '黄昏的学校天台，云层泛橙…'}
            onChange={(e) => setPrompt(e.target.value)}
          />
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
          尺寸 {preset.size.w}×{preset.size.h}
        </p>
        <button className="btn-primary w-full" disabled={busy || !imageGen} onClick={() => void handleGenerate()}>
          {busy ? '生成中…' : '🎨 生成'}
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
                    <Badge level="ok">已入库</Badge>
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
      </aside>

      {/* ---- 素材库 ---- */}
      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        <SectionTitle>素材库（{assets.length}）</SectionTitle>
        <p className="mb-4 text-xs text-ink-400">
          引用方式：角色卡在「设定集」页绑定立绘；场景背景在剧本「指示」行写 <code className="rounded bg-ink-800 px-1">bg 路径</code>
          ；立绘演出写 <code className="rounded bg-ink-800 px-1">show 角色id center 表情</code>。
        </p>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
          {assets.map((a) => {
            const usedBy = current.characters.filter((c) => Object.values(c.portraits ?? {}).includes(a.path));
            return (
              <div key={a.path} className="card p-2">
                {a.mime.startsWith('audio/') ? (
                  <div className="flex h-32 w-full items-center justify-center rounded bg-ink-950">
                    <audio controls src={a.dataUrl} className="w-full px-2" />
                  </div>
                ) : (
                  <img src={a.dataUrl} alt={a.path} className="h-32 w-full rounded bg-ink-950 object-contain" />
                )}
                <p className="mt-2 break-all font-mono text-[10px] text-ink-300">{a.path}</p>
                {usedBy.length > 0 && (
                  <p className="mt-1 text-[10px] text-emerald-300">被引用：{usedBy.map((c) => c.name).join('、')}</p>
                )}
                <div className="mt-2 flex gap-1.5">
                  <button
                    className="btn-ghost flex-1 px-1 text-xs"
                    onClick={() => void navigator.clipboard?.writeText(a.path)}
                    title="复制路径，供剧本指示行引用"
                  >
                    复制路径
                  </button>
                  <button className="btn-ghost px-1.5 text-xs text-red-400" onClick={() => void removeAsset(a.path)}>
                    删除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {assets.length === 0 && (
          <div className="card mt-4 text-center text-sm text-ink-400">素材库为空。用左侧表单生成立绘或背景。</div>
        )}
      </div>
    </div>
  );
}
