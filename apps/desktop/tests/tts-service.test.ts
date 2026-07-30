import { describe, it, expect, vi } from 'vitest';
import type { Scene } from '@avn-studio/core';
import { createMockTTSAdapter, type TTSAdapter } from '@avn-studio/adapters';
import { collectDubTasks, dubScene, voiceAssetPath, type DubProgress } from '../src/services/tts-service';
import type { AssetRecord, CharacterEx } from '../src/storage/types';

const characters: CharacterEx[] = [
  { id: 'yuki', name: '小雪', voiceId: 'mock-female-1' },
  { id: 'kenta', name: '健太' }, // 未绑定声线
];

const scene: Scene = {
  id: 's1',
  title: '天台',
  lines: [
    { type: 'direction', note: 'bg assets/backgrounds/rooftop.svg' },
    { type: 'dialogue', characterId: 'yuki', text: '今天的夕阳很好看呢。', emotion: 'smile' },
    { type: 'narration', text: '风吹过天台。' },
    { type: 'dialogue', characterId: 'kenta', text: '嗯……是啊。' },
    { type: 'dialogue', characterId: 'yuki', text: '' }, // 空文本跳过
  ],
};

describe('collectDubTasks', () => {
  it('仅收集非空 dialogue 行，声线取角色卡 voiceId，未绑定且无兜底则跳过', () => {
    const tasks = collectDubTasks(scene, characters);
    expect(tasks).toEqual([
      { lineIndex: 1, characterId: 'yuki', text: '今天的夕阳很好看呢。', voiceId: 'mock-female-1', emotion: 'smile' },
    ]);
  });

  it('fallbackVoiceId 兜底未绑定角色；only 过滤行号（单句配音）', () => {
    const all = collectDubTasks(scene, characters, { fallbackVoiceId: 'mock-neutral-1' });
    expect(all.map((t) => [t.lineIndex, t.voiceId])).toEqual([
      [1, 'mock-female-1'],
      [3, 'mock-neutral-1'],
    ]);
    const single = collectDubTasks(scene, characters, { only: [3], fallbackVoiceId: 'mock-neutral-1' });
    expect(single).toHaveLength(1);
    expect(single[0]!.lineIndex).toBe(3);
  });
});

describe('dubScene', () => {
  it('调用 TTS 合成、WAV 以 data-url 入素材库、返回行号→路径映射、进度回调完整', async () => {
    const saved: AssetRecord[] = [];
    const progress: DubProgress[] = [];
    const outcomes = await dubScene(createMockTTSAdapter(), scene, characters, async (a) => {
      saved.push(a);
    }, {
      fallbackVoiceId: 'mock-neutral-1',
      onProgress: (p) => progress.push({ ...p }),
    });

    expect(outcomes).toEqual([
      { lineIndex: 1, path: 'assets/voice/s1_1.wav' },
      { lineIndex: 3, path: 'assets/voice/s1_3.wav' },
    ]);
    expect(saved).toHaveLength(2);
    expect(saved[0]!.mime).toBe('audio/wav');
    expect(saved[0]!.dataUrl.startsWith('data:audio/wav;base64,')).toBe(true);
    // data-url 解码回字节应是合法 WAV
    expect(atob(saved[0]!.dataUrl.split(',')[1]!).slice(0, 4)).toBe('RIFF');

    // 进度：0/2 → current s1_1 → 1/2 → current s1_3 → 2/2
    expect(progress[0]).toEqual({ done: 0, total: 2 });
    expect(progress.at(-1)).toEqual({ done: 2, total: 2 });
    expect(progress.filter((p) => p.current).map((p) => p.current!.lineIndex)).toEqual([1, 3]);
  });

  it('按角色声线调用 synthesize（voiceId/emotion 透传）；单行失败中断抛错', async () => {
    const synthesize = vi.fn(async () => ({ audio: new ArrayBuffer(4), mime: 'audio/mpeg' }));
    const tts = { ...createMockTTSAdapter(), synthesize } as TTSAdapter;
    const outcomes = await dubScene(tts, scene, characters, async () => {});
    expect(synthesize).toHaveBeenCalledWith({ text: '今天的夕阳很好看呢。', voiceId: 'mock-female-1', emotion: 'smile' });
    expect(outcomes[0]!.path).toBe('assets/voice/s1_1.mp3'); // 扩展名跟随 mime

    const failing = {
      ...createMockTTSAdapter(),
      synthesize: async () => {
        throw new Error('service down');
      },
    } as TTSAdapter;
    await expect(dubScene(failing, scene, characters, async () => {})).rejects.toThrow('service down');
  });

  it('没有可配音行时返回空结果且不调用 saveAsset', async () => {
    const saveAsset = vi.fn(async () => {});
    const empty: Scene = { id: 's2', title: '空', lines: [{ type: 'narration', text: '仅旁白。' }] };
    const outcomes = await dubScene(createMockTTSAdapter(), empty, characters, saveAsset);
    expect(outcomes).toEqual([]);
    expect(saveAsset).not.toHaveBeenCalled();
  });
});

describe('voiceAssetPath', () => {
  it('按场景 id + 行号命名，扩展名由 mime 决定', () => {
    expect(voiceAssetPath('s1', 4, 'audio/wav')).toBe('assets/voice/s1_4.wav');
    expect(voiceAssetPath('s1', 4, 'audio/mpeg')).toBe('assets/voice/s1_4.mp3');
    expect(voiceAssetPath('s1', 4, 'audio/ogg')).toBe('assets/voice/s1_4.ogg');
  });
});
