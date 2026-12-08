import { stat } from 'node:fs/promises';
import {
  type PrepareResult,
  type RestoreIssue,
  SandboxError,
  SandboxErrorCode,
} from '@agent-manager/contract';
import { workloadContainers } from '../agent/containers.js';
import { type AgentRecord, forwarderSpecs, proxyWanted } from '../agent/record.js';
import { agentMountTarget } from '../agent/setup.js';
import { type AgentSpec, applySpec, newAgentRecord } from '../agent/spec.js';
import { staleIssues } from '../agent/workload.js';
import { agentType } from '../agent-types/index.js';
import type { ContainerInfo } from '../backend/docker.js';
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
  const mountTarget = agentMountTarget(ctx, record);

  const managed = record.network === 'managed';
  issues.push(...(await ensureZone(ctx, agent)));
  const subnet = managed ? await ensureNetworking(ctx, agent) : '';
  if (save) await ctx.state.put(record);
  const groupNetwork =
    managed && record.group ? (await ctx.network.ensureGroup(record.group)).name : undefined;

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
      await ctx.zone.bind(agent, mount, { mountTarget });
    } catch (error) {
      issues.push({ kind: 'mount', item: mount.name, message: message(error) });
    }
  }
  for (const current of active) {
    if (!record.mounts.some((m) => m.name === current.name)) await ctx.zone.unbind(agent, current.name, true);
  }

  if (managed) {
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
  }

  // The workload containers: full networks, the group network, and a check that they see the zone.
  const containers = await workloadContainers(ctx, record);
  const groups = managed ? await ctx.network.groupNetworks() : [];
  for (const container of containers) {
    if (managed) issues.push(...(await connectNetworks(ctx, record, container, groups, groupNetwork)));
    issues.push(...(await staleIssues(ctx, record, container)));
  }

  return { agent: agentInfo(record, containers), created, issues };
}

/** Connect a workload container to the saved networks and to its group network (only). */
async function connectNetworks(
  ctx: Context,
  record: AgentRecord,
  container: ContainerInfo,
  groups: string[],
  groupNetwork: string | undefined,
): Promise<RestoreIssue[]> {
  const issues: RestoreIssue[] = [];
  // Docker keeps the networks of an existing container; connect the missing ones.
  for (const network of record.networks) {
    if (container.networks.includes(network)) continue;
    try {
      await ctx.docker.connect(network, container.name);
    } catch (error) {
      issues.push({ kind: 'network', item: network, message: message(error) });
    }
  }
  // Connect the workload to its group, and disconnect it from other groups.
  for (const network of container.networks) {
    if (groups.includes(network) && network !== groupNetwork)
      await ctx.docker.disconnect(network, container.name);
  }
  if (groupNetwork && !container.networks.includes(groupNetwork)) {
    try {
      await ctx.docker.connect(groupNetwork, container.name);
    } catch (error) {
      issues.push({ kind: 'network', item: groupNetwork, message: message(error) });
    }
  }
  return issues;
}

/**
 * Make an agent or change it, then restore it: the one way to apply a spec.
 * `mustBeNew` refuses an existing agent; `needsType` refuses a new agent
 * without a type (so that a wrong name does not make an agent).
 */
export async function upsertAgent(
  ctx: Context,
  input: AgentSpec & UpsertFlags,
  { mustBeNew = false, needsType = false } = {},
): Promise<{ record: AgentRecord; prepare: PrepareResult }> {
  const { configure, ...spec } = input;
  const { record, prepare } = await applyAndRestore(ctx, spec, mustBeNew, needsType);
  if (configure) {
    const type = agentType(record.type);
    if (!type.configure) {
      throw new SandboxError(
        SandboxErrorCode.InvalidArgument,
        `agents of the type '${type.type}' have no configuration step (--configure)`,
      );
    }
    prepare.notes = await type.configure(ctx, record);
  }
  return { record, prepare };
}

/** Flags of the operations that make or change an agent. */
export interface UpsertFlags {
  /** Also change the configuration of another program (see the "configure" step of the type). */
  configure?: boolean;
}

async function applyAndRestore(
  ctx: Context,
  spec: AgentSpec,
  mustBeNew: boolean,
  needsType: boolean,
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

export const prepareAgent = defineOperation<AgentSpec & UpsertFlags, PrepareResult>({
  name: 'prepareAgent',
  summary: 'Make an agent ready: create it, or restore all of its saved access',
  async run(ctx, spec) {
    return (await upsertAgent(ctx, spec)).prepare;
  },
});
