/**
 * Ren'Py 导出目标：CompiledStory → 标准 Ren'Py 工程目录（技术方案 §6.3）。
 * 产物结构：
 *   outDir/
 *   ├── game/
 *   │   ├── script.rpy         # 主剧本（所有 label + 逻辑）
 *   │   ├── characters.rpy     # define 角色（从 story.characters 生成）
 *   │   ├── gui.rpy            # 最小骨架
 *   │   └── images/            # 资产（如 includeAssets）
 *   │       └── audio/
 *
 * 映射规则（§6.3）：
 *   每个 scene 节点 → label scene_{id}:，下方逐行输出 Line 转换
 *   dialogue → {char_var} "{text}"
 *   narration → "{text}"
 *   direction → scene/show/play music/play sound 语句
 *   choice 节点 → menu: 块
 *   branch 节点 → if/elif/else 结构
 *   setVar → $ variable = value
 *   ending → return
 *   节点间连线 → 文件末尾 jump next_label
 *   characters.rpy：define char_id = Character("显示名", color="#xxx")
 */
import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { GraphIssue } from '@avn-studio/core';
import type {
  CharacterInfo,
  CompiledGraph,
  CompiledStory,
  GraphNode,
  Line,
  VariableOp,
} from '@avn-studio/player';
import type { ExportResult, ExportTarget, ExportTargetOptions } from './types.js';

// ---------- helpers ----------

/** Ren'Py 变量名不支持 "." 等符号，统一改写为下划线 */
function sanitizeVar(name: string): string {
  return name.replace(/\W/g, '_');
}

/** 节点 → label 名 */
function labelName(nodeId: string): string {
  return `scene_${nodeId}`;
}

/** 改写条件表达式中的变量名 */
function rewriteExpr(expr: string, graph: CompiledGraph): string {
  let out = expr;
  const names = graph.variables.map((v) => v.name).sort((a, b) => b.length - a.length);
  for (const name of names) out = out.split(name).join(sanitizeVar(name));
  return out;
}

/** 变量运算 → Ren'Py $ 语句 */
function renderOp(op: VariableOp): string {
  const v = sanitizeVar(op.var);
  if (op.op === 'add') return `$ ${v} += ${String(op.value)}`;
  if (op.op === 'toggle') return `$ ${v} = not ${v}`;
  // set
  if (typeof op.value === 'string') return `$ ${v} = "${op.value}"`;
  if (typeof op.value === 'boolean') return `$ ${v} = ${op.value ? 'True' : 'False'}`;
  return `$ ${v} = ${String(op.value)}`;
}

/** 角色变量名（用于对白行前缀）：直接用角色 id（sanitized） */
function charVar(characterId: string): string {
  return sanitizeVar(characterId);
}

/**
 * direction.note → Ren'Py 语句
 * 支持：bg → scene、show → show、bgm → play music、sfx → play sound
 */
function renderDirection(note: string): string {
  const [keyword, ...rest] = note.trim().split(/\s+/);
  const arg = rest.join(' ');
  switch (keyword) {
    case 'bg':
    case 'changeBg':
      return `scene ${arg}`;
    case 'bgm':
      return `play music "${arg}"`;
    case 'sfx':
      return `play sound "${arg}"`;
    case 'show':
      // "show yuki center normal" → show yuki center normal (Ren'Py 原生格式)
      return `show ${arg}`;
    default:
      // 未识别的 direction 降级为注释
      return `# ${note}`;
  }
}

/** 单条剧本行 → Ren'Py 脚本行 */
function renderLine(line: Line, indent: string): string[] {
  if (line.type === 'narration') return [`${indent}"${line.text}"`];
  if (line.type === 'direction') return [`${indent}${renderDirection(line.note)}`];
  // dialogue
  return [`${indent}${charVar(line.characterId)} "${line.text}"`];
}

/** 顺流节点的下一跳 */
function nextNodeId(graph: CompiledGraph, nodeId: string): string | undefined {
  return graph.edges.find((e) => e.from === nodeId)?.to;
}

/** 按边 id 解析目标节点 */
function edgeTarget(graph: CompiledGraph, edgeId: string): string {
  const edge = graph.edges.find((e) => e.id === edgeId);
  if (!edge) throw new Error(`renpy target: edge not found: ${edgeId}`);
  return edge.to;
}

/** 生成单个节点的 Ren'Py label 段落 */
function renderNode(node: GraphNode, graph: CompiledGraph): string[] {
  const lines: string[] = [];
  const indent = '    ';

  lines.push(`label ${labelName(node.id)}:`);

  switch (node.type) {
    case 'scene': {
      const scene = graph.scenes[node.sceneId];
      if (!scene) throw new Error(`renpy target: scene not inlined: ${node.sceneId}`);
      for (const line of scene.lines) {
        lines.push(...renderLine(line, indent));
      }
      const next = nextNodeId(graph, node.id);
      if (next) lines.push(`${indent}jump ${labelName(next)}`);
      break;
    }
    case 'choice': {
      lines.push(`${indent}menu:`);
      for (const option of node.options) {
        lines.push(`${indent}    "${option.text}":`);
        for (const effect of option.effects) {
          lines.push(`${indent}        ${renderOp(effect)}`);
        }
        const target = edgeTarget(graph, option.toEdgeId);
        lines.push(`${indent}        jump ${labelName(target)}`);
      }
      break;
    }
    case 'branch': {
      for (let i = 0; i < node.conditions.length; i++) {
        const rule = node.conditions[i]!;
        const expr = rewriteExpr(rule.expr, graph);
        const target = edgeTarget(graph, rule.toEdgeId);
        if (i === 0) {
          lines.push(`${indent}if ${expr}:`);
        } else {
          lines.push(`${indent}elif ${expr}:`);
        }
        lines.push(`${indent}    jump ${labelName(target)}`);
      }
      break;
    }
    case 'setVar': {
      for (const op of node.ops) {
        lines.push(`${indent}${renderOp(op)}`);
      }
      const next = nextNodeId(graph, node.id);
      if (next) lines.push(`${indent}jump ${labelName(next)}`);
      break;
    }
    case 'ending': {
      lines.push(`${indent}return`);
      break;
    }
  }

  return lines;
}

