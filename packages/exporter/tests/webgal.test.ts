import { readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { CompiledStory } from '@avn-studio/player';
import { compileProject, webgalTarget } from '../src/index.js';

const demoDir = fileURLToPath(new URL('../../../examples/demo', import.meta.url));
const workDir = join(tmpdir(), `avn-webgal-test-${process.pid}`);

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

async function readGameFile(outDir: string, file: string): Promise<string> {
  return readFile(join(outDir, 'game', file), 'utf8');
}

/** 含 setVar 节点的最小 fixture（demo 图中没有 setVar 节点） */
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

describe('webgalTarget', () => {
  it('has stable id and displayName', () => {
    expect(webgalTarget.id).toBe('webgal');
    expect(webgalTarget.displayName.length).toBeGreaterThan(0);
  });

  it('validate passes the compiled demo story', async () => {
    const { story } = await compileProject(demoDir);
    expect(webgalTarget.validate(story)).toEqual([]);
  });

  it('validate rejects a scene node whose scene script is not inlined', async () => {
    const { story } = await compileProject(demoDir);
    const graph = story.graphs.ch01!;
    const broken: CompiledStory = {
      ...story,
      graphs: { ch01: { ...graph, scenes: { s2: graph.scenes.s2! } } },
    };
    const issues = webgalTarget.validate(broken);
    expect(issues).toEqual([{ level: 'error', kind: 'dangling-edge', nodeId: 'n_s1' }]);
  });

  it('validate warns when a character name contains WebGAL delimiter characters', async () => {
    const { story } = await compileProject(demoDir);
    const broken: CompiledStory = {
      ...story,
      characters: { yuki: { ...story.characters!.yuki!, name: '小雪:酱' } },
    };
    const issues = webgalTarget.validate(broken);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ level: 'warning', kind: 'target-compat' });
  });

  it('emit writes game/config.json with title and start.txt jumping to the entry node', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-basic');
    const result = await webgalTarget.emit(story, { outDir, includeAssets: true, assetSources });

    expect(result.outputDir).toBe(outDir);
    expect(result.sizeBytes).toBeGreaterThan(0);

    const config = JSON.parse(await readGameFile(outDir, 'config.json'));
    expect(config).toEqual({ name: '放学后的天台', description: '' });
    expect(await readGameFile(outDir, 'start.txt')).toBe('changeScene:scene_n_s1.txt;\n');
  });

  it('emit writes one scene .txt per graph node', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-files');
    await webgalTarget.emit(story, { outDir, includeAssets: false, assetSources });

    for (const node of story.graphs.ch01!.nodes) {
      const file = join(outDir, 'game', `scene_${node.id}.txt`);
      expect((await stat(file)).isFile(), `${file} should exist`).toBe(true);
    }
  });

  it('emit maps dialogue/narration/direction lines and appends changeScene', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-scene');
    await webgalTarget.emit(story, { outDir, includeAssets: false, assetSources });

    const s1 = await readGameFile(outDir, 'scene_n_s1.txt');
    expect(s1).toContain('changeBg:assets/backgrounds/classroom.svg;');
    expect(s1).toContain('夕阳把教室染成橘色，值日表在风里轻轻晃。;');
    expect(s1).toContain('changeFigure:assets/portraits/yuki_normal.svg -center;');
    expect(s1).toContain('小雪:……那个……今天放学，可以陪我去个地方吗？;');
    expect(s1.trimEnd().endsWith('changeScene:scene_n_choice.txt;')).toBe(true);
  });

  it('emit maps a choice node to choose (effects routed via an intermediate setVar file)', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-choice');
    await webgalTarget.emit(story, { outDir, includeAssets: false, assetSources });

    const choice = await readGameFile(outDir, 'scene_n_choice.txt');
    expect(choice.trim()).toBe(
      'choose:当然，一起去吧:scene_n_choice_opt0.txt|今天有点事，先回家了:scene_n_s2.txt;',
    );
    const opt0 = await readGameFile(outDir, 'scene_n_choice_opt0.txt');
    expect(opt0.trim().split('\n')).toEqual([
      'setVar:affection_yuki=affection_yuki+1;',
      'changeScene:scene_n_s2.txt;',
    ]);
  });

  it('emit maps a branch node to jumpLabel lines with -when conditions', async () => {
    const { story, assetSources } = await compileProject(demoDir);
    const outDir = join(workDir, 'emit-branch');
    await webgalTarget.emit(story, { outDir, includeAssets: false, assetSources });

    const branch = await readGameFile(outDir, 'scene_n_branch.txt');
    expect(branch.trim().split('\n')).toEqual([
      'jumpLabel:scene_n_end_good.txt -when=affection_yuki>=1;',
      'jumpLabel:scene_n_end_normal.txt -when=affection_yuki<1;',
    ]);
  });

  it('emit maps setVar ops (set/add/toggle) and ending nodes', async () => {
    const outDir = join(workDir, 'emit-setvar');
    await webgalTarget.emit(setVarStory(), { outDir, includeAssets: false });

    const set = await readGameFile(outDir, 'scene_n_set.txt');
    expect(set.trim().split('\n')).toEqual([
      'setVar:gold=10;',
      'setVar:affection_yuki=affection_yuki+1;',
      'setVar:flag_met=!flag_met;',
      'changeScene:scene_n_end.txt;',
    ]);
    expect((await readGameFile(outDir, 'scene_n_end.txt')).trim()).toBe('end;');
  });

  it('emit copies assets only when includeAssets is true', async () => {
    const { story, assetSources } = await compileProject(demoDir);

    const withAssets = join(workDir, 'emit-assets');
    await webgalTarget.emit(story, { outDir: withAssets, includeAssets: true, assetSources });
    expect((await stat(join(withAssets, 'assets/backgrounds/rooftop.svg'))).isFile()).toBe(true);

    const withoutAssets = join(workDir, 'emit-no-assets');
    await webgalTarget.emit(story, { outDir: withoutAssets, includeAssets: false, assetSources });
    await expect(stat(join(withoutAssets, 'assets'))).rejects.toThrow();
  });
});
