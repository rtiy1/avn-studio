import { useEffect, useMemo, useState } from 'react';
import type { Line } from '@avn-studio/core';
import { useProjectStore } from '../../stores/projectStore';
import { useUiStore } from '../../stores/uiStore';
import { genId, type ChapterData, type CharacterEx } from '../../storage/types';
import { buildContext } from '../../services/context-assembler';
import { PerformEditor } from './PerformEditor';
import { performCount, performSummary } from './perform-edit';
import {
  continueScene,
  rewriteLines,
  suggestBranches,
  type BranchSuggestion,
  type RewriteInstruction,
} from '../../services/script-ai';
import { useRegistry } from '../../stores/settingsStore';
import { dubScene, type DubProgress } from '../../services/tts-service';
import { buildShowCgNote, isCgAsset } from '../workshop/cg';
import { SectionTitle } from '../../shared/ui';

/** 剧本工作区：章节/场景树 + 场景 Line 块编辑 + AI 面板（续写/改写/分支建议） */
export function ScriptPage() {
  const current = useProjectStore((s) => s.current);
  const update = useProjectStore((s) => s.update);
  const chapterId = useUiStore((s) => s.chapterId);
  const sceneId = useUiStore((s) => s.sceneId);
  const setChapter = useUiStore((s) => s.setChapter);
  const setScene = useUiStore((s) => s.setScene);

  const chapter = current?.chapters.find((c) => c.id === chapterId) ?? current?.chapters[0] ?? null;
  const scene = chapter?.scenes.find((s) => s.id === sceneId) ?? chapter?.scenes[0] ?? null;

  // 首次进入 / 章节切换后，把兜底选择写回 store（节点图跳转与预览共用）
  useEffect(() => {
    if (chapter && chapter.id !== chapterId) setChapter(chapter.id);
    else if (scene && scene.id !== sceneId) setScene(scene.id);
  }, [chapter, scene, chapterId, sceneId, setChapter, setScene]);

  const [selected, setSelected] = useState<Set<number>>(new Set());
  useEffect(() => setSelected(new Set()), [sceneId, chapterId]);

  if (!current) return null;

  const addChapter = () => {
    const id = genId('ch');
    const scnId = genId('s');
    update((d) => {
      d.chapters.push({
        id,
        title: `第${d.chapters.length + 1}章`,
        graph: {
          chapterId: id,
          nodes: [
            { id: `n_${scnId}`, type: 'scene', sceneId: scnId },
            { id: `n_end_${id}`, type: 'ending', endingId: 'end', title: '剧终' },
          ],
          edges: [{ id: genId('e'), from: `n_${scnId}`, to: `n_end_${id}` }],
          variables: [],
        },
        scenes: [{ id: scnId, title: '场景 1', lines: [] }],
        layout: { [`n_${scnId}`]: { x: 0, y: 120 }, [`n_end_${id}`]: { x: 320, y: 120 } },
      });
    });
    setChapter(id);
  };

  const addScene = (ch: ChapterData) => {
    const id = genId('s');
    update((d) => {
      const target = d.chapters.find((c) => c.id === ch.id);
      target?.scenes.push({ id, title: `场景 ${target.scenes.length + 1}`, lines: [] });
    });
    setChapter(ch.id);
    setScene(id);
  };

  return (
    <div className="flex h-full">
      {/* ---- 章节/场景树 ---- */}
      <aside className="w-52 shrink-0 overflow-y-auto border-r border-ink-800 bg-ink-900/50 p-3">
        <SectionTitle
          right={
            <button className="btn-ghost px-1.5 py-0.5" title="新建章节" onClick={addChapter}>
              ＋
            </button>
          }
        >
          章节
        </SectionTitle>
        <div className="space-y-2">
          {current.chapters.map((ch) => (
            <div key={ch.id}>
              <button
                className={`w-full rounded px-2 py-1 text-left text-sm ${
                  ch.id === chapter?.id ? 'bg-ink-800 font-medium text-ink-100' : 'text-ink-300 hover:bg-ink-800'
                }`}
                onClick={() => setChapter(ch.id)}
              >
                {ch.title}
                <span className="ml-1 text-xs text-ink-400">({ch.id})</span>
              </button>
              {ch.id === chapter?.id && (
                <div className="ml-2 mt-1 space-y-0.5 border-l border-ink-700 pl-2">
                  {ch.scenes.map((s) => (
                    <button
                      key={s.id}
                      className={`block w-full truncate rounded px-2 py-1 text-left text-xs ${
                        s.id === scene?.id ? 'bg-accent-500/15 text-accent-400' : 'text-ink-300 hover:bg-ink-800'
                      }`}
                      onClick={() => setScene(s.id)}
                    >
                      {s.title}
                      <span className="ml-1 text-ink-400">({s.id})</span>
                    </button>
                  ))}
                  <button className="block px-2 py-1 text-xs text-ink-400 hover:text-ink-200" onClick={() => addScene(ch)}>
                    ＋ 场景
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </aside>

      {/* ---- 场景 Line 块编辑 ---- */}
      <div className="min-w-0 flex-1 overflow-y-auto p-4">
        {chapter && scene ? (
          <SceneEditor
            key={`${chapter.id}:${scene.id}`}
            chapterId={chapter.id}
            sceneId={scene.id}
            selected={selected}
            setSelected={setSelected}
          />
        ) : (
          <p className="mt-10 text-center text-sm text-ink-400">左侧选择或新建一个场景。</p>
        )}
      </div>

      {/* ---- AI 面板 ---- */}
      <aside className="w-80 shrink-0 overflow-y-auto border-l border-ink-800 bg-ink-900/50 p-4">
        {chapter && scene && (
          <AiPanel chapterId={chapter.id} sceneId={scene.id} selected={selected} setSelected={setSelected} />
        )}
      </aside>
    </div>
  );
}

// ---------------- 场景编辑器 ----------------

function SceneEditor(props: {
  chapterId: string;
  sceneId: string;
  selected: Set<number>;
  setSelected: (s: Set<number>) => void;
}) {
  const current = useProjectStore((s) => s.current);
  const update = useProjectStore((s) => s.update);
  if (!current) return null;
  const chapter = current.chapters.find((c) => c.id === props.chapterId);
  const scene = chapter?.scenes.find((s) => s.id === props.sceneId);
  if (!chapter || !scene) return null;
  const characters = current.characters;

  /** 修改当前场景（immer draft 定位） */
  const mutateScene = (fn: (lines: Line[], scene: { title: string }) => void) => {
    update((d) => {
      const s = d.chapters.find((c) => c.id === props.chapterId)?.scenes.find((x) => x.id === props.sceneId);
      if (s) fn(s.lines, s);
    });
  };

  const addLine = (line: Line) => mutateScene((lines) => lines.push(line));

  const toggleSelect = (i: number) => {
    const next = new Set(props.selected);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    props.setSelected(next);
  };

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex items-center gap-2">
        <input
          className="input max-w-xs font-medium"
          value={scene.title}
          onChange={(e) => mutateScene((_lines, s) => (s.title = e.target.value))}
        />
        <span className="text-xs text-ink-400">
          {scene.id} · {scene.lines.length} 行
        </span>
        <button
          className="btn-ghost ml-auto text-red-400"
          onClick={() => {
            update((d) => {
              const ch = d.chapters.find((c) => c.id === props.chapterId);
              if (ch && ch.scenes.length > 1) ch.scenes = ch.scenes.filter((s) => s.id !== props.sceneId);
            });
          }}
          disabled={chapter.scenes.length <= 1}
          title={chapter.scenes.length <= 1 ? '至少保留一个场景' : '删除场景（引用它的图节点会被校验标红）'}
        >
          删除场景
        </button>
      </div>

      <div className="space-y-2">
        {scene.lines.map((line, i) => (
          <LineBlock
            key={i}
            line={line}
            index={i}
            characters={characters}
            checked={props.selected.has(i)}
            onToggle={() => toggleSelect(i)}
            onChange={(next) => mutateScene((lines) => (lines[i] = next))}
            onRemove={() => {
              mutateScene((lines) => lines.splice(i, 1));
              props.setSelected(new Set());
            }}
            onMove={(dir) => {
              const j = i + dir;
              if (j < 0 || j >= scene.lines.length) return;
              mutateScene((lines) => {
                const [x] = lines.splice(i, 1);
                lines.splice(j, 0, x!);
              });
              props.setSelected(new Set());
            }}
          />
        ))}
        {scene.lines.length === 0 && (
          <p className="rounded border border-dashed border-ink-700 p-6 text-center text-xs text-ink-400">
            空场景。用下方按钮添加剧本行，或让右侧 AI 面板续写。
          </p>
        )}
      </div>

      <div className="mt-3 flex gap-2">
        <button
          className="btn-secondary"
          onClick={() => addLine({ type: 'dialogue', characterId: characters[0]?.id ?? '', text: '' })}
        >
          ＋ 对白
        </button>
        <button className="btn-secondary" onClick={() => addLine({ type: 'narration', text: '' })}>
          ＋ 旁白
        </button>
        <button className="btn-secondary" onClick={() => addLine({ type: 'direction', note: '' })}>
          ＋ 指示
        </button>
      </div>
    </div>
  );
}

const LINE_META: Record<Line['type'], { label: string; tone: string }> = {
  dialogue: { label: '对白', tone: 'text-accent-400 border-accent-500/40' },
  narration: { label: '旁白', tone: 'text-ink-300 border-ink-600' },
  direction: { label: '指示', tone: 'text-amber-300 border-amber-900/60' },
};

function LineBlock(props: {
  line: Line;
  index: number;
  characters: CharacterEx[];
  checked: boolean;
  onToggle: () => void;
  onChange: (line: Line) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const { line, characters } = props;
  const [showPerform, setShowPerform] = useState(false);
  const meta = LINE_META[line.type];
  const character = line.type === 'dialogue' ? characters.find((c) => c.id === line.characterId) : undefined;
  const emotionOptions =
    line.type === 'dialogue'
      ? [...new Set([...(character?.emotionTags ?? []), ...(line.emotion ? [line.emotion] : [])])]
      : [];
  const nPerform = line.type === 'dialogue' ? performCount(line.perform) : 0;

  return (
    <div className={`card p-3 ${props.checked ? 'border-accent-500/60' : ''}`}>
      <div className="mb-2 flex items-center gap-2">
        <input type="checkbox" checked={props.checked} onChange={props.onToggle} title="选中供 AI 改写" />
        <span className={`rounded border px-1.5 py-0.5 text-[10px] ${meta.tone}`}>{meta.label}</span>
        {line.type === 'dialogue' && (
          <>
            <select
              className="input w-32 py-0.5 text-xs"
              value={line.characterId}
              onChange={(e) => props.onChange({ ...line, characterId: e.target.value })}
            >
              {!character && <option value={line.characterId}>{line.characterId || '（选择角色）'}</option>}
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              className="input w-24 py-0.5 text-xs"
              value={line.emotion ?? ''}
              onChange={(e) => {
                const { emotion: _e, ...rest } = line;
                props.onChange(e.target.value ? { ...rest, emotion: e.target.value } : rest);
              }}
            >
              <option value="">（情绪）</option>
              {emotionOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </>
        )}
        <span className="ml-auto flex gap-0.5 text-ink-400">
          {line.type === 'dialogue' && (
            <button
              className={`mr-1 rounded border px-1.5 text-[10px] ${
                showPerform || nPerform > 0
                  ? 'border-accent-500/40 text-accent-400'
                  : 'border-ink-700 hover:text-ink-100'
              }`}
              title="演出编排（立绘/动画/背景/音频）"
              onClick={() => setShowPerform((v) => !v)}
            >
              演出{nPerform > 0 ? ` ${nPerform}` : ''} {showPerform ? '▾' : '▸'}
            </button>
          )}
          <button className="hover:text-ink-100" title="上移" onClick={() => props.onMove(-1)}>
            ↑
          </button>
          <button className="hover:text-ink-100" title="下移" onClick={() => props.onMove(1)}>
            ↓
          </button>
          <button className="ml-1 hover:text-red-400" title="删除" onClick={props.onRemove}>
            ×
          </button>
        </span>
      </div>
      {line.type === 'direction' ? (
        <DirectionEditor note={line.note} onChange={(note) => props.onChange({ ...line, note })} />
      ) : (
        <textarea
          className="input min-h-[42px] resize-y"
          value={line.text}
          placeholder={line.type === 'dialogue' ? '台词…' : '旁白叙述…'}
          onChange={(e) => props.onChange({ ...line, text: e.target.value })}
        />
      )}
      {/* 折叠态演出摘要 chips */}
      {line.type === 'dialogue' && !showPerform && nPerform > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {performSummary(line.perform).map((chip) => (
            <span key={chip} className="rounded bg-ink-800/80 px-1.5 py-0.5 text-[10px] text-ink-300">
              {chip}
            </span>
          ))}
        </div>
      )}
      {line.type === 'dialogue' && showPerform && (
        <PerformEditor line={line} character={character} onChange={props.onChange} />
      )}
    </div>
  );
}

/** 指示行编辑：自由文本 + 从 CG 素材库快捷插入 showCG 指令 */
function DirectionEditor(props: { note: string; onChange: (note: string) => void }) {
  const assets = useProjectStore((s) => s.assets);
  const cgAssets = assets.filter((a) => isCgAsset(a.path));

  return (
    <div>
      <input
        className="input font-mono text-xs"
        value={props.note}
        placeholder="bg assets/backgrounds/xx.svg ｜ show <角色id> center smile ｜ hide <角色id> ｜ showCG assets/cg/xx.svg"
        onChange={(e) => props.onChange(e.target.value)}
      />
      {cgAssets.length > 0 && (
        <select
          className="input mt-1.5 py-0.5 text-xs"
          value=""
          title="从 CG 素材库选择，覆写为 showCG 指令"
          onChange={(e) => {
            if (e.target.value) props.onChange(buildShowCgNote(e.target.value));
          }}
        >
          <option value="">🖼️ 插入 CG 事件图（showCG）…</option>
          {cgAssets.map((a) => (
            <option key={a.path} value={a.path}>
              {a.path}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// ---------------- AI 面板 ----------------

type AiMode = 'continue' | 'rewrite' | 'branch' | 'dub';

const REWRITE_OPTIONS: { label: string; instruction: RewriteInstruction }[] = [
  { label: '轻松日常', instruction: { kind: 'tone', value: 'casual' } },
  { label: '强戏剧张力', instruction: { kind: 'tone', value: 'dramatic' } },
  { label: '喜剧化', instruction: { kind: 'tone', value: 'comedic' } },
  { label: '扩写', instruction: { kind: 'length', value: 'expand' } },
  { label: '缩写', instruction: { kind: 'length', value: 'condense' } },
];

function AiPanel(props: {
  chapterId: string;
  sceneId: string;
  selected: Set<number>;
  setSelected: (s: Set<number>) => void;
}) {
  const current = useProjectStore((s) => s.current);
  const update = useProjectStore((s) => s.update);
  const addAsset = useProjectStore((s) => s.addAsset);
  const registry = useRegistry();

  const [mode, setMode] = useState<AiMode>('continue');
  const [hint, setHint] = useState('');
  const [rewriteIdx, setRewriteIdx] = useState(0);
  const [branchCount, setBranchCount] = useState<2 | 3 | 4>(3);
  const [busy, setBusy] = useState(false);
  const [stream, setStream] = useState('');
  const [resultLines, setResultLines] = useState<Line[] | null>(null);
  const [suggestions, setSuggestions] = useState<BranchSuggestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dubProgress, setDubProgress] = useState<DubProgress | null>(null);
  const [dubDone, setDubDone] = useState<number | null>(null);

  const scene = current?.chapters.find((c) => c.id === props.chapterId)?.scenes.find((s) => s.id === props.sceneId);
  const characters = current?.characters ?? [];

  const llm = useMemo(() => {
    try {
      return registry.resolve('llm');
    } catch {
      return null;
    }
  }, [registry]);

  const tts = useMemo(() => {
    try {
      return registry.resolve('tts');
    } catch {
      return null;
    }
  }, [registry]);

  if (!current || !scene) return null;

  const ctx = () =>
    buildContext({ bible: current.project.bible, characters, scene, budgetTokens: 3000 });

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setStream('');
    setResultLines(null);
    setSuggestions(null);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onDelta = (chunk: string) => setStream((prev) => prev + chunk);

  const handleContinue = () =>
    run(async () => {
      const lines = await continueScene(llm!, ctx(), characters, hint.trim() || undefined, onDelta);
      setResultLines(lines);
    });

  const handleRewrite = () =>
    run(async () => {
      const targets = [...props.selected].sort((a, b) => a - b).map((i) => scene.lines[i]!);
      const lines = await rewriteLines(llm!, ctx(), characters, targets, REWRITE_OPTIONS[rewriteIdx]!.instruction, onDelta);
      setResultLines(lines);
    });

  const handleBranch = () =>
    run(async () => {
      setSuggestions(await suggestBranches(llm!, ctx(), branchCount, onDelta));
    });

  /** 配音：逐行合成写入素材库，完成后把音频路径回填到 perform.voice */
  const handleDub = (only?: number[]) =>
    run(async () => {
      setDubDone(null);
      setDubProgress(null);
      const outcomes = await dubScene(tts!, scene, characters, addAsset, {
        ...(only ? { only } : {}),
        onProgress: setDubProgress,
      });
      mutateLines((lines) => {
        for (const { lineIndex, path } of outcomes) {
          const line = lines[lineIndex];
          if (line?.type === 'dialogue') line.perform = { ...line.perform, voice: path };
        }
      });
      setDubDone(outcomes.length);
      setDubProgress(null);
    });

  const mutateLines = (fn: (lines: Line[]) => void) => {
    update((d) => {
      const s = d.chapters.find((c) => c.id === props.chapterId)?.scenes.find((x) => x.id === props.sceneId);
      if (s) fn(s.lines);
    });
  };

  const insertResult = () => {
    if (!resultLines) return;
    mutateLines((lines) => lines.push(...resultLines));
    setResultLines(null);
    setStream('');
  };

  const replaceSelected = () => {
    if (!resultLines || props.selected.size === 0) return;
    const sorted = [...props.selected].sort((a, b) => a - b);
    mutateLines((lines) => {
      // 删除所选行（从后往前），在首个所选位置插入改写结果
      for (const i of [...sorted].reverse()) lines.splice(i, 1);
      lines.splice(sorted[0]!, 0, ...resultLines);
    });
    props.setSelected(new Set());
    setResultLines(null);
    setStream('');
  };

  return (
    <div>
      <SectionTitle>AI 助手</SectionTitle>
      <div className="mb-3 flex rounded-md border border-ink-700 p-0.5 text-xs">
        {(
          [
            ['continue', '续写'],
            ['rewrite', '改写'],
            ['branch', '分支'],
            ['dub', '配音'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            className={`flex-1 rounded px-2 py-1 ${mode === m ? 'bg-accent-500/20 text-accent-400' : 'text-ink-300 hover:text-ink-100'}`}
            onClick={() => setMode(m)}
          >
            {label}
          </button>
        ))}
      </div>

      <p className="mb-3 text-xs text-ink-400">
        {mode === 'dub'
          ? `TTS：${tts ? tts.meta.displayName : '未配置（去设置页）'}`
          : `模型：${llm ? llm.meta.displayName : '未配置（去设置页）'}`}
      </p>

      {mode === 'continue' && (
        <div className="space-y-2">
          <textarea
            className="input min-h-[60px] resize-y text-xs"
            value={hint}
            placeholder="写作提示（可选）：例如「让气氛突然紧张起来」"
            onChange={(e) => setHint(e.target.value)}
          />
          <button className="btn-primary w-full" disabled={busy || !llm} onClick={() => void handleContinue()}>
            {busy ? '生成中…' : '续写 3~6 行'}
          </button>
        </div>
      )}

      {mode === 'rewrite' && (
        <div className="space-y-2">
          <select className="input text-xs" value={rewriteIdx} onChange={(e) => setRewriteIdx(Number(e.target.value))}>
            {REWRITE_OPTIONS.map((o, i) => (
              <option key={o.label} value={i}>
                {o.label}
              </option>
            ))}
          </select>
          <button
            className="btn-primary w-full"
            disabled={busy || !llm || props.selected.size === 0}
            onClick={() => void handleRewrite()}
          >
            {busy ? '生成中…' : `改写所选 ${props.selected.size} 行`}
          </button>
          {props.selected.size === 0 && <p className="text-xs text-ink-400">先在中间勾选要改写的剧本行。</p>}
        </div>
      )}

      {mode === 'branch' && (
        <div className="space-y-2">
          <select
            className="input text-xs"
            value={branchCount}
            onChange={(e) => setBranchCount(Number(e.target.value) as 2 | 3 | 4)}
          >
            {[2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n} 个选项
              </option>
            ))}
          </select>
          <button className="btn-primary w-full" disabled={busy || !llm} onClick={() => void handleBranch()}>
            {busy ? '生成中…' : '生成分支建议'}
          </button>
          <p className="text-xs text-ink-400">建议可在节点图中手动落地为 choice 节点。</p>
        </div>
      )}

      {mode === 'dub' && (
        <div className="space-y-2">
          <button
            className="btn-primary w-full"
            disabled={busy || !tts || props.selected.size === 0}
            onClick={() => void handleDub([...props.selected])}
          >
            {busy ? '合成中…' : `配音所选 ${props.selected.size} 行`}
          </button>
          <button className="btn-secondary w-full" disabled={busy || !tts} onClick={() => void handleDub()}>
            {busy ? '合成中…' : '全场景对白配音'}
          </button>
          {dubProgress && dubProgress.total > 0 && (
            <div>
              <div className="h-1.5 w-full overflow-hidden rounded bg-ink-800">
                <div
                  className="h-full rounded bg-accent-500 transition-all"
                  style={{ width: `${Math.round((dubProgress.done / dubProgress.total) * 100)}%` }}
                />
              </div>
              <p className="mt-1 text-xs text-ink-400">
                {dubProgress.done}/{dubProgress.total}
                {dubProgress.current ? ` · ${dubProgress.current.text.slice(0, 16)}…` : ''}
              </p>
            </div>
          )}
          {busy && dubProgress?.total === 0 && <p className="text-xs text-amber-300">没有可配音的对白行。</p>}
          {dubDone !== null && !busy && (
            <p className="text-xs text-emerald-300">
              {dubDone > 0 ? `完成 ${dubDone} 行配音，音频已入素材库并回填到演出字段。` : '没有可配音的行（需 dialogue 行且角色已绑定声线）。'}
            </p>
          )}
          <p className="text-xs text-ink-400">声线在「设定集」角色卡绑定；预览时自动播放对白配音。</p>
        </div>
      )}

      {/* ---- 流式增量渲染 ---- */}
      {(busy || stream) && (
        <div className="mt-3">
          <p className="label">模型输出{busy && '（流式）'}</p>
          <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded border border-ink-700 bg-ink-950 p-2 font-mono text-[11px] text-ink-300">
            {stream}
            {busy && <span className="animate-pulse text-accent-400">▍</span>}
          </pre>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}

      {/* ---- 解析结果预览 ---- */}
      {resultLines && (
        <div className="mt-3">
          <p className="label">解析结果（{resultLines.length} 行）</p>
          <div className="space-y-1">
            {resultLines.map((l, i) => (
              <p key={i} className="rounded bg-ink-800/70 px-2 py-1 text-xs text-ink-200">
                {l.type === 'dialogue'
                  ? `${characters.find((c) => c.id === l.characterId)?.name ?? l.characterId}${l.emotion ? `(${l.emotion})` : ''}：${l.text}`
                  : l.type === 'narration'
                    ? `旁白：${l.text}`
                    : `指示：${l.note}`}
              </p>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            {mode === 'rewrite' && props.selected.size > 0 ? (
              <button className="btn-primary flex-1" onClick={replaceSelected}>
                替换所选行
              </button>
            ) : (
              <button className="btn-primary flex-1" onClick={insertResult}>
                插入场景末尾
              </button>
            )}
            <button className="btn-ghost" onClick={() => setResultLines(null)}>
              丢弃
            </button>
          </div>
        </div>
      )}

      {/* ---- 分支建议 ---- */}
      {suggestions && (
        <div className="mt-3 space-y-2">
          <p className="label">分支建议</p>
          {suggestions.map((s, i) => (
            <div key={i} className="rounded border border-ink-700 bg-ink-800/50 p-2 text-xs">
              <p className="font-medium text-ink-100">▸ {s.choiceText}</p>
              <p className="mt-1 text-ink-300">{s.synopsis}</p>
              {s.variableEffects.length > 0 && (
                <p className="mt-1 font-mono text-[10px] text-amber-300">
                  {s.variableEffects.map((op) => `${op.var} ${op.op} ${String(op.value)}`).join('；')}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
