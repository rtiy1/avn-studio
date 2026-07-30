import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { validateGraph } from '@avn-studio/core';
import { compileProject, importRenpy, importRenpyFiles, renpyTarget } from '../src/index.js';

const demoDir = fileURLToPath(new URL('../../../examples/demo', import.meta.url));
const workDir = join(tmpdir(), `avn-import-renpy-${process.pid}`);

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

/** 单文件便捷导入 */
function imp(script: string, extra: Record<string, string> = {}) {
  return importRenpyFiles({ 'game/script.rpy': script, ...extra });
}

describe('importRenpyFiles', () => {
  it('label 划分节点链，define Character 映射说话人显示名', () => {
    const r = imp(['define y = Character("小雪", color="#ffffff")', 'label start:', '    y "今天也来天台吗？"', '    return'].join('\n'));
    expect(r.scenes[0]!.lines[0]).toEqual({ type: 'dialogue', characterId: 'y', text: '今天也来天台吗？' });
    expect(r.characters).toContainEqual({ id: 'y', name: '小雪' });
    expect(r.graphs[0]!.nodes.map((n) => n.type)).toEqual(['scene', 'ending']);
  });

  it('裸字符串解析为 narration，带表情的说话行还原 emotion', () => {
    const r = imp(['label start:', '    "放学后的教室。"', '    y happy "嘿嘿。"', '    return'].join('\n'));
    expect(r.scenes[0]!.lines).toEqual([
      { type: 'narration', text: '放学后的教室。' },
      { type: 'dialogue', characterId: 'y', text: '嘿嘿。', emotion: 'happy' },
    ]);
  });

  it('menu 解析为 choice 节点：$ 赋值 → effects、jump → 出边、裸字符串 → prompt', () => {
    const script = [
      'label start:',
      '    menu:',
      '        "要去天台吗？"',
      '        "去":',
      '            $ affection += 1',
      '            jump good',
      '        "回家":',
      '            jump bad',
      'label good:',
      '    return',
      'label bad:',
      '    return',
    ].join('\n');
    const r = imp(script);
    const graph = r.graphs[0]!;
    const choice = graph.nodes.find((n) => n.type === 'choice');
    if (choice?.type !== 'choice') throw new Error('choice node missing');
    expect(choice.prompt).toBe('要去天台吗？');
    expect(choice.options.map((o) => o.text)).toEqual(['去', '回家']);
    expect(choice.options[0]!.effects).toEqual([{ var: 'affection', op: 'add', value: 1 }]);
    for (const option of choice.options) {
      const edge = graph.edges.find((e) => e.id === option.toEdgeId)!;
      expect(edge.from).toBe(choice.id);
      expect(graph.nodes.find((n) => n.id === edge.to)?.type).toBe('ending');
    }
  });

  it('if/elif/else 解析为 branch 节点，Python 布尔语法翻译为领域表达式', () => {
    const script = [
      'label start:',
      '    if affection >= 1 and met:',
      '        jump good',
      '    elif affection == 0 or not met:',
      '        jump normal',
      '    else:',
      '        jump bad',
      'label good:',
      '    return',
      'label normal:',
      '    return',
      'label bad:',
      '    return',
    ].join('\n');
    const r = imp(script);
    const branch = r.graphs[0]!.nodes.find((n) => n.type === 'branch');
    if (branch?.type !== 'branch') throw new Error('branch node missing');
    expect(branch.conditions.map((c) => c.expr)).toEqual([
      'affection >= 1 && met',
      'affection == 0 || !met',
      'true',
    ]);
    expect(validateGraph(r.graphs[0]!).filter((i) => i.kind === 'bad-condition')).toEqual([]);
  });

  it('$ 赋值解析为 setVar 节点（set / += → add / not → toggle）', () => {
    const script = ['label start:', '    $ gold = 10', '    $ gold += 2', '    $ met = not met', '    return'].join('\n');
    const r = imp(script);
    const node = r.graphs[0]!.nodes.find((n) => n.type === 'setVar');
    expect(node).toMatchObject({
      ops: [
        { var: 'gold', op: 'set', value: 10 },
        { var: 'gold', op: 'add', value: 2 },
        { var: 'met', op: 'toggle', value: true },
      ],
    });
  });

  it('jump 解析为 label 之间的边', () => {
    const r = imp(['label start:', '    "第一幕。"', '    jump ending', 'label ending:', '    return'].join('\n'));
    const graph = r.graphs[0]!;
    const first = graph.nodes[0]!;
    expect(first.type).toBe('scene');
    const out = graph.edges.find((e) => e.from === first.id)!;
    expect(graph.nodes.find((n) => n.id === out.to)?.type).toBe('ending');
  });

  it('scene / show / play music / play sound 解析为 direction 并收集资产', () => {
    const script = [
      'label start:',
      '    scene bg classroom with fade',
      '    show yuki normal at center',
      '    play music "audio/theme.ogg" fadein 1.0',
      '    play sound "audio/door.ogg"',
      '    return',
    ].join('\n');
    const r = imp(script);
    expect(r.scenes[0]!.lines).toEqual([
      { type: 'direction', note: 'bg bg classroom' },
      { type: 'direction', note: 'show yuki normal at center' },
      { type: 'direction', note: 'bgm audio/theme.ogg' },
      { type: 'direction', note: 'sfx audio/door.ogg' },
    ]);
    expect(r.assets).toEqual(['bg', 'yuki', 'audio/theme.ogg', 'audio/door.ogg']);
  });

  it('return 解析为 ending 节点', () => {
    const r = imp('label start:\n    return');
    expect(r.graphs[0]!.nodes).toHaveLength(1);
    expect(r.graphs[0]!.nodes[0]!.type).toBe('ending');
  });

  it('default 声明变量定义（类型与初始值取自字面量）', () => {
    const r = imp(['default gold = 100', 'default met = False', 'label start:', '    $ gold += 1', '    return'].join('\n'));
    expect(r.graphs[0]!.variables).toContainEqual({ name: 'gold', type: 'number', initial: 100 });
    expect(r.graphs[0]!.variables).toContainEqual({ name: 'met', type: 'bool', initial: false });
  });

  it('label 未收束时按 Ren\'Py 语义顺流到下一个 label', () => {
    const r = imp(['label start:', '    "第一幕。"', 'label second:', '    return'].join('\n'));
    const graph = r.graphs[0]!;
    expect(validateGraph(graph).filter((i) => i.level === 'error')).toEqual([]);
    const first = graph.nodes[0]!;
    const out = graph.edges.find((e) => e.from === first.id)!;
    expect(graph.nodes.find((n) => n.id === out.to)?.type).toBe('ending');
  });

  it('init python 块 / 任意 Python 表达式记入 report.skipped', () => {
    const script = [
      'init python:',
      '    store.x = build_complex_thing()',
      '    register_something()',
      'label start:',
      '    $ renpy.pause(1.0)',
      '    return',
    ].join('\n');
    const r = imp(script);
    expect(r.report.skipped.some((s) => s.line === 1 && s.reason.includes("不支持的 Ren'Py 块：init"))).toBe(true);
    expect(r.report.skipped.some((s) => s.content === '$ renpy.pause(1.0)' && s.reason === '不支持的 Python 表达式')).toBe(true);
  });

  it('screen / image / voice 等语句跳过且不误判为对白', () => {
    const script = [
      'image bg classroom = "classroom.png"',
      'label start:',
      '    voice "v01.ogg"',
      '    "旁白。"',
      '    return',
      'screen quick_menu():',
      '    textbutton _("Skip")',
    ].join('\n');
    const r = imp(script);
    expect(r.report.skipped.map((s) => s.line).sort((a, b) => a - b)).toEqual([1, 3, 6]);
    expect(r.characters).toEqual([]);
    expect(r.scenes[0]!.lines).toEqual([{ type: 'narration', text: '旁白。' }]);
  });

  it('缺失的 jump 目标回填占位结局节点并给出 warning', () => {
    const r = imp(['label start:', '    "第一幕。"', '    jump ghost'].join('\n'));
    expect(r.report.warnings.some((w) => w.includes('ghost'))).toBe(true);
    expect(r.graphs[0]!.nodes.some((n) => n.id === 'n_missing_ghost')).toBe(true);
  });

  it('完整 fixture：导出 demo 再导入，结构完整且 skipped 仅剩 gui 骨架定义', async () => {
    const { story } = await compileProject(demoDir);
    const outDir = join(workDir, 'roundtrip');
    await renpyTarget.emit(story, { outDir, includeAssets: false });
    const r = await importRenpy(outDir);

    expect(r.project.title).toBe('放学后的天台'); // gui.rpy 的 define config.name
    expect(r.report.skipped.every((s) => s.file === 'gui.rpy')).toBe(true);
    const graph = r.graphs[0]!;
    const types = graph.nodes.map((n) => n.type);
    expect(types).toContain('scene');
    expect(types).toContain('choice');
    expect(types).toContain('branch');
    expect(types.filter((t) => t === 'ending').length).toBeGreaterThanOrEqual(2);
    expect(types[0]).toBe('setVar'); // label start 的变量初始化
    expect(graph.variables.map((v) => v.name)).toContain('affection_yuki');
    expect(validateGraph(graph).filter((i) => i.level === 'error')).toEqual([]);
    expect(r.characters).toContainEqual({ id: 'yuki', name: story.characters!.yuki!.name });
  });
});
