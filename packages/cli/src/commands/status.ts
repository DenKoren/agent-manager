import type { AgentStatus } from '@agent-manager/core';
import {
  formatAccess,
  formatAgentHeader,
  formatCommands,
  formatContainers,
  formatMounts,
  formatSetup,
} from '../format.js';
import { type Output, paint } from '../output.js';
import { defineCommand, str } from '../spec.js';

export function formatStatus(o: Output, status: AgentStatus): string {
  return [
    formatAgentHeader(o, status.agent),
    '',
    paint(o, 'bold', 'Containers') + paint(o, 'gray', ` (${status.containerSelector})`),
    formatContainers(o, status.containers, status.setup.mountTarget),
    '',
    paint(o, 'bold', 'Commands'),
    formatCommands(o, status.commands, status.ownCommands),
    '',
    paint(o, 'bold', 'Mounts'),
    formatMounts(o, status.mounts, status.setup.mountTarget),
    '',
    formatAccess(o, status.network, status.setup.env.HTTPS_PROXY ?? ''),
    '',
    paint(o, 'bold', 'Workload setup'),
    formatSetup(o, status.setup),
  ].join('\n');
}

export default defineCommand({
  path: ['status'],
  summary: 'Show all information about an agent: workload, commands, mounts, network access and setup',
  args: [{ name: 'agent', complete: 'agent' }],
  examples: ['agent-manager status hermes', 'agent-manager status hermes --json'],
  async run(ctx, args) {
    const status = await ctx.toolkit().getAgentStatus({ name: str(args, 'agent') });
    ctx.print(status, () => formatStatus(ctx.output, status));
    return 0;
  },
});
