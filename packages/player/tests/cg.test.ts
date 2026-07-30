import { describe, expect, it } from 'vitest';
import { CG_CSS, parseCgDirective } from '../src/renderer.js';

describe('CG 事件图（node 环境，纯函数）', () => {
  describe('parseCgDirective：showCG/hideCG 舞台指示解析', () => {
    it('showCG <assetPath> → show + 路径', () => {
      expect(parseCgDirective('showCG assets/cg/rooftop-confession.svg')).toEqual({
        action: 'show',
        path: 'assets/cg/rooftop-confession.svg',
      });
    });

    it('容忍首尾空白与多余空格', () => {
      expect(parseCgDirective('  showCG   assets/cg/a.png  ')).toEqual({ action: 'show', path: 'assets/cg/a.png' });
    });

    it('hideCG → hide（无参数）', () => {
      expect(parseCgDirective('hideCG')).toEqual({ action: 'hide' });
      expect(parseCgDirective('hideCG whatever')).toEqual({ action: 'hide' });
    });

    it('缺少路径的 showCG 视为非法 → null', () => {
      expect(parseCgDirective('showCG')).toBeNull();
      expect(parseCgDirective('showCG   ')).toBeNull();
    });

    it('非 CG 指示（bg/show/hide/空串）→ null，大小写敏感', () => {
      expect(parseCgDirective('bg assets/backgrounds/classroom.svg')).toBeNull();
      expect(parseCgDirective('show yuki center smile')).toBeNull();
      expect(parseCgDirective('hide yuki')).toBeNull();
      expect(parseCgDirective('showcg assets/cg/a.png')).toBeNull();
      expect(parseCgDirective('')).toBeNull();
    });
  });

  describe('CG_CSS：全屏覆盖层样式', () => {
    it('覆盖层绝对定位铺满、z-index 高于其他图层、默认隐藏', () => {
      expect(CG_CSS).toContain('.avn-cg{position:absolute;inset:0;z-index:30');
      expect(CG_CSS).toContain('display:none');
      expect(CG_CSS).toContain('.avn-cg.avn-visible{display:flex}');
    });

    it('CG 图片 object-fit contain 完整展示不裁切', () => {
      expect(CG_CSS).toContain('.avn-cg-img{width:100%;height:100%;object-fit:contain}');
    });
  });
});
