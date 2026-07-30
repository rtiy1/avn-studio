/**
 * Ren'Py 反向导入器（技术方案 §6.4）：Ren'Py 工程（game/*.rpy）→ 领域模型。
 * 与 targets/renpy.ts 的导出映射互逆，支持子集：
 *   label xxx:                     → 节点链（scene 等节点的容器；未终止的 label 按 Ren'Py 语义顺流到下一个 label）
 *   char "文本" / char 表情 "文本"    → dialogue（说话人经 define Character 映射显示名）
 *   "文本"                         → narration
 *   menu: + "选项":                → choice 节点（选项体内 $ 赋值 → effects，jump → 出边）
 *   if/elif/else:                  → branch 节点（体内首个 jump 为目标；else → 恒真条件）
 *   $ v = 字面量 / v += n / v = not v → setVar 节点
 *   jump xxx                       → 边（label 之间的跳转）
 *   scene/show/hide/play music/play sound → direction（bg / show / hide / bgm / sfx note）
 *   return                         → ending 节点
 *   define x = Character("名")      → 角色卡；default v = 字面量 → 变量定义
 * 不支持项（init/python 块、screen/transform/image、class/def、任意 Python 表达式）逐行记入 report.skipped。
 * 本文件为纯解析实现（浏览器安全）；按目录读文件的 importRenpy(dir) 见 importers/index.ts。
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

/** 顶层不支持的块语句（其缩进子行一并跳过） */
const UNSUPPORTED_BLOCKS = /^(init\b|python\b|screen\b|transform\b|style\b|image\b|class\b|def\b)/;

/** 形如「关键字 "..."」但并非对白的语句（voice/stop 等），避免被误判为说话人 */
const NOT_A_SPEAKER = new Set(['voice', 'stop', 'queue', 'call', 'window', 'pause', 'with', 'nvl']);

/** 带缩进信息的有效行（已去掉空行与 # 注释行） */
interface RLine {
  indent: number;
  text: string;
  num: number;
}

function toRLines(content: string): RLine[] {
  const out: RLine[] = [];
  const raw = content.split(/\r?\n/);
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i]!.replace(/\t/g, '    ');
    const text = line.trim();
    if (text === '' || text.startsWith('#')) continue;
    out.push({ indent: line.length - line.trimStart().length, text, num: i + 1 });
  }
  return out;
}

