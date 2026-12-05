import {
  type AgentInfo,
  type RestoreIssue,
  SandboxError,
  SandboxErrorCode,
  type WorkloadState,
} from '@agent-manager/contract';
import type { ContainerInfo } from '../backend/docker.js';
import type { ForwarderSpec } from '../components/forwarders.js';
import type { AgentRecord } from '../components/state-store.js';
import type { Context } from '../context.js';
import { assertAgentName } from '../validate.js';

/** Helpers that more than one operation uses. */

export async function requireRecord(ctx: Context, name: string): Promise<AgentRecord> {
  assertAgentName(name);
  const record = await ctx.state.get(name);
  if (!record) throw new SandboxError(SandboxErrorCode.AgentNotFound, `agent '${name}' not found`);
  return record;
}

export function workloadState(container: ContainerInfo | null): WorkloadState {
  if (!container) return 'missing';
  return container.running ? 'running' : 'stopped';
}

/** Agent information with the type and the group of the agent. */
export interface AgentSummary extends AgentInfo {
  type: string;
  /** Options of the agent type (for example, the hermes-agent directory). */
  options: Record<string, string>;
}

export function agentInfo(record: AgentRecord, container: ContainerInfo | null): AgentSummary {
  return {
    name: record.name,
    type: record.type ?? 'custom',
    options: { ...record.options },
    ...(record.group ? { group: record.group } : {}),
    createdAt: record.createdAt,
    workload: workloadState(container),
    mounts: record.mounts.length,
    ports: record.ports.length,
    web: record.web.length,
    networks: record.networks.length,
  };
}

/**
 * Make sure that the workload mounts its drop zone correctly: the zone of
 * this agent, at the mount target, with rslave or rshared propagation.
 */
export function checkWorkloadMount(ctx: Context, agent: string, container: ContainerInfo): void {
  const zone = ctx.zone.zonePath(agent);
  const mount = container.mounts.find((m) => m.destination === ctx.config.mountTarget);
  if (!mount) {
    throw new SandboxError(
      SandboxErrorCode.WorkloadMisconfigured,
      `workload '${agent}' has no mount at ${ctx.config.mountTarget}. Mount ${zone} there with propagation rslave.`,
    );
  }
  if (mount.source !== zone) {
    throw new SandboxError(
      SandboxErrorCode.WorkloadMisconfigured,
      `workload '${agent}' mounts '${mount.source}' at ${ctx.config.mountTarget}. It must mount '${zone}'.`,
    );
  }
  if (!['rslave', 'rshared'].includes(mount.propagation)) {
    throw new SandboxError(
      SandboxErrorCode.WorkloadMisconfigured,
      `mount propagation of workload '${agent}' is '${mount.propagation}'. It must be rslave or rshared.`,
    );
  }
}

/** The forwarder specs that the record wants: one for each alias. */
export function forwarderSpecs(record: AgentRecord): ForwarderSpec[] {
  const byAlias = new Map<string, ForwarderSpec>();
  for (const grant of record.ports) {
    const spec = byAlias.get(grant.alias) ?? { alias: grant.alias, rules: [], networks: [] };
    spec.rules.push({ port: grant.port, target: grant.target });
    for (const n of grant.networks) if (!spec.networks.includes(n)) spec.networks.push(n);
    byAlias.set(grant.alias, spec);
  }
  return [...byAlias.values()];
}

/**
 * The proxy configuration that the record wants. The aliases are also in the
 * allowlist and their ports are CONNECT ports, so that HTTP(S) clients that
 * use the proxy can reach ALIAS:PORT.
 */
export function proxyWanted(record: AgentRecord): { patterns: string[]; ports: number[]; internet: boolean } {
  const patterns = [...record.web];
  for (const g of record.ports) if (!patterns.includes(g.alias)) patterns.push(g.alias);
  const ports = [...new Set(record.ports.map((g) => g.port))].sort((a, b) => a - b);
  return { patterns, ports, internet: record.internet ?? false };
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
  for (const mount of record.mounts.filter((m) => m.samePath)) {
    try {
      await ctx.links.link(record.name, mount);
    } catch (error) {
      issues.push({ kind: 'mount', item: mount.name, message: message(error) });
    }
  }
  return issues;
}
