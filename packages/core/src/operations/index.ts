import type { SandboxManager } from '@agent-manager/contract';
import { type Context, type ContextOptions, createContext } from '../context.js';
import { bindOperations, type ToolkitOf } from '../operation.js';
import { addMount } from './add-mount.js';
import { allowPort } from './allow-port.js';
import { allowWeb } from './allow-web.js';
import { connectNetwork } from './connect-network.js';
import { createAgent } from './create-agent.js';
import { deleteAgent } from './delete-agent.js';
import { denyPort } from './deny-port.js';
import { denyWeb } from './deny-web.js';
import { disconnectNetwork } from './disconnect-network.js';
import { getAgent } from './get-agent.js';
import { getAgentStatus } from './get-agent-status.js';
import { getGuide, listGuides } from './get-guide.js';
import { getNetworkAccess } from './get-network-access.js';
import { getSettings } from './get-settings.js';
import { getWorkloadSetup } from './get-workload-setup.js';
import { listAgents } from './list-agents.js';
import { listMounts } from './list-mounts.js';
import { listNetworks } from './list-networks.js';
import { openShell } from './open-shell.js';
import { prepareAgent } from './prepare-agent.js';
import { removeMount } from './remove-mount.js';
import { runAcp } from './run-acp.js';
import { runAgent } from './run-agent.js';
import { setInternet } from './set-internet.js';
import { setMountTarget } from './set-mount-target.js';
import { startAgent } from './start-agent.js';
import { stopAgent } from './stop-agent.js';
import { updateAgent } from './update-agent.js';
import { watchAgents } from './watch-agents.js';

/** The registry of all library functions. To add one: write its file, then add it here. */
export const operations = {
  createAgent,
  prepareAgent,
  listAgents,
  getAgent,
  getAgentStatus,
  updateAgent,
  watchAgents,
  deleteAgent,
  runAgent,
  startAgent,
  stopAgent,
  openShell,
  runAcp,
  addMount,
  removeMount,
  listMounts,
  allowPort,
  denyPort,
  allowWeb,
  denyWeb,
  setInternet,
  setMountTarget,
  connectNetwork,
  disconnectNetwork,
  getNetworkAccess,
  listNetworks,
  getSettings,
  getWorkloadSetup,
  listGuides,
  getGuide,
};

/** The library: one async method for each operation. */
export type Toolkit = ToolkitOf<typeof operations>;

/** Make the toolkit. Give a context, or options to make one. */
export function createToolkit(source: Context | ContextOptions = {}): Toolkit {
  const ctx = 'docker' in source ? source : createContext(source);
  return bindOperations(ctx, operations);
}

// Compile-time check: the toolkit implements the contract.
const conformance = (toolkit: Toolkit): SandboxManager => toolkit;
void conformance;
