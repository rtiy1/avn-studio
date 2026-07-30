import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ChatResult, LLMAdapter } from '@avn-studio/adapters';
import { continueScene, parseScriptText, suggestBranches } from '../src/services/script-ai';
import type { PromptContext } from '../src/services/context-assembler';
import type { CharacterEx } from '../src/storage/types';

const characters: CharacterEx[] = [
  { id: 'yuki', name: '雪', emotionTags: ['normal', 'smile'] },
  { id: 'taro', name: '太郎' },
];

const ctx: PromptContext = { system: 'system prompt', recap: '旁白：放学后。', tokens: 10 };

/** 固定回复的 LLM 替身：按 4 字符分块流式回调 */
function stubLLM(text: string): LLMAdapter {
  return {
    meta: { id: 'stub', kind: 'llm', displayName: 'Stub', configSchema: z.object({}) },
    async chat(_req, onDelta): Promise<ChatResult> {
      if (onDelta) for (let i = 0; i < text.length; i += 4) onDelta(text.slice(i, i + 4));
      return { text, finishReason: 'stop' };
    },
    estimate: () => ({ unit: 'token', amount: 0 }),
  };
}

describe('parseScriptText', () => {
  it('解析对白（含情绪）/ 旁白 / 指示', () => {
    const lines = parseScriptText(
      ['雪(smile)：今天的夕阳很好看呢。', '旁白：晚风拂过天台。', '指示：bg assets/backgrounds/rooftop.svg'].join('\n'),
      characters,
    );
    expect(lines).toEqual([
      { type: 'dialogue', characterId: 'yuki', text: '今天的夕阳很好看呢。', emotion: 'smile' },
      { type: 'narration', text: '晚风拂过天台。' },
      { type: 'direction', note: 'bg assets/backgrounds/rooftop.svg' },
    ]);
  });

  it('按角色名或 id 匹配说话人；未知说话人整行按旁白兜底', () => {
    const lines = parseScriptText('taro：好耶！\n路人甲：谁？', characters);
    expect(lines[0]).toEqual({ type: 'dialogue', characterId: 'taro', text: '好耶！' });
    expect(lines[1]).toEqual({ type: 'narration', text: '路人甲：谁？' });
  });

  it('剥离列表前缀，跳过空行，无冒号文本按旁白兜底', () => {
    const lines = parseScriptText('1. 雪：嗯。\n\n- 就这样结束了。', characters);
    expect(lines).toEqual([
      { type: 'dialogue', characterId: 'yuki', text: '嗯。' },
      { type: 'narration', text: '就这样结束了。' },
    ]);
  });
});

describe('continueScene', () => {
  it('流式增量回调 + 完整结果解析为 Line[]', async () => {
    const chunks: string[] = [];
    const lines = await continueScene(
      stubLLM('雪：接下来去哪？\n旁白：太郎沉默了。'),
      ctx,
      characters,
      '气氛轻松些',
      (c) => chunks.push(c),
    );
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('')).toBe('雪：接下来去哪？\n旁白：太郎沉默了。');
    expect(lines).toEqual([
      { type: 'dialogue', characterId: 'yuki', text: '接下来去哪？' },
      { type: 'narration', text: '太郎沉默了。' },
    ]);
  });
});

describe('suggestBranches', () => {
  it('解析 JSON 数组输出', async () => {
    const json = JSON.stringify([
      { choiceText: '一起回家', synopsis: '好感提升', variableEffects: [{ var: 'affection.yuki', op: 'add', value: 1 }] },
      { choiceText: '留在天台', synopsis: '触发独处剧情' },
    ]);
    const suggestions = await suggestBranches(stubLLM(`以下是建议：${json}`), ctx, 2);
    expect(suggestions).toHaveLength(2);
    expect(suggestions[0]!.choiceText).toBe('一起回家');
    expect(suggestions[0]!.variableEffects).toEqual([{ var: 'affection.yuki', op: 'add', value: 1 }]);
    // variableEffects 缺省补空数组
    expect(suggestions[1]!.variableEffects).toEqual([]);
  });

  it('非 JSON 输出（如 mock 适配器）包装成单条建议兜底', async () => {
    const suggestions = await suggestBranches(stubLLM('（mock）今天的夕阳很好看呢。'), ctx, 3);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]!.synopsis).toContain('夕阳');
  });
});
