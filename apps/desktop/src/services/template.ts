import { CharacterSchema, ProjectSchema, SceneSchema, StoryGraphSchema } from '@avn-studio/core';
import { svgToDataUrl } from '@avn-studio/adapters';
import { genId, type AssetRecord, type ProjectData } from '../storage/types';

// 内置模板数据：构建期静态引入 examples/demo（monorepo 根）
import demoProject from '../../../../examples/demo/project.json';
import demoYuki from '../../../../examples/demo/characters/yuki.json';
import demoGraph from '../../../../examples/demo/chapters/ch01/graph.json';
import demoS1 from '../../../../examples/demo/chapters/ch01/scenes/s1.json';
import demoS2 from '../../../../examples/demo/chapters/ch01/scenes/s2.json';
import svgClassroom from '../../../../examples/demo/assets/backgrounds/classroom.svg?raw';
import svgRooftop from '../../../../examples/demo/assets/backgrounds/rooftop.svg?raw';
import svgYukiNormal from '../../../../examples/demo/assets/portraits/yuki_normal.svg?raw';
import svgYukiSmile from '../../../../examples/demo/assets/portraits/yuki_smile.svg?raw';

export type TemplateId = 'blank' | 'demo';

export const TEMPLATES: { id: TemplateId; name: string; description: string }[] = [
  { id: 'blank', name: '空白项目', description: '一个章节 + 一个空场景，从零开始。' },
  { id: 'demo', name: '示例短篇《放学后的天台》', description: '内置 examples/demo：含角色卡、双结局节点图与立绘/背景素材。' },
];

/** demo 模板的素材（SVG 以源码内联，运行时转 data-url 入库） */
export function demoAssets(): AssetRecord[] {
  const entries: [string, string][] = [
    ['assets/backgrounds/classroom.svg', svgClassroom],
    ['assets/backgrounds/rooftop.svg', svgRooftop],
    ['assets/portraits/yuki_normal.svg', svgYukiNormal],
    ['assets/portraits/yuki_smile.svg', svgYukiSmile],
  ];
  return entries.map(([path, svg]) => ({ path, mime: 'image/svg+xml', dataUrl: svgToDataUrl(svg) }));
}

/** demo 模板项目数据（经 Zod 校验，保证与 core 模型一致） */
export function createDemoProject(): ProjectData {
  const now = new Date().toISOString();
  return {
    id: genId('proj'),
    project: ProjectSchema.parse(demoProject),
    characters: [{ ...CharacterSchema.parse(demoYuki), emotionTags: ['normal', 'smile'] }],
    chapters: [
      {
        id: 'ch01',
        title: '第一章',
        graph: StoryGraphSchema.parse(demoGraph),
        scenes: [SceneSchema.parse(demoS1), SceneSchema.parse(demoS2)],
        // 预置画布布局，导入即有可读的图
        layout: {
          n_s1: { x: 0, y: 160 },
          n_choice: { x: 280, y: 160 },
          n_s2: { x: 560, y: 160 },
          n_branch: { x: 840, y: 160 },
          n_end_good: { x: 1120, y: 60 },
          n_end_normal: { x: 1120, y: 280 },
        },
      },
    ],
    updatedAt: now,
  };
}

/** 空白模板：单章单场景，入口 scene 节点 + 结局节点 */
export function createBlankProject(title: string): ProjectData {
  const now = new Date().toISOString();
  const sceneId = 's1';
  return {
    id: genId('proj'),
    project: ProjectSchema.parse({ title, version: '0.1.0', entryChapter: 'ch01', aigcLabel: true }),
    characters: [],
    chapters: [
      {
        id: 'ch01',
        title: '第一章',
        graph: {
          chapterId: 'ch01',
          nodes: [
            { id: 'n_s1', type: 'scene', sceneId },
            { id: 'n_end', type: 'ending', endingId: 'end', title: '剧终' },
          ],
          edges: [{ id: 'e_s1_end', from: 'n_s1', to: 'n_end' }],
          variables: [],
        },
        scenes: [{ id: sceneId, title: '场景 1', lines: [{ type: 'narration', text: '（在这里开始你的故事……）' }] }],
        layout: { n_s1: { x: 0, y: 120 }, n_end: { x: 320, y: 120 } },
      },
    ],
    updatedAt: now,
  };
}
