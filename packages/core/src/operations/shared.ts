import {
  type AgentInfo,
  type RestoreIssue,
  SandboxError,
  SandboxErrorCode,
  type WorkloadState,
} from '@agent-manager/contract';
import { runningContainers } from '../agent/containers.js';
import { type AgentRecord, forwarderSpecs, proxyWanted } from '../agent/record.js';
import { agentMountTarget } from '../agent/setup.js';
import type { ContainerInfo } from '../backend/docker.js';
import type { Context } from '../context.js';
import { assertAgentName } from '../validate.js';

/** Helpers that more than one operation uses. */

export async function requireRecord(ctx: Context, name: string): Promise<AgentRecord> {
  assertAgentName(name);
  const record = await ctx.state.get(name);
  if (!record) throw new SandboxError(SandboxErrorCode.AgentNotFound, `agent '${name}' not found`);
  return record;
}

/** The state of a workload: running if one of its containers runs. */
/** Network operations need a network that this tool controls. */
export function requireManagedNetwork(record: AgentRecord): void {
  if (record.network === 'external') {
    throw new SandboxError(
      SandboxErrorCode.InvalidArgument,
      `the network of agent '${record.name}' is external: another program controls it (for example, Hermes). ` +
        `Change its network there, or use "agent-manager agents set ${record.name} --network managed".`,
    );
  }
}

export function workloadState(containers: readonly ContainerInfo[]): WorkloadState {
  if (containers.length === 0) return 'missing';
  return containers.some((c) => c.running) ? 'running' : 'stopped';
}

/** Agent information with the type and the group of the agent. */
export interface AgentSummary extends AgentInfo {
  type: string;
  /** Options of the agent type (for example, the hermes-agent directory). */
  options: Record<string, string>;
}

export function agentInfo(record: AgentRecord, containers: readonly ContainerInfo[]): AgentSummary {
  return {
    name: record.name,
    type: record.type,
    options: { ...record.options },
    ...(record.group ? { group: record.group } : {}),
    createdAt: record.createdAt,
    workload: workloadState(containers),
    mounts: record.mounts.length,
    ports: record.ports.length,
    web: record.web.length,
    networks: record.networks.length,
  };
}

/** Make the drop zone of the agent ready. Returns issues for workloads that started before the zone. */
export async function ensureZone(ctx: Context, agent: string): Promise<RestoreIssue[]> {
  const stale = await ctx.zone.setup();
  await ctx.zone.ensure(agent);
  return stale.includes(agent)
    ? [
        {
          kind: 'environment',
          item: agent,
          message:
            'the workload started before the drop zone (for example, after a restart). Restart the workload.',
        },
      ]
    : [];
}

/** Make the network, the network image and the proxy of the agent ready. Returns the agent subnet. */
export async function ensureNetworking(ctx: Context, agent: string): Promise<string> {
  const network = await ctx.network.ensure(agent);
  await ctx.images.ensureNetImage();
  await ctx.proxy.ensure(agent, network.subnets);
  return network.subnets[0] as string;
}

/** Make the forwarder of one alias match the record. */
export async function syncForwarder(
  ctx: Context,
  record: AgentRecord,
  alias: string,
  subnet: string,
): Promise<void> {
  const spec = forwarderSpecs(record).find((s) => s.alias === alias);
  if (spec) await ctx.forwarders.apply(record.name, spec, subnet);
  else await ctx.forwarders.remove(record.name, alias);
}

export async function syncProxy(ctx: Context, record: AgentRecord): Promise<void> {
  const wanted = proxyWanted(record);
  await ctx.proxy.apply(record.name, wanted.patterns, wanted.ports, wanted.internet);
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Make the links of the "same path" mounts in the running workload. A new
 * container has no links, so call this after each start. Returns issues for
 * the links that could not be made.
 */
export async function syncLinks(ctx: Context, record: AgentRecord): Promise<RestoreIssue[]> {
  const issues: RestoreIssue[] = [];
  const mounts = record.mounts.filter((m) => m.samePath);
  if (mounts.length === 0) return issues;
  const mountTarget = agentMountTarget(ctx, record);
  for (const container of await runningContainers(ctx, record)) {
    for (const mount of mounts) {
      try {
        await ctx.links.link(container.name, mount, mountTarget);
      } catch (error) {
        issues.push({ kind: 'mount', item: mount.name, message: message(error) });
      }
    }
  }
  return issues;
}
