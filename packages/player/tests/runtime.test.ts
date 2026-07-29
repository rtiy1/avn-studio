import { describe, it, expect } from 'vitest';
import { createRuntime } from '../src/runtime.js';
import { MemorySaveStorage } from '../src/save.js';
import type { ChoiceShownEvent, CompiledStory, EndedEvent, LineShownEvent } from '../src/types.js';

/** 内联最小故事：scene → choice → setVar → scene → branch → 2 endings */
function makeStory(): CompiledStory {
  return {
    manifest: { title: '测试剧', version: '1.0.0', entryChapter: 'ch01', aigcLabel: true },
    graphs: {
      ch01: {
        chapterId: 'ch01',
        nodes: [
          { id: 'n1', type: 'scene', sceneId: 's1' },
          {
            id: 'n2',
            type: 'choice',
            prompt: '要一起回家吗？',
            options: [
              { text: '一起走', effects: [{ var: 'affection.yuki', op: 'add', value: 1 }], toEdgeId: 'e2a' },
              { text: '先走一步', effects: [], toEdgeId: 'e2b' },
            ],
          },
          { id: 'nv', type: 'setVar', ops: [{ var: 'metYuki', op: 'toggle', value: true }] },
          { id: 'n3', type: 'scene', sceneId: 's2' },
          {
            id: 'n4',
            type: 'branch',
            conditions: [
              { expr: 'affection.yuki >= 1 && metYuki', toEdgeId: 'e4a' },
              { expr: 'affection.yuki < 1', toEdgeId: 'e4b' },
            ],
          },
          { id: 'n5', type: 'ending', endingId: 'good', title: '好结局' },
          { id: 'n6', type: 'ending', endingId: 'normal', title: '普通结局' },
        ],
        edges: [
          { id: 'e1', from: 'n1', to: 'n2' },
          { id: 'e2a', from: 'n2', to: 'nv' },
          { id: 'e2b', from: 'n2', to: 'nv' },
          { id: 'ev', from: 'nv', to: 'n3' },
          { id: 'e3', from: 'n3', to: 'n4' },
          { id: 'e4a', from: 'n4', to: 'n5' },
          { id: 'e4b', from: 'n4', to: 'n6' },
        ],
        variables: [
          { name: 'affection.yuki', type: 'number', initial: 0 },
          { name: 'metYuki', type: 'bool', initial: false },
        ],
        scenes: {
          s1: {
            id: 's1',
            title: '教室',
            lines: [
              { type: 'direction', note: 'bg assets/backgrounds/classroom.svg' },
              { type: 'narration', text: '放学后的教室，只剩下我们两个人。' },
              { type: 'dialogue', characterId: 'yuki', text: '今天……可以陪我一下吗？', emotion: 'shy' },
            ],
          },
          s2: {
            id: 's2',
            title: '天台',
            lines: [{ type: 'dialogue', characterId: 'yuki', text: '到天台了呢。' }],
          },
        },
      },
    },
    assets: {},
  };
}

/** 收集事件的辅助器 */
function instrument(runtime: ReturnType<typeof createRuntime>) {
  const lines: LineShownEvent[] = [];
  const choicesShown: ChoiceShownEvent[] = [];
  const endings: EndedEvent[] = [];
  runtime.on('lineShown', (e) => lines.push(e as LineShownEvent));
  runtime.on('choiceShown', (e) => choicesShown.push(e as ChoiceShownEvent));
  runtime.on('ended', (e) => endings.push(e as EndedEvent));
  return { lines, choicesShown, endings };
}

