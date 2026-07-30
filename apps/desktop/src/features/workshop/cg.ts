import { genId } from '../../storage/types';

/**
 * CG 事件图纯逻辑：提示词拼装 / 素材路径生成 / showCG 指令构造（可独立单测）。
 * CG 存入 assets/cg/，剧本 direction 行以 `showCG <路径>` 引用，player 全屏覆盖展示。
 */

export const CG_DIR = 'assets/cg';

/** 16:9 横图预设：CG 全屏展示，与播放器画幅一致 */
export const CG_SIZE = { w: 1280, h: 720 } as const;

/** 构图指示预设 */
export const COMPOSITION_PRESETS = [
  { id: 'closeup', label: '特写', prompt: '面部特写构图，浅景深' },
  { id: 'medium', label: '半身', prompt: '半身构图，人物为视觉中心' },
  { id: 'wide', label: '全景', prompt: '全景广角构图，环境细节丰富' },
  { id: 'duo', label: '双人同框', prompt: '双人同框构图，互动姿态' },
  { id: 'group', label: '群像', prompt: '多人群像构图' },
] as const;
export type CompositionId = (typeof COMPOSITION_PRESETS)[number]['id'];

/** 素材路径安全段：仅保留字母数字与连字符（空串兜底随机 id） */
export function slug(s: string): string {
  const cleaned = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || genId('img').slice(4);
}

export function extOf(mime: string): string {
  if (mime.includes('svg')) return 'svg';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('jpeg')) return 'jpg';
  return 'png';
}

/** CG 提示词：参与角色（含外貌）＋ 场景描述 ＋ 构图预设 ＋ 画幅约定 */
export function buildCgPrompt(input: {
  sceneDesc: string;
  characters: { name: string; appearance?: string | undefined }[];
  compositionId: CompositionId;
}): string {
  const comp = COMPOSITION_PRESETS.find((p) => p.id === input.compositionId);
  const cast = input.characters.map((c) => (c.appearance ? `${c.name}（${c.appearance}）` : c.name)).join('、');
  const parts = [cast, input.sceneDesc.trim(), comp?.prompt, '事件 CG，16:9 横版全屏画面'].filter(Boolean);
  return parts.join('，');
}

/** CG 素材入库路径：assets/cg/<slug(场景描述)>[_序号].<ext> */
export function cgAssetPath(sceneDesc: string, mime: string, index = 0, count = 1): string {
  const base = slug(sceneDesc);
  return `${CG_DIR}/${base}${count > 1 ? `_${index + 1}` : ''}.${extOf(mime)}`;
}

/** 是否为 CG 素材（按目录约定判定） */
export function isCgAsset(path: string): boolean {
  return path.startsWith(`${CG_DIR}/`);
}

/** 构造剧本 direction 行的 showCG 指令（与 player parseCgDirective 对应） */
export function buildShowCgNote(path: string): string {
  return `showCG ${path}`;
}
