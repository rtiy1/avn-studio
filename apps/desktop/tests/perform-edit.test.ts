import { beforeEach, describe, expect, it } from 'vitest';
import { LineSchema, PerformSchema, type Perform } from '@avn-studio/core';
import {
  ENTER_OPTIONS,
  EXIT_OPTIONS,
  patchPerform,
  performCount,
  performSummary,
  TRANSITION_OPTIONS,
  type DialogueLine,
} from '../src/features/script/perform-edit';
import { useProjectStore } from '../src/stores/projectStore';
import { setStorageDriver } from '../src/storage';
import type { AssetRecord, ProjectData, ProjectMeta, StorageDriver } from '../src/storage/types';

const dialogue = (perform?: Perform): DialogueLine => ({
  type: 'dialogue',
  characterId: 'yuki',
  text: '早上好！',
  ...(perform !== undefined ? { perform } : {}),
});

describe('patchPerform：Perform 字段读写', () => {
  it('从无 perform 的行设置字段', () => {
    const next = patchPerform(dialogue(), { position: 'left', enter: 'fadeIn' });
    expect(next.perform).toEqual({ position: 'left', enter: 'fadeIn' });
    expect(next.text).toBe('早上好！'); // 其余字段不受影响
  });

  it('合并已有 perform 并覆盖同名字段', () => {
    const next = patchPerform(dialogue({ position: 'left', expression: 'smile' }), { position: 'right' });
    expect(next.perform).toEqual({ position: 'right', expression: 'smile' });
  });

  it('undefined / 空字符串清除字段', () => {
    const base = dialogue({ position: 'center', expression: 'smile', sfx: 'assets/audio/knock.mp3' });
    const next = patchPerform(patchPerform(base, { position: undefined }), { expression: '' });
    expect(next.perform).toEqual({ sfx: 'assets/audio/knock.mp3' });
  });

  it('全部清空后移除 perform 字段本身（回到系统默认演出）', () => {
    const next = patchPerform(dialogue({ position: 'center' }), { position: undefined });
    expect(next.perform).toBeUndefined();
    expect('perform' in next).toBe(false);
  });

  it('联动清理：清除 bg 时带走 transition，清除 bgm 时带走 bgmLoop', () => {
    const base = dialogue({ bg: 'assets/backgrounds/a.svg', transition: 'fade', bgm: 'assets/audio/b.mp3', bgmLoop: false });
    const next = patchPerform(base, { bg: undefined, bgm: '' });
    expect(next.perform).toBeUndefined();
  });

  it('产物始终通过 core LineSchema / PerformSchema 校验', () => {
    const next = patchPerform(dialogue(), {
      position: 'right',
      expression: 'angry',
      enter: 'bounce',
      exit: 'fadeOut',
      bg: 'assets/backgrounds/classroom.svg',
      transition: 'dissolve',
      bgm: 'assets/audio/night.mp3',
      bgmLoop: false,
      sfx: 'assets/audio/door.mp3',
    });
    expect(() => LineSchema.parse(next)).not.toThrow();
    expect(PerformSchema.parse(next.perform)).toEqual(next.perform);
  });

  it('UI 选项枚举与技术方案一致', () => {
    expect(ENTER_OPTIONS).toEqual(['none', 'fadeIn', 'slideLeft', 'slideRight', 'bounce']);
    expect(EXIT_OPTIONS).toEqual(['none', 'fadeOut', 'slideLeft', 'slideRight']);
    expect(TRANSITION_OPTIONS).toEqual(['instant', 'fade', 'dissolve']);
  });
});

describe('performCount / performSummary：折叠态展示', () => {
  it('无 perform → 0 / 空', () => {
    expect(performCount(undefined)).toBe(0);
    expect(performSummary(undefined)).toEqual([]);
  });

  it('附属开关（transition/bgmLoop）不单独计数，摘要合并展示', () => {
    const perform: Perform = { bg: 'assets/backgrounds/a.svg', transition: 'fade', bgm: 'assets/audio/b.mp3', bgmLoop: false };
    expect(performCount(perform)).toBe(2);
    expect(performSummary(perform)).toEqual(['背景 a.svg·fade', 'BGM b.mp3·单次']);
  });
});

// ---------------- store 写入回读 ----------------

function memoryDriver(): StorageDriver {
  return {
    listProjects: async (): Promise<ProjectMeta[]> => [],
    loadProject: async (): Promise<ProjectData | null> => null,
    saveProject: async () => {},
    deleteProject: async () => {},
    saveAsset: async () => {},
    loadAsset: async (): Promise<AssetRecord | null> => null,
    listAssets: async (): Promise<AssetRecord[]> => [],
    deleteAsset: async () => {},
    getSetting: async () => null,
    setSetting: async () => {},
  };
}

function makeProject(): ProjectData {
  return {
    id: 'p1',
    project: { title: '测试', version: '0.1.0', entryChapter: 'ch1', aigcLabel: true },
    characters: [{ id: 'yuki', name: '由纪', emotionTags: ['smile', 'angry'] }],
    chapters: [
      {
        id: 'ch1',
        title: '第1章',
        graph: { chapterId: 'ch1', nodes: [], edges: [], variables: [] },
        scenes: [{ id: 's1', title: '场景 1', lines: [dialogue()] }],
        layout: {},
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

describe('演出编辑经 projectStore 写入 Line.perform', () => {
  beforeEach(() => {
    setStorageDriver(memoryDriver());
    useProjectStore.setState({ current: makeProject(), assets: [], saving: false });
  });

  it('update + patchPerform 实时写入并可回读', () => {
    const store = useProjectStore.getState();
    store.update((d) => {
      const lines = d.chapters[0]!.scenes[0]!.lines;
      lines[0] = patchPerform(lines[0] as DialogueLine, { position: 'left', expression: 'smile', enter: 'slideLeft' });
    });
    const line = useProjectStore.getState().current!.chapters[0]!.scenes[0]!.lines[0] as DialogueLine;
    expect(line.perform).toEqual({ position: 'left', expression: 'smile', enter: 'slideLeft' });

    // 二次编辑：清除表情，仅剩位置与入场
    useProjectStore.getState().update((d) => {
      const lines = d.chapters[0]!.scenes[0]!.lines;
      lines[0] = patchPerform(lines[0] as DialogueLine, { expression: '' });
    });
    const line2 = useProjectStore.getState().current!.chapters[0]!.scenes[0]!.lines[0] as DialogueLine;
    expect(line2.perform).toEqual({ position: 'left', enter: 'slideLeft' });
    useProjectStore.getState().closeProject(); // 清掉防抖落库定时器
  });

  it('全部清空后行上无 perform 字段（默认演出）', () => {
    useProjectStore.getState().update((d) => {
      const lines = d.chapters[0]!.scenes[0]!.lines;
      lines[0] = patchPerform(lines[0] as DialogueLine, { bgm: 'assets/audio/a.mp3', bgmLoop: false });
      lines[0] = patchPerform(lines[0] as DialogueLine, { bgm: undefined });
    });
    const line = useProjectStore.getState().current!.chapters[0]!.scenes[0]!.lines[0]!;
    expect('perform' in line).toBe(false);
    useProjectStore.getState().closeProject();
  });
});