/** Python 字面量 → 领域值；非字面量返回 null（记 skipped） */
function parseLiteral(raw: string): number | boolean | string | null {
  const t = raw.trim();
  if (t === 'True') return true;
  if (t === 'False') return false;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  const str = /^(['"])(.*)\1$/.exec(t);
  if (str) return str[2]!;
  return null;
}

/** `$ ...` 语句 → VariableOp；不支持的 Python 表达式返回 null */
function parseDollar(stmt: string): VariableOp | null {
  const body = stmt.replace(/^\$\s*/, '');
  const add = /^([A-Za-z_]\w*)\s*([+-])=\s*(-?\d+(?:\.\d+)?)$/.exec(body);
  if (add) return { var: add[1]!, op: 'add', value: (add[2] === '-' ? -1 : 1) * Number(add[3]) };
  const toggle = /^([A-Za-z_]\w*)\s*=\s*not\s+([A-Za-z_]\w*)$/.exec(body);
  if (toggle && toggle[1] === toggle[2]) return { var: toggle[1]!, op: 'toggle', value: true };
  const set = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(body);
  if (set) {
    const value = parseLiteral(set[2]!);
    if (value !== null) return { var: set[1]!, op: 'set', value };
  }
  return null;
}

/** Python 布尔表达式 → 领域条件表达式语法（and/or/not/True/False 翻译） */
function translateExpr(expr: string): string {
  return expr
    .replace(/\bTrue\b/g, 'true')
    .replace(/\bFalse\b/g, 'false')
    .replace(/\band\b/g, '&&')
    .replace(/\bor\b/g, '||')
    .replace(/\bnot\s+/g, '!');
}

/** 解析期共享上下文 */
interface ParseContext {
  report: ImportReport;
  assets: Set<string>;
  characters: Map<string, Character>;
  vars: Map<string, VariableDef>;
  title: string | null;
}

/** 按运算推断并登记变量定义（default 语句声明的初始值优先，见 collectTopLevel） */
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

/** 单个 label 解析出的节点链（label 间跳转经 refs 二次解析） */
interface LabelChain {
  label: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  scenes: Scene[];
  refs: { edgeId: string; target: string }[];
  /** 链尾未终止（无 jump/return）→ 按 Ren'Py 语义顺流到同文件下一个 label */
  openTail: string | null;
}

/** 逐语句解析 label 体（body 为该 label 的缩进子行） */
function parseLabel(file: string, label: string, body: RLine[], ctx: ParseContext): LabelChain {
  const base = label.replace(/\W/g, '_');
  const chain: LabelChain = { label, nodes: [], edges: [], scenes: [], refs: [], openTail: null };
  let seq = 0;
  let tail: string | null = null;
  let started = false; // 首节点创建前 tail 为 null，与「链已被 jump 终止」区分
  let pendingLines: Line[] = [];
  let pendingOps: VariableOp[] = [];

  const nextId = (kind: string): string => (seq === 0 ? `${kind}_${base}` : `${kind}_${base}_${seq}`);
  const bump = (kind: string): string => {
    const id = nextId(kind);
    seq++;
    return id;
  };

  const link = (node: GraphNode): void => {
    chain.nodes.push(node);
    if (tail) chain.edges.push({ id: bump('e'), from: tail, to: node.id });
    tail = node.id;
    started = true;
  };
  const flushScene = (): void => {
    if (pendingLines.length === 0) return;
    const scene: Scene = { id: bump('sc'), title: `${label} 片段`, lines: pendingLines };
    chain.scenes.push(scene);
    pendingLines = [];
    link({ id: bump('n'), type: 'scene', sceneId: scene.id });
  };
  const flushSetVar = (): void => {
    if (pendingOps.length === 0) return;
    const ops = pendingOps;
    pendingOps = [];
    link({ id: bump('n'), type: 'setVar', ops });
  };
  const flushAll = (): void => {
    flushSetVar();
    flushScene();
  };
  const addLine = (line: Line): void => {
    flushSetVar();
    pendingLines.push(line);
  };
  const jumpTo = (target: string): void => {
    flushAll();
    if (!tail && !started) {
      // label 一进来就 jump：造一个空 setVar 节点承接入口，保持链有实体节点
      link({ id: bump('n'), type: 'setVar', ops: [] });
    }
    if (tail) {
      const edgeId = bump('e');
      chain.edges.push({ id: edgeId, from: tail, to: '' });
      chain.refs.push({ edgeId, target });
    }
    tail = null;
  };
  const skip = (l: RLine, reason: string): void => {
    ctx.report.skipped.push({ file, line: l.num, content: l.text, reason });
  };

  const stmtIndent = body[0]?.indent ?? 4;
  let j = 0;
  /** 收集当前位置起缩进大于 threshold 的块子行 */
  const takeBlock = (threshold: number): RLine[] => {
    const block: RLine[] = [];
    while (j < body.length && body[j]!.indent > threshold) block.push(body[j++]!);
    return block;
  };

  while (j < body.length) {
    const l = body[j]!;
    if (l.indent > stmtIndent) {
      skip(l, '游离的缩进块（所属语句不受支持）');
      j++;
      continue;
    }
    const stmt = l.text;
    j++;

    // ---- 控制流 ----
    const jump = /^jump\s+([A-Za-z_]\w*)$/.exec(stmt);
    if (jump) {
      jumpTo(jump[1]!);
      continue;
    }
    if (stmt === 'return') {
      flushAll();
      link({ id: bump('n'), type: 'ending', endingId: bump('end'), title: `${label} 结局` });
      tail = null;
      continue;
    }
    if (stmt === 'menu:') {
      flushAll();
      const block = takeBlock(l.indent);
      const optIndent = block[0]?.indent ?? l.indent + 4;
      const nodeId = bump('n');
      const options: ChoiceOption[] = [];
      let prompt = '';
      let k = 0;
      while (k < block.length) {
        const optLine = block[k]!;
        k++;
        if (optLine.indent > optIndent) {
          skip(optLine, '游离的菜单子行');
          continue;
        }
        const promptMatch = /^"(.*)"$/.exec(optLine.text);
        if (promptMatch) {
          prompt = promptMatch[1]!;
          continue;
        }
        const header = /^"(.*?)"(?:\s+if\s+(.+?))?\s*:$/.exec(optLine.text);
        if (!header) {
          skip(optLine, '无法解析的菜单选项');
          continue;
        }
        if (header[2]) ctx.report.warnings.push(`${file}:${optLine.num} 菜单选项条件「if ${header[2]}」不受支持，已忽略`);
        const effects: VariableOp[] = [];
        let target: string | null = null;
        while (k < block.length && block[k]!.indent > optIndent) {
          const child = block[k]!;
          k++;
          const childJump = /^jump\s+([A-Za-z_]\w*)$/.exec(child.text);
          if (childJump) {
            target = childJump[1]!;
            continue;
          }
          const op = child.text.startsWith('$') ? parseDollar(child.text) : null;
          if (op) {
            effects.push(op);
            ensureVar(ctx, op);
            continue;
          }
          skip(child, '菜单选项体仅支持 $ 赋值与 jump');
        }
        if (!target) {
          ctx.report.warnings.push(`${file}:${optLine.num} 菜单选项「${header[1]}」缺少 jump 目标，已丢弃`);
          continue;
        }
        const edgeId = bump('e');
        chain.edges.push({ id: edgeId, from: nodeId, to: '', label: header[1]! });
        chain.refs.push({ edgeId, target });
        options.push({ text: header[1]!, effects, toEdgeId: edgeId });
      }
      if (options.length === 0) {
        skip(l, 'menu 无可解析的选项');
        continue;
      }
      link({ id: nodeId, type: 'choice', prompt, options });
      tail = null; // menu 的每个选项都以 jump 收束
      continue;
    }
    const ifHead = /^if\s+(.+?)\s*:$/.exec(stmt);
    if (ifHead) {
      flushAll();
      const nodeId = bump('n');
      const conditions: ConditionRule[] = [];
      const addRule = (expr: string, headerLine: RLine): void => {
        const blk = takeBlock(headerLine.indent);
        const jumpLine = blk.find((b) => /^jump\s+[A-Za-z_]\w*$/.test(b.text));
        for (const b of blk) if (b !== jumpLine) skip(b, 'if/elif/else 分支体仅支持 jump');
        if (!jumpLine) {
          ctx.report.warnings.push(`${file}:${headerLine.num} 分支「${headerLine.text}」缺少 jump 目标，已丢弃`);
          return;
        }
        const edgeId = bump('e');
        chain.edges.push({ id: edgeId, from: nodeId, to: '' });
        chain.refs.push({ edgeId, target: jumpLine.text.replace(/^jump\s+/, '') });
        conditions.push({ expr: translateExpr(expr), toEdgeId: edgeId });
      };
      addRule(ifHead[1]!, l);
      while (j < body.length && body[j]!.indent === stmtIndent) {
        const next = body[j]!;
        const elif = /^elif\s+(.+?)\s*:$/.exec(next.text);
        if (elif) {
          j++;
          addRule(elif[1]!, next);
          continue;
        }
        if (next.text === 'else:') {
          j++;
          addRule('true', next); // else → 恒真兜底条件
          continue;
        }
        break;
      }
      if (conditions.length === 0) {
        skip(l, 'if 块无可解析的分支');
        continue;
      }
      link({ id: nodeId, type: 'branch', conditions });
      continue;
    }

    // ---- 变量 ----
    if (stmt.startsWith('$')) {
      const op = parseDollar(stmt);
      if (op) {
        flushScene();
        pendingOps.push(op);
        ensureVar(ctx, op);
      } else {
        skip(l, '不支持的 Python 表达式');
      }
      continue;
    }

    // ---- 演出指令 ----
    const sceneDir = /^scene\s+(.+)$/.exec(stmt);
    if (sceneDir) {
      const arg = sceneDir[1]!.replace(/\s+with\s+.+$/, '');
      addLine({ type: 'direction', note: `bg ${arg}` });
      ctx.assets.add(arg.split(/\s+/)[0]!);
      continue;
    }
    const showDir = /^(show|hide)\s+(.+)$/.exec(stmt);
    if (showDir) {
      const arg = showDir[2]!.replace(/\s+with\s+.+$/, '');
      addLine({ type: 'direction', note: `${showDir[1]} ${arg}` });
      if (showDir[1] === 'show') ctx.assets.add(arg.split(/\s+/)[0]!);
      continue;
    }
    const play = /^play\s+(music|sound)\s+"([^"]+)"/.exec(stmt);
    if (play) {
      addLine({ type: 'direction', note: `${play[1] === 'music' ? 'bgm' : 'sfx'} ${play[2]}` });
      ctx.assets.add(play[2]!);
      continue;
    }

    // ---- 对白 / 旁白 ----
    const narration = /^"(.*)"$/.exec(stmt);
    if (narration) {
      addLine({ type: 'narration', text: narration[1]! });
      continue;
    }
    const say = /^([A-Za-z_]\w*)(?:\s+([A-Za-z_]\w*))?\s+"(.*)"$/.exec(stmt);
    if (say && !NOT_A_SPEAKER.has(say[1]!)) {
      const characterId = say[1]!;
      if (!ctx.characters.has(characterId)) ctx.characters.set(characterId, { id: characterId, name: characterId });
      addLine(
        say[2]
          ? { type: 'dialogue', characterId, text: say[3]!, emotion: say[2] }
          : { type: 'dialogue', characterId, text: say[3]! },
      );
      continue;
    }

    // ---- 其余语句（python: 等块语句连同子行一并跳过） ----
    const block = takeBlock(l.indent);
    skip(l, stmt.endsWith(':') ? `不支持的块语句（连同 ${block.length} 行子内容跳过）` : '不支持的 Ren\'Py 语句');
  }

  flushAll();
  chain.openTail = tail;
  return chain;
}

