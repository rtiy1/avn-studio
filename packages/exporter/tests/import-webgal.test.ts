import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { validateGraph } from '@avn-studio/core';
import {
  compileProject,
  detectEngine,
  detectEngineFromPaths,
  importWebGAL,
  importWebGALFiles,
  webgalTarget,
} from '../src/index.js';

const demoDir = fileURLToPath(new URL('../../../examples/demo', import.meta.url));
const workDir = join(tmpdir(), `avn-import-webgal-${process.pid}`);

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

/** 单文件便捷导入（附最小 config.json） */
function imp(script: string, extra: Record<string, string> = {}) {
  return importWebGALFiles({
    'game/main.txt': script,
    'game/config.json': '{"name":"测试工程"}',
    ...extra,
  });
}

describe('importWebGALFiles', () => {
  it('「角色:文本;」解析为 dialogue 并登记角色卡', () => {
    const r = imp('雪:今天也来天台吗？;\nend;');
    expect(r.scenes[0]!.lines[0]).toEqual({ type: 'dialogue', characterId: '雪', text: '今天也来天台吗？' });
    expect(r.characters).toContainEqual({ id: '雪', name: '雪' });
    expect(r.project.title).toBe('测试工程');
  });

  it('纯文本行解析为 narration', () => {
    const r = imp('放学后的教室，只剩下我们两个人。;\nend;');
    expect(r.scenes[0]!.lines[0]).toEqual({ type: 'narration', text: '放学后的教室，只剩下我们两个人。' });
  });

  it('changeBg / changeFigure / bgm / playEffect 解析为 direction 并收集资产', () => {
    const r = imp(['changeBg:bg/classroom.png;', 'changeFigure:yuki_normal.png -center;', 'bgm:theme.mp3;', 'playEffect:door.wav;', 'end;'].join('\n'));
    expect(r.scenes[0]!.lines).toEqual([
      { type: 'direction', note: 'bg bg/classroom.png' },
      { type: 'direction', note: 'changeFigure yuki_normal.png -center' },
      { type: 'direction', note: 'bgm theme.mp3' },
      { type: 'direction', note: 'sfx door.wav' },
    ]);
    expect(r.assets).toEqual(['bg/classroom.png', 'yuki_normal.png', 'theme.mp3', 'door.wav']);
  });

  it('setVar 解析为 setVar 节点（set / v+n → add / !v → toggle）并推导变量定义', () => {
    const r = imp(['setVar:gold=10;', 'setVar:gold=gold+2;', 'setVar:met=!met;', 'end;'].join('\n'));
    const graph = r.graphs[0]!;
    const node = graph.nodes.find((n) => n.type === 'setVar');
    expect(node).toMatchObject({
      ops: [
        { var: 'gold', op: 'set', value: 10 },
        { var: 'gold', op: 'add', value: 2 },
        { var: 'met', op: 'toggle', value: true },
      ],
    });
    expect(graph.variables).toEqual([
      { name: 'gold', type: 'number', initial: 0 },
      { name: 'met', type: 'bool', initial: false },
    ]);
  });

  it('choose 解析为 choice 节点，选项各连一条边到目标文件入口', () => {
    const r = imp('要去天台吗？;\nchoose:去:a.txt|不去:b.txt;', {
      'game/a.txt': 'end;',
      'game/b.txt': 'end;',
    });
    const graph = r.graphs[0]!;
    const choice = graph.nodes.find((n) => n.type === 'choice');
    expect(choice).toBeDefined();
    if (choice?.type !== 'choice') throw new Error('unreachable');
    expect(choice.options.map((o) => o.text)).toEqual(['去', '不去']);
    for (const option of choice.options) {
      const edge = graph.edges.find((e) => e.id === option.toEdgeId)!;
      expect(edge.from).toBe(choice.id);
      expect(graph.nodes.find((n) => n.id === edge.to)?.type).toBe('ending');
    }
  });

  it('changeScene 解析为跨文件边', () => {
    const r = imp('第一幕结束了。;\nchangeScene:next.txt;', { 'game/next.txt': '尾声。;\nend;' });
    const graph = r.graphs[0]!;
    const [first] = graph.nodes;
    expect(first!.type).toBe('scene');
    const out = graph.edges.find((e) => e.from === first!.id)!;
    const target = graph.nodes.find((n) => n.id === out.to)!;
    expect(target.type).toBe('scene');
    expect(r.scenes.find((s) => s.id === (target.type === 'scene' ? target.sceneId : ''))?.lines[0]).toEqual({
      type: 'narration',
      text: '尾声。',
    });
  });

  it('jumpLabel -when 解析为 branch 节点（连续多行合并）', () => {
    const r = imp('jumpLabel:a.txt -when=affection>=1;\njumpLabel:b.txt -when=affection<1;', {
      'game/a.txt': 'end;',
      'game/b.txt': 'end;',
    });
    const graph = r.graphs[0]!;
    const branch = graph.nodes.find((n) => n.type === 'branch');
    if (branch?.type !== 'branch') throw new Error('branch node missing');
    expect(branch.conditions.map((c) => c.expr)).toEqual(['affection>=1', 'affection<1']);
    for (const rule of branch.conditions) {
      expect(graph.edges.find((e) => e.id === rule.toEdgeId)?.from).toBe(branch.id);
    }
  });

  it('end 解析为 ending 节点', () => {
    const r = imp('end;');
    expect(r.graphs[0]!.nodes).toHaveLength(1);
    expect(r.graphs[0]!.nodes[0]!.type).toBe('ending');
  });

  it('不支持的指令逐行记入 report.skipped（带文件与行号）', () => {
    const r = imp('雪:你好;\nintro:欢迎|来到游戏;\nunlockCg:cg1.png;\npixiPerform:rain;\nend;');
    expect(r.report.skipped).toHaveLength(3);
    expect(r.report.skipped[0]).toMatchObject({ file: 'main.txt', line: 2, reason: '不支持的 WebGAL 指令：intro' });
    expect(r.report.skipped.map((s) => s.content)).toEqual(['intro:欢迎|来到游戏;', 'unlockCg:cg1.png;', 'pixiPerform:rain;']);
  });

  it('start.txt 仅含 changeScene 时作为入口透传（nodes[0] 为目标文件首节点）', () => {
    const r = imp('雪:正片开始;\nend;', { 'game/start.txt': 'changeScene:main.txt;' });
    const graph = r.graphs[0]!;
    expect(graph.nodes[0]!.type).toBe('scene');
    expect(validateGraph(graph).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('缺失的跳转目标回填占位结局节点并给出 warning', () => {
    const r = imp('第一幕。;\nchangeScene:ghost.txt;');
    expect(r.report.warnings.some((w) => w.includes('ghost.txt'))).toBe(true);
    expect(r.graphs[0]!.nodes.some((n) => n.id === 'n_missing_ghost')).toBe(true);
  });

  it('完整 fixture：导出 demo 再导入，结构完整且无 skipped', async () => {
    const { story } = await compileProject(demoDir);
    const outDir = join(workDir, 'roundtrip');
    await webgalTarget.emit(story, { outDir, includeAssets: false });
    const r = await importWebGAL(outDir);

    expect(r.project.title).toBe('放学后的天台');
    expect(r.report.skipped).toEqual([]);
    const graph = r.graphs[0]!;
    const types = graph.nodes.map((n) => n.type);
    expect(types).toContain('scene');
    expect(types).toContain('choice');
    expect(types).toContain('branch');
    expect(types.filter((t) => t === 'ending').length).toBeGreaterThanOrEqual(2);
    expect(graph.nodes[0]!.type).toBe('scene'); // start.txt 透传到入口场景
    expect(graph.variables.map((v) => v.name)).toContain('affection_yuki');
    expect(validateGraph(graph).filter((i) => i.level === 'error')).toEqual([]);
    // 对白与角色随剧本还原
    expect(r.characters!.some((c) => c.name === story.characters!.yuki!.name)).toBe(true);
  });
});

describe('detectEngine', () => {
  it('game/*.txt + config.json 识别为 webgal', async () => {
    const dir = join(workDir, 'detect-webgal');
    await mkdir(join(dir, 'game'), { recursive: true });
    await writeFile(join(dir, 'game', 'start.txt'), 'end;\n', 'utf8');
    await writeFile(join(dir, 'game', 'config.json'), '{"name":"x"}', 'utf8');
    expect(await detectEngine(dir)).toBe('webgal');
  });

  it('存在 .rpy 识别为 renpy', async () => {
    const dir = join(workDir, 'detect-renpy');
    await mkdir(join(dir, 'game'), { recursive: true });
    await writeFile(join(dir, 'game', 'script.rpy'), 'label start:\n    return\n', 'utf8');
    expect(await detectEngine(dir)).toBe('renpy');
  });

  it('其余目录识别为 unknown', async () => {
    const dir = join(workDir, 'detect-unknown');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'readme.md'), 'hello', 'utf8');
    expect(await detectEngine(dir)).toBe('unknown');
  });

  it('detectEngineFromPaths：webgal 需同时具备脚本与 config.json', () => {
    expect(detectEngineFromPaths(['game/start.txt', 'game/config.json'])).toBe('webgal');
    expect(detectEngineFromPaths(['game/start.txt'])).toBe('unknown');
    expect(detectEngineFromPaths(['proj/game/script.rpy'])).toBe('renpy');
  });
});
