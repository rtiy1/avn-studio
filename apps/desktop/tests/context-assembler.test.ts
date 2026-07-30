import { describe, expect, it } from 'vitest';
import type { Scene } from '@avn-studio/core';
import { buildContext, lineToText } from '../src/services/context-assembler';
import type { CharacterEx } from '../src/storage/types';

const yuki: CharacterEx = {
  id: 'yuki',
  name: '雪',
  personality: '傲娇',
  catchphrase: '哼、才不是呢',
  emotionTags: ['normal', 'smile'],
};
const taro: CharacterEx = { id: 'taro', name: '太郎' };

function makeScene(lineCount: number): Scene {
  return {
    id: 's1',
    title: '天台',
    lines: Array.from({ length: lineCount }, (_, i) =>
      i % 2 === 0
        ? { type: 'dialogue' as const, characterId: 'yuki', text: `第 ${i} 句台词，重复凑长度凑长度凑长度` }
        : { type: 'narration' as const, text: `第 ${i} 段旁白，重复凑长度凑长度凑长度` },
    ),
  };
}

describe('lineToText', () => {
  it('三类剧本行的文本格式（与 parseScriptText 互逆）', () => {
    expect(lineToText({ type: 'narration', text: '夜幕降临。' }, [yuki])).toBe('旁白：夜幕降临。');
    expect(lineToText({ type: 'direction', note: 'bg assets/backgrounds/rooftop.svg' }, [yuki])).toBe(
      '指示：bg assets/backgrounds/rooftop.svg',
    );
    expect(lineToText({ type: 'dialogue', characterId: 'yuki', text: '晚霞真好看。', emotion: 'smile' }, [yuki])).toBe(
      '雪(smile)：晚霞真好看。',
    );
  });

  it('未知角色 id 兜底显示原 id', () => {
    expect(lineToText({ type: 'dialogue', characterId: 'ghost', text: '……' }, [yuki])).toBe('ghost：……');
  });
});

describe('buildContext', () => {
  it('system 含出场角色卡（仅前文出现过的角色）', () => {
    const ctx = buildContext({ characters: [yuki, taro], scene: makeScene(4) });
    expect(ctx.system).toContain('雪');
    expect(ctx.system).toContain('傲娇');
    // taro 未在前文出场，不进角色卡
    expect(ctx.system).not.toContain('太郎');
  });

  it('无前文对白时全部角色兜底入卡', () => {
    const scene: Scene = { id: 's1', title: '空场景', lines: [] };
    const ctx = buildContext({ characters: [yuki, taro], scene });
    expect(ctx.system).toContain('雪');
    expect(ctx.system).toContain('太郎');
  });

  it('uptoLineIndex 只取该行之前的前文', () => {
    const ctx = buildContext({ characters: [yuki], scene: makeScene(6), uptoLineIndex: 2 });
    expect(ctx.recap).toContain('第 0 句');
    expect(ctx.recap).toContain('第 1 段');
    expect(ctx.recap).not.toContain('第 2 句');
  });

  it('预算不足时从最早行开始裁剪前文', () => {
    const scene = makeScene(40);
    const full = buildContext({ characters: [yuki], scene, budgetTokens: 100_000 });
    const tight = buildContext({ characters: [yuki], scene, budgetTokens: 300 });
    expect(full.recap).toContain('第 0 句');
    expect(tight.recap).not.toContain('第 0 句');
    // 最近的前文永远保留
    expect(tight.recap).toContain('第 39 段');
    expect(tight.tokens).toBeLessThan(full.tokens);
  });

  it('设定集条目在预算内附加到 system，预算耗尽时被裁掉', () => {
    const bible = { world: '近未来的海滨小城。', entries: [{ title: '天台', content: '放学后的聚集地。' }] };
    const rich = buildContext({ bible, characters: [yuki], scene: makeScene(2), budgetTokens: 100_000 });
    expect(rich.system).toContain('近未来的海滨小城');
    expect(rich.system).toContain('放学后的聚集地');

    const poor = buildContext({ bible, characters: [yuki], scene: makeScene(2), budgetTokens: 1 });
    expect(poor.system).not.toContain('近未来的海滨小城');
  });
});
