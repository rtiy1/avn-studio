import { evalCondition } from './expr.js';
import { MemorySaveStorage, type SaveStorage } from './save.js';
import type {
  ChoiceShownEvent,
  CompiledGraph,
  CompiledStory,
  EndedEvent,
  GraphEdge,
  GraphNode,
  HistoryEntry,
  Line,
  LineShownEvent,
  PlayerEventName,
  PlayerRuntime,
  SaveData,
  Scene,
  VariableOp,
} from './types.js';

export interface RuntimeOptions {
  /** 存档存储，默认内存实现；宿主可注入 localStorage/文件等 */
  storage?: SaveStorage;
}

/**
 * 剧情执行机：解释 StoryGraph。
 * - scene 节点逐行推进（next）
 * - choice 节点等待选择（choose），应用选项 effects 后沿 toEdgeId 前进
 * - branch 节点按条件表达式顺序求值分流（复用与 core 同源的求值器）
 * - setVar 节点应用变量运算后直接前进
 * - ending 节点触发 ended 事件
 */
export class Runtime implements PlayerRuntime {
  private story: CompiledStory | null = null;
  private graph: CompiledGraph | null = null;
  private vars: Record<string, unknown> = {};
  private history: HistoryEntry[] = [];
  private currentNode: GraphNode | null = null;
  private currentScene: Scene | null = null;
  private lineIndex = 0;
  private waitingChoice = false;
  private ended = false;
  private readonly storage: SaveStorage;
  private readonly listeners = new Map<PlayerEventName, ((e: unknown) => void)[]>();

  constructor(options: RuntimeOptions = {}) {
    this.storage = options.storage ?? new MemorySaveStorage();
  }

  /** 预览面板可实时读改（返回活引用） */
  get state(): { vars: Record<string, unknown>; history: HistoryEntry[] } {
    return { vars: this.vars, history: this.history };
  }

  on(event: PlayerEventName, cb: (e: unknown) => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(cb);
    this.listeners.set(event, list);
  }

  private emit(event: PlayerEventName, payload: unknown): void {
    for (const cb of this.listeners.get(event) ?? []) cb(payload);
  }

  // ---------- load（重载：载入故事 / 读档） ----------

  load(storyOrSlot: CompiledStory | number): void {
    if (typeof storyOrSlot === 'number') {
      this.loadSlot(storyOrSlot);
      return;
    }
    this.story = storyOrSlot;
    const entry = storyOrSlot.manifest.entryChapter;
    const graph = storyOrSlot.graphs[entry];
    if (!graph) throw new Error(`entry chapter not found in story: ${entry}`);
    this.graph = graph;
  }

  start(fromNodeId?: string): void {
    const graph = this.requireGraph();
    // 重置变量为初始值
    this.vars = {};
    for (const def of graph.variables) this.vars[def.name] = def.initial;
    this.history = [];
    this.ended = false;
    this.waitingChoice = false;
    const startNode = fromNodeId !== undefined ? this.requireNode(fromNodeId) : graph.nodes[0];
    if (!startNode) throw new Error('graph has no nodes');
    this.enterNode(startNode);
  }

  next(): void {
    if (this.ended || this.waitingChoice) return; // 等待选择/已结束时点击推进无效
    const node = this.currentNode;
    if (!node) return;
    if (node.type === 'scene' && this.currentScene) {
      this.lineIndex++;
      if (this.lineIndex < this.currentScene.lines.length) {
        this.showCurrentLine();
      } else {
        this.advanceFrom(node.id); // 场景播完，沿出边前进
      }
    }
  }

  choose(optionIndex: number): void {
    const node = this.currentNode;
    if (!this.waitingChoice || !node || node.type !== 'choice') return;
    const option = node.options[optionIndex];
    if (!option) throw new Error(`invalid option index ${optionIndex} on node ${node.id}`);
    this.waitingChoice = false;
    for (const op of option.effects) this.applyOp(op);
    this.history.push({ nodeId: node.id, choiceText: option.text });
    this.followEdgeId(node.id, option.toEdgeId);
  }

  // ---------- 存档 / 读档（纯 JSON，不绑定 localStorage） ----------

  save(slot: number): SaveData {
    const graph = this.requireGraph();
    const data: SaveData = {
      version: 1,
      chapterId: graph.chapterId,
      nodeId: this.currentNode?.id ?? '',
      lineIndex: this.lineIndex,
      vars: JSON.parse(JSON.stringify(this.vars)) as Record<string, unknown>,
      history: JSON.parse(JSON.stringify(this.history)) as HistoryEntry[],
      savedAt: new Date().toISOString(),
    };
    this.storage.set(slot, data);
    return data;
  }

