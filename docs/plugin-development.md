# 插件开发指南

avn-studio 通过插件体系开放四类扩展点：AI 适配器、导出目标、风格预设、演出效果。
插件 = **一个包含 `manifest.json` 与入口模块的目录**，由 `@avn-studio/core` 的
`PluginLoader` 完成发现（scan）→ 加载（load，动态 import）→ 注册（register，挂接宿主
registry）三步。

> 当前版本（MVP）只支持**手动放置插件目录**，不提供在线安装 / 插件市场。

## 插件目录结构

```
my-plugin/
├── manifest.json   # 插件元信息（必需）
└── index.ts        # 入口模块（文件名任意，由 manifest.entry 指定）
```

将该目录放入宿主的插件根目录（Node / Tauri 模式），或放到任意可静态访问的位置后，
在「设置 → 插件」中填写目录 URL（Web 模式）。

## manifest.json 字段

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | string | ✅ | 全局唯一标识，建议 `作者或组织/插件名`，如 `community/renpy-extended` |
| `name` | string | ✅ | 显示名（插件管理列表中展示） |
| `version` | string | ✅ | semver 版本号，如 `1.0.0`、`0.2.0-beta.1` |
| `type` | string | ✅ | `adapter` \| `export-target` \| `style-preset` \| `perform-effect` |
| `entry` | string | ✅ | 入口文件相对路径（相对插件目录），如 `index.ts`、`dist/index.js` |
| `description` | string | ❌ | 一句话说明 |
| `author` | string | ❌ | 作者 |

校验规则见 [`packages/core/src/plugin.ts`](../packages/core/src/plugin.ts) 的
`PluginManifestSchema`（zod）；manifest 非法时 scan / 添加会直接报错。

## 四种类型的入口模块约定

入口模块被动态 `import()` 后整体作为 `PluginInstance.module` 交给宿主，
各类型需要提供的导出如下（命名导出与 `default` 导出均可）。

### 1. `adapter` — AI 服务适配器

导出一个实现 `@avn-studio/adapters` 中对应接口的适配器工厂：

```ts
import type { LLMAdapter } from '@avn-studio/adapters';

export function createAdapter(config: Record<string, unknown>): LLMAdapter {
  return {
    meta: { id: 'my-llm', kind: 'llm', displayName: 'My LLM', configSchema },
    async chat(req, onDelta) { /* ... */ },
    estimate(req) { return { unit: 'token', amount: 0 }; },
  };
}
```

启用后由宿主注入 `AdapterRegistry.register()`。`kind` 可为
`llm` / `image` / `tts` / `music`，接口定义见
[`packages/adapters/src/types.ts`](../packages/adapters/src/types.ts)。

### 2. `export-target` — 导出目标

导出一个实现 `ExportTarget` 的对象（接口见
[`packages/exporter/src/targets/types.ts`](../packages/exporter/src/targets/types.ts)）：

```ts
import type { ExportTarget } from '@avn-studio/exporter';

export const target: ExportTarget = {
  id: 'my-engine',
  displayName: 'My Engine 工程',
  validate(story) { return []; },
  async emit(story, opts) { /* 生成产物 */ return { outputDir: opts.outDir, sizeBytes: 0, issues: [] }; },
};
```

启用后由宿主注入 `TargetRegistry.register()`，出现在导出页目标列表。

### 3. `style-preset` — 文生图风格预设

导出一个 `stylePreset` 对象，宿主在组装文生图请求时把
`promptSuffix` / `negativePrompt` 拼进提示词：

```ts
export const stylePreset = {
  id: 'watercolor-soft',        // 预设 id（project.stylePresetId 引用）
  name: '水彩手绘',              // 显示名
  promptSuffix: 'watercolor illustration, soft pastel colors',
  negativePrompt: 'photorealistic, 3d render',
};
```

### 4. `perform-effect` — 演出效果

导出一个 `performEffect` 对象，为播放器追加 CSS 关键帧动画
（内置动画见 [`packages/player/src/perform-renderer.ts`](../packages/player/src/perform-renderer.ts)）：

```ts
export const performEffect = {
  id: 'shake',                  // 供 perform.enter / exit 引用的名称
  kind: 'enter',                // 'enter' | 'exit' | 'transition'
  css: '@keyframes my-shake { /* ... */ } .avn-anim-enter-shake { animation: my-shake .4s both; }',
};
```

## 开发 → 测试 → 分享流程

1. **开发**：新建插件目录，编写 `manifest.json` 与入口模块（TypeScript 或编译后的 ESM JS）。
2. **本地校验**（Node）：用 `PluginLoader` 直接跑通链路：

   ```ts
   import { PluginLoader } from '@avn-studio/core';

   const loader = new PluginLoader({
     registrars: { 'style-preset': { register: (inst) => console.log('registered', inst.manifest.id) } },
   });
   const [manifest] = await loader.scan('/path/to/plugins');   // 发现
   const instance = await loader.load(manifest!, '/path/to/plugins/my-plugin'); // 加载
   loader.register(instance);                                  // 注册（即启用）
   loader.disable(manifest!.id);                               // 禁用 = 从 registry 注销
   ```

3. **在应用中测试**（Web 模式）：把插件目录用任意静态服务暴露
   （如 `npx serve examples/plugins`，需允许 CORS），在「设置 → 插件」填入目录 URL 添加，
   列表中确认 id / 版本 / 类型，并验证启用、禁用开关。
   注意：浏览器直接 import `.ts` 入口需要目录经打包工具（或 dev server）转译；
   分享给他人使用时建议 entry 指向编译后的 `.js`。
4. **分享**：把插件目录打包（zip / git 仓库）发布；使用者解压后手动放置并按上一步添加。

## 参考示例

[`examples/plugins/sample-style-preset/`](../examples/plugins/sample-style-preset/)
是一个最小可运行的风格预设插件，
[`packages/core/tests/plugin.test.ts`](../packages/core/tests/plugin.test.ts)
用它验证了 scan → load → register 全链路。
