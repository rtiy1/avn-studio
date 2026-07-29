# avn-studio — AI 视觉小说工作台

> 让一个人也能做出一部完整视觉小说的开源 AI 创作工作台。
> 创作者主导、AI 辅助，覆盖 创意 → 世界观 → 剧本 → 素材 → 演出 → 测试 → 导出 的完整流水线。
> 纯工具：作品数据归创作者所有，不托管、不抽成、不审内容。

## 许可证（重要，请先读）

本仓库采用**双许可证**策略：

| 组件 | License | 说明 |
|---|---|---|
| 工作台核心（`packages/core`、`packages/adapters`、`packages/exporter`、后续的编辑器应用） | **AGPL-3.0** | 防止闭源套壳 SaaS；个人与团队正常使用、修改、自部署完全不受影响 |
| H5 播放器运行时（[`packages/player`](packages/player)） | **MIT** | 播放器代码会被打包进创作者导出的作品中，用 MIT 彻底隔离 AGPL 的传染性 |

**关键点：AGPL 的边界止步于工作台本身。任何用本工具制作并导出的作品（含内嵌的播放器运行时）不受任何开源义务约束——作品 100% 归创作者所有，可自由商用与分发。**

- 仓库根目录 [`LICENSE`](LICENSE)：AGPL-3.0，适用于除 `packages/player` 外的全部代码。
- [`packages/player/LICENSE`](packages/player/LICENSE)：MIT，适用于播放器运行时及其构建产物。

## 仓库结构

```
avn-studio/
├── packages/
│   ├── core/       # 领域模型（Zod schema）、节点图校验、条件表达式求值器（AGPL-3.0）
│   ├── adapters/   # 模型适配器层：LLM / 文生图 / TTS 接口与实现（AGPL-3.0）
│   ├── player/     # H5 播放器运行时，零依赖 vanilla TS（MIT）
│   └── exporter/   # 项目 → H5 包编译器（AGPL-3.0）
├── examples/
│   └── demo/       # 最小示例项目（2 场景、选项分支、条件分流、2 结局）
└── apps/desktop/   # Tauri 桌面应用（规划中，见技术方案）
```

## 开发

要求：Node.js >= 20，pnpm >= 9（`corepack enable` 即可获得）。

```bash
pnpm install        # 安装依赖
pnpm build          # 递归构建所有包（含 player 的 IIFE 单文件产物）
pnpm test           # 构建 + 运行全部 vitest 测试
pnpm typecheck      # 全部包类型检查（含测试代码）
```

### 试一试：把示例项目导出为可玩的 H5 包

```bash
pnpm build
node -e "
import('@avn-studio/exporter').then(async ({ createExporter }) => {
  const ex = createExporter();
  const story = await ex.compile('examples/demo');
  const r = await ex.bundle(story, { target: 'h5', compressImages: false, splitAssets: false, outDir: 'dist/demo-h5' });
  console.log('exported to', r.outputDir, r.sizeBytes, 'bytes');
});
"
# 然后用浏览器打开 dist/demo-h5/index.html（双击即可，无需服务器）
```

## 模型接入（BYOK）

所有 AI 能力通过用户自带 API Key 或本地模型接入，项目不内置任何收费推理服务，也不会在前端明文存储密钥（桌面端经 Rust 侧代理注入）。新增一个模型服务 = 实现 `packages/adapters` 中对应接口 + 提供 `configSchema` + 注册，这是社区最低门槛的贡献入口。

## 状态

早期开发中（M-A 骨架阶段）：Monorepo、核心领域模型、图校验、适配器层、播放器运行时与 H5 导出器已落地并有测试覆盖；编辑器 UI（Tauri 桌面端）尚未开始。详见 PRD 与技术方案。
