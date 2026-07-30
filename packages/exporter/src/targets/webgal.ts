/**
 * WebGAL 导出目标：CompiledStory → 标准 WebGAL 工程目录（技术方案 §6.2）。
 * 产物结构：
 *   outDir/
 *   ├── game/
 *   │   ├── config.json       （{ name, description }）
 *   │   ├── start.txt         （入口：changeScene 跳到第一个节点）
 *   │   └── scene_<nodeId>.txt（每个图节点一个场景脚本）
 *   └── assets/...            （includeAssets 时复制）
 *
 * 映射规则（§6.2）：
 *   dialogue  → "角色名:对白;"（perform.bgm/sfx 在对白前插入）
 *   narration → "旁白;"
 *   direction → note 关键词（bg/show/bgm/sfx）→ changeBg/changeFigure/bgm/playEffect
 *   choice    → "choose:文本:目标文件|...;"（带 effects 的选项经中转文件先 setVar）
 *   branch    → "jumpLabel:目标文件 -when=表达式;"
 *   setVar    → "setVar:变量=值;"（多个 op 多行）
 *   ending    → "end;"
 *   节点间跳转 → 文件末尾 "changeScene:目标文件;"
 */
import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { GraphIssue } from '@avn-studio/core';
import type {
  CompiledGraph,
  CompiledStory,
  GraphNode,
  Line,
  VariableOp,
} from '@avn-studio/player';
import type { ExportResult, ExportTarget, ExportTargetOptions } from './types.js';

/** WebGAL 脚本以 ":" 分隔命令、";" 结束语句、"|" 分隔选项，角色名含这些字符会破坏解析 */
const UNSUPPORTED_NAME_CHARS = /[:;|]/;

/** 节点 → 场景脚本文件名（§6.2：scene 节点一个 .txt；其余节点同样落文件以便被跳转指向） */
function sceneFile(nodeId: string): string {
  return `scene_${nodeId}.txt`;
}

/** WebGAL 变量名不支持 "." 等符号，统一改写为下划线（如 affection.yuki → affection_yuki） */
function sanitizeVar(name: string): string {
  return name.replace(/\W/g, '_');
}

/** 改写条件表达式：已声明变量名替换为 sanitize 版本，并去掉空白（-when 选项值不能含空格） */
function rewriteExpr(expr: string, graph: CompiledGraph): string {
  let out = expr;
  const names = graph.variables.map((v) => v.name).sort((a, b) => b.length - a.length);
  for (const name of names) out = out.split(name).join(sanitizeVar(name));
  return out.replace(/\s+/g, '');
}

/** 变量运算 → setVar 语句（add/toggle 借助 WebGAL 的 setVar 表达式能力） */
function renderOp(op: VariableOp): string {
  const v = sanitizeVar(op.var);
  if (op.op === 'add') return `setVar:${v}=${v}+${String(op.value)};`;
  if (op.op === 'toggle') return `setVar:${v}=!${v};`;
  return `setVar:${v}=${String(op.value)};`;
}

/** 角色显示名（缺登记时回退到 id） */
function characterName(story: CompiledStory, characterId: string): string {
  return story.characters?.[characterId]?.name ?? characterId;
}

/**
 * direction.note 关键词 → WebGAL 指令。
 * 支持："bg <资源>" / "changeBg <资源>"、"show <角色> <位置> <表情>" / "changeFigure <资源>"、
 * "bgm <资源>"、"sfx <资源>"；无法识别的 note 降级为 WebGAL 注释行（";" 前缀）。
 */
function renderDirection(note: string, story: CompiledStory): string {
  const [keyword, ...rest] = note.trim().split(/\s+/);
  const arg = rest.join(' ');
  switch (keyword) {
    case 'bg':
    case 'changeBg':
      return `changeBg:${arg};`;
    case 'bgm':
      return `bgm:${arg};`;
    case 'sfx':
      return `playEffect:${arg};`;
    case 'changeFigure':
      return `changeFigure:${arg};`;
    case 'show': {
      // "show yuki center normal" → 立绘资源查角色登记表，位置转 -left/-center/-right
      const [charId = '', position, expression = ''] = rest;
      const figure =
        story.characters?.[charId]?.portraits?.[expression] ?? `${charId}_${expression}.png`;
      const pos = position === 'left' || position === 'center' || position === 'right' ? ` -${position}` : '';
      return `changeFigure:${figure}${pos};`;
    }
    default:
      return `;${note}`;
  }
}

/** 单条剧本行 → WebGAL 脚本行（dialogue 可能因 perform 展开为多行） */
function renderLine(line: Line, story: CompiledStory): string[] {
  if (line.type === 'narration') return [`${line.text};`];
  if (line.type === 'direction') return [renderDirection(line.note, story)];
  const out: string[] = [];
  if (line.perform?.bgm) out.push(`bgm:${line.perform.bgm};`);
  if (line.perform?.sfx) out.push(`playEffect:${line.perform.sfx};`);
  out.push(`${characterName(story, line.characterId)}:${line.text};`);
  return out;
}

/** 顺流节点（scene/setVar）的下一跳：取第一条出边 */
function nextNodeId(graph: CompiledGraph, nodeId: string): string | undefined {
  return graph.edges.find((e) => e.from === nodeId)?.to;
}

