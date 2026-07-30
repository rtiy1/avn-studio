# 贡献指南 — AVN Studio

感谢你对 AVN Studio 的兴趣！本文档将帮助你快速上手参与开发。

---

## 开发环境准备

| 工具 | 版本 | 说明 |
|------|------|------|
| Node.js | ≥ 22 | 推荐使用 [fnm](https://github.com/Schniz/fnm) 管理 |
| pnpm | 11 | 通过 `corepack enable pnpm` 自动启用 |
| Rust + Cargo | stable | **可选**，仅在开发桌面壳 (`apps/desktop`) 时需要 |
| Tauri CLI | 2.x | **可选**，通过 `pnpm tauri` 调用 |

```bash
# 克隆仓库
git clone https://github.com/user/avn-studio.git
cd avn-studio

# 安装依赖
corepack enable pnpm
pnpm install
```

---

## 项目结构

```
avn-studio/
├── packages/core        # 领域模型（Zod schema）、节点图校验与条件表达式求值器
├── packages/adapters    # 模型适配器层：LLM / 文生图 / TTS 接口与注册中心
├── packages/exporter    # 项目 → H5/WebGAL/Ren'Py 编译导出
├── packages/player      # H5 播放器运行时（零依赖，MIT 协议）
├── apps/desktop         # Tauri 桌面应用 + Web 前端
└── examples/demo        # 示例项目
```

---

## 开发命令速查

```bash
# 启动开发服务器（仅前端 Web 模式）
cd apps/desktop && pnpm dev

# 全量构建
pnpm build              # 等价于 pnpm -r run build

# 类型检查
pnpm typecheck          # 等价于 pnpm -r run typecheck

# 运行测试
pnpm test              # 先构建再测试

# Tauri 桌面开发（需 Rust）
pnpm tauri dev
pnpm tauri build
```

---

## 贡献流程

1. **Fork** 本仓库到你的 GitHub 账户
2. 从 `main` 创建新分支：`git checkout -b feat/your-feature`
3. 开发并提交（遵循 [Conventional Commits](https://www.conventionalcommits.org/)）
4. 推送分支并创建 **Pull Request**
5. 确认 **CI 通过**（lint-test workflow）
6. 等待 maintainer review & merge

---

## 最低门槛贡献入口

以下方向特别欢迎社区贡献，且大多只需纯 TypeScript：

- **模型适配器** — 接入新的 LLM / 文生图 / TTS 服务
- **导出目标** — 将项目编译为新引擎格式（如 Godot、Unity）
- **风格预设** — 对话框 / 转场 / 动画样式模板
- **工作流模板** — 预设节点图供新用户快速开始

---

## 适配器开发三步教程

以新增一个 LLM 适配器为例：

### 1. 实现接口

在 `packages/adapters/src/llm/` 下新建文件，实现 `LLMAdapter` 接口：

```typescript
import type { LLMAdapter } from '../types.js';

export const myAdapter: LLMAdapter = {
  id: 'my-service',
  name: 'My LLM Service',
  async chat(messages, options) {
    // 调用你的 API
    return { content: '...' };
  },
};
```

### 2. 注册到注册中心

在 `packages/adapters/src/llm/index.ts` 中注册：

```typescript
import { myAdapter } from './my-adapter.js';
registry.register(myAdapter);
```

### 3. 编写测试

在 `packages/adapters/tests/` 下添加测试文件：

```typescript
import { describe, it, expect } from 'vitest';
import { myAdapter } from '../src/llm/my-adapter.js';

describe('my-adapter', () => {
  it('should return chat response', async () => {
    const res = await myAdapter.chat([{ role: 'user', content: 'hello' }], {});
    expect(res.content).toBeDefined();
  });
});
```

---

## 代码风格

- **TypeScript strict** — 所有包启用 `strict: true`
- **ESM only** — 使用 `import/export`，不使用 CommonJS
- **测试框架** — [Vitest](https://vitest.dev/)
- **格式化** — 保持一致的缩进（2 空格）
- **命名** — camelCase 变量/函数，PascalCase 类型/组件

---

## License 说明

- **核心代码**（packages/core、packages/adapters、packages/exporter、apps/desktop）采用 **AGPL-3.0-only**
- **播放器运行时**（packages/player）采用 **MIT** — 允许商业游戏自由嵌入

贡献代码即表示你同意以相应协议许可你的贡献。
