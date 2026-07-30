/**
 * 演出渲染工具：Perform 字段 → CSS 动画 / 背景转场 / 音频（技术方案 §3.2）。
 * 零依赖（纯 DOM API + CSS），被 renderer.ts 调用；纯函数部分可在 node 环境单测。
 *
 * 支持的演出效果：
 *   enter      none | fadeIn | slideLeft | slideRight | bounce
 *   exit       none | fadeOut | slideLeft | slideRight
 *   transition instant | fade | dissolve（背景切换转场）
 *   bgm        循环/单次播放（bgmLoop 缺省视为循环）
 *   sfx        单次播放
 * 未知取值一律退化为无动画（向后兼容自由字符串）。
 */

export const ENTER_ANIMATIONS = ['none', 'fadeIn', 'slideLeft', 'slideRight', 'bounce'] as const;
export const EXIT_ANIMATIONS = ['none', 'fadeOut', 'slideLeft', 'slideRight'] as const;
export const BG_TRANSITIONS = ['instant', 'fade', 'dissolve'] as const;

export const PERFORM_STYLE_ID = 'avn-perform-style';

/**
 * 关键帧动画样式。立绘基础定位里 center 依赖 transform:translateX(-50%)，
 * 因此关键帧统一以 --avn-tx 变量为基准位移，避免动画覆盖定位 transform。
 */
export const PERFORM_CSS = `
.avn-portrait{--avn-tx:0%}
.avn-portrait[data-pos="center"]{--avn-tx:-50%}
@keyframes avn-enter-fade{from{opacity:0}to{opacity:1}}
@keyframes avn-enter-slide-left{from{transform:translateX(calc(var(--avn-tx) - 100%));opacity:0}to{transform:translateX(var(--avn-tx));opacity:1}}
@keyframes avn-enter-slide-right{from{transform:translateX(calc(var(--avn-tx) + 100%));opacity:0}to{transform:translateX(var(--avn-tx));opacity:1}}
@keyframes avn-enter-bounce{0%{transform:translateX(var(--avn-tx)) translateY(28px);opacity:0}60%{transform:translateX(var(--avn-tx)) translateY(-10px);opacity:1}100%{transform:translateX(var(--avn-tx)) translateY(0)}}
@keyframes avn-exit-fade{from{opacity:1}to{opacity:0}}
@keyframes avn-exit-slide-left{from{transform:translateX(var(--avn-tx));opacity:1}to{transform:translateX(calc(var(--avn-tx) - 100%));opacity:0}}
@keyframes avn-exit-slide-right{from{transform:translateX(var(--avn-tx));opacity:1}to{transform:translateX(calc(var(--avn-tx) + 100%));opacity:0}}
.avn-anim-enter-fade{animation:avn-enter-fade .35s ease-out both}
.avn-anim-enter-slide-left{animation:avn-enter-slide-left .35s ease-out both}
.avn-anim-enter-slide-right{animation:avn-enter-slide-right .35s ease-out both}
.avn-anim-enter-bounce{animation:avn-enter-bounce .5s ease-out both}
.avn-anim-exit-fade{animation:avn-exit-fade .3s ease-in both}
.avn-anim-exit-slide-left{animation:avn-exit-slide-left .35s ease-in both}
.avn-anim-exit-slide-right{animation:avn-exit-slide-right .35s ease-in both}
.avn-bg-overlay{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0}
`;

const ENTER_CLASS: Record<string, string> = {
  fadeIn: 'avn-anim-enter-fade',
  slideLeft: 'avn-anim-enter-slide-left',
  slideRight: 'avn-anim-enter-slide-right',
  bounce: 'avn-anim-enter-bounce',
};

const EXIT_CLASS: Record<string, string> = {
  fadeOut: 'avn-anim-exit-fade',
  slideLeft: 'avn-anim-exit-slide-left',
  slideRight: 'avn-anim-exit-slide-right',
};

const ALL_ANIM_CLASSES = [...Object.values(ENTER_CLASS), ...Object.values(EXIT_CLASS)];

/** 入场动画 → CSS class；none / 未知取值 → null（不加动画） */
export function enterClass(name?: string): string | null {
  return name !== undefined ? (ENTER_CLASS[name] ?? null) : null;
}

/** 退场动画 → CSS class；none / 未知取值 → null（立即移除） */
export function exitClass(name?: string): string | null {
  return name !== undefined ? (EXIT_CLASS[name] ?? null) : null;
}

/** 背景转场时长（ms）：instant / 未知取值 = 0（直切） */
export function bgTransitionMs(transition?: string): number {
  if (transition === 'fade') return 400;
  if (transition === 'dissolve') return 900;
  return 0;
}

