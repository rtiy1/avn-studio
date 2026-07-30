import type { Runtime } from './runtime.js';
import {
  createAudioController,
  PERFORM_CSS,
  playEnter,
  playExit,
  resolveExpressionSrc,
  switchBackground,
} from './perform-renderer.js';
import type {
  ChoiceShownEvent,
  CompiledStory,
  EndedEvent,
  Line,
  LineShownEvent,
  Perform,
} from './types.js';

/**
 * 最小 DOM 渲染器：背景图层、立绘图层、对话框、选项列表、点击推进。
 * 供 exporter 产物（index.html）与编辑器实时预览复用。
 *
 * 支持的舞台指示（direction.note，空格分隔）：
 *   bg <assetPath>                     切换背景
 *   show <characterId> [pos] [expr]    显示立绘（pos: left|center|right，默认 center）
 *   hide <characterId>                 隐藏立绘
 *   showCG <assetPath>                 全屏展示 CG 事件图（点击关闭并推进）
 *   hideCG                             关闭 CG 事件图
 * 对白行的 perform 字段（位置/表情/入退场动画/背景转场/BGM/SFX/CG）由 perform-renderer 执行。
 */

const STYLE_ID = 'avn-player-style';

const CSS = `
.avn-root{position:relative;width:100%;height:100%;min-height:360px;overflow:hidden;background:#000;color:#fff;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;user-select:none}
.avn-bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.avn-portraits{position:absolute;inset:0;pointer-events:none}
.avn-portrait{position:absolute;bottom:0;height:78%;max-width:40%;object-fit:contain;transition:opacity .2s}
.avn-portrait[data-pos="left"]{left:4%}
.avn-portrait[data-pos="center"]{left:50%;transform:translateX(-50%)}
.avn-portrait[data-pos="right"]{right:4%}
.avn-dialog{position:absolute;left:3%;right:3%;bottom:3%;min-height:22%;background:rgba(16,18,28,.82);border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:14px 18px;cursor:pointer;backdrop-filter:blur(4px)}
.avn-name{color:#ffd479;font-weight:600;margin-bottom:6px;min-height:1em}
.avn-text{line-height:1.7;font-size:16px;white-space:pre-wrap}
.avn-text.avn-narration{font-style:italic;color:#cfd6e4}
.avn-choices{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:none;flex-direction:column;gap:12px;min-width:46%}
.avn-choices.avn-visible{display:flex}
.avn-choice{background:rgba(16,18,28,.9);color:#fff;border:1px solid rgba(255,255,255,.35);border-radius:8px;padding:12px 18px;font-size:16px;cursor:pointer;text-align:center}
.avn-choice:hover{background:rgba(80,110,190,.9)}
.avn-ending{position:absolute;inset:0;display:none;align-items:center;justify-content:center;flex-direction:column;gap:10px;background:rgba(0,0,0,.75);font-size:24px;letter-spacing:.2em}
.avn-ending.avn-visible{display:flex}
.avn-ending small{font-size:13px;color:#9aa3b5;letter-spacing:normal}
.avn-aigc{position:absolute;top:8px;right:10px;font-size:11px;color:rgba(255,255,255,.55);pointer-events:none}
`;

/** CG 事件图全屏覆盖层样式：高于背景/立绘/对话框，object-fit contain 完整展示 */
export const CG_CSS = `
.avn-cg{position:absolute;inset:0;z-index:30;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.92);cursor:pointer}
.avn-cg.avn-visible{display:flex}
.avn-cg-img{width:100%;height:100%;object-fit:contain}
`;

export type CgDirective = { action: 'show'; path: string } | { action: 'hide' };

/** 解析 CG 舞台指示：showCG <assetPath> / hideCG；非 CG 指示返回 null */
export function parseCgDirective(note: string): CgDirective | null {
  const [cmd, ...args] = note.trim().split(/\s+/);
  if (cmd === 'showCG' && args[0]) return { action: 'show', path: args[0] };
  if (cmd === 'hideCG') return { action: 'hide' };
  return null;
}

