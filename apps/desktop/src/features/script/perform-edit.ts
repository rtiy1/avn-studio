import type { Line, Perform } from '@avn-studio/core';

/**
 * 演出编辑纯逻辑：Perform 字段的合并/清理，供 PerformEditor 组件调用（可独立单测）。
 * 约定：patch 中值为 undefined 或空字符串 = 清除该字段；全部字段清空后移除 perform 本身，
 * 保证「不配置 = 无 perform 字段 = 系统默认演出规则」。
 */

export type DialogueLine = Extract<Line, { type: 'dialogue' }>;

/** UI 选项（与 player 的 ENTER_ANIMATIONS / EXIT_ANIMATIONS / BG_TRANSITIONS 一致） */
export const ENTER_OPTIONS = ['none', 'fadeIn', 'slideLeft', 'slideRight', 'bounce'] as const;
export const EXIT_OPTIONS = ['none', 'fadeOut', 'slideLeft', 'slideRight'] as const;
export const TRANSITION_OPTIONS = ['instant', 'fade', 'dissolve'] as const;
export const POSITION_OPTIONS = ['left', 'center', 'right'] as const;

/** 允许清除的 patch：undefined / '' 表示删除该字段 */
export type PerformPatch = { [K in keyof Perform]?: Perform[K] | '' | undefined };

/** 合并 patch 到 line.perform；空值键删除；结果为空对象时整体移除 perform 字段 */
export function patchPerform(line: DialogueLine, patch: PerformPatch): DialogueLine {
  const next: Record<string, unknown> = { ...line.perform };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === '') delete next[key];
    else next[key] = value;
  }
  // 联动清理：无 bg 则 transition 无意义；无 bgm 则 bgmLoop 无意义
  if (next['bg'] === undefined) delete next['transition'];
  if (next['bgm'] === undefined) delete next['bgmLoop'];
  const { perform: _old, ...rest } = line;
  if (Object.keys(next).length === 0) return rest;
  return { ...rest, perform: next as Perform };
}

/** 已配置的演出条目数（折叠态徽标用） */
export function performCount(perform?: Perform): number {
  if (!perform) return 0;
  // bgmLoop / transition 是附属开关，不单独计数
  const keys: (keyof Perform)[] = ['position', 'expression', 'enter', 'exit', 'bg', 'bgm', 'sfx', 'cg'];
  return keys.filter((k) => perform[k] !== undefined).length;
}

/** 折叠态摘要 chips，如 ['位置 center', '入场 fadeIn', 'BGM night.mp3'] */
export function performSummary(perform?: Perform): string[] {
  if (!perform) return [];
  const base = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
  const chips: string[] = [];
  if (perform.position !== undefined) chips.push(`位置 ${perform.position}`);
  if (perform.expression !== undefined) chips.push(`表情 ${perform.expression}`);
  if (perform.enter !== undefined) chips.push(`入场 ${perform.enter}`);
  if (perform.exit !== undefined) chips.push(`退场 ${perform.exit}`);
  if (perform.bg !== undefined) chips.push(`背景 ${base(perform.bg)}${perform.transition ? `·${perform.transition}` : ''}`);
  if (perform.bgm !== undefined) chips.push(`BGM ${base(perform.bgm)}${perform.bgmLoop === false ? '·单次' : ''}`);
  if (perform.sfx !== undefined) chips.push(`SFX ${base(perform.sfx)}`);
  if (perform.cg !== undefined) chips.push(`CG ${base(perform.cg)}`);
  return chips;
}
