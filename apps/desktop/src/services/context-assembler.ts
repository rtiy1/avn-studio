import type { Line, Scene, StoryBible } from '@avn-studio/core';
import { roughTokenCount } from '@avn-studio/adapters';
import type { CharacterEx } from '../storage/types';

/**
 * 上下文组装器（简版，技术方案 §3.2 ContextAssembler）。
 * 组装优先级：角色卡(出场角色) > 本场景前文 > 设定集相关条目。
 * TODO：前序章节滚动摘要（需要 LLM 摘要缓存，P1）。
 */

export interface AssembleInput {
  bible?: StoryBible | undefined;
  characters: CharacterEx[];
  scene: Scene;
  /** 只取该行（不含）之前的前文；缺省取整场 */
  uptoLineIndex?: number;
  /** token 预算（粗估，roughTokenCount） */
  budgetTokens?: number;
}

export interface PromptContext {
  /** system 提示词：世界观 + 出场角色卡 */
  system: string;
  /** 场景前文（剧本格式文本） */
  recap: string;
  /** 粗估 token 总量 */
  tokens: number;
}

/** 单行 → 剧本文本（与 parseScriptText 互逆的简单格式） */
export function lineToText(line: Line, characters: CharacterEx[]): string {
  if (line.type === 'narration') return `旁白：${line.text}`;
  if (line.type === 'direction') return `指示：${line.note}`;
  const name = characters.find((c) => c.id === line.characterId)?.name ?? line.characterId;
  const emotion = line.emotion ? `(${line.emotion})` : '';
  return `${name}${emotion}：${line.text}`;
}

function characterCard(c: CharacterEx): string {
  const parts = [`- ${c.name}（id: ${c.id}）`];
  if (c.personality) parts.push(`  性格：${c.personality}`);
  if (c.catchphrase) parts.push(`  口癖：${c.catchphrase}`);
  if (c.appearance) parts.push(`  外貌：${c.appearance}`);
  if (c.emotionTags?.length) parts.push(`  情绪标签：${c.emotionTags.join('、')}`);
  return parts.join('\n');
}

/**
 * 组装 AI 剧本调用上下文。预算不足时按低优先级先裁：
 * 设定集条目 → 场景前文（从最早行截断）→ 角色卡永远保留。
 */
export function buildContext(input: AssembleInput): PromptContext {
  const budget = input.budgetTokens ?? 3000;
  const upto = input.uptoLineIndex ?? input.scene.lines.length;
  const prevLines = input.scene.lines.slice(0, upto);

  // ---- 优先级 1：出场角色卡（前文出现过的 + 全部主角色兜底取前 6 个） ----
  const appearing = new Set(prevLines.filter((l) => l.type === 'dialogue').map((l) => l.characterId));
  const cast = input.characters.filter((c) => appearing.size === 0 || appearing.has(c.id)).slice(0, 6);
  const castBlock = cast.length > 0 ? `【出场角色】\n${cast.map(characterCard).join('\n')}` : '';

  // ---- 优先级 3：设定集（预算内尽量带上） ----
  const bibleParts: string[] = [];
  if (input.bible?.world) bibleParts.push(`【世界观】\n${input.bible.world}`);
  if (input.bible?.timeline) bibleParts.push(`【时间线】\n${input.bible.timeline}`);
  for (const entry of input.bible?.entries ?? []) {
    bibleParts.push(`【${entry.title}】\n${entry.content}`);
  }

  // ---- 优先级 2：场景前文 ----
  const recapLines = prevLines.map((l) => lineToText(l, input.characters));

  const base = `你是视觉小说剧本写作助手。当前场景：《${input.scene.title}》。`;
  let system = [base, castBlock].filter(Boolean).join('\n\n');
  let used = roughTokenCount(system);

  // 场景前文优先于设定集：先给前文分配预算（从最早行开始丢弃）
  let recap = recapLines.join('\n');
  let recapTokens = roughTokenCount(recap);
  while (recapLines.length > 1 && used + recapTokens > budget) {
    recapLines.shift();
    recap = recapLines.join('\n');
    recapTokens = roughTokenCount(recap);
  }
  used += recapTokens;

  // 剩余预算装设定集条目（按声明顺序）
  for (const part of bibleParts) {
    const t = roughTokenCount(part);
    if (used + t > budget) break;
    system += `\n\n${part}`;
    used += t;
  }

  return { system, recap, tokens: used };
}
