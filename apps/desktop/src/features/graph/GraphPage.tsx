import { useCallback, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  validateCondition,
  validateGraph,
  type ChoiceOption,
  type GraphIssue,
  type GraphNode,
  type StoryGraph,
  type VariableDef,
  type VariableOp,
} from '@avn-studio/core';
import { useProjectStore } from '../../stores/projectStore';
import { useUiStore } from '../../stores/uiStore';
import { genId, type ChapterData } from '../../storage/types';
import { Badge, Field, SectionTitle } from '../../shared/ui';

// ---------------- 自定义节点（5 类） ----------------

type FlowData = { gnode: GraphNode; subtitle: string; hasError: boolean };
type FlowNode = Node<FlowData>;

const NODE_STYLE: Record<GraphNode['type'], { icon: string; label: string; tone: string }> = {
  scene: { icon: '🎬', label: '场景', tone: 'border-accent-500/50' },
  choice: { icon: '🔀', label: '选项', tone: 'border-emerald-700' },
  branch: { icon: '🧭', label: '条件', tone: 'border-amber-700' },
  setVar: { icon: '🧮', label: '变量', tone: 'border-purple-700' },
  ending: { icon: '🏁', label: '结局', tone: 'border-ink-500' },
};

function NodeCard({ data, selected }: NodeProps<FlowNode>) {
  const style = NODE_STYLE[data.gnode.type];
  return (
    <div
      className={`min-w-[150px] max-w-[220px] rounded-md border-2 bg-ink-900 px-3 py-2 text-xs shadow ${
        data.hasError ? 'border-red-500' : selected ? 'border-accent-400' : style.tone
      }`}
    >
      <Handle type="target" position={Position.Left} />
      <p className="flex items-center gap-1.5 font-medium text-ink-100">
        <span>{style.icon}</span>
        {style.label}
        {data.hasError && <span className="ml-auto text-red-400">⚠</span>}
      </p>
      <p className="mt-1 truncate text-[11px] text-ink-300">{data.subtitle}</p>
      <p className="mt-0.5 font-mono text-[9px] text-ink-400">{data.gnode.id}</p>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

// 5 类节点共用同一渲染壳（按 type 取配色/图标），注册为独立 nodeType 便于后续分化
const nodeTypes: NodeTypes = {
  scene: NodeCard,
  choice: NodeCard,
  branch: NodeCard,
  setVar: NodeCard,
  ending: NodeCard,
};

function nodeSubtitle(node: GraphNode, chapter: ChapterData): string {
  switch (node.type) {
    case 'scene':
      return chapter.scenes.find((s) => s.id === node.sceneId)?.title ?? `⚠ 场景不存在: ${node.sceneId}`;
    case 'choice':
      return node.prompt || `${node.options.length} 个选项`;
    case 'branch':
      return node.conditions[0]?.expr ?? '（无条件）';
    case 'setVar':
      return node.ops.map((o) => `${o.var} ${o.op} ${String(o.value)}`).join('; ') || '（无运算）';
    case 'ending':
      return node.title || node.endingId;
  }
}

// ---------------- 页面 ----------------

/** 节点图编辑器：React Flow 画布 + 属性编辑 + GraphValidator 实时校验 */
export function GraphPage() {
  const current = useProjectStore((s) => s.current);
  const update = useProjectStore((s) => s.update);
  const chapterId = useUiStore((s) => s.chapterId);
  const setChapter = useUiStore((s) => s.setChapter);
  const openScene = useUiStore((s) => s.openScene);
  const startPreviewAt = useUiStore((s) => s.startPreviewAt);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const chapter = current?.chapters.find((c) => c.id === chapterId) ?? current?.chapters[0] ?? null;

  const issues = useMemo(() => (chapter ? validateGraph(chapter.graph) : []), [chapter?.graph]);
  const errorNodeIds = useMemo(
    () => new Set(issues.filter((i) => i.level === 'error').map((i) => (i as { nodeId: string }).nodeId)),
    [issues],
  );

  const rfNodes = useMemo<FlowNode[]>(() => {
    if (!chapter) return [];
    return chapter.graph.nodes.map((n, i) => ({
      id: n.id,
      type: n.type,
      position: chapter.layout[n.id] ?? { x: (i % 4) * 260 + 40, y: Math.floor(i / 4) * 150 + 40 },
      data: {
        gnode: n,
        subtitle: nodeSubtitle(n, chapter),
        // scene 节点引用不存在的场景也标红（compile 会拒绝）
        hasError:
          errorNodeIds.has(n.id) || (n.type === 'scene' && !chapter.scenes.some((s) => s.id === n.sceneId)),
      },
      selected: n.id === selectedNodeId,
    }));
  }, [chapter, errorNodeIds, selectedNodeId]);

  const rfEdges = useMemo<Edge[]>(() => {
    if (!chapter) return [];
    return chapter.graph.edges.map((e) => ({
      id: e.id,
      source: e.from,
      target: e.to,
      label: e.label ?? e.condition,
      selected: e.id === selectedEdgeId,
      markerEnd: { type: MarkerType.ArrowClosed },
    }));
  }, [chapter, selectedEdgeId]);

  /** 修改当前章节（immer draft 定位） */
  const mutateChapter = useCallback(
    (fn: (ch: ChapterData) => void) => {
      const id = chapter?.id;
      if (!id) return;
      update((d) => {
        const target = d.chapters.find((c) => c.id === id);
        if (target) fn(target);
      });
    },
    [chapter?.id, update],
  );

  const removeNode = useCallback(
    (nodeId: string) => {
      mutateChapter((ch) => {
        ch.graph.nodes = ch.graph.nodes.filter((n) => n.id !== nodeId);
        ch.graph.edges = ch.graph.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);
        delete ch.layout[nodeId];
      });
      setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
    },
    [mutateChapter],
  );

  const removeEdge = useCallback(
    (edgeId: string) => {
      mutateChapter((ch) => {
        ch.graph.edges = ch.graph.edges.filter((e) => e.id !== edgeId);
      });
      setSelectedEdgeId((prev) => (prev === edgeId ? null : prev));
    },
    [mutateChapter],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<FlowNode>[]) => {
      for (const change of changes) {
        if (change.type === 'position' && change.position) {
          const pos = change.position;
          mutateChapter((ch) => {
            ch.layout[change.id] = { x: Math.round(pos.x), y: Math.round(pos.y) };
          });
        } else if (change.type === 'remove') {
          removeNode(change.id);
        } else if (change.type === 'select') {
          if (change.selected) {
            setSelectedNodeId(change.id);
            setSelectedEdgeId(null);
          } else {
            setSelectedNodeId((prev) => (prev === change.id ? null : prev));
          }
        }
      }
    },
    [mutateChapter, removeNode],
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      const id = genId('e');
      mutateChapter((ch) => {
        ch.graph.edges.push({ id, from: conn.source, to: conn.target });
      });
      setSelectedEdgeId(id);
      setSelectedNodeId(null);
    },
    [mutateChapter],
  );

  const addNode = (type: GraphNode['type']) => {
    if (!chapter) return;
    const id = genId('n');
    const count = chapter.graph.nodes.length;
    const node: GraphNode =
      type === 'scene'
        ? { id, type, sceneId: chapter.scenes[0]?.id ?? '' }
        : type === 'choice'
          ? { id, type, prompt: '', options: [] }
          : type === 'branch'
            ? { id, type, conditions: [] }
            : type === 'setVar'
              ? { id, type, ops: [] }
              : { id, type, endingId: genId('end'), title: '新结局' };
    mutateChapter((ch) => {
      ch.graph.nodes.push(node);
      ch.layout[id] = { x: 60 + (count % 5) * 60, y: 60 + (count % 7) * 50 };
    });
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
  };

  if (!current || !chapter) return null;

  const selectedNode = chapter.graph.nodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedEdge = chapter.graph.edges.find((e) => e.id === selectedEdgeId) ?? null;
  const errorCount = issues.filter((i) => i.level === 'error').length;

  return (
    <div className="flex h-full flex-col">
      {/* ---- 顶栏：章节 + 添加节点 ---- */}
      <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2">
        <select className="input w-44" value={chapter.id} onChange={(e) => setChapter(e.target.value)}>
          {current.chapters.map((ch) => (
            <option key={ch.id} value={ch.id}>
              {ch.title}（{ch.id}）
            </option>
          ))}
        </select>
        <span className="mx-2 h-4 w-px bg-ink-700" />
        {(Object.keys(NODE_STYLE) as GraphNode['type'][]).map((t) => (
          <button key={t} className="btn-secondary" onClick={() => addNode(t)}>
            ＋ {NODE_STYLE[t].icon} {NODE_STYLE[t].label}
          </button>
        ))}
        <span className="ml-auto">
          {errorCount > 0 ? (
            <Badge level="error">{errorCount} 个错误</Badge>
          ) : issues.length > 0 ? (
            <Badge level="warning">{issues.length} 个警告</Badge>
          ) : (
            <Badge level="ok">校验通过</Badge>
          )}
        </span>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* ---- 画布 ---- */}
        <div className="min-w-0 flex-1">
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onConnect={onConnect}
            onEdgeClick={(_, edge) => {
              setSelectedEdgeId(edge.id);
              setSelectedNodeId(null);
            }}
            onNodeDoubleClick={(_, rfNode) => {
              const gnode = chapter.graph.nodes.find((n) => n.id === rfNode.id);
              // 双击 scene 节点 → 打开剧本工作区对应场景（共享 uiStore）
              if (gnode?.type === 'scene' && chapter.scenes.some((s) => s.id === gnode.sceneId)) {
                openScene(chapter.id, gnode.sceneId);
              }
            }}
            onPaneClick={() => {
              setSelectedNodeId(null);
              setSelectedEdgeId(null);
            }}
            colorMode="dark"
            fitView
            minZoom={0.2}
            deleteKeyCode={null}
          >
            <Background gap={20} />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </div>

        {/* ---- 右侧属性面板 ---- */}
        <aside className="flex w-80 shrink-0 flex-col overflow-y-auto border-l border-ink-800 bg-ink-900/50 p-4">
          {selectedNode ? (
            <NodePanel
              key={selectedNode.id}
              node={selectedNode}
              chapter={chapter}
              mutateChapter={mutateChapter}
              onRemove={() => removeNode(selectedNode.id)}
              onOpenScene={(sceneId) => openScene(chapter.id, sceneId)}
              onPreview={() => startPreviewAt(chapter.id, selectedNode.id)}
            />
          ) : selectedEdge ? (
            <EdgePanel key={selectedEdge.id} edgeId={selectedEdge.id} chapter={chapter} mutateChapter={mutateChapter} onRemove={() => removeEdge(selectedEdge.id)} />
          ) : (
            <VariablesPanel chapter={chapter} mutateChapter={mutateChapter} />
          )}

          {/* ---- 问题面板 ---- */}
          <div className="mt-auto pt-4">
            <SectionTitle>校验问题</SectionTitle>
            {issues.length === 0 && <p className="text-xs text-ink-400">没有问题，可以放心导出。</p>}
            <div className="max-h-48 space-y-1 overflow-y-auto">
              {issues.map((issue, i) => (
                <IssueRow key={i} issue={issue} onLocate={(nodeId) => setSelectedNodeId(nodeId)} />
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function IssueRow({ issue, onLocate }: { issue: GraphIssue; onLocate: (nodeId: string) => void }) {
  const isError = issue.level === 'error';
  return (
    <button
      className={`block w-full rounded border px-2 py-1 text-left text-xs ${
        isError ? 'border-red-900/60 bg-red-950/40 text-red-300' : 'border-amber-900/50 bg-amber-950/30 text-amber-300'
      }`}
      onClick={() => isError && onLocate((issue as { nodeId: string }).nodeId)}
    >
      <span className="font-mono">[{issue.kind}]</span>{' '}
      {isError ? `节点 ${(issue as { nodeId: string }).nodeId}` : (issue as { detail: string }).detail}
    </button>
  );
}

// ---------------- 属性面板：节点 ----------------

type MutateChapter = (fn: (ch: ChapterData) => void) => void;

function NodePanel(props: {
  node: GraphNode;
  chapter: ChapterData;
  mutateChapter: MutateChapter;
  onRemove: () => void;
  onOpenScene: (sceneId: string) => void;
  onPreview: () => void;
}) {
  const { node, chapter, mutateChapter } = props;
  const style = NODE_STYLE[node.type];

  /** 修改当前节点（在 draft 中重新定位） */
  const mutateNode = <T extends GraphNode['type']>(type: T, fn: (n: Extract<GraphNode, { type: T }>) => void) => {
    mutateChapter((ch) => {
      const target = ch.graph.nodes.find((n) => n.id === node.id);
      if (target && target.type === type) fn(target as Extract<GraphNode, { type: T }>);
    });
  };

  const outgoing = chapter.graph.edges.filter((e) => e.from === node.id);
  const edgeLabel = (edgeId: string) => {
    const edge = chapter.graph.edges.find((e) => e.id === edgeId);
    if (!edge) return edgeId;
    const to = chapter.graph.nodes.find((n) => n.id === edge.to);
    return to ? `→ ${NODE_STYLE[to.type].icon} ${nodeSubtitle(to, chapter)}` : `→ ${edge.to}`;
  };

  return (
    <div>
      <SectionTitle
        right={
          <button className="btn-danger px-2 py-0.5" onClick={props.onRemove}>
            删除
          </button>
        }
      >
        {style.icon} {style.label}节点
      </SectionTitle>
      <p className="mb-3 font-mono text-xs text-ink-400">{node.id}</p>

      {node.type === 'scene' && (
        <>
          <Field label="关联场景" hint="双击画布节点可直接打开剧本工作区">
            <select
              className="input"
              value={node.sceneId}
              onChange={(e) => mutateNode('scene', (n) => (n.sceneId = e.target.value))}
            >
              {!chapter.scenes.some((s) => s.id === node.sceneId) && (
                <option value={node.sceneId}>⚠ {node.sceneId || '（未关联）'}</option>
              )}
              {chapter.scenes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}（{s.id}）
                </option>
              ))}
            </select>
          </Field>
          <button className="btn-secondary w-full" onClick={() => props.onOpenScene(node.sceneId)}>
            ✍️ 编辑剧本
          </button>
        </>
      )}

      {node.type === 'choice' && (
        <>
          <Field label="选项提示语">
            <input
              className="input"
              value={node.prompt}
              placeholder="（可选）如：接下来怎么办？"
              onChange={(e) => mutateNode('choice', (n) => (n.prompt = e.target.value))}
            />
          </Field>
          <SectionTitle
            right={
              <button
                className="btn-ghost px-1.5 py-0.5"
                onClick={() =>
                  mutateNode('choice', (n) => n.options.push({ text: '新选项', effects: [], toEdgeId: outgoing[0]?.id ?? '' }))
                }
              >
                ＋
              </button>
            }
          >
            选项
          </SectionTitle>
          <div className="space-y-3">
            {node.options.map((opt, i) => (
              <div key={i} className="rounded border border-ink-700 p-2">
                <div className="flex items-center gap-1">
                  <input
                    className="input flex-1"
                    value={opt.text}
                    onChange={(e) => mutateNode('choice', (n) => (n.options[i]!.text = e.target.value))}
                  />
                  <button
                    className="btn-ghost px-1.5 text-red-400"
                    onClick={() => mutateNode('choice', (n) => n.options.splice(i, 1))}
                  >
                    ×
                  </button>
                </div>
                <select
                  className="input mt-1.5 text-xs"
                  value={opt.toEdgeId}
                  onChange={(e) => mutateNode('choice', (n) => (n.options[i]!.toEdgeId = e.target.value))}
                >
                  <option value="">（选择出边——先从本节点拖一条连线）</option>
                  {outgoing.map((e) => (
                    <option key={e.id} value={e.id}>
                      {edgeLabel(e.id)}
                    </option>
                  ))}
                </select>
                <p className="label mt-2">变量效果</p>
                <VarOpsEditor
                  ops={opt.effects}
                  variables={chapter.graph.variables}
                  onChange={(fn) => mutateNode('choice', (n) => fn(n.options[i]!.effects))}
                />
              </div>
            ))}
            {node.options.length === 0 && <p className="text-xs text-ink-400">还没有选项，点「＋」添加。</p>}
          </div>
        </>
      )}

      {node.type === 'branch' && (
        <>
          <SectionTitle
            right={
              <button
                className="btn-ghost px-1.5 py-0.5"
                onClick={() => mutateNode('branch', (n) => n.conditions.push({ expr: '', toEdgeId: outgoing[0]?.id ?? '' }))}
              >
                ＋
              </button>
            }
          >
            条件（按序求值）
          </SectionTitle>
          <div className="space-y-3">
            {node.conditions.map((rule, i) => {
              const err = rule.expr ? validateCondition(rule.expr) : null;
              return (
                <div key={i} className="rounded border border-ink-700 p-2">
                  <div className="flex items-center gap-1">
                    <input
                      className={`input flex-1 font-mono text-xs ${err ? 'border-red-500' : ''}`}
                      value={rule.expr}
                      placeholder="affection.yuki >= 5"
                      onChange={(e) => mutateNode('branch', (n) => (n.conditions[i]!.expr = e.target.value))}
                    />
                    <button
                      className="btn-ghost px-1.5 text-red-400"
                      onClick={() => mutateNode('branch', (n) => n.conditions.splice(i, 1))}
                    >
                      ×
                    </button>
                  </div>
                  {err && <p className="mt-1 text-xs text-red-400">{err}</p>}
                  <select
                    className="input mt-1.5 text-xs"
                    value={rule.toEdgeId}
                    onChange={(e) => mutateNode('branch', (n) => (n.conditions[i]!.toEdgeId = e.target.value))}
                  >
                    <option value="">（选择出边）</option>
                    {outgoing.map((e) => (
                      <option key={e.id} value={e.id}>
                        {edgeLabel(e.id)}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-ink-400">无命中条件时走未被引用的出边（默认分支）。</p>
        </>
      )}

      {node.type === 'setVar' && (
        <>
          <SectionTitle>变量运算</SectionTitle>
          <VarOpsEditor
            ops={node.ops}
            variables={chapter.graph.variables}
            onChange={(fn) => mutateNode('setVar', (n) => fn(n.ops))}
          />
        </>
      )}

      {node.type === 'ending' && (
        <>
          <Field label="结局 ID">
            <input
              className="input font-mono"
              value={node.endingId}
              onChange={(e) => mutateNode('ending', (n) => (n.endingId = e.target.value))}
            />
          </Field>
          <Field label="结局标题">
            <input className="input" value={node.title} onChange={(e) => mutateNode('ending', (n) => (n.title = e.target.value))} />
          </Field>
        </>
      )}

      <button className="btn-secondary mt-4 w-full" onClick={props.onPreview}>
        ▶️ 从此节点预览
      </button>
    </div>
  );
}

// ---------------- 属性面板：边 / 变量表 ----------------

function EdgePanel(props: { edgeId: string; chapter: ChapterData; mutateChapter: MutateChapter; onRemove: () => void }) {
  const edge = props.chapter.graph.edges.find((e) => e.id === props.edgeId);
  if (!edge) return null;
  const err = edge.condition ? validateCondition(edge.condition) : null;

  const mutateEdge = (fn: (e: StoryGraph['edges'][number]) => void) =>
    props.mutateChapter((ch) => {
      const target = ch.graph.edges.find((e) => e.id === props.edgeId);
      if (target) fn(target);
    });

  return (
    <div>
      <SectionTitle
        right={
          <button className="btn-danger px-2 py-0.5" onClick={props.onRemove}>
            删除
          </button>
        }
      >
        ↗ 连线
      </SectionTitle>
      <p className="mb-3 font-mono text-xs text-ink-400">
        {edge.from} → {edge.to}
      </p>
      <Field label="标签" hint="展示在画布连线上">
        <input
          className="input"
          value={edge.label ?? ''}
          onChange={(e) => mutateEdge((x) => (x.label = e.target.value || undefined))}
        />
      </Field>
      <Field label="通行条件" hint="scene/setVar 节点沿出边前进时按序取第一条可通行的边">
        <input
          className={`input font-mono text-xs ${err ? 'border-red-500' : ''}`}
          value={edge.condition ?? ''}
          placeholder="flag.metYuki == true"
          onChange={(e) => mutateEdge((x) => (x.condition = e.target.value || undefined))}
        />
        {err && <p className="mt-1 text-xs text-red-400">{err}</p>}
      </Field>
    </div>
  );
}

function VariablesPanel({ chapter, mutateChapter }: { chapter: ChapterData; mutateChapter: MutateChapter }) {
  const vars = chapter.graph.variables;
  const mutateVar = (i: number, fn: (v: VariableDef) => void) =>
    mutateChapter((ch) => {
      const v = ch.graph.variables[i];
      if (v) fn(v);
    });

  return (
    <div>
      <SectionTitle
        right={
          <button
            className="btn-ghost px-1.5 py-0.5"
            onClick={() =>
              mutateChapter((ch) =>
                ch.graph.variables.push({ name: `var${ch.graph.variables.length + 1}`, type: 'number', initial: 0 }),
              )
            }
          >
            ＋
          </button>
        }
      >
        变量表
      </SectionTitle>
      <p className="mb-2 text-xs text-ink-400">选中节点/连线可编辑属性；变量供 setVar 运算与 branch 条件使用。</p>
      <div className="space-y-2">
        {vars.map((v, i) => (
          <div key={i} className="flex items-center gap-1">
            <input className="input flex-1 font-mono text-xs" value={v.name} onChange={(e) => mutateVar(i, (x) => (x.name = e.target.value))} />
            <select
              className="input w-20 text-xs"
              value={v.type}
              onChange={(e) => {
                const type = e.target.value as VariableDef['type'];
                mutateVar(i, (x) => {
                  x.type = type;
                  x.initial = type === 'number' ? 0 : type === 'bool' ? false : '';
                });
              }}
            >
              <option value="number">数字</option>
              <option value="bool">布尔</option>
              <option value="string">文本</option>
            </select>
            {v.type === 'bool' ? (
              <input
                type="checkbox"
                checked={v.initial === true}
                onChange={(e) => mutateVar(i, (x) => (x.initial = e.target.checked))}
              />
            ) : (
              <input
                className="input w-16 text-xs"
                value={String(v.initial)}
                onChange={(e) =>
                  mutateVar(i, (x) => (x.initial = v.type === 'number' ? Number(e.target.value) || 0 : e.target.value))
                }
              />
            )}
            <button
              className="btn-ghost px-1 text-red-400"
              onClick={() => mutateChapter((ch) => ch.graph.variables.splice(i, 1))}
            >
              ×
            </button>
          </div>
        ))}
        {vars.length === 0 && <p className="text-xs text-ink-400">暂无变量（如 affection.yuki）。</p>}
      </div>
    </div>
  );
}

// ---------------- 变量运算编辑（choice.effects / setVar.ops 共用） ----------------

/** 值输入解析：true/false → 布尔，纯数字 → number，否则字符串 */
function parseOpValue(raw: string): VariableOp['value'] {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const num = Number(raw);
  return raw.trim() !== '' && !Number.isNaN(num) ? num : raw;
}

function VarOpsEditor(props: {
  ops: VariableOp[];
  variables: VariableDef[];
  onChange: (fn: (ops: VariableOp[]) => void) => void;
}) {
  return (
    <div className="space-y-1.5">
      {props.ops.map((op, i) => (
        <div key={i} className="flex items-center gap-1">
          <input
            className="input flex-1 font-mono text-xs"
            value={op.var}
            placeholder="变量名"
            list="graph-variable-names"
            onChange={(e) => props.onChange((ops) => (ops[i]!.var = e.target.value))}
          />
          <select
            className="input w-[70px] text-xs"
            value={op.op}
            onChange={(e) => props.onChange((ops) => (ops[i]!.op = e.target.value as VariableOp['op']))}
          >
            <option value="set">set</option>
            <option value="add">add</option>
            <option value="toggle">toggle</option>
          </select>
          <input
            className="input w-16 text-xs"
            value={String(op.value)}
            onChange={(e) => props.onChange((ops) => (ops[i]!.value = parseOpValue(e.target.value)))}
          />
          <button className="btn-ghost px-1 text-red-400" onClick={() => props.onChange((ops) => ops.splice(i, 1))}>
            ×
          </button>
        </div>
      ))}
      <datalist id="graph-variable-names">
        {props.variables.map((v) => (
          <option key={v.name} value={v.name} />
        ))}
      </datalist>
      <button className="btn-ghost text-xs" onClick={() => props.onChange((ops) => ops.push({ var: props.variables[0]?.name ?? '', op: 'add', value: 1 }))}>
        ＋ 运算
      </button>
    </div>
  );
}