/** 生成 characters.rpy 内容 */
function renderCharacters(characters: Record<string, CharacterInfo>): string {
  const lines: string[] = [];
  lines.push('# Auto-generated character definitions');
  lines.push('');
  for (const char of Object.values(characters)) {
    const v = charVar(char.id);
    const color = '#ffffff'; // 默认颜色
    lines.push(`define ${v} = Character("${char.name}", color="${color}")`);
  }
  lines.push('');
  return lines.join('\n');
}

/** 生成 gui.rpy 最小骨架 */
function renderGui(title: string): string {
  return [
    '# Auto-generated GUI configuration',
    '',
    `define config.name = _("${title}")`,
    '',
    'define gui.text_font = gui.preference("font", "DejaVuSans.ttf")',
    'define gui.text_size = 33',
    '',
  ].join('\n');
}

/** 生成 script.rpy */
function renderScript(story: CompiledStory): string {
  const lines: string[] = [];
  lines.push('# Auto-generated Ren\'Py script');
  lines.push('');

  // 变量初始化（在 label start 中进行）
  const allVars: { name: string; initial: unknown }[] = [];
  for (const graph of Object.values(story.graphs)) {
    for (const v of graph.variables) {
      allVars.push({ name: v.name, initial: v.initial });
    }
  }

  // label start
  lines.push('label start:');
  for (const v of allVars) {
    const varName = sanitizeVar(v.name);
    if (typeof v.initial === 'string') {
      lines.push(`    $ ${varName} = "${v.initial}"`);
    } else if (typeof v.initial === 'boolean') {
      lines.push(`    $ ${varName} = ${v.initial ? 'True' : 'False'}`);
    } else {
      lines.push(`    $ ${varName} = ${String(v.initial)}`);
    }
  }
  // Jump to entry chapter's first node
  const entryGraph = story.graphs[story.manifest.entryChapter];
  if (entryGraph && entryGraph.nodes.length > 0) {
    lines.push(`    jump ${labelName(entryGraph.nodes[0]!.id)}`);
  }
  lines.push('');

  // All chapter nodes
  for (const graph of Object.values(story.graphs)) {
    for (const node of graph.nodes) {
      lines.push(...renderNode(node, graph));
      lines.push('');
    }
  }

  return lines.join('\n');
}

async function dirSize(path: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    const abs = join(path, entry.name);
    total += entry.isDirectory() ? await dirSize(abs) : (await stat(abs)).size;
  }
  return total;
}

export const renpyTarget: ExportTarget = {
  id: 'renpy',
  displayName: "Ren'Py 工程（可用 Ren'Py SDK 直接构建发布）",

  /**
   * Ren'Py 特有约束：
   * - scene 节点必须有内联剧本（error）
   * - 变量名含点号转下划线并 warn
   */
  validate(story: CompiledStory): GraphIssue[] {
    const issues: GraphIssue[] = [];

    // 检查入口章节是否存在
    if (!story.graphs[story.manifest.entryChapter]) {
      issues.push({ level: 'error', kind: 'dangling-edge', nodeId: story.manifest.entryChapter });
    }

    // 检查每个 scene 节点是否有内联剧本
    for (const graph of Object.values(story.graphs)) {
      for (const node of graph.nodes) {
        if (node.type === 'scene' && !graph.scenes[node.sceneId]) {
          issues.push({ level: 'error', kind: 'dangling-edge', nodeId: node.id });
        }
      }
    }

    // 变量名含点号 → warn
    for (const graph of Object.values(story.graphs)) {
      for (const v of graph.variables) {
        if (v.name.includes('.')) {
          issues.push({
            level: 'warning',
            kind: 'target-compat',
            detail: `renpy: variable "${v.name}" contains "." — will be converted to "${sanitizeVar(v.name)}"`,
          });
        }
      }
    }

    return issues;
  },

  async emit(story: CompiledStory, opts: ExportTargetOptions): Promise<ExportResult> {
    const outputDir = resolve(opts.outDir);
    await rm(outputDir, { recursive: true, force: true });
    const gameDir = join(outputDir, 'game');
    await mkdir(gameDir, { recursive: true });

    // script.rpy
    await writeFile(join(gameDir, 'script.rpy'), renderScript(story), 'utf8');

    // characters.rpy
    const characters = story.characters ?? {};
    await writeFile(join(gameDir, 'characters.rpy'), renderCharacters(characters), 'utf8');

    // gui.rpy
    await writeFile(join(gameDir, 'gui.rpy'), renderGui(story.manifest.title), 'utf8');

    // Assets
    if (opts.includeAssets) {
      const imagesDir = join(gameDir, 'images');
      const audioDir = join(imagesDir, 'audio');
      await mkdir(audioDir, { recursive: true });

      for (const [rel, src] of Object.entries(opts.assetSources ?? {})) {
        const targetPath = join(imagesDir, rel);
        await mkdir(dirname(targetPath), { recursive: true });
        await cp(src, targetPath);
      }
    }

    return { outputDir, sizeBytes: await dirSize(outputDir), issues: opts.issues ?? [] };
  },
};
