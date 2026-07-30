import { z } from 'zod';
import type { Line, VariableOp } from '@avn-studio/core';
import type { ChatRequest, LLMAdapter } from '@avn-studio/adapters';
import type { CharacterEx } from '../storage/types';
import type { PromptContext } from './context-assembler';

/**
 * AI 剧本服务（技术方案 §3.2 ScriptAIService 的简版实现）：
 * 续写 / 改写 / 分支建议。所有调用都吃 ContextAssembler 组装好的上下文。
 */

export type RewriteInstruction =
  | { kind: 'tone'; value: 'casual' | 'dramatic' | 'comedic' }
  | { kind: 'length'; value: 'expand' | 'condense' };

export interface BranchSuggestion {
  choiceText: string;
  synopsis: string;
  variableEffects: VariableOp[];
}

const FORMAT_RULES = `输出格式（每行一条，禁止其它说明文字）：
旁白：<文本>
<角色名>(<情绪>)：<对白>       —— 情绪可省略
指示：<舞台指示，如 bg assets/backgrounds/xx.svg / show yuki center smile>`;

/**
 * 解析模型输出的剧本格式文本 → Line[]。
 * 无法识别的行按旁白兜底（保证 mock 适配器的任意文本也可插入）。
 */
export function parseScriptText(text: string, characters: CharacterEx[]): Line[] {
  const lines: Line[] = [];
  for (const raw of text.split('\n')) {
    const s = raw.trim().replace(/^[-*\d.\s]+(?=[^\d])/, '');
    if (!s) continue;
    const m = /^(.+?)(?:[(（]([^)）]*)[)）])?\s*[:：]\s*(.*)$/.exec(s);
    if (!m || !m[3]) {
      lines.push({ type: 'narration', text: s });
      continue;
    }
    const [, speaker = '', emotion, content = ''] = m;
    const name = speaker.trim();
    if (name === '旁白' || name === '叙述') {
      lines.push({ type: 'narration', text: content });
    } else if (name === '指示' || name === '舞台指示') {
      lines.push({ type: 'direction', note: content });
    } else {
      const character = characters.find((c) => c.name === name || c.id === name);
      if (character) {
        lines.push({
          type: 'dialogue',
          characterId: character.id,
          text: content,
          ...(emotion ? { emotion: emotion.trim() } : {}),
        });
      } else {
        // 未知说话人：整行按旁白兜底
        lines.push({ type: 'narration', text: s });
      }
    }
  }
  return lines;
}

function buildMessages(ctx: PromptContext, instruction: string): ChatRequest['messages'] {
  const messages: ChatRequest['messages'] = [{ role: 'system', content: ctx.system }];
  const user = ctx.recap ? `【场景前文】\n${ctx.recap}\n\n${instruction}` : instruction;
  messages.push({ role: 'user', content: user });
  return messages;
}

/** 续写：接着前文写 3~6 行 */
export async function continueScene(
  llm: LLMAdapter,
  ctx: PromptContext,
  characters: CharacterEx[],
  hint: string | undefined,
  onDelta?: (chunk: string) => void,
): Promise<Line[]> {
  const instruction = [
    '请接着场景前文续写 3~6 行剧本，保持角色口癖与设定一致。',
    hint ? `写作提示：${hint}` : '',
    FORMAT_RULES,
  ]
    .filter(Boolean)
    .join('\n');
  const result = await llm.chat({ messages: buildMessages(ctx, instruction), temperature: 0.9 }, onDelta);
  return parseScriptText(result.text, characters);
}

const TONE_LABEL: Record<string, string> = {
  casual: '轻松日常',
  dramatic: '强戏剧张力',
  comedic: '喜剧化',
  expand: '扩写（补充细节与心理描写，行数可增加）',
  condense: '缩写（合并冗余，行数减少）',
};

/** 改写：对给定行按语气/长度指令重写 */
export async function rewriteLines(
  llm: LLMAdapter,
  ctx: PromptContext,
  characters: CharacterEx[],
  targets: Line[],
  instruction: RewriteInstruction,
  onDelta?: (chunk: string) => void,
): Promise<Line[]> {
  const label = TONE_LABEL[instruction.value] ?? instruction.value;
  const targetText = targets
    .map((l) =>
      l.type === 'dialogue'
        ? `${characters.find((c) => c.id === l.characterId)?.name ?? l.characterId}${l.emotion ? `(${l.emotion})` : ''}：${l.text}`
        : l.type === 'narration'
          ? `旁白：${l.text}`
          : `指示：${l.note}`,
    )
    .join('\n');
  const prompt = `请将下列剧本行按「${label}」改写，保持人物与剧情事实不变：\n${targetText}\n\n${FORMAT_RULES}`;
  const result = await llm.chat({ messages: buildMessages(ctx, prompt), temperature: 0.8 }, onDelta);
  return parseScriptText(result.text, characters);
}

const BranchSuggestionSchema = z.array(
  z.object({
    choiceText: z.string(),
    synopsis: z.string(),
    variableEffects: z
      .array(z.object({ var: z.string(), op: z.enum(['set', 'add', 'toggle']), value: z.union([z.number(), z.boolean(), z.string()]) }))
      .default([]),
  }),
);

/** 分支建议：强制 JSON 输出；解析失败时把原文包装成单条建议兜底（mock 可用） */
export async function suggestBranches(
  llm: LLMAdapter,
  ctx: PromptContext,
  count: 2 | 3 | 4,
  onDelta?: (chunk: string) => void,
): Promise<BranchSuggestion[]> {
  const prompt = `基于场景前文，为玩家设计 ${count} 个选项分支。只输出 JSON 数组，元素结构：
{"choiceText":"选项文本","synopsis":"后续走向概要","variableEffects":[{"var":"affection.xxx","op":"add","value":1}]}`;
  const result = await llm.chat(
    { messages: buildMessages(ctx, prompt), temperature: 0.9, jsonSchema: { type: 'array' } },
    onDelta,
  );
  const jsonText = result.text.replace(/^[^[]*/, '').replace(/[^\]]*$/, '');
  try {
    return BranchSuggestionSchema.parse(JSON.parse(jsonText));
  } catch {
    return [{ choiceText: result.text.slice(0, 30), synopsis: result.text, variableEffects: [] }];
  }
}