export interface RendererHandle {
  destroy(): void;
}

export function mountRenderer(container: HTMLElement, runtime: Runtime, story: CompiledStory): RendererHandle {
  // 注入样式（幂等），含演出动画关键帧
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS + CG_CSS + PERFORM_CSS;
    document.head.appendChild(style);
  }

  const root = el('div', 'avn-root');
  const bg = el('img', 'avn-bg') as HTMLImageElement;
  bg.alt = '';
  const portraits = el('div', 'avn-portraits');
  const dialog = el('div', 'avn-dialog');
  const nameBox = el('div', 'avn-name');
  const textBox = el('div', 'avn-text');
  dialog.append(nameBox, textBox);
  const choices = el('div', 'avn-choices');
  const cgLayer = el('div', 'avn-cg');
  const cgImg = el('img', 'avn-cg-img') as HTMLImageElement;
  cgImg.alt = 'CG';
  cgLayer.appendChild(cgImg);
  const ending = el('div', 'avn-ending');
  root.append(bg, portraits, dialog, choices, cgLayer, ending);
  if (story.manifest.aigcLabel) {
    const label = el('div', 'avn-aigc');
    label.textContent = '本作品包含 AI 生成内容';
    root.append(label);
  }
  container.appendChild(root);

  const assetUrl = (rel: string): string => story.assets[rel] ?? rel;
  const portraitEls = new Map<string, HTMLImageElement>();
  const audio = createAudioController();
  const assetPaths = Object.keys(story.assets);

  const showPortrait = (characterId: string, pos: string, expression?: string): HTMLImageElement | undefined => {
    const character = story.characters?.[characterId];
    const src = resolveExpressionSrc({
      characterId,
      ...(expression !== undefined ? { expression } : {}),
      ...(character?.portraits !== undefined ? { portraits: character.portraits } : {}),
      assetPaths,
    });
    if (src === undefined) return undefined;
    let img = portraitEls.get(characterId);
    if (!img) {
      img = el('img', 'avn-portrait') as HTMLImageElement;
      img.alt = character?.name ?? characterId;
      portraitEls.set(characterId, img);
      portraits.appendChild(img);
    }
    img.src = assetUrl(src);
    img.dataset['pos'] = pos;
    return img;
  };

  const hidePortrait = (characterId: string): void => {
    portraitEls.get(characterId)?.remove();
    portraitEls.delete(characterId);
  };

  /** 带退场动画的隐藏：先移出索引，动画结束后移除 DOM */
  const exitPortrait = (characterId: string, exit?: string): void => {
    const img = portraitEls.get(characterId);
    portraitEls.delete(characterId);
    if (!img) return;
    playExit(img, exit, () => img.remove());
  };

  // ---- CG 事件图全屏覆盖 ----
  let cgWaiting = false; // showCG 指示展示中：点击关闭后才推进剧情
  const showCg = (path: string): void => {
    cgImg.src = assetUrl(path);
    cgLayer.classList.add('avn-visible');
  };
  const hideCg = (): void => {
    cgLayer.classList.remove('avn-visible');
    cgImg.removeAttribute('src');
  };
  const onCgClick = (ev: Event): void => {
    ev.stopPropagation();
    hideCg();
    if (cgWaiting) {
      cgWaiting = false;
      runtime.next(); // 关闭 CG 回到正常视图并推进
    }
  };
  cgLayer.addEventListener('click', onCgClick);

  /** 执行舞台指示；返回 true 表示需等待用户交互（不自动推进） */
  const applyDirection = (note: string): boolean => {
    const cg = parseCgDirective(note);
    if (cg) {
      if (cg.action === 'show') {
        showCg(cg.path);
        cgWaiting = true;
        return true;
      }
      hideCg();
      return false;
    }
    const [cmd, ...args] = note.trim().split(/\s+/);
    if (cmd === 'bg' && args[0]) {
      bg.src = assetUrl(args[0]);
    } else if (cmd === 'show' && args[0]) {
      const pos = args[1] && ['left', 'center', 'right'].includes(args[1]) ? args[1] : 'center';
      showPortrait(args[0], pos, args[2]);
    } else if (cmd === 'hide' && args[0]) {
      hidePortrait(args[0]);
    }
    // bgm/sfx 等指示改由 perform 字段承担
    return false;
  };

  const applyPerform = (characterId: string, perform?: Perform): void => {
    if (!perform) return;
    if (perform.cg !== undefined) showCg(perform.cg); // 随对白展示，点击 CG 关闭回到正常视图
    if (perform.bg !== undefined) switchBackground(bg, assetUrl(perform.bg), perform.transition);
    if (perform.bgm !== undefined) audio.playBgm(assetUrl(perform.bgm), perform.bgmLoop !== false);
    if (perform.sfx !== undefined) audio.playSfx(assetUrl(perform.sfx));
    if (perform.voice !== undefined) audio.playVoice(assetUrl(perform.voice));
    if (perform.exit !== undefined) {
      exitPortrait(characterId, perform.exit);
      return;
    }
    if (perform.position !== undefined || perform.expression !== undefined || perform.enter !== undefined) {
      const img = showPortrait(characterId, perform.position ?? 'center', perform.expression);
      if (img !== undefined) playEnter(img, perform.enter);
    }
  };

  const renderLine = (line: Line): void => {
    if (line.type === 'direction') {
      const wait = applyDirection(line.note);
      if (!wait) runtime.next(); // 舞台指示默认不等待点击自动推进；showCG 例外
      return;
    }
    if (line.type === 'dialogue') {
      nameBox.textContent = story.characters?.[line.characterId]?.name ?? line.characterId;
      textBox.classList.remove('avn-narration');
      textBox.textContent = line.text;
      applyPerform(line.characterId, line.perform ?? (line.emotion ? { expression: line.emotion } : undefined));
    } else {
      nameBox.textContent = '';
      textBox.classList.add('avn-narration');
      textBox.textContent = line.text;
    }
  };

  const renderChoices = (e: ChoiceShownEvent): void => {
    choices.replaceChildren();
    if (e.prompt) {
      const prompt = el('div', 'avn-choice');
      prompt.style.cursor = 'default';
      prompt.style.borderStyle = 'dashed';
      prompt.textContent = e.prompt;
      choices.appendChild(prompt);
    }
    e.options.forEach((option, index) => {
      const btn = el('button', 'avn-choice');
      btn.textContent = option.text;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        choices.classList.remove('avn-visible');
        runtime.choose(index);
      });
      choices.appendChild(btn);
    });
    choices.classList.add('avn-visible');
  };

  const renderEnding = (e: EndedEvent): void => {
    ending.replaceChildren();
    const title = el('div');
    title.textContent = e.title ?? 'FIN';
    const sub = document.createElement('small');
    sub.textContent = e.endingId ? `ending: ${e.endingId}` : '— 剧终 —';
    ending.append(title, sub);
    ending.classList.add('avn-visible');
  };

  const onLine = (e: unknown): void => renderLine((e as LineShownEvent).line);
  const onChoice = (e: unknown): void => renderChoices(e as ChoiceShownEvent);
  const onEnded = (e: unknown): void => renderEnding(e as EndedEvent);
  runtime.on('lineShown', onLine);
  runtime.on('choiceShown', onChoice);
  runtime.on('ended', onEnded);

  const onClick = (): void => runtime.next(); // 点击推进
  dialog.addEventListener('click', onClick);
  bg.addEventListener('click', onClick);

  return {
    destroy(): void {
      dialog.removeEventListener('click', onClick);
      bg.removeEventListener('click', onClick);
      cgLayer.removeEventListener('click', onCgClick);
      audio.stop();
      root.remove();
    },
  };
}

function el(tag: string, className?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  return node;
}
