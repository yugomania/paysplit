import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 90_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@paysplit/core': path.resolve(__dirname, '../../packages/core/src/index.ts'),
    },
  },
});
