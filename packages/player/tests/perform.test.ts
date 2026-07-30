import { describe, expect, it } from 'vitest';
import {
  BG_TRANSITIONS,
  ENTER_ANIMATIONS,
  EXIT_ANIMATIONS,
  PERFORM_CSS,
  bgTransitionMs,
  createAudioController,
  enterClass,
  exitClass,
  resolveExpressionSrc,
} from '../src/perform-renderer.js';

describe('perform-renderer 纯函数（node 环境，无 DOM）', () => {
  it('枚举列表与技术方案一致', () => {
    expect(ENTER_ANIMATIONS).toEqual(['none', 'fadeIn', 'slideLeft', 'slideRight', 'bounce']);
    expect(EXIT_ANIMATIONS).toEqual(['none', 'fadeOut', 'slideLeft', 'slideRight']);
    expect(BG_TRANSITIONS).toEqual(['instant', 'fade', 'dissolve']);
  });

  it('enterClass：已知取值映射动画 class，none/未知/缺省 → null', () => {
    expect(enterClass('fadeIn')).toBe('avn-anim-enter-fade');
    expect(enterClass('slideLeft')).toBe('avn-anim-enter-slide-left');
    expect(enterClass('slideRight')).toBe('avn-anim-enter-slide-right');
    expect(enterClass('bounce')).toBe('avn-anim-enter-bounce');
    expect(enterClass('none')).toBeNull();
    expect(enterClass('whatever')).toBeNull();
    expect(enterClass()).toBeNull();
  });

  it('exitClass：已知取值映射动画 class，none/未知/缺省 → null', () => {
    expect(exitClass('fadeOut')).toBe('avn-anim-exit-fade');
    expect(exitClass('slideLeft')).toBe('avn-anim-exit-slide-left');
    expect(exitClass('slideRight')).toBe('avn-anim-exit-slide-right');
    expect(exitClass('none')).toBeNull();
    expect(exitClass('whatever')).toBeNull();
  });

  it('bgTransitionMs：fade/dissolve 有时长，instant/未知/缺省直切（0）', () => {
    expect(bgTransitionMs('fade')).toBeGreaterThan(0);
    expect(bgTransitionMs('dissolve')).toBeGreaterThan(bgTransitionMs('fade'));
    expect(bgTransitionMs('instant')).toBe(0);
    expect(bgTransitionMs('unknown')).toBe(0);
    expect(bgTransitionMs()).toBe(0);
  });

  it('PERFORM_CSS 包含全部关键帧定义', () => {
    for (const name of [
      'avn-enter-fade',
      'avn-enter-slide-left',
      'avn-enter-slide-right',
      'avn-enter-bounce',
      'avn-exit-fade',
      'avn-exit-slide-left',
      'avn-exit-slide-right',
    ]) {
      expect(PERFORM_CSS).toContain(`@keyframes ${name}`);
    }
  });

  describe('resolveExpressionSrc 表情差分解析', () => {
    const portraits = { normal: 'assets/portraits/yuki_normal.svg', smile: 'assets/portraits/yuki_smile.svg' };
    const assetPaths = Object.keys(portraits).map((k) => portraits[k as keyof typeof portraits]);

    it('优先角色卡 portraits 映射', () => {
      expect(resolveExpressionSrc({ characterId: 'yuki', expression: 'smile', portraits })).toBe(
        'assets/portraits/yuki_smile.svg',
      );
    });

    it('portraits 缺失时按 <角色id>_<表情>.<ext> 约定在资产索引兜底匹配', () => {
      const paths = [...assetPaths, 'assets/portraits/yuki_angry.png'];
      expect(
        resolveExpressionSrc({ characterId: 'yuki', expression: 'angry', portraits, assetPaths: paths }),
      ).toBe('assets/portraits/yuki_angry.png');
    });

    it('均未命中时退化到 normal，再退化到首个立绘', () => {
      expect(resolveExpressionSrc({ characterId: 'yuki', expression: 'cry', portraits })).toBe(
        'assets/portraits/yuki_normal.svg',
      );
      expect(
        resolveExpressionSrc({ characterId: 'yuki', expression: 'cry', portraits: { smile: 'a.svg' } }),
      ).toBe('a.svg');
    });

    it('无表情时返回 normal / 首个立绘；完全无立绘返回 undefined', () => {
      expect(resolveExpressionSrc({ characterId: 'yuki', portraits })).toBe('assets/portraits/yuki_normal.svg');
      expect(resolveExpressionSrc({ characterId: 'yuki' })).toBeUndefined();
    });
  });

  it('createAudioController：非浏览器环境下所有操作安全空实现', () => {
    const audio = createAudioController();
    expect(() => {
      audio.playBgm('assets/audio/bgm.mp3');
      audio.playBgm('assets/audio/bgm.mp3', false);
      audio.playSfx('assets/audio/click.mp3');
      audio.stop();
    }).not.toThrow();
  });
});
