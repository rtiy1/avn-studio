/**
 * 播放器侧类型定义。
 *
 * 与 @avn-studio/core 的 Zod 推导类型结构一致（结构化子集副本）：
 * player 必须保持零运行时依赖且以 MIT 独立分发，因此不 import core（AGPL）包，
 * 仅维护这份纯 interface 副本。core 侧模型演进时需同步本文件。
 */

// ---------- 剧本（对应 core/script.ts） ----------

export interface Perform {
  position?: 'left' | 'center' | 'right';
  expression?: string;
  enter?: string; // none|fadeIn|slideLeft|slideRight|bounce
  exit?: string; // none|fadeOut|slideLeft|slideRight
  bg?: string; // 背景切换（素材相对路径），配合 transition 使用
  bgm?: string;
  bgmLoop?: boolean; // 缺省视为循环
  sfx?: string;
  transition?: string; // instant|fade|dissolve
  voice?: string; // 已生成配音的音频资产路径
  cg?: string; // CG 事件图资产路径（全屏覆盖展示）
}

export type Line =
  | { type: 'dialogue'; characterId: string; text: string; emotion?: string; perform?: Perform }
  | { type: 'narration'; text: string }
  | { type: 'direction'; note: string };

export interface Scene {
  id: string;
  title: string;
  lines: Line[];
}

// ---------- 图（对应 core/graph.ts） ----------

export type VariableOp = { var: string; op: 'set' | 'add' | 'toggle'; value: number | boolean | string };

export interface VariableDef {
  name: string;
  type: 'number' | 'bool' | 'string';
  initial: number | boolean | string;
}

export interface ChoiceOption {
  text: string;
  effects: VariableOp[];
  toEdgeId: string;
}

export interface ConditionRule {
  expr: string;
  toEdgeId: string;
}

export type GraphNode =
  | { id: string; type: 'scene'; sceneId: string }
  | { id: string; type: 'choice'; prompt: string; options: ChoiceOption[] }
  | { id: string; type: 'branch'; conditions: ConditionRule[] }
  | { id: string; type: 'setVar'; ops: VariableOp[] }
  | { id: string; type: 'ending'; endingId: string; title: string };

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  condition?: string;
}

export interface StoryGraph {
  chapterId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  variables: VariableDef[];
}

// ---------- 编译产物（技术方案 §3.4 CompiledStory） ----------

/** 资产索引：作品内相对路径 → 打包产物内相对路径（当前恒等映射，webp 压缩后可能改后缀） */
export type AssetIndex = Record<string, string>;

/** 编译后的图：在 StoryGraph 上内联场景剧本 */
export interface CompiledGraph extends StoryGraph {
  scenes: Record<string, Scene>;
}

export interface CharacterInfo {
  id: string;
  name: string;
  portraits?: Record<string, string>;
}

export interface CompiledStory {
  manifest: { title: string; version: string; entryChapter: string; aigcLabel: boolean };
  graphs: Record<string, CompiledGraph>; // 已内联场景剧本的图
  assets: AssetIndex;
  /** 扩展字段：渲染器需要角色名与立绘引用 */
  characters?: Record<string, CharacterInfo>;
}

// ---------- 存档 / 事件（技术方案 §3.4 PlayerRuntime） ----------

export interface HistoryEntry {
  nodeId: string;
  line?: Line;
  choiceText?: string;
}

/** 存档为纯 JSON，可直接 JSON.stringify 持久化（存储由宿主注入） */
export interface SaveData {
  version: 1;
  chapterId: string;
  nodeId: string;
  lineIndex: number;
  vars: Record<string, unknown>;
  history: HistoryEntry[];
  savedAt: string;
}

export type PlayerEventName = 'lineShown' | 'choiceShown' | 'ended';

export interface LineShownEvent {
  nodeId: string;
  line: Line;
  lineIndex: number;
  sceneId: string;
}

export interface ChoiceShownEvent {
  nodeId: string;
  prompt: string;
  options: { text: string }[];
}

export interface EndedEvent {
  nodeId: string | null;
  endingId: string | null;
  title: string | null;
}

/** 播放器运行时接口。技术方案 §3.4（load 为重载：载入故事 / 读档） */
export interface PlayerRuntime {
  load(story: CompiledStory): void;
  load(slot: number): void;
  start(fromNodeId?: string): void; // 编辑器预览可从任意节点启动
  next(): void;
  choose(optionIndex: number): void;
  save(slot: number): SaveData;
  state: { vars: Record<string, unknown>; history: HistoryEntry[] }; // 预览面板可实时读改
  on(event: PlayerEventName, cb: (e: unknown) => void): void;
}