/** 按边 id 解析目标节点（choice 选项 / branch 条件通过 toEdgeId 引用边） */
function edgeTarget(graph: CompiledGraph, edgeId: string): string {
  const edge = graph.edges.find((e) => e.id === edgeId);
  if (!edge) throw new Error(`webgal target: edge not found: ${edgeId}`);
  return edge.to;
}

/** 单个图节点 → 若干场景脚本文件（choice 的带 effects 选项需要中转文件先执行 setVar） */
function renderNode(
  node: GraphNode,
  graph: CompiledGraph,
  story: CompiledStory,
): Record<string, string> {
  const files: Record<string, string> = {};
  const lines: string[] = [];

  switch (node.type) {
    case 'scene': {
      const scene = graph.scenes[node.sceneId];
      if (!scene) throw new Error(`webgal target: scene not inlined: ${node.sceneId}`);
      for (const line of scene.lines) lines.push(...renderLine(line, story));
      const next = nextNodeId(graph, node.id);
      if (next) lines.push(`changeScene:${sceneFile(next)};`);
      break;
    }
    case 'choice': {
      const parts = node.options.map((option, index) => {
        const target = sceneFile(edgeTarget(graph, option.toEdgeId));
        if (option.effects.length === 0) return `${option.text}:${target}`;
        // WebGAL 的 choose 无法内联变量运算：经中转文件先 setVar 再 changeScene
        const optFile = `scene_${node.id}_opt${index}.txt`;
        files[optFile] = [...option.effects.map(renderOp), `changeScene:${target};`].join('\n');
        return `${option.text}:${optFile}`;
      });
      lines.push(`choose:${parts.join('|')};`);
      break;
    }
    case 'branch':
      for (const rule of node.conditions) {
        const target = sceneFile(edgeTarget(graph, rule.toEdgeId));
        lines.push(`jumpLabel:${target} -when=${rewriteExpr(rule.expr, graph)};`);
      }
      break;
    case 'setVar': {
      for (const op of node.ops) lines.push(renderOp(op));
      const next = nextNodeId(graph, node.id);
      if (next) lines.push(`changeScene:${sceneFile(next)};`);
      break;
    }
    case 'ending':
      lines.push('end;');
      break;
  }

  files[sceneFile(node.id)] = lines.join('\n');
  return files;
}

async function dirSize(path: string): Promise<number> {
  const entries = await readdir(path, { withFileTypes: true });
  let total = 0;
  for (const entry of entries) {
    const abs = join(path, entry.name);
    total += entry.isDirectory() ? await dirSize(abs) : (await stat(abs)).size;
  }
  return total;
}

export const webgalTarget: ExportTarget = {
  id: 'webgal',
  displayName: 'WebGAL 工程（可用 WebGAL Editor 二次编辑）',

  /** WebGAL 特有约束：scene 节点必须有内联剧本（error）；角色名含 : ; | 会破坏脚本解析（warn） */
  validate(story: CompiledStory): GraphIssue[] {
    const issues: GraphIssue[] = [];
    if (!story.graphs[story.manifest.entryChapter]) {
      issues.push({ level: 'error', kind: 'dangling-edge', nodeId: story.manifest.entryChapter });
    }
    for (const graph of Object.values(story.graphs)) {
      for (const node of graph.nodes) {
        if (node.type === 'scene' && !graph.scenes[node.sceneId]) {
          issues.push({ level: 'error', kind: 'dangling-edge', nodeId: node.id });
        }
      }
    }
    for (const character of Object.values(story.characters ?? {})) {
      if (UNSUPPORTED_NAME_CHARS.test(character.name)) {
        issues.push({
          level: 'warning',
          kind: 'target-compat',
          detail: `webgal: character "${character.id}" name "${character.name}" contains unsupported characters (: ; |)`,
        });
      }
    }
    return issues;
  },

  async emit(story: CompiledStory, opts: ExportTargetOptions): Promise<ExportResult> {
    const outputDir = resolve(opts.outDir);
    await rm(outputDir, { recursive: true, force: true });
    const gameDir = join(outputDir, 'game');
    await mkdir(gameDir, { recursive: true });

    await writeFile(
      join(gameDir, 'config.json'),
      JSON.stringify({ name: story.manifest.title, description: '' }, null, 2),
      'utf8',
    );

    // 每个图节点一个场景脚本；入口 start.txt 直接 changeScene 到入口章节的第一个节点
    for (const graph of Object.values(story.graphs)) {
      for (const node of graph.nodes) {
        for (const [file, content] of Object.entries(renderNode(node, graph, story))) {
          await writeFile(join(gameDir, file), `${content}\n`, 'utf8');
        }
      }
    }
    const entryGraph = story.graphs[story.manifest.entryChapter];
    const entryNode = entryGraph?.nodes[0];
    if (!entryNode) throw new Error(`webgal target: entry chapter has no nodes: ${story.manifest.entryChapter}`);
    await writeFile(join(gameDir, 'start.txt'), `changeScene:${sceneFile(entryNode.id)};\n`, 'utf8');

    if (opts.includeAssets) {
      for (const [rel, src] of Object.entries(opts.assetSources ?? {})) {
        const target = join(outputDir, story.assets[rel] ?? rel);
        await mkdir(dirname(target), { recursive: true });
        await cp(src, target);
      }
    }

    return { outputDir, sizeBytes: await dirSize(outputDir), issues: opts.issues ?? [] };
  },
};
