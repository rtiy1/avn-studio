import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import type { CompiledStory } from '@avn-studio/player';
import {
  CompileError,
  buildExportZip,
  compileForPreview,
  dataUrlToBytes,
  validateForExport,
} from '../src/services/export';
import type { AssetRecord, ProjectData } from '../src/storage/types';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect fill="#f0f" width="8" height="8"/></svg>';

/** 最小合法项目：1 章 = scene → ending，一条边 */
function makeProject(): ProjectData {
  return {
    id: 'p1',
    project: { title: '天台物语', version: '0.1.0', entryChapter: 'ch01', aigcLabel: true },
    characters: [{ id: 'yuki', name: '雪', emotionTags: ['normal'] }],
    chapters: [
      {
        id: 'ch01',
        title: '第一章',
        graph: {
          chapterId: 'ch01',
          nodes: [
            { id: 'n1', type: 'scene', sceneId: 's1' },
            { id: 'n2', type: 'ending', endingId: 'end_good', title: '好结局' },
          ],
          edges: [{ id: 'e1', from: 'n1', to: 'n2' }],
          variables: [],
        },
        scenes: [{ id: 's1', title: '天台', lines: [{ type: 'dialogue', characterId: 'yuki', text: '晚霞真好看。' }] }],
        layout: { n1: { x: 0, y: 0 }, n2: { x: 240, y: 0 } },
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

const assets: AssetRecord[] = [
  { path: 'assets/portraits/yuki_normal.svg', mime: 'image/svg+xml', dataUrl: `data:image/svg+xml;base64,${btoa(SVG)}` },
];

describe('validateForExport', () => {
  it('合法项目无 error 级问题', () => {
    const issues = validateForExport(makeProject(), assets);
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('删边后 scene 节点成 dead-end（error 级）', () => {
    const data = makeProject();
    data.chapters[0]!.graph.edges = [];
    const errors = validateForExport(data, assets).filter((i) => i.level === 'error');
    expect(errors.some((i) => i.kind === 'dead-end' && i.nodeId === 'n1')).toBe(true);
  });

  it('图引用不存在的场景 → dangling-edge error', () => {
    const data = makeProject();
    data.chapters[0]!.scenes = [];
    const errors = validateForExport(data, assets).filter((i) => i.level === 'error');
    expect(errors.some((i) => i.kind === 'dangling-edge' && i.nodeId === 'n1')).toBe(true);
  });
});

describe('buildExportZip', () => {
  it('产物含 index.html / player.js / story.json + 资产，story.json 可解析', () => {
    const result = buildExportZip(makeProject(), assets);
    expect(result.fileCount).toBe(3 + assets.length);
    expect(result.sizeBytes).toBe(result.bytes.byteLength);

    const files = unzipSync(result.bytes);
    expect(files['index.html']).toBeDefined();
    expect(files['player.js']).toBeDefined();
    // player 运行时非空内联（?raw 导入在构建/测试环境均可用）
    expect(files['player.js']!.byteLength).toBeGreaterThan(1000);

    const story = JSON.parse(strFromU8(files['story.json']!)) as CompiledStory;
    expect(story.manifest.title).toBe('天台物语');
    expect(story.manifest.entryChapter).toBe('ch01');
    expect(story.graphs['ch01']?.scenes['s1']?.title).toBe('天台');

    // 资产按 story.assets 映射路径落包，字节与源一致
    const assetPath = story.assets['assets/portraits/yuki_normal.svg']!;
    expect(strFromU8(files[assetPath]!)).toBe(SVG);
  });

  it('存在 error 级问题时抛 CompileError（携带问题清单）', () => {
    const data = makeProject();
    data.chapters[0]!.graph.edges = [];
    try {
      buildExportZip(data, assets);
      expect.unreachable('应当抛出 CompileError');
    } catch (err) {
      expect(err).toBeInstanceOf(CompileError);
      expect((err as CompileError).issues.some((i) => i.level === 'error')).toBe(true);
    }
  });
});

describe('compileForPreview', () => {
  it('资产索引直接映射到 data-url，渲染器免落盘取图', () => {
    const story = compileForPreview(makeProject(), assets);
    expect(story.assets['assets/portraits/yuki_normal.svg']).toBe(assets[0]!.dataUrl);
    expect(story.characters?.['yuki']?.name).toBe('雪');
  });
});

describe('dataUrlToBytes', () => {
  it('base64 与 percent-encoding 两种形态均可还原字节', () => {
    const b64 = dataUrlToBytes(`data:image/svg+xml;base64,${btoa(SVG)}`);
    expect(strFromU8(b64)).toBe(SVG);

    const percent = dataUrlToBytes(`data:image/svg+xml,${encodeURIComponent(SVG)}`);
    expect(strFromU8(percent)).toBe(SVG);
  });
});
