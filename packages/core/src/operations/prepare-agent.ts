import { stat } from 'node:fs/promises';
import {
  type PrepareResult,
  type RestoreIssue,
  SandboxError,
  SandboxErrorCode,
} from '@agent-manager/contract';
import { type AgentRecord, forwarderSpecs, proxyWanted } from '../agent/record.js';
import { type AgentSpec, applySpec, newAgentRecord } from '../agent/spec.js';
import { sameSpec } from '../components/forwarders.js';
import type { Context } from '../context.js';
import { defineOperation } from '../operation.js';
import { assertAgentName } from '../validate.js';
import { agentInfo, ensureNetworking, ensureZone, message } from './shared.js';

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
  { created = false, save = created }: { created?: boolean; save?: boolean } = {},
): Promise<PrepareResult> {
  const agent = record.name;
  const issues: RestoreIssue[] = [];

  issues.push(...(await ensureZone(ctx, agent)));
  const subnet = await ensureNetworking(ctx, agent);
  if (save) await ctx.state.put(record);
  const groupNetwork = record.group ? (await ctx.network.ensureGroup(record.group)).name : undefined;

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
    // The group network: connect the workload to its group, disconnect it from other groups.
    const groups = await ctx.network.groupNetworks();
    for (const network of container.networks) {
      if (groups.includes(network) && network !== groupNetwork) await ctx.docker.disconnect(network, agent);
    }
    if (groupNetwork && !container.networks.includes(groupNetwork)) {
      try {
        await ctx.docker.connect(groupNetwork, agent);
      } catch (error) {
        issues.push({ kind: 'network', item: groupNetwork, message: message(error) });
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

/**
 * Make an agent or change it, then restore it: the one way to apply a spec.
 * `mustBeNew` refuses an existing agent; `needsType` refuses a new agent
 * without a type (so that a wrong name does not make an agent).
 */
export async function upsertAgent(
  ctx: Context,
  spec: AgentSpec,
  { mustBeNew = false, needsType = false } = {},
): Promise<{ record: AgentRecord; prepare: PrepareResult }> {
  assertAgentName(spec.name);
  const existing = await ctx.state.get(spec.name);
  if (existing) {
    if (mustBeNew) {
      throw new SandboxError(
        SandboxErrorCode.AgentExists,
        `agent '${spec.name}' exists. Start it with "agent-manager start ${spec.name}".`,
      );
    }
    const changed = await applySpec(existing, spec);
    return { record: existing, prepare: await restoreAgent(ctx, existing, { save: changed }) };
  }
  if (needsType && spec.type === undefined) {
    throw new SandboxError(
      SandboxErrorCode.AgentNotFound,
      `agent '${spec.name}' not found. To make it, give its type (for example, --type hermes).`,
    );
  }
  const record = await newAgentRecord(spec);
  return { record, prepare: await restoreAgent(ctx, record, { created: true }) };
}

export const prepareAgent = defineOperation<AgentSpec, PrepareResult>({
  name: 'prepareAgent',
  summary: 'Make an agent ready: create it, or restore all of its saved access',
  async run(ctx, spec) {
    return (await upsertAgent(ctx, spec)).prepare;
  },
});
