import { defineConfig } from 'vitest/config';
import { workspaceAlias } from '../../vitest.shared.js';

// End-to-end tests need OrbStack. They run only with AGENT_MANAGER_E2E=1 (see "pnpm test:e2e").
export default defineConfig({
  resolve: { alias: workspaceAlias },
  test: {
    name: 'core-e2e',
    include: ['test/e2e/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
