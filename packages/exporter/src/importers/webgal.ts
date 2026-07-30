/**
 * WebGAL 反向导入器（技术方案 §6.4）：WebGAL 工程（game/*.txt + config.json）→ 领域模型。
 * 与 targets/webgal.ts 的导出映射互逆，支持子集：
 *   角色:文本;                       → dialogue
 *   纯文本行;                        → narration
 *   changeBg/changeFigure/bgm/playEffect → direction（bg / changeFigure / bgm / sfx note）
 *   choose:文本:目标.txt|...;         → choice 节点（每个选项一条出边）
 *   changeScene:目标.txt;             → 边（脚本文件链之间的跳转）
 *   setVar:v=值;                     → setVar 节点（v=v+n → add，v=!v → toggle）
 *   jumpLabel:目标.txt -when=表达式;   → branch 节点（连续多行合并为一个节点）
 *   end;                             → ending 节点
 *   ;注释                            → direction note（与导出端未识别 note 的注释降级互逆）
 * 不支持的指令（intro / unlockCg / pixiPerform / 自定义组件调用等）逐行记入 report.skipped。
 * 本文件为纯解析实现（浏览器安全）；按目录读文件的 importWebGAL(dir) 见 importers/index.ts。
 */
import { ProjectSchema } from '@avn-studio/core';
import type {
  Character,
  ChoiceOption,
  ConditionRule,
  GraphEdge,
  GraphNode,
  Line,
  Scene,
  VariableDef,
  VariableOp,
} from '@avn-studio/core';
import type { ImportReport, ImportResult } from './types.js';

/** WebGAL 引擎已知但本子集不支持的指令（区别于「角色名:文本」对白行） */
const UNSUPPORTED_COMMANDS = new Set([
  'intro',
  'miniAvatar',
  'playVideo',
  'unlockCg',
  'unlockBgm',
  'setAnimation',
  'setComplexAnimation',
  'pixiInit',
  'pixiPerform',
  'setTextbox',
  'setTransition',
  'getUserInput',
  'callScene',
  'label',
  'filmMode',
  'say',
]);

/** 文件名 → 节点/场景 id 前缀（去扩展名并替换非标识符字符；保留中文等 Unicode 字母） */
function fileBase(name: string): string {
  return name.replace(/\.txt$/i, '').replace(/[^\p{L}\p{N}_]/gu, '_');
}

/** 归一化脚本键名：剥离到 game/ 之后的相对名（兼容 dir/game/x.txt、game/x.txt、x.txt） */
function scriptName(path: string): string {
  const norm = path.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/game/');
  if (idx >= 0) return norm.slice(idx + '/game/'.length);
  if (norm.startsWith('game/')) return norm.slice('game/'.length);
  return norm.split('/').pop() ?? norm;
}

