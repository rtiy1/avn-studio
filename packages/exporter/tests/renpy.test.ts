import { readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { CompiledStory } from '@avn-studio/player';
import { compileProject, renpyTarget } from '../src/index.js';

const demoDir = fileURLToPath(new URL('../../../examples/demo', import.meta.url));
const workDir = join(tmpdir(), `avn-renpy-test-${process.pid}`);

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

async function readGameFile(outDir: string, file: string): Promise<string> {
  return readFile(join(outDir, 'game', file), 'utf8');
}

/** 含 setVar 节点的最小 fixture */
function setVarStory(): CompiledStory {
  return {
    manifest: { title: 'setvar-fixture', version: '0.1.0', entryChapter: 'ch', aigcLabel: true },
    graphs: {
      ch: {
        chapterId: 'ch',
        nodes: [
          { id: 'n_set', type: 'setVar', ops: [
            { var: 'gold', op: 'set', value: 10 },
            { var: 'affection.yuki', op: 'add', value: 1 },
            { var: 'flag.met', op: 'toggle', value: true },
          ] },
          { id: 'n_end', type: 'ending', endingId: 'e', title: 'end' },
        ],
        edges: [{ id: 'e1', from: 'n_set', to: 'n_end' }],
        variables: [
          { name: 'gold', type: 'number', initial: 0 },
          { name: 'affection.yuki', type: 'number', initial: 0 },
          { name: 'flag.met', type: 'bool', initial: false },
        ],
        scenes: {},
      },
    },
    assets: {},
  };
}

describe('renpyTarget', () => {
  it('has stable id and displayName', () => {
    expect(renpyTarget.id).toBe('renpy');
    expect(renpyTarget.displayName.length).toBeGreaterThan(0);
  });

  it('validate passes the compiled demo story (with dot-variable warnings)', async () => {
    const { story } = await compileProject(demoDir);
    const issues = renpyTarget.validate(story);
    // demo has "affection.yuki" variable → 1 warning, 0 errors
    const errors = issues.filter((i) => i.level === 'error');
    const warnings = issues.filter((i) => i.level === 'warning');
    expect(errors).toHaveLength(0);
    expect(warnings.length).toBeGreaterThanOrEqual(1);
    expect(warnings[0]).toMatchObject({ level: 'warning', kind: 'target-compat' });
  });

  it('validate rejects a scene node whose scene script is not inlined', async () => {
    const { story } = await compileProject(demoDir);
    const graph = story.graphs.ch01!;
    const broken: CompiledStory = {
      ...story,
      graphs: { ch01: { ...graph, scenes: { s2: graph.scenes.s2! } } },
    };
    const issues = renpyTarget.validate(broken);
    expect(issues.some((i) => i.level === 'error' && i.nodeId === 'n_s1')).toBe(true);
  });

  it('validate warns when variable names contain dots', () => {
    const story = setVarStory();
    const issues = renpyTarget.validate(story);
    const warnings = issues.filter((i) => i.level === 'warning');
    // "affection.yuki" and "flag.met" both contain dots
    expect(warnings.length).toBe(2);
    expect(warnings[0]!.detail).toContain('affection.yuki');
    expect(warnings[1]!.detail).toContain('flag.met');
  });

  it('emit generates characters.rpy with define statements', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-chars');
    await renpyTarget.emit(story, { outDir, includeAssets: false, assetSources });

    const chars = await readGameFile(outDir, 'characters.rpy');
    expect(chars).toContain('define yuki = Character("小雪"');
    expect(chars).toContain('color=');
  });

  it('emit generates script.rpy with label start and variable initialization', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-script');
    await renpyTarget.emit(story, { outDir, includeAssets: false, assetSources });

    const script = await readGameFile(outDir, 'script.rpy');
    expect(script).toContain('label start:');
    expect(script).toContain('$ affection_yuki = 0');
    expect(script).toContain('jump scene_n_s1');
  });

  it('emit maps scene nodes to labels with dialogue/narration/direction', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-scene');
    await renpyTarget.emit(story, { outDir, includeAssets: false, assetSources });

    const script = await readGameFile(outDir, 'script.rpy');
    // scene label
    expect(script).toContain('label scene_n_s1:');
    // direction: bg → scene
    expect(script).toContain('scene assets/backgrounds/classroom.svg');
    // narration
    expect(script).toContain('"夕阳把教室染成橘色，值日表在风里轻轻晃。"');
    // direction: show
    expect(script).toContain('show yuki center normal');
    // dialogue
    expect(script).toContain('yuki "……那个……今天放学，可以陪我去个地方吗？"');
    // jump to next node
    expect(script).toContain('jump scene_n_choice');
  });

  it('emit maps choice nodes to menu: blocks with effects and jumps', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-choice');
    await renpyTarget.emit(story, { outDir, includeAssets: false, assetSources });

    const script = await readGameFile(outDir, 'script.rpy');
    expect(script).toContain('label scene_n_choice:');
    expect(script).toContain('menu:');
    expect(script).toContain('"当然，一起去吧":');
    expect(script).toContain('$ affection_yuki += 1');
    expect(script).toContain('jump scene_n_s2');
    expect(script).toContain('"今天有点事，先回家了":');
  });

  it('emit maps branch nodes to if/elif structure', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-branch');
    await renpyTarget.emit(story, { outDir, includeAssets: false, assetSources });

    const script = await readGameFile(outDir, 'script.rpy');
    expect(script).toContain('label scene_n_branch:');
    expect(script).toContain('if affection_yuki >= 1:');
    expect(script).toContain('jump scene_n_end_good');
    expect(script).toContain('elif affection_yuki < 1:');
    expect(script).toContain('jump scene_n_end_normal');
  });

  it('emit maps setVar ops (set/add/toggle) correctly', async () => {
    const outDir = join(workDir, 'emit-setvar');
    await renpyTarget.emit(setVarStory(), { outDir, includeAssets: false });

    const script = await readGameFile(outDir, 'script.rpy');
    expect(script).toContain('$ gold = 10');
    expect(script).toContain('$ affection_yuki += 1');
    expect(script).toContain('$ flag_met = not flag_met');
    expect(script).toContain('jump scene_n_end');
  });

  it('emit maps ending nodes to return', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-ending');
    await renpyTarget.emit(story, { outDir, includeAssets: false, assetSources });

    const script = await readGameFile(outDir, 'script.rpy');
    expect(script).toContain('label scene_n_end_good:');
    expect(script).toContain('label scene_n_end_normal:');
    // ending nodes → return
    const endGoodIdx = script.indexOf('label scene_n_end_good:');
    const returnAfterGood = script.indexOf('return', endGoodIdx);
    expect(returnAfterGood).toBeGreaterThan(endGoodIdx);
  });

  it('emit generates gui.rpy with project title', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-gui');
    await renpyTarget.emit(story, { outDir, includeAssets: false, assetSources });

    const gui = await readGameFile(outDir, 'gui.rpy');
    expect(gui).toContain('放学后的天台');
    expect(gui).toContain('config.name');
  });

  it('emit copies assets into game/images/ when includeAssets is true', async () => {
    const { story, assetSources } = await compileProject(demoDir);

    const withAssets = join(workDir, 'emit-assets');
    await renpyTarget.emit(story, { outDir: withAssets, includeAssets: true, assetSources });
    // Assets should be in game/images/ subdirectory
    const imagesDir = join(withAssets, 'game', 'images');
    expect((await stat(imagesDir)).isDirectory()).toBe(true);

    const withoutAssets = join(workDir, 'emit-no-assets');
    await renpyTarget.emit(story, { outDir: withoutAssets, includeAssets: false, assetSources });
    await expect(stat(join(withoutAssets, 'game', 'images'))).rejects.toThrow();
  });

  it('emit produces correct output structure for full demo project', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-full');
    const result = await renpyTarget.emit(story, { outDir, includeAssets: true, assetSources });

    expect(result.outputDir).toBe(outDir);
    expect(result.sizeBytes).toBeGreaterThan(0);

    // Verify all expected files exist
    expect((await stat(join(outDir, 'game', 'script.rpy'))).isFile()).toBe(true);
    expect((await stat(join(outDir, 'game', 'characters.rpy'))).isFile()).toBe(true);
    expect((await stat(join(outDir, 'game', 'gui.rpy'))).isFile()).toBe(true);
    expect((await stat(join(outDir, 'game', 'images'))).isDirectory()).toBe(true);
  });
});
