import { readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { CompiledStory } from '@avn-studio/player';
import { compileProject, h5Target, TargetRegistry, type ExportTarget } from '../src/index.js';

const demoDir = fileURLToPath(new URL('../../../examples/demo', import.meta.url));
const workDir = join(tmpdir(), `avn-targets-test-${process.pid}`);

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function fakeTarget(id: string): ExportTarget {
  return {
    id,
    displayName: id,
    validate: () => [],
    emit: async () => ({ outputDir: '', sizeBytes: 0, issues: [] }),
  };
}

describe('TargetRegistry', () => {
  it('register + resolve returns the registered target', () => {
    const registry = new TargetRegistry();
    const target = fakeTarget('webgal');
    registry.register(target);
    expect(registry.resolve('webgal')).toBe(target);
  });

  it('list returns all targets in registration order', () => {
    const registry = new TargetRegistry();
    registry.register(fakeTarget('a'));
    registry.register(fakeTarget('b'));
    expect(registry.list().map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('resolve throws on unknown id', () => {
    const registry = new TargetRegistry();
    expect(() => registry.resolve('renpy')).toThrow(/unsupported bundle target: renpy/);
  });

  it('register throws on duplicate id', () => {
    const registry = new TargetRegistry();
    registry.register(fakeTarget('h5'));
    expect(() => registry.register(fakeTarget('h5'))).toThrow(/already registered/);
  });
});

describe('h5Target', () => {
  it('has stable id and displayName', () => {
    expect(h5Target.id).toBe('h5');
    expect(h5Target.displayName.length).toBeGreaterThan(0);
  });

  it('validate passes the compiled demo story', async () => {
    const { story } = await compileProject(demoDir);
    expect(h5Target.validate(story)).toEqual([]);
  });

  it('validate flags a story whose entry chapter graph is missing', async () => {
    const { story } = await compileProject(demoDir);
    const broken: CompiledStory = { ...story, graphs: {} };
    const issues = h5Target.validate(broken);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ level: 'error' });
  });

  it('emit produces index.html + story.json + player.js (+ assets when included)', async () => {
    const { story, assetSources, issues } = await compileProject(demoDir);
    const outDir = join(workDir, 'h5-emit');
    const result = await h5Target.emit(story, {
      outDir,
      includeAssets: true,
      assetSources,
      issues,
    });

    expect(result.outputDir).toBe(outDir);
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(result.issues).toEqual(issues);

    for (const file of [
      'index.html',
      'story.json',
      'player.js',
      'assets/backgrounds/rooftop.svg',
      'assets/portraits/yuki_normal.svg',
    ]) {
      expect((await stat(join(outDir, file))).isFile(), `${file} should exist`).toBe(true);
    }

    const html = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(html).toContain('window.__AVN_STORY__');
    expect(html).toContain('AVNPlayer.mount');

    const storyJson = JSON.parse(await readFile(join(outDir, 'story.json'), 'utf8')) as CompiledStory;
    expect(storyJson).toEqual(story);
  });

  it('emit skips asset copying when includeAssets is false', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'h5-no-assets');
    await h5Target.emit(story, { outDir, includeAssets: false, assetSources });

    expect((await stat(join(outDir, 'index.html'))).isFile()).toBe(true);
    await expect(stat(join(outDir, 'assets'))).rejects.toThrow();
  });
});