/** 字面量解析：true/false → bool，数字 → number，其余保留字符串 */
function parseLiteral(raw: string): number | boolean | string {
  const t = raw.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t.replace(/^['"]|['"]$/g, '');
}

/** setVar 表达式 → VariableOp（v=v+n → add，v=!v → toggle，其余 → set） */
function parseSetVar(expr: string): VariableOp | null {
  const m = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(expr.trim());
  if (!m) return null;
  const [, name, rhs] = m;
  const addMatch = new RegExp(`^${name}\\s*\\+\\s*(-?\\d+(?:\\.\\d+)?)$`).exec(rhs!.trim());
  if (addMatch) return { var: name!, op: 'add', value: Number(addMatch[1]) };
  if (rhs!.trim() === `!${name}`) return { var: name!, op: 'toggle', value: true };
  return { var: name!, op: 'set', value: parseLiteral(rhs!) };
}

/** 单个脚本文件解析出的节点链（跨文件跳转经 refs 二次解析） */
interface FileChain {
  file: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  scenes: Scene[];
  /** 跨文件边：edge.to 暂空，待所有文件解析完后按 target 文件入口回填 */
  refs: { edgeId: string; target: string }[];
  /** 文件无节点、仅一条 changeScene（如导出的 start.txt）→ 入口透传到目标文件 */
  aliasTarget?: string;
}

/** 解析期共享上下文 */
interface ParseContext {
  report: ImportReport;
  assets: Set<string>;
  characters: Map<string, Character>;
  vars: Map<string, VariableDef>;
}

/** 按运算推断并登记变量定义（初始值取类型零值；WebGAL 脚本不含显式变量声明） */
function ensureVar(ctx: ParseContext, op: VariableOp): void {
  if (ctx.vars.has(op.var)) return;
  if (op.op === 'toggle' || typeof op.value === 'boolean') {
    ctx.vars.set(op.var, { name: op.var, type: 'bool', initial: false });
  } else if (op.op === 'add' || typeof op.value === 'number') {
    ctx.vars.set(op.var, { name: op.var, type: 'number', initial: 0 });
  } else {
    ctx.vars.set(op.var, { name: op.var, type: 'string', initial: '' });
  }
}

/** 逐行解析单个 .txt 脚本为节点链 */
function parseScript(file: string, content: string, ctx: ParseContext): FileChain {
  const base = fileBase(file);
  const chain: FileChain = { file, nodes: [], edges: [], scenes: [], refs: [] };
  let seq = 0;
  let tail: string | null = null; // 当前链尾节点 id；null 表示链未开始或已终止
  let pendingLines: Line[] = [];
  let pendingOps: VariableOp[] = [];
  let pendingConds: { expr: string; target: string }[] = [];

  const nextId = (kind: string): string => `${kind}_${base}_${++seq}`;

  /** 新节点入链：接在链尾后（若有），并成为新链尾 */
  const link = (node: GraphNode): void => {
    chain.nodes.push(node);
    if (tail) chain.edges.push({ id: nextId('e'), from: tail, to: node.id });
    tail = node.id;
  };

  const flushScene = (): void => {
    if (pendingLines.length === 0) return;
    const scene: Scene = { id: nextId('sc'), title: `${base} 片段`, lines: pendingLines };
    chain.scenes.push(scene);
    pendingLines = [];
    link({ id: nextId('n'), type: 'scene', sceneId: scene.id });
  };
  const flushSetVar = (): void => {
    if (pendingOps.length === 0) return;
    const ops = pendingOps;
    pendingOps = [];
    link({ id: nextId('n'), type: 'setVar', ops });
  };
  const flushBranch = (): void => {
    if (pendingConds.length === 0) return;
    const conds = pendingConds;
    pendingConds = [];
    const nodeId = nextId('n');
    const conditions: ConditionRule[] = [];
    for (const c of conds) {
      const edgeId = nextId('e');
      chain.edges.push({ id: edgeId, from: nodeId, to: '' });
      chain.refs.push({ edgeId, target: c.target });
      conditions.push({ expr: c.expr, toEdgeId: edgeId });
    }
    link({ id: nodeId, type: 'branch', conditions });
  };
  const flushAll = (): void => {
    flushBranch();
    flushSetVar();
    flushScene();
  };
  const addLine = (line: Line): void => {
    flushBranch();
    flushSetVar();
    pendingLines.push(line);
  };

  const rawLines = content.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const raw = rawLines[i]!;
    const trimmed = raw.trim();
    if (trimmed === '') continue;

    // 注释行（导出端将未识别的 direction note 降级为 ";note"，此处互逆还原）
    if (trimmed.startsWith(';')) {
      const note = trimmed.slice(1).trim();
      if (note) addLine({ type: 'direction', note });
      continue;
    }

    const stmt = trimmed.replace(/;$/, '');
    if (stmt === 'end') {
      flushAll();
      link({ id: nextId('n'), type: 'ending', endingId: nextId('end'), title: '结局' });
      tail = null;
      continue;
    }

    const colon = stmt.indexOf(':');
    if (colon < 0) {
      // 纯文本行 → 旁白
      addLine({ type: 'narration', text: stmt });
      continue;
    }
    const cmd = stmt.slice(0, colon).trim();
    const arg = stmt.slice(colon + 1).trim();

    switch (cmd) {
      case 'changeBg':
        addLine({ type: 'direction', note: `bg ${arg}` });
        ctx.assets.add(arg.split(/\s+/)[0]!);
        break;
      case 'changeFigure':
        addLine({ type: 'direction', note: `changeFigure ${arg}` });
        if (!arg.startsWith('-')) ctx.assets.add(arg.split(/\s+/)[0]!);
        break;
      case 'bgm':
        addLine({ type: 'direction', note: `bgm ${arg}` });
        ctx.assets.add(arg.split(/\s+/)[0]!);
        break;
      case 'playEffect':
        addLine({ type: 'direction', note: `sfx ${arg}` });
        ctx.assets.add(arg.split(/\s+/)[0]!);
        break;
      case 'setVar': {
        const op = parseSetVar(arg.replace(/\s+-global$/, ''));
        if (!op) {
          ctx.report.skipped.push({ file, line: lineNo, content: trimmed, reason: '无法解析的 setVar 表达式' });
          break;
        }
        flushBranch();
        flushScene();
        pendingOps.push(op);
        ensureVar(ctx, op);
        break;
      }
      case 'choose': {
        flushAll();
        const options: ChoiceOption[] = [];
        const nodeId = nextId('n');
        for (const part of arg.split('|')) {
          const sep = part.lastIndexOf(':');
          const text = sep >= 0 ? part.slice(0, sep).trim() : part.trim();
          const target = sep >= 0 ? part.slice(sep + 1).trim() : '';
          if (!target.toLowerCase().endsWith('.txt')) {
            ctx.report.warnings.push(`${file}:${lineNo} choose 选项「${text}」目标不是场景文件，已丢弃`);
            continue;
          }
          const edgeId = nextId('e');
          chain.edges.push({ id: edgeId, from: nodeId, to: '', label: text });
          chain.refs.push({ edgeId, target });
          options.push({ text, effects: [], toEdgeId: edgeId });
        }
        if (options.length === 0) {
          ctx.report.skipped.push({ file, line: lineNo, content: trimmed, reason: 'choose 无可解析的选项' });
          break;
        }
        link({ id: nodeId, type: 'choice', prompt: '', options });
        tail = null; // choose 会阻断顺序执行
        break;
      }
      case 'changeScene': {
        flushAll();
        const target = arg.split(/\s+/)[0]!;
        if (tail) {
          const edgeId = nextId('e');
          chain.edges.push({ id: edgeId, from: tail, to: '' });
          chain.refs.push({ edgeId, target });
          tail = null;
        } else if (chain.nodes.length === 0 && !chain.aliasTarget) {
          chain.aliasTarget = target; // 空文件直跳（如导出的 start.txt）：入口透传
        } else {
          ctx.report.skipped.push({ file, line: lineNo, content: trimmed, reason: '不可达的 changeScene（前方流程已终止）' });
        }
        break;
      }
      case 'jumpLabel': {
        const when = / -when=(.+)$/.exec(arg);
        const target = arg.split(/\s+/)[0]!;
        if (!when || !target.toLowerCase().endsWith('.txt')) {
          ctx.report.skipped.push({ file, line: lineNo, content: trimmed, reason: '仅支持 "jumpLabel:场景文件 -when=条件" 形式' });
          break;
        }
        flushSetVar();
        flushScene();
        pendingConds.push({ expr: when[1]!.trim(), target });
        break;
      }
      default: {
        if (UNSUPPORTED_COMMANDS.has(cmd)) {
          ctx.report.skipped.push({ file, line: lineNo, content: trimmed, reason: `不支持的 WebGAL 指令：${cmd}` });
          break;
        }
        // 「角色名:文本」→ 对白，并登记角色卡（id 保留中文等 Unicode 字母）
        const characterId = cmd.replace(/[^\p{L}\p{N}_]/gu, '_');
        if (!ctx.characters.has(characterId)) ctx.characters.set(characterId, { id: characterId, name: cmd });
        addLine({ type: 'dialogue', characterId, text: arg });
      }
    }
  }
  flushAll();
  return chain;
}

/**
 * 纯内存版导入：files 为 { 路径: 文本内容 }（路径可含 game/ 前缀；仅 .txt 与 config.json 参与解析）。
 * 供浏览器端（目录选择器读出的文件表）与 Node 端 importWebGAL(dir) 共用。
 */
export function importWebGALFiles(files: Record<string, string>): ImportResult {
  const report: ImportReport = { skipped: [], warnings: [] };
  const ctx: ParseContext = { report, assets: new Set(), characters: new Map(), vars: new Map() };

  const scripts = new Map<string, string>();
  let configRaw: string | null = null;
  for (const [path, content] of Object.entries(files)) {
    const name = scriptName(path);
    if (name.toLowerCase().endsWith('.txt')) scripts.set(name, content);
    else if (name === 'config.json') configRaw = content;
  }
  if (scripts.size === 0) throw new Error('webgal import: game/ 下没有任何 .txt 场景脚本');

  // 项目标题取自 config.json 的 name
  let title = 'WebGAL 导入项目';
  if (configRaw) {
    try {
      const config = JSON.parse(configRaw) as { name?: string };
      if (config.name) title = config.name;
    } catch {
      report.warnings.push('config.json 解析失败，已使用默认项目标题');
    }
  } else {
    report.warnings.push('未找到 config.json，已使用默认项目标题');
  }

  // start.txt 优先作为入口文件，其余按文件名排序保证结果稳定
  const names = [...scripts.keys()].sort((a, b) => (a === 'start.txt' ? -1 : b === 'start.txt' ? 1 : a.localeCompare(b)));
  const chains = new Map<string, FileChain>();
  for (const name of names) chains.set(name, parseScript(name, scripts.get(name)!, ctx));

  // 文件入口解析（含 alias 透传），缺失/空文件回填占位结局节点
  const resolveEntry = (target: string, seen = new Set<string>()): string | null => {
    const c = chains.get(target);
    if (!c || seen.has(target)) return null;
    if (c.nodes.length > 0) return c.nodes[0]!.id;
    seen.add(target);
    return c.aliasTarget ? resolveEntry(c.aliasTarget, seen) : null;
  };
  const placeholders = new Map<string, GraphNode>();
  const placeholderFor = (target: string): string => {
    let node = placeholders.get(target);
    if (!node) {
      node = { id: `n_missing_${fileBase(target)}`, type: 'ending', endingId: `end_missing_${fileBase(target)}`, title: `缺失：${target}` };
      placeholders.set(target, node);
      report.warnings.push(`目标场景文件不存在或为空：${target}（已用占位结局节点代替）`);
    }
    return node.id;
  };
  for (const chain of chains.values()) {
    for (const ref of chain.refs) {
      const to = resolveEntry(ref.target) ?? placeholderFor(ref.target);
      const edge = chain.edges.find((e) => e.id === ref.edgeId)!;
      edge.to = to;
    }
  }

  // 汇总：入口链排最前（图约定 nodes[0] 为入口节点）
  const entryFile = scripts.has('start.txt') ? 'start.txt' : names[0]!;
  const entryNodeId = resolveEntry(entryFile) ?? [...chains.values()].find((c) => c.nodes.length > 0)?.nodes[0]?.id;
  const ordered = [...chains.values()].sort((a, b) => {
    const aEntry = a.nodes.some((n) => n.id === entryNodeId) ? 0 : 1;
    const bEntry = b.nodes.some((n) => n.id === entryNodeId) ? 0 : 1;
    return aEntry - bEntry;
  });
  const nodes = [...ordered.flatMap((c) => c.nodes), ...placeholders.values()];
  const edges = ordered.flatMap((c) => c.edges);
  const scenes = ordered.flatMap((c) => c.scenes);

  return {
    project: ProjectSchema.parse({ title, version: '0.1.0', entryChapter: 'ch01', aigcLabel: true }),
    graphs: [{ chapterId: 'ch01', nodes, edges, variables: [...ctx.vars.values()] }],
    scenes,
    assets: [...ctx.assets],
    report,
    characters: [...ctx.characters.values()],
  };
}
