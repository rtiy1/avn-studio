import type { Runtime } from './runtime.js';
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
 * 其余指示（bgm/sfx 等）当前忽略。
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

export interface RendererHandle {
  destroy(): void;
}

export function mountRenderer(container: HTMLElement, runtime: Runtime, story: CompiledStory): RendererHandle {
  // 注入样式（幂等）
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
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
  const ending = el('div', 'avn-ending');
  root.append(bg, portraits, dialog, choices, ending);
  if (story.manifest.aigcLabel) {
    const label = el('div', 'avn-aigc');
    label.textContent = '本作品包含 AI 生成内容';
    root.append(label);
  }
  container.appendChild(root);

  const assetUrl = (rel: string): string => story.assets[rel] ?? rel;
  const portraitEls = new Map<string, HTMLImageElement>();

  const showPortrait = (characterId: string, pos: string, expression?: string): void => {
    const character = story.characters?.[characterId];
    const src = character?.portraits?.[expression ?? 'normal'] ?? Object.values(character?.portraits ?? {})[0];
    if (!src) return;
    let img = portraitEls.get(characterId);
    if (!img) {
      img = el('img', 'avn-portrait') as HTMLImageElement;
      img.alt = character?.name ?? characterId;
      portraitEls.set(characterId, img);
      portraits.appendChild(img);
    }
    img.src = assetUrl(src);
    img.dataset['pos'] = pos;
  };

  const hidePortrait = (characterId: string): void => {
    portraitEls.get(characterId)?.remove();
    portraitEls.delete(characterId);
  };

  const applyDirection = (note: string): void => {
    const [cmd, ...args] = note.trim().split(/\s+/);
    if (cmd === 'bg' && args[0]) {
      bg.src = assetUrl(args[0]);
    } else if (cmd === 'show' && args[0]) {
      const pos = args[1] && ['left', 'center', 'right'].includes(args[1]) ? args[1] : 'center';
      showPortrait(args[0], pos, args[2]);
    } else if (cmd === 'hide' && args[0]) {
      hidePortrait(args[0]);
    }
    // bgm/sfx 等指示暂不处理
  };

  const applyPerform = (characterId: string, perform?: Perform): void => {
    if (!perform) return;
    if (perform.exit !== undefined) {
      hidePortrait(characterId);
      return;
    }
    if (perform.position !== undefined || perform.expression !== undefined || perform.enter !== undefined) {
      showPortrait(characterId, perform.position ?? 'center', perform.expression);
    }
  };

  const renderLine = (line: Line): void => {
    if (line.type === 'direction') {
      applyDirection(line.note);
      runtime.next(); // 舞台指示不等待点击，自动推进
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
      root.remove();
    },
  };
}

function el(tag: string, className?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  return node;
}