/** 顶层语句收集：define Character / config.name、default 变量、label 划分、不支持块 */
function collectTopLevel(file: string, lines: RLine[], ctx: ParseContext): { label: string; header: RLine; body: RLine[] }[] {
  const labels: { label: string; header: RLine; body: RLine[] }[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    if (l.indent > 0) {
      // 游离缩进（通常是被跳过的块残留），逐行跳过
      ctx.report.skipped.push({ file, line: l.num, content: l.text, reason: '游离的缩进块（所属语句不受支持）' });
      i++;
      continue;
    }
    const labelHead = /^label\s+([A-Za-z_]\w*)\s*:$/.exec(l.text);
    if (labelHead) {
      i++;
      const body: RLine[] = [];
      while (i < lines.length && lines[i]!.indent > 0) body.push(lines[i++]!);
      labels.push({ label: labelHead[1]!, header: l, body });
      continue;
    }
    const define = /^define\s+([A-Za-z_][\w.]*)\s*=\s*(.+)$/.exec(l.text);
    if (define) {
      i++;
      const character = /^Character\(\s*(['"])(.*?)\1/.exec(define[2]!);
      if (character) {
        ctx.characters.set(define[1]!, { id: define[1]!, name: character[2]! });
        continue;
      }
      if (define[1] === 'config.name') {
        const name = /(['"])(.*?)\1/.exec(define[2]!);
        if (name) {
          ctx.title = name[2]!;
          continue;
        }
      }
      ctx.report.skipped.push({ file, line: l.num, content: l.text, reason: '仅支持 define Character(...) 与 config.name' });
      continue;
    }
    const defaultVar = /^default\s+([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(l.text);
    if (defaultVar) {
      i++;
      const value = parseLiteral(defaultVar[2]!);
      if (value === null) {
        ctx.report.skipped.push({ file, line: l.num, content: l.text, reason: 'default 初始值不是字面量' });
        continue;
      }
      const type = typeof value === 'boolean' ? 'bool' : typeof value === 'number' ? 'number' : 'string';
      ctx.vars.set(defaultVar[1]!, { name: defaultVar[1]!, type, initial: value });
      continue;
    }
    // init / python / screen / image / class / def 等块整体跳过
    i++;
    let skippedChildren = 0;
    while (i < lines.length && lines[i]!.indent > 0) {
      i++;
      skippedChildren++;
    }
    const reason = UNSUPPORTED_BLOCKS.test(l.text)
      ? `不支持的 Ren'Py 块：${l.text.split(/[\s:(]/)[0]}（连同 ${skippedChildren} 行子内容跳过）`
      : '不支持的顶层语句';
    ctx.report.skipped.push({ file, line: l.num, content: l.text, reason });
  }
  return labels;
}

/** 归一化脚本键名：剥离到 game/ 之后的相对名 */
function scriptName(path: string): string {
  const norm = path.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/game/');
  if (idx >= 0) return norm.slice(idx + '/game/'.length);
  if (norm.startsWith('game/')) return norm.slice('game/'.length);
  return norm.split('/').pop() ?? norm;
}

/**
 * 纯内存版导入：files 为 { 路径: 文本内容 }（仅 .rpy 参与解析）。
 * 供浏览器端（目录选择器读出的文件表）与 Node 端 importRenpy(dir) 共用。
 */
export function importRenpyFiles(files: Record<string, string>): ImportResult {
  const report: ImportReport = { skipped: [], warnings: [] };
  const ctx: ParseContext = { report, assets: new Set(), characters: new Map(), vars: new Map(), title: null };

  const scripts = new Map<string, string>();
  for (const [path, content] of Object.entries(files)) {
    const name = scriptName(path);
    if (name.toLowerCase().endsWith('.rpy')) scripts.set(name, content);
  }
  if (scripts.size === 0) throw new Error('renpy import: 工程内没有任何 .rpy 脚本');

  // script.rpy 优先（主剧本惯例），其余按文件名排序保证结果稳定
  const names = [...scripts.keys()].sort((a, b) => (a === 'script.rpy' ? -1 : b === 'script.rpy' ? 1 : a.localeCompare(b)));
  const perFileLabels = names.map((name) => ({
    file: name,
    labels: collectTopLevel(name, toRLines(scripts.get(name)!), ctx),
  }));

  const chains: LabelChain[] = [];
  const byLabel = new Map<string, LabelChain>();
  for (const { file, labels } of perFileLabels) {
    const fileChains: LabelChain[] = [];
    for (const { label, header, body } of labels) {
      if (byLabel.has(label)) {
        report.warnings.push(`${file}:${header.num} label「${label}」重复定义，后者已忽略`);
        continue;
      }
      if (body.length === 0) {
        report.warnings.push(`${file}:${header.num} label「${label}」为空，已忽略`);
        continue;
      }
      const chain = parseLabel(file, label, body, ctx);
      byLabel.set(label, chain);
      fileChains.push(chain);
      chains.push(chain);
    }
    // Ren'Py 语义：label 体未以 jump/return 收束时顺流进入同文件的下一个 label
    for (let k = 0; k < fileChains.length - 1; k++) {
      const cur = fileChains[k]!;
      if (cur.openTail) {
        const edgeId = `e_${cur.label.replace(/\W/g, '_')}_fall`;
        cur.edges.push({ id: edgeId, from: cur.openTail, to: '' });
        cur.refs.push({ edgeId, target: fileChains[k + 1]!.label });
      }
    }
  }
  if (chains.length === 0) throw new Error('renpy import: 没有可解析的 label（工程内容全部不受支持？）');

  // label 跳转回填；缺失 label 用占位结局节点代替
  const placeholders = new Map<string, GraphNode>();
  const placeholderFor = (label: string): string => {
    let node = placeholders.get(label);
    if (!node) {
      const base = label.replace(/\W/g, '_');
      node = { id: `n_missing_${base}`, type: 'ending', endingId: `end_missing_${base}`, title: `缺失：${label}` };
      placeholders.set(label, node);
      report.warnings.push(`jump 目标 label 不存在：${label}（已用占位结局节点代替）`);
    }
    return node.id;
  };
  for (const chain of chains) {
    for (const ref of chain.refs) {
      const targetChain = byLabel.get(ref.target);
      const to = targetChain?.nodes[0]?.id ?? placeholderFor(ref.target);
      chain.edges.find((e) => e.id === ref.edgeId)!.to = to;
    }
  }

  // 汇总：label start 优先作为入口（图约定 nodes[0] 为入口节点）
  const ordered = [...chains].sort((a, b) => (a.label === 'start' ? -1 : b.label === 'start' ? 1 : 0));
  const nodes = [...ordered.flatMap((c) => c.nodes), ...placeholders.values()];
  const edges = ordered.flatMap((c) => c.edges);
  const scenes = ordered.flatMap((c) => c.scenes);

  return {
    project: ProjectSchema.parse({
      title: ctx.title ?? "Ren'Py 导入项目",
      version: '0.1.0',
      entryChapter: 'ch01',
      aigcLabel: true,
    }),
    graphs: [{ chapterId: 'ch01', nodes, edges, variables: [...ctx.vars.values()] }],
    scenes,
    assets: [...ctx.assets],
    report,
    characters: [...ctx.characters.values()],
  };
}
