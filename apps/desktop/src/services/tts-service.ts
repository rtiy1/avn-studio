import type { Scene } from '@avn-studio/core';
import { audioResultToDataUrl, type TTSAdapter } from '@avn-studio/adapters';
import type { AssetRecord, CharacterEx } from '../storage/types';

/**
 * 配音服务：遍历场景 dialogue 行，按角色绑定的声线调用 TTS 适配器，
 * 结果以 data-url 写入素材库，并返回「行号 → 音频资产路径」供剧本回填 perform.voice。
 */

export interface DubTask {
  lineIndex: number;
  characterId: string;
  text: string;
  voiceId: string;
  emotion?: string;
}

export interface DubOutcome {
  lineIndex: number;
  path: string;
}

export interface DubProgress {
  done: number;
  total: number;
  current?: DubTask;
}

export interface DubOptions {
  /** 仅处理这些行号（单句/选中行配音）；缺省 = 全场景 dialogue */
  only?: number[];
  /** 角色未绑定声线时的兜底声线；也未提供则跳过该行 */
  fallbackVoiceId?: string;
  onProgress?: (p: DubProgress) => void;
}

function extOfAudio(mime: string): string {
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('webm')) return 'webm';
  return 'wav';
}

/** 收集可配音任务：dialogue 且文本非空，声线取角色卡 voiceId（兜底 fallbackVoiceId） */
export function collectDubTasks(
  scene: Scene,
  characters: CharacterEx[],
  opts: Pick<DubOptions, 'only' | 'fallbackVoiceId'> = {},
): DubTask[] {
  const tasks: DubTask[] = [];
  scene.lines.forEach((line, lineIndex) => {
    if (line.type !== 'dialogue' || !line.text.trim()) return;
    if (opts.only && !opts.only.includes(lineIndex)) return;
    const voiceId = characters.find((c) => c.id === line.characterId)?.voiceId ?? opts.fallbackVoiceId;
    if (!voiceId) return; // 未绑定声线且无兜底：跳过
    tasks.push({
      lineIndex,
      characterId: line.characterId,
      text: line.text,
      voiceId,
      ...(line.emotion ? { emotion: line.emotion } : {}),
    });
  });
  return tasks;
}

/** 配音音频的素材路径（场景 id + 行号，重配同一行时覆盖） */
export function voiceAssetPath(sceneId: string, lineIndex: number, mime: string): string {
  return `assets/voice/${sceneId}_${lineIndex}.${extOfAudio(mime)}`;
}

/**
 * 批量配音：逐行串行调用 TTS（本地服务通常不支持并发），
 * 单行失败中断并抛错（已完成的行保留在素材库中，可重试续跑）。
 */
export async function dubScene(
  tts: TTSAdapter,
  scene: Scene,
  characters: CharacterEx[],
  saveAsset: (asset: AssetRecord) => Promise<void>,
  opts: DubOptions = {},
): Promise<DubOutcome[]> {
  const tasks = collectDubTasks(scene, characters, opts);
  const outcomes: DubOutcome[] = [];
  opts.onProgress?.({ done: 0, total: tasks.length });
  for (const [i, task] of tasks.entries()) {
    opts.onProgress?.({ done: i, total: tasks.length, current: task });
    const result = await tts.synthesize({
      text: task.text,
      voiceId: task.voiceId,
      ...(task.emotion ? { emotion: task.emotion } : {}),
    });
    const path = voiceAssetPath(scene.id, task.lineIndex, result.mime);
    await saveAsset({ path, mime: result.mime, dataUrl: audioResultToDataUrl(result) });
    outcomes.push({ lineIndex: task.lineIndex, path });
    opts.onProgress?.({ done: i + 1, total: tasks.length });
  }
  return outcomes;
}
