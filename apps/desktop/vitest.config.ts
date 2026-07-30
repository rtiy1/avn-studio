import { defineConfig } from 'vitest/config';

// 前端纯逻辑单测（ContextAssembler / 存储抽象等），node 环境 + fake-indexeddb
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
