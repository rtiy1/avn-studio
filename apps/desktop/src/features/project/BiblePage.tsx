import { useEffect, useState } from 'react';
import type { VoiceInfo } from '@avn-studio/adapters';
import { useProjectStore } from '../../stores/projectStore';
import { useRegistry } from '../../stores/settingsStore';
import { genId, type CharacterEx } from '../../storage/types';
import { Field, Modal, SectionTitle } from '../../shared/ui';

/** 设定集（Story Bible）：世界观 / 时间线 / 自由条目 + 角色卡 CRUD */
export function BiblePage() {
  const current = useProjectStore((s) => s.current);
  const update = useProjectStore((s) => s.update);
  const assets = useProjectStore((s) => s.assets);
  const [editing, setEditing] = useState<CharacterEx | null>(null);

  if (!current) return null;
  const bible = current.project.bible ?? {};

  const saveCharacter = (draft: CharacterEx) => {
    update((data) => {
      const idx = data.characters.findIndex((c) => c.id === draft.id);
      if (idx >= 0) data.characters[idx] = draft;
      else data.characters.push(draft);
    });
    setEditing(null);
  };

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* ---- 世界观 / 时间线 / 条目 ---- */}
        <div>
          <SectionTitle>世界观设定</SectionTitle>
          <Field label="世界观">
            <textarea
              className="input min-h-[120px] resize-y"
              value={bible.world ?? ''}
              placeholder="故事发生的世界、基调、核心冲突…"
              onChange={(e) =>
                update((d) => {
                  d.project.bible = { ...d.project.bible, world: e.target.value };
                })
              }
            />
          </Field>
          <Field label="时间线">
            <textarea
              className="input min-h-[80px] resize-y"
              value={bible.timeline ?? ''}
              placeholder="关键事件的时间顺序…"
              onChange={(e) =>
                update((d) => {
                  d.project.bible = { ...d.project.bible, timeline: e.target.value };
                })
              }
            />
          </Field>

          <SectionTitle
            right={
              <button
                className="btn-secondary"
                onClick={() =>
                  update((d) => {
                    const entries = d.project.bible?.entries ?? [];
                    d.project.bible = { ...d.project.bible, entries: [...entries, { title: '新条目', content: '' }] };
                  })
                }
              >
                ＋ 条目
              </button>
            }
          >
            自由条目
          </SectionTitle>
          <div className="space-y-3">
            {(bible.entries ?? []).map((entry, i) => (
              <div key={i} className="card">
                <div className="flex items-center gap-2">
                  <input
                    className="input flex-1"
                    value={entry.title}
                    onChange={(e) =>
                      update((d) => {
                        d.project.bible!.entries![i]!.title = e.target.value;
                      })
                    }
                  />
                  <button
                    className="btn-ghost text-red-400"
                    onClick={() =>
                      update((d) => {
                        d.project.bible!.entries!.splice(i, 1);
                      })
                    }
                  >
                    删除
                  </button>
                </div>
                <textarea
                  className="input mt-2 min-h-[60px] resize-y"
                  value={entry.content}
                  onChange={(e) =>
                    update((d) => {
                      d.project.bible!.entries![i]!.content = e.target.value;
                    })
                  }
                />
              </div>
            ))}
            {(bible.entries ?? []).length === 0 && <p className="text-xs text-ink-400">暂无条目（如地点、组织、术语表）。</p>}
          </div>
        </div>

        {/* ---- 角色卡 ---- */}
        <div>
          <SectionTitle
            right={
              <button
                className="btn-primary"
                onClick={() => setEditing({ id: genId('char'), name: '', emotionTags: [] })}
              >
                ＋ 新建角色
              </button>
            }
          >
            角色卡
          </SectionTitle>
          <div className="space-y-3">
            {current.characters.map((c) => (
              <div key={c.id} className="card flex items-start gap-3">
                {/* 立绘缩略图（取第一个 portrait 引用） */}
                {(() => {
                  const first = Object.values(c.portraits ?? {})[0];
                  const asset = assets.find((a) => a.path === first);
                  return asset ? (
                    <img src={asset.dataUrl} alt={c.name} className="h-16 w-12 rounded object-cover" />
                  ) : (
                    <div className="flex h-16 w-12 items-center justify-center rounded bg-ink-700 text-lg">👤</div>
                  );
                })()}
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {c.name} <span className="text-xs text-ink-400">({c.id})</span>
                  </p>
                  {c.personality && <p className="mt-0.5 truncate text-xs text-ink-400">性格：{c.personality}</p>}
                  {c.catchphrase && <p className="truncate text-xs text-ink-400">口癖：{c.catchphrase}</p>}
                  {c.voiceId && <p className="truncate text-xs text-ink-400">声线：{c.voiceId}</p>}
                  {(c.emotionTags?.length ?? 0) > 0 && (
                    <p className="mt-1 flex flex-wrap gap-1">
                      {c.emotionTags!.map((t) => (
                        <span key={t} className="rounded bg-ink-700 px-1.5 py-0.5 text-[10px] text-ink-300">
                          {t}
                        </span>
                      ))}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col gap-1">
                  <button className="btn-secondary" onClick={() => setEditing({ ...c })}>
                    编辑
                  </button>
                  <button
                    className="btn-ghost text-red-400"
                    onClick={() =>
                      update((d) => {
                        d.characters = d.characters.filter((x) => x.id !== c.id);
                      })
                    }
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
            {current.characters.length === 0 && <p className="text-xs text-ink-400">还没有角色，点「新建角色」创建。</p>}
          </div>
        </div>
      </div>

      {editing && (
        <CharacterModal
          key={editing.id}
          character={editing}
          isNew={!current.characters.some((c) => c.id === editing.id)}
          onCancel={() => setEditing(null)}
          onSave={saveCharacter}
        />
      )}
    </div>
  );
}

function CharacterModal(props: {
  character: CharacterEx;
  isNew: boolean;
  onCancel: () => void;
  onSave: (c: CharacterEx) => void;
}) {
  const assets = useProjectStore((s) => s.assets);
  const registry = useRegistry();
  const [c, setC] = useState<CharacterEx>(props.character);
  const [tagInput, setTagInput] = useState('');
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const portraitAssets = assets.filter((a) => a.mime.startsWith('image/'));

  // 声线候选：从当前默认 TTS 适配器拉取（未配置/失败时仅支持手输）
  useEffect(() => {
    let cancelled = false;
    try {
      registry
        .resolve('tts')
        .listVoices()
        .then((list) => {
          if (!cancelled) setVoices(list);
        })
        .catch(() => {});
    } catch {
      // 未注册 TTS 适配器
    }
    return () => {
      cancelled = true;
    };
  }, [registry]);

  const set = (patch: Partial<CharacterEx>) => setC((prev) => ({ ...prev, ...patch }));
  const addTag = () => {
    const t = tagInput.trim();
    if (!t || c.emotionTags?.includes(t)) return;
    set({ emotionTags: [...(c.emotionTags ?? []), t] });
    setTagInput('');
  };

  return (
    <Modal open onOpenChange={(o) => !o && props.onCancel()} title={props.isNew ? '新建角色' : `编辑角色：${props.character.name}`} wide>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="姓名">
          <input className="input" value={c.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="ID" hint={props.isNew ? '' : 'ID 不可修改（剧本行按 ID 引用）'}>
          <input
            className="input disabled:opacity-50"
            value={c.id}
            disabled={!props.isNew}
            onChange={(e) => set({ id: e.target.value })}
          />
        </Field>
      </div>
      <Field label="性格">
        <input className="input" value={c.personality ?? ''} onChange={(e) => set({ personality: e.target.value })} />
      </Field>
      <Field label="口癖">
        <input className="input" value={c.catchphrase ?? ''} onChange={(e) => set({ catchphrase: e.target.value })} />
      </Field>
      <Field label="外貌">
        <textarea className="input min-h-[60px] resize-y" value={c.appearance ?? ''} onChange={(e) => set({ appearance: e.target.value })} />
      </Field>
      <Field label="声线" hint="配音用 voiceId：从当前 TTS 服务的声线候选选择，或手动输入">
        <input
          className="input"
          list="tts-voice-options"
          value={c.voiceId ?? ''}
          placeholder={voices.length > 0 ? '选择或输入声线 id…' : '声线 id（当前 TTS 未提供候选）'}
          onChange={(e) => {
            const { voiceId: _v, ...rest } = c;
            setC(e.target.value ? { ...rest, voiceId: e.target.value } : rest);
          }}
        />
        <datalist id="tts-voice-options">
          {voices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
              {v.language ? `（${v.language}）` : ''}
            </option>
          ))}
        </datalist>
      </Field>
      <Field label="情绪标签" hint="对白可标注情绪；也是立绘表情候选">
        <div className="flex flex-wrap items-center gap-1.5">
          {(c.emotionTags ?? []).map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded bg-ink-700 px-2 py-0.5 text-xs">
              {t}
              <button
                className="text-ink-400 hover:text-red-400"
                onClick={() => set({ emotionTags: c.emotionTags?.filter((x) => x !== t) })}
              >
                ×
              </button>
            </span>
          ))}
          <input
            className="input w-28"
            value={tagInput}
            placeholder="回车添加"
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addTag()}
          />
        </div>
      </Field>
      <Field label="立绘（表情 → 素材）" hint="素材来自工坊生成或模板内置">
        <div className="space-y-1.5">
          {(c.emotionTags ?? []).map((tag) => (
            <div key={tag} className="flex items-center gap-2">
              <span className="w-20 shrink-0 text-xs text-ink-300">{tag}</span>
              <select
                className="input flex-1"
                value={c.portraits?.[tag] ?? ''}
                onChange={(e) => {
                  const portraits = { ...c.portraits };
                  if (e.target.value) portraits[tag] = e.target.value;
                  else delete portraits[tag];
                  set({ portraits });
                }}
              >
                <option value="">（未绑定）</option>
                {portraitAssets.map((a) => (
                  <option key={a.path} value={a.path}>
                    {a.path}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {(c.emotionTags?.length ?? 0) === 0 && <p className="text-xs text-ink-400">先添加情绪标签，再绑定立绘素材。</p>}
        </div>
      </Field>
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={props.onCancel}>
          取消
        </button>
        <button className="btn-primary" disabled={!c.name.trim() || !c.id.trim()} onClick={() => props.onSave(c)}>
          保存
        </button>
      </div>
    </Modal>
  );
}