describe('PlayerRuntime full playthrough', () => {
  it('walks scene → choice(good) → setVar → scene → branch → good ending', () => {
    const runtime = createRuntime();
    const events = instrument(runtime);
    runtime.load(makeStory());
    runtime.start();

    // 场景 s1 第 1 行（direction）
    expect(events.lines).toHaveLength(1);
    expect(events.lines[0]!.line.type).toBe('direction');
    runtime.next(); // → 旁白
    runtime.next(); // → 对白
    expect(events.lines).toHaveLength(3);
    expect(events.lines[2]!.line).toMatchObject({ type: 'dialogue', characterId: 'yuki' });

    // 场景播完 → choice
    runtime.next();
    expect(events.choicesShown).toHaveLength(1);
    expect(events.choicesShown[0]!.options.map((o) => o.text)).toEqual(['一起走', '先走一步']);

    // 等待选择时 next() 无效
    runtime.next();
    expect(events.lines).toHaveLength(3);

    // 选择「一起走」：affection.yuki +1；随后 setVar 翻转 metYuki
    runtime.choose(0);
    expect(runtime.state.vars['affection.yuki']).toBe(1);
    expect(runtime.state.vars['metYuki']).toBe(true);

    // 已进入场景 s2 第 1 行
    expect(events.lines).toHaveLength(4);
    expect(events.lines[3]!.sceneId).toBe('s2');

    // s2 播完 → branch 命中第一条 → good ending
    runtime.next();
    expect(events.endings).toHaveLength(1);
    expect(events.endings[0]).toEqual({ nodeId: 'n5', endingId: 'good', title: '好结局' });

    // 结束后 next() 无效
    runtime.next();
    expect(events.endings).toHaveLength(1);
  });

  it('reaches normal ending when declining the choice', () => {
    const runtime = createRuntime();
    const events = instrument(runtime);
    runtime.load(makeStory());
    runtime.start();
    runtime.next();
    runtime.next();
    runtime.next(); // → choice
    runtime.choose(1); // 先走一步：无好感度
    expect(runtime.state.vars['affection.yuki']).toBe(0);
    runtime.next(); // s2 播完 → branch → normal
    expect(events.endings[0]).toMatchObject({ endingId: 'normal' });
  });

  it('records history of lines and choices', () => {
    const runtime = createRuntime();
    runtime.load(makeStory());
    runtime.start();
    runtime.next();
    runtime.next();
    runtime.next();
    runtime.choose(0);
    const history = runtime.state.history;
    expect(history.filter((h) => h.line).length).toBe(4); // s1×3 + s2×1
    expect(history.find((h) => h.choiceText)).toMatchObject({ nodeId: 'n2', choiceText: '一起走' });
  });

  it('supports start(fromNodeId) for editor preview', () => {
    const runtime = createRuntime();
    const events = instrument(runtime);
    runtime.load(makeStory());
    runtime.start('n3'); // 从 s2 直接开始
    expect(events.lines[0]!.sceneId).toBe('s2');
    // 变量按初始值重置：branch 走 affection.yuki < 1 → normal
    runtime.next();
    expect(events.endings[0]).toMatchObject({ endingId: 'normal' });
  });

  it('save/load roundtrip restores node, line, vars and history via pure JSON', () => {
    const storage = new MemorySaveStorage();
    const runtime = createRuntime({ storage });
    runtime.load(makeStory());
    runtime.start();
    runtime.next();
    runtime.next();
    runtime.next(); // 停在 choice
    runtime.choose(0); // 进入 s2 第 1 行

    const data = runtime.save(3);
    expect(data.version).toBe(1);
    expect(data.nodeId).toBe('n3');
    expect(data.vars['affection.yuki']).toBe(1);
    // 纯 JSON：可无损序列化
    expect(JSON.parse(JSON.stringify(data))).toEqual(data);

    // 新运行时读档（模拟重开页面）
    const runtime2 = createRuntime({ storage });
    const events2 = instrument(runtime2);
    runtime2.load(makeStory());
    runtime2.load(3);
    // 读档重放当前行（s2 第 1 行），不重复写历史
    expect(events2.lines).toHaveLength(1);
    expect(events2.lines[0]!.sceneId).toBe('s2');
    expect(runtime2.state.vars['metYuki']).toBe(true);
    expect(runtime2.state.history).toEqual(data.history);

    // 从读档点继续走到 good ending
    runtime2.next();
    expect(events2.endings[0]).toMatchObject({ endingId: 'good' });
  });

  it('loading an empty slot throws', () => {
    const runtime = createRuntime();
    runtime.load(makeStory());
    expect(() => runtime.load(42)).toThrow(/empty/);
  });

  it('saving while waiting at a choice restores the choice on load', () => {
    const storage = new MemorySaveStorage();
    const runtime = createRuntime({ storage });
    runtime.load(makeStory());
    runtime.start();
    runtime.next();
    runtime.next();
    runtime.next(); // choiceShown
    runtime.save(1);

    const runtime2 = createRuntime({ storage });
    const events2 = instrument(runtime2);
    runtime2.load(makeStory());
    runtime2.load(1);
    expect(events2.choicesShown).toHaveLength(1); // 读档后重新弹出选项
    runtime2.choose(1);
    runtime2.next();
    expect(events2.endings[0]).toMatchObject({ endingId: 'normal' });
  });
});
