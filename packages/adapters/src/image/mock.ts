import { z } from 'zod';
import type { ImageGenAdapter, ImageRequest, ImageResult } from '../types.js';

/** Mock 文生图配置 */
export const MockImageConfigSchema = z.object({
  delayMs: z.number().int().min(0).default(0),
  /** 占位图底色 */
  background: z.string().default('#3b4252'),
  /** 占位图文字颜色 */
  foreground: z.string().default('#eceff4'),
});
export type MockImageConfig = z.input<typeof MockImageConfigSchema>;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);
}

function placeholderSvg(w: number, h: number, text: string, bg: string, fg: string): string {
  const label = escapeXml(text.slice(0, 40));
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<rect width="100%" height="100%" fill="${bg}"/>` +
    `<text x="50%" y="50%" fill="${fg}" font-size="${Math.max(12, Math.floor(w / 24))}" ` +
    `font-family="sans-serif" text-anchor="middle" dominant-baseline="middle">${label}</text>` +
    `</svg>`
  );
}

/** 将 SVG 文本编码为 data-url（避免依赖 btoa/Buffer，纯 percent-encoding） */
export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Mock 文生图适配器：返回内置 SVG data-url 占位图，无网可用 */
export function createMockImageAdapter(config: MockImageConfig = {}): ImageGenAdapter {
  const cfg = MockImageConfigSchema.parse(config);
  return {
    meta: {
      id: 'mock-image',
      kind: 'image',
      displayName: 'Mock 文生图（占位图）',
      configSchema: MockImageConfigSchema,
    },
    supports: { referenceImage: false, batchExpressions: false, transparent: false },

    async generate(req: ImageRequest): Promise<ImageResult> {
      if (cfg.delayMs > 0) await sleep(cfg.delayMs);
      const count = req.count ?? 1;
      const images = Array.from({ length: count }, (_, i) => ({
        url: svgToDataUrl(
          placeholderSvg(req.size.w, req.size.h, `${req.prompt}${count > 1 ? ` #${i + 1}` : ''}`, cfg.background, cfg.foreground),
        ),
        mime: 'image/svg+xml',
      }));
      return { images };
    },
  };
}
