/**
 * 浏览器安全入口（`@avn-studio/exporter/browser`）：
 * 只导出无 Node API 依赖的编译核心与 HTML 渲染，供 apps/desktop 在
 * Web 模式下完成「内存编译 + fflate 打 zip」的导出流程。
 * 包主入口（`.`）含 node:fs 的落盘 bundle，浏览器端勿引。
 */
export {
  CompileError,
  compileProjectInput,
  collectProjectIssues,
  type ChapterInput,
  type ProjectInput,
  type CompileCoreOutput,
} from './compile-core.js';
export { renderIndexHtml, inlineJson, escapeHtml } from './html.js';
export type { CompiledStory } from '@avn-studio/player';