  private loadSlot(slot: number): void {
    const data = this.storage.get(slot);
    if (!data) throw new Error(`save slot ${slot} is empty`);
    const story = this.story;
    if (!story) throw new Error('load(story) must be called before loading a save slot');
    const graph = Object.values(story.graphs).find((g) => g.chapterId === data.chapterId);
    if (!graph) throw new Error(`chapter of save not found: ${data.chapterId}`);
    this.graph = graph;
    this.vars = { ...data.vars };
    this.history = [...data.history];
    this.ended = false;
    this.waitingChoice = false;
    const node = this.requireNode(data.nodeId);
    this.currentNode = node;
    if (node.type === 'scene') {
      this.currentScene = this.requireScene(node.sceneId);
      this.lineIndex = Math.min(data.lineIndex, this.currentScene.lines.length - 1);
      this.showCurrentLine(/* record */ false); // 读档只重放当前行，不重复写入历史
    } else if (node.type === 'choice') {
      this.waitingChoice = true;
      this.emitChoice(node);
    } else {
      // branch/setVar/ending 为瞬时节点，正常存档不会停在这里；直接继续执行
      this.enterNode(node);
    }
  }

  // ---------- 内部执行 ----------

  private enterNode(node: GraphNode): void {
    this.currentNode = node;
    switch (node.type) {
      case 'scene': {
        this.currentScene = this.requireScene(node.sceneId);
        this.lineIndex = 0;
        if (this.currentScene.lines.length === 0) {
          this.advanceFrom(node.id);
        } else {
          this.showCurrentLine();
        }
        break;
      }
      case 'choice': {
        this.waitingChoice = true;
        this.emitChoice(node);
        break;
      }
      case 'branch': {
        const matched = node.conditions.find((rule) => evalCondition(rule.expr, this.vars));
        if (matched) {
          this.followEdgeId(node.id, matched.toEdgeId);
        } else {
          // 无命中条件：走未被任何条件引用的默认出边；没有则视为流程终止
          const referenced = new Set(node.conditions.map((c) => c.toEdgeId));
          const fallback = this.outgoing(node.id).find((e) => !referenced.has(e.id));
          if (fallback) this.followEdge(fallback);
          else this.finish(null);
        }
        break;
      }
      case 'setVar': {
        for (const op of node.ops) this.applyOp(op);
        this.advanceFrom(node.id);
        break;
      }
      case 'ending': {
        this.finish(node);
        break;
      }
    }
  }

  private showCurrentLine(record = true): void {
    const node = this.currentNode;
    const scene = this.currentScene;
    if (!node || node.type !== 'scene' || !scene) return;
    const line = scene.lines[this.lineIndex];
    if (!line) return;
    if (record) this.history.push({ nodeId: node.id, line });
    const payload: LineShownEvent = { nodeId: node.id, line, lineIndex: this.lineIndex, sceneId: scene.id };
    this.emit('lineShown', payload);
  }

  private emitChoice(node: Extract<GraphNode, { type: 'choice' }>): void {
    const payload: ChoiceShownEvent = {
      nodeId: node.id,
      prompt: node.prompt,
      options: node.options.map((o) => ({ text: o.text })),
    };
    this.emit('choiceShown', payload);
  }

  private finish(node: Extract<GraphNode, { type: 'ending' }> | null): void {
    this.ended = true;
    const payload: EndedEvent = {
      nodeId: node?.id ?? null,
      endingId: node?.endingId ?? null,
      title: node?.title ?? null,
    };
    this.emit('ended', payload);
  }

  /** 沿节点出边前进：有 condition 的边按表达式过滤，取第一条可通行的边 */
  private advanceFrom(nodeId: string): void {
    const edges = this.outgoing(nodeId);
    const edge = edges.find((e) => e.condition === undefined || evalCondition(e.condition, this.vars));
    if (edge) this.followEdge(edge);
    else this.finish(null); // 无出边（编译期校验应已阻止），流程优雅终止
  }

  private followEdgeId(nodeId: string, edgeId: string): void {
    const edge = this.requireGraph().edges.find((e) => e.id === edgeId && e.from === nodeId);
    if (!edge) throw new Error(`edge ${edgeId} not found from node ${nodeId}`);
    this.followEdge(edge);
  }

  private followEdge(edge: GraphEdge): void {
    this.enterNode(this.requireNode(edge.to));
  }

  private applyOp(op: VariableOp): void {
    const current = this.vars[op.var];
    switch (op.op) {
      case 'set':
        this.vars[op.var] = op.value;
        break;
      case 'add':
        this.vars[op.var] = (typeof current === 'number' ? current : 0) + (typeof op.value === 'number' ? op.value : 0);
        break;
      case 'toggle':
        this.vars[op.var] = !(current ?? false);
        break;
    }
  }

  // ---------- 辅助 ----------

  private requireGraph(): CompiledGraph {
    if (!this.graph) throw new Error('no story loaded: call load(story) first');
    return this.graph;
  }

  private requireNode(id: string): GraphNode {
    const node = this.requireGraph().nodes.find((n) => n.id === id);
    if (!node) throw new Error(`node not found: ${id}`);
    return node;
  }

  private requireScene(sceneId: string): Scene {
    const scene = this.requireGraph().scenes[sceneId];
    if (!scene) throw new Error(`scene not inlined in compiled graph: ${sceneId}`);
    return scene;
  }

  private outgoing(nodeId: string): GraphEdge[] {
    return this.requireGraph().edges.filter((e) => e.from === nodeId);
  }
}

export function createRuntime(options: RuntimeOptions = {}): Runtime {
  return new Runtime(options);
}
