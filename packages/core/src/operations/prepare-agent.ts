import { stat } from 'node:fs/promises';
import type { PrepareResult, RestoreIssue } from '@agent-manager/contract';
import { sameSpec } from '../components/forwarders.js';
import { type AgentRecord, newRecord } from '../components/state-store.js';
import type { Context } from '../context.js';
import { defineOperation } from '../operation.js';
import { assertAgentName } from '../validate.js';
import { agentInfo, ensureNetworking, ensureZone, forwarderSpecs, message, proxyWanted } from './shared.js';

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Make the runtime match the record: drop zone, mounts, network, proxy,
 * forwarders and network connections. An item that cannot be restored
 * becomes an issue; the other items are restored.
 */
export async function restoreAgent(
  ctx: Context,
  record: AgentRecord,
  created: boolean,
): Promise<PrepareResult> {
  const agent = record.name;
  const issues: RestoreIssue[] = [];

  issues.push(...(await ensureZone(ctx, agent)));
  const subnet = await ensureNetworking(ctx, agent);
  if (created) await ctx.state.put(record);

  // Directories: attach the missing ones, fix changed ones, detach unknown ones.
  const active = await ctx.zone.list(agent);
  for (const mount of record.mounts) {
    // Check on the host: the virtiofs cache of the VM can still show a deleted directory.
    if (!(await isDirectory(mount.hostPath))) {
      issues.push({
        kind: 'mount',
        item: mount.name,
        message: `${mount.hostPath} is not a directory on the host`,
      });
      continue;
    }
    const current = active.find((a) => a.name === mount.name);
    if (current && current.hostPath === mount.hostPath && current.readOnly === mount.readOnly) continue;
    try {
      if (current) await ctx.zone.unbind(agent, mount.name, true);
      await ctx.zone.bind(agent, mount);
    } catch (error) {
      issues.push({ kind: 'mount', item: mount.name, message: message(error) });
    }
  }
  for (const current of active) {
    if (!record.mounts.some((m) => m.name === current.name)) await ctx.zone.unbind(agent, current.name, true);
  }

  // Port forwarders: make missing, changed or stopped ones again, remove unknown ones.
  const forwarders = await ctx.forwarders.list(agent);
  const wanted = forwarderSpecs(record);
  for (const spec of wanted) {
    const current = forwarders.find((f) => f.alias === spec.alias);
    if (current?.running && sameSpec(current, spec)) continue;
    try {
      await ctx.forwarders.apply(agent, spec, subnet);
    } catch (error) {
      issues.push({ kind: 'port', item: spec.alias, message: message(error) });
    }
  }
  for (const current of forwarders) {
    if (!wanted.some((s) => s.alias === current.alias)) await ctx.forwarders.remove(agent, current.alias);
  }

  // Web allowlist and the CONNECT ports of the proxy.
  try {
    const proxy = proxyWanted(record);
    await ctx.proxy.apply(agent, proxy.patterns, proxy.ports, proxy.internet);
  } catch (error) {
    issues.push({ kind: 'web', item: agent, message: message(error) });
  }

  // Full networks. Docker keeps them for an existing workload; connect the missing ones.
  const container = await ctx.docker.container(agent);
  if (container) {
    for (const network of record.networks) {
      if (container.networks.includes(network)) continue;
      try {
        await ctx.docker.connect(network, agent);
      } catch (error) {
        issues.push({ kind: 'network', item: network, message: message(error) });
      }
    }
    // A running workload that started before the zone cannot see it. Tell the user.
    const mountsZone = container.mounts.some((m) => m.destination === ctx.config.mountTarget);
    if (container.running && mountsZone && !(await ctx.zone.workloadSees(agent, container.pid))) {
      issues.push({
        kind: 'environment',
        item: agent,
        message:
          'the workload started before the drop zone (for example, after a restart). Restart the workload.',
      });
    }
  }

  return { agent: agentInfo(record, container), created, issues };
}

export const prepareAgent = defineOperation<{ name: string }, PrepareResult>({
  name: 'prepareAgent',
  summary: 'Make an agent ready: create it, or restore all of its saved access',
  async run(ctx, { name }) {
    assertAgentName(name);
    const existing = await ctx.state.get(name);
    return restoreAgent(ctx, existing ?? newRecord(name), !existing);
  },
});
