import { defineConfig } from 'vitest/config';
import { workspaceAlias } from '../../vitest.shared.js';

export default defineConfig({
  resolve: { alias: workspaceAlias },
  test: {
    name: 'core',
    include: ['test/unit/**/*.test.ts'],
  },
});
