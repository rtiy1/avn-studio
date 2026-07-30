import { describe, expect, it } from 'vitest';
import { LineSchema, PerformSchema } from '@avn-studio/core';
import { parseCgDirective } from '@avn-studio/player';
import {
  buildCgPrompt,
  buildShowCgNote,
  cgAssetPath,
  CG_DIR,
  CG_SIZE,
  COMPOSITION_PRESETS,
  extOf,
  isCgAsset,
  slug,
} from '../src/features/workshop/cg';
import { patchPerform, performCount, performSummary, type DialogueLine } from '../src/features/script/perform-edit';

describe('CG 素材路径生成', () => {
  it('slug：中文/符号剔除，保留字母数字连字符', () => {
    expect(slug('Rooftop Confession!!')).toBe('rooftop-confession');
    expect(slug('scene 01')).toBe('scene-01');
  });

  it('slug：空串兜底为随机 id（非空）', () => {
    expect(slug('天台告白').length).toBeGreaterThan(0);
  });

  it('cgAssetPath：单张不带序号，多张带 _N，扩展名按 mime', () => {
    expect(cgAssetPath('rooftop kiss', 'image/svg+xml')).toBe('assets/cg/rooftop-kiss.svg');
    expect(cgAssetPath('rooftop kiss', 'image/png', 1, 3)).toBe('assets/cg/rooftop-kiss_2.png');
    expect(cgAssetPath('rooftop kiss', 'image/webp', 0, 2)).toBe('assets/cg/rooftop-kiss_1.webp');
    expect(extOf('image/jpeg')).toBe('jpg');
  });

  it('isCgAsset：按 assets/cg/ 目录约定判定', () => {
    expect(isCgAsset(`${CG_DIR}/a.svg`)).toBe(true);
    expect(isCgAsset('assets/backgrounds/a.svg')).toBe(false);
    expect(isCgAsset('assets/cgx/a.svg')).toBe(false);
  });

  it('CG 尺寸预设为 16:9 横图', () => {
    expect(CG_SIZE.w / CG_SIZE.h).toBeCloseTo(16 / 9);
  });
});

describe('CG 提示词拼装', () => {
  it('角色（含外貌）＋场景描述＋构图预设＋画幅约定', () => {
    const prompt = buildCgPrompt({
      sceneDesc: '夕阳下的天台告白',
      characters: [{ name: '由纪', appearance: '银发少女' }, { name: '健太' }],
      compositionId: 'duo',
    });
    expect(prompt).toContain('由纪（银发少女）、健太');
    expect(prompt).toContain('夕阳下的天台告白');
    expect(prompt).toContain('双人同框构图');
    expect(prompt).toContain('16:9 横版全屏画面');
  });

  it('无角色/空描述时省略对应片段，构图预设枚举完整', () => {
    const prompt = buildCgPrompt({ sceneDesc: '', characters: [], compositionId: 'wide' });
    expect(prompt).toBe('全景广角构图，环境细节丰富，事件 CG，16:9 横版全屏画面');
    expect(COMPOSITION_PRESETS.map((p) => p.id)).toEqual(['closeup', 'medium', 'wide', 'duo', 'group']);
  });
});

describe('showCG 指令：构造与解析互逆', () => {
  it('buildShowCgNote 产物可被 player parseCgDirective 解析回原路径', () => {
    const note = buildShowCgNote('assets/cg/rooftop-kiss.svg');
    expect(note).toBe('showCG assets/cg/rooftop-kiss.svg');
    expect(parseCgDirective(note)).toEqual({ action: 'show', path: 'assets/cg/rooftop-kiss.svg' });
  });

  it('showCG 指令作为 direction 行通过 core LineSchema 校验', () => {
    const line = { type: 'direction', note: buildShowCgNote('assets/cg/a.svg') };
    expect(() => LineSchema.parse(line)).not.toThrow();
  });
});

describe('Perform.cg 字段（core 扩展，向后兼容）', () => {
  it('PerformSchema 接受可选 cg 字段；旧数据（无 cg）不受影响', () => {
    expect(PerformSchema.parse({ cg: 'assets/cg/a.svg' })).toEqual({ cg: 'assets/cg/a.svg' });
    expect(PerformSchema.parse({ position: 'left' })).toEqual({ position: 'left' });
  });

  it('patchPerform 读写 cg，计数与摘要包含 CG', () => {
    const base: DialogueLine = { type: 'dialogue', characterId: 'yuki', text: 'hi' };
    const next = patchPerform(base, { cg: 'assets/cg/rooftop-kiss.svg' });
    expect(next.perform).toEqual({ cg: 'assets/cg/rooftop-kiss.svg' });
    expect(performCount(next.perform)).toBe(1);
    expect(performSummary(next.perform)).toEqual(['CG rooftop-kiss.svg']);
    // 清除后回到无 perform
    expect('perform' in patchPerform(next, { cg: '' })).toBe(false);
  });
});
