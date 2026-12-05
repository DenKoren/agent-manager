import { fileURLToPath } from 'node:url';

const src = (path: string) => fileURLToPath(new URL(`./packages/${path}`, import.meta.url));

/** Tests use the TypeScript sources of the workspace packages, so that no build is necessary. */
export const workspaceAlias = [
  { find: '@agent-manager/contract/oracle', replacement: src('contract/src/oracle/index.ts') },
  { find: '@agent-manager/contract', replacement: src('contract/src/index.ts') },
  { find: '@agent-manager/core', replacement: src('core/src/index.ts') },
];
