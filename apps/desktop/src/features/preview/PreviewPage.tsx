import { useEffect, useMemo, useRef, useState } from 'react';
import { createRuntime, mountRenderer, type Runtime } from '@avn-studio/player';
import { CompileError, compileForPreview } from '../../services/export';
import { useProjectStore } from '../../stores/projectStore';
import { useUiStore } from '../../stores/uiStore';
import { Badge, SectionTitle } from '../../shared/ui';

/** 实时预览：内嵌 packages/player 的 Runtime + renderer，任意节点启动 + 变量实时读改 */
export function PreviewPage() {
  const current = useProjectStore((s) => s.current);
  const assets = useProjectStore((s) => s.assets);
  const uiChapterId = useUiStore((s) => s.chapterId);
  const previewNodeId = useUiStore((s) => s.previewNodeId);

  const [chapterId, setChapterId] = useState<string | null>(null);
  const [startNodeId, setStartNodeId] = useState<string | null>(null);
  const [runKey, setRunKey] = useState(0);
  // 变量面板刷新信号（runtime.state 是活引用，事件驱动重渲染即可）
  const [, setTick] = useState(0);

  // 「从此节点预览」跳转进入时接管启动位置
  useEffect(() => {
    if (previewNodeId !== null) {
      setChapterId(uiChapterId);
      setStartNodeId(previewNodeId);
      setRunKey((k) => k + 1);
    }
  }, [previewNodeId, uiChapterId]);

  const chapter = current?.chapters.find((c) => c.id === chapterId) ?? current?.chapters[0] ?? null;

  // 预览可从任意章节启动：把所选章节临时设为入口再编译
  const compiled = useMemo(() => {
    if (!current || !chapter) return null;
    const data = { ...current, project: { ...current.project, entryChapter: chapter.id } };
    try {
      return { story: compileForPreview(data, assets), error: null };
    } catch (e) {
      return { story: null, error: e };
    }
  }, [current, assets, chapter]);

  const containerRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<Runtime | null>(null);

  useEffect(() => {
    const story = compiled?.story;
    const container = containerRef.current;
    if (!story || !container) return;

    const runtime = createRuntime();
    runtime.load(story);
    const handle = mountRenderer(container, runtime, story);
    const bump = () => setTick((t) => t + 1);
    runtime.on('lineShown', bump);
    runtime.on('choiceShown', bump);
    runtime.on('ended', bump);
    runtimeRef.current = runtime;
    try {
      runtime.start(startNodeId ?? undefined);
    } catch {
      runtime.start(); // 起始节点不在当前章节时回退到章节入口
    }
    return () => {
      handle.destroy();
      runtimeRef.current = null;
    };
  }, [compiled, startNodeId, runKey]);

  if (!current || !chapter) return null;

  const runtime = runtimeRef.current;
  const vars = runtime?.state.vars ?? {};

  const setVar = (name: string, value: unknown) => {
    if (!runtime) return;
    runtime.state.vars[name] = value; // state 返回活引用，直接写入即可影响后续分支
    setTick((t) => t + 1);
  };

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col p-4">
        <div className="mb-3 flex items-center gap-2">
          <select
            className="input w-44"
            value={chapter.id}
            onChange={(e) => {
              setChapterId(e.target.value);
              setStartNodeId(null);
              setRunKey((k) => k + 1);
            }}
          >
            {current.chapters.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.title}（{ch.id}）
              </option>
            ))}
          </select>
          <select
            className="input w-56"
            value={startNodeId ?? ''}
            onChange={(e) => {
              setStartNodeId(e.target.value || null);
              setRunKey((k) => k + 1);
            }}
          >
            <option value="">从章节入口开始</option>
            {chapter.graph.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.type} · {n.id}
              </option>
            ))}
          </select>
          <button className="btn-primary" onClick={() => setRunKey((k) => k + 1)}>
            ↻ 重新开始
          </button>
        </div>

        {compiled?.story ? (
          <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-ink-700">
            {/* mountRenderer 直接挂到该容器 */}
            <div ref={containerRef} className="h-full w-full" key={`${chapter.id}:${runKey}`} />
          </div>
        ) : (
          <div className="card flex-1 overflow-y-auto">
            <Badge level="error">编译失败，无法预览</Badge>
            {compiled?.error instanceof CompileError ? (
              <ul className="mt-3 space-y-1 text-xs text-red-300">
                {compiled.error.issues
                  .filter((i) => i.level === 'error')
                  .map((i, idx) => (
                    <li key={idx} className="font-mono">
                      [{i.kind}] 节点 {(i as { nodeId: string }).nodeId}
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-red-300">{String(compiled?.error)}</p>
            )}
            <p className="mt-3 text-xs text-ink-400">到「节点图」页面根据校验问题修复后再试。</p>
          </div>
        )}
      </div>

      {/* ---- 变量实时查看 / 修改 ---- */}
      <aside className="w-72 shrink-0 overflow-y-auto border-l border-ink-800 bg-ink-900/50 p-4">
        <SectionTitle>运行时变量</SectionTitle>
        {Object.keys(vars).length === 0 && <p className="text-xs text-ink-400">本章没有声明变量。</p>}
        <div className="space-y-2">
          {Object.entries(vars).map(([name, value]) => (
            <div key={name} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-300" title={name}>
                {name}
              </span>
              {typeof value === 'boolean' ? (
                <input type="checkbox" checked={value} onChange={(e) => setVar(name, e.target.checked)} />
              ) : typeof value === 'number' ? (
                <input
                  className="input w-20 text-xs"
                  type="number"
                  value={value}
                  onChange={(e) => setVar(name, Number(e.target.value) || 0)}
                />
              ) : (
                <input className="input w-24 text-xs" value={String(value ?? '')} onChange={(e) => setVar(name, e.target.value)} />
              )}
            </div>
          ))}
        </div>

        <div className="mt-6">
          <SectionTitle>历史</SectionTitle>
          <p className="text-xs text-ink-400">已推进 {runtime?.state.history.length ?? 0} 步。修改变量立即影响后续 branch 分流与带条件出边。</p>
        </div>
      </aside>
    </div>
  );
}
