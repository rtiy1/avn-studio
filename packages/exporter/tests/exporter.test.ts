import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { createRuntime } from '@avn-studio/player';
import type { EndedEvent } from '@avn-studio/player';
import { CompileError, createExporter } from '../src/index.js';

const demoDir = fileURLToPath(new URL('../../../examples/demo', import.meta.url));
const workDir = join(tmpdir(), `avn-exporter-test-${process.pid}`);

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe('Exporter.compile', () => {
  it('compiles the demo project: inlined scenes, assets index, manifest', async () => {
    const exporter = createExporter();
    const story = await exporter.compile(demoDir);

    expect(story.manifest).toEqual({
      title: '放学后的天台',
      version: '0.1.0',
      entryChapter: 'ch01',
      aigcLabel: true,
    });
    const graph = story.graphs['ch01']!;
    expect(graph.nodes).toHaveLength(6);
    // 场景剧本已内联到图
    expect(Object.keys(graph.scenes).sort()).toEqual(['s1', 's2']);
    expect(graph.scenes['s1']!.lines.length).toBeGreaterThan(0);
    // 资产索引
    expect(Object.keys(story.assets).sort()).toEqual([
      'assets/backgrounds/classroom.svg',
      'assets/backgrounds/rooftop.svg',
      'assets/portraits/yuki_normal.svg',
      'assets/portraits/yuki_smile.svg',
    ]);
    // 角色表（渲染器用）
    expect(story.characters?.['yuki']?.name).toBe('小雪');
  });

  it('compiled demo story is fully playable by the runtime (integration)', async () => {
    const exporter = createExporter();
    const story = await exporter.compile(demoDir);
    const runtime = createRuntime();
    const endings: EndedEvent[] = [];
    runtime.on('ended', (e) => endings.push(e as EndedEvent));
    runtime.on('choiceShown', () => runtime.choose(0)); // 自动选第一个选项（好感 +1）
    runtime.load(story);
    runtime.start();
    for (let i = 0; i < 50 && endings.length === 0; i++) runtime.next();
    expect(endings[0]).toMatchObject({ endingId: 'good', title: '天台的约定' });
  });

  it('refuses to compile a project with error-level graph issues', async () => {
    // 复制 demo 并制造死路：删掉 s2 → branch 的边
    const brokenDir = join(workDir, 'broken');
    await rm(brokenDir, { recursive: true, force: true });
    await mkdir(brokenDir, { recursive: true });
    await cp(demoDir, brokenDir, { recursive: true });
    const graphPath = join(brokenDir, 'chapters/ch01/graph.json');
    const graph = JSON.parse(await readFile(graphPath, 'utf8')) as { edges: { id: string }[] };
    graph.edges = graph.edges.filter((e) => e.id !== 'e_s2_branch');
    await writeFile(graphPath, JSON.stringify(graph, null, 2));

    const exporter = createExporter();
    const err = await exporter.compile(brokenDir).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(CompileError);
    const issues = (err as CompileError).issues;
    expect(issues.some((i) => i.level === 'error' && i.kind === 'dead-end')).toBe(true);
    expect(issues.some((i) => i.level === 'error' && i.kind === 'unreachable')).toBe(true);
  });
});

describe('Exporter.bundle', () => {
  it('produces index.html + story.json + player.js + assets/', async () => {
    const exporter = createExporter();
    const story = await exporter.compile(demoDir);
    const outDir = join(workDir, 'h5');
    const result = await exporter.bundle(story, {
      target: 'h5',
      compressImages: false,
      splitAssets: false,
      outDir,
    });

    expect(result.outputDir).toBe(outDir);
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(result.issues).toEqual([]); // demo 无 warning

    // 产物结构
    for (const file of [
      'index.html',
      'story.json',
      'player.js',
      'assets/backgrounds/classroom.svg',
      'assets/portraits/yuki_smile.svg',
    ]) {
      expect((await stat(join(outDir, file))).isFile(), `${file} should exist`).toBe(true);
    }

    // index.html 内联故事并挂载全局播放器
    const html = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(html).toContain('window.__AVN_STORY__');
    expect(html).toContain('AVNPlayer.mount');
    expect(html).toContain('<script src="player.js">');

    // story.json 与编译产物一致
    const storyJson = JSON.parse(await readFile(join(outDir, 'story.json'), 'utf8')) as typeof story;
    expect(storyJson).toEqual(story);

    // player.js 为 IIFE 单文件（MIT banner + 全局名）
    const playerJs = await readFile(join(outDir, 'player.js'), 'utf8');
    expect(playerJs).toContain('AVNPlayer');
    expect(playerJs).toContain('MIT License');
  });

  it('rejects unsupported targets', async () => {
    const exporter = createExporter();
    const story = await exporter.compile(demoDir);
    await expect(
      exporter.bundle(story, { target: 'unknown_engine' as unknown as 'h5', compressImages: false, splitAssets: false }),
    ).rejects.toThrow(/unsupported bundle target/);
  });
});