/**
 * 表情差分 → 立绘资产路径。
 * 优先角色卡 portraits 映射；缺失时按 `<characterId>_<expression>.<ext>` 文件名约定
 * 在资产索引中兜底匹配；再退化到 normal / 首个立绘。
 */
export function resolveExpressionSrc(opts: {
  characterId: string;
  expression?: string;
  portraits?: Record<string, string>;
  assetPaths?: string[];
}): string | undefined {
  const { characterId, expression, portraits, assetPaths } = opts;
  if (expression !== undefined) {
    const mapped = portraits?.[expression];
    if (mapped !== undefined) return mapped;
    const conventional = assetPaths?.find((p) => {
      const file = p.slice(p.lastIndexOf('/') + 1);
      return file.startsWith(`${characterId}_${expression}.`);
    });
    if (conventional !== undefined) return conventional;
  }
  return portraits?.['normal'] ?? Object.values(portraits ?? {})[0];
}

/** 播放入场动画（动画结束后移除 class，保持元素干净可重复触发） */
export function playEnter(el: HTMLElement, enter?: string): void {
  el.classList.remove(...ALL_ANIM_CLASSES);
  const cls = enterClass(enter);
  if (cls === null) return;
  void el.offsetWidth; // 强制 reflow 以重启同名动画
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

/**
 * 播放退场动画后回调（none/未知立即回调）。
 * animationend 可能因元素不可见等原因不触发，setTimeout 兜底且保证 onDone 只执行一次。
 */
export function playExit(el: HTMLElement, exit: string | undefined, onDone: () => void): void {
  const cls = exitClass(exit);
  if (cls === null) {
    onDone();
    return;
  }
  el.classList.remove(...ALL_ANIM_CLASSES);
  el.classList.add(cls);
  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    onDone();
  };
  el.addEventListener('animationend', finish, { once: true });
  setTimeout(finish, 700);
}

/**
 * 背景切换：instant 直切；fade / dissolve 用临时覆盖层做 crossfade
 * （dissolve 时长更长、观感更缓）。
 */
export function switchBackground(bg: HTMLImageElement, src: string, transition?: string): void {
  const ms = bgTransitionMs(transition);
  const parent = bg.parentElement;
  if (ms === 0 || parent === null || !bg.src) {
    bg.src = src;
    return;
  }
  const overlay = bg.ownerDocument.createElement('img');
  overlay.className = 'avn-bg-overlay';
  overlay.alt = '';
  overlay.src = src;
  overlay.style.transition = `opacity ${ms}ms ease-in-out`;
  parent.insertBefore(overlay, bg.nextSibling);
  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    bg.src = src;
    overlay.remove();
  };
  overlay.addEventListener('transitionend', finish, { once: true });
  setTimeout(finish, ms + 120);
  // 下一帧再拉起 opacity，确保初始 0 已被应用
  requestAnimationFrame(() => {
    overlay.style.opacity = '1';
  });
}

// ---------------- 音频 ----------------

export interface AudioController {
  /** 切换 BGM（同一 url 不重播，仅更新 loop）；loop 缺省 true */
  playBgm(url: string, loop?: boolean): void;
  /** 单次播放音效 */
  playSfx(url: string): void;
  /** 播放对白配音（推进到新台词时中断上一句） */
  playVoice(url: string): void;
  /** 停止 BGM 与配音（渲染器 destroy 时调用） */
  stop(): void;
}

/** 基于 HTMLAudioElement 的极简音频控制器；非浏览器环境下所有操作为空实现 */
export function createAudioController(): AudioController {
  const supported = typeof Audio !== 'undefined';
  let bgm: HTMLAudioElement | null = null;
  let bgmUrl = '';
  let voice: HTMLAudioElement | null = null;
  return {
    playBgm(url, loop = true): void {
      if (!supported) return;
      if (bgm !== null && bgmUrl === url) {
        bgm.loop = loop;
        return;
      }
      bgm?.pause();
      bgm = new Audio(url);
      bgm.loop = loop;
      bgmUrl = url;
      void bgm.play().catch(() => {}); // 自动播放策略拒绝时静默（用户交互后恢复）
    },
    playSfx(url): void {
      if (!supported) return;
      void new Audio(url).play().catch(() => {});
    },
    playVoice(url): void {
      if (!supported) return;
      voice?.pause();
      voice = new Audio(url);
      void voice.play().catch(() => {}); // 自动播放策略拒绝时静默
    },
    stop(): void {
      bgm?.pause();
      bgm = null;
      bgmUrl = '';
      voice?.pause();
      voice = null;
    },
  };
}
