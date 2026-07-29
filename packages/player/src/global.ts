/**
 * IIFE 全局入口：导出产物 index.html 通过 <script src="player.js"> 引入，
 * 以 window.AVNPlayer 暴露（esbuild --global-name=AVNPlayer）。
 */
import { createRuntime, Runtime, type RuntimeOptions } from './runtime.js';
import { mountRenderer, type RendererHandle } from './renderer.js';
import { MemorySaveStorage, type SaveStorage } from './save.js';
import type { CompiledStory } from './types.js';

export interface MountResult {
  runtime: Runtime;
  renderer: RendererHandle;
}

/** 一步到位：创建运行时 + 挂载渲染器 + 开始播放 */
export function mount(container: HTMLElement, story: CompiledStory, options: RuntimeOptions = {}): MountResult {
  const runtime = createRuntime(options);
  runtime.load(story);
  const renderer = mountRenderer(container, runtime, story);
  runtime.start();
  return { runtime, renderer };
}

export { createRuntime, Runtime, mountRenderer, MemorySaveStorage };
export type { CompiledStory, RuntimeOptions, SaveStorage, RendererHandle };
