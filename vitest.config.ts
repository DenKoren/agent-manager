import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/contract',
      'packages/core/vitest.config.ts',
      'packages/core/vitest.e2e.config.ts',
      'packages/cli',
    ],
  },
});
