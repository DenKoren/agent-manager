import { type PortGrant, type PortTarget, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import type { AgentRecord } from '../agent/record.js';
import { resourceNames } from '../config.js';
import { defineOperation } from '../operation.js';
import {
  assertAlias,
  assertHost,
  assertNetworkName,
  assertPort,
  isHostComputer,
  isIPv4,
} from '../validate.js';
import {
  ensureNetworking,
  requireManagedNetwork,
  requireRecord,
  syncForwarder,
  syncProxy,
} from './shared.js';

export interface AllowPortInput {
  agent: string;
  target: PortTarget;
  alias?: string;
  port?: number;
  networks?: string[];
}

function conflict(message: string): never {
  throw new SandboxError(SandboxErrorCode.GrantConflict, message);
}

/** The default alias: "host" for the host computer, else the first part of the host name. */
export function defaultAlias(host: string): string {
  if (isHostComputer(host)) return 'host';
  if (isIPv4(host)) {
    throw new SandboxError(
      SandboxErrorCode.InvalidArgument,
      'the target host is an IP address. Give an alias.',
    );
  }
  return (host.split('.')[0] ?? '').toLowerCase();
}

/**
 * All forwarders are on the agent network. Thus a forwarder that looks up a
 * one-part host name can find an alias, the workload or the proxy on that
 * network instead of the real host. Do not permit these names to collide.
 */
export function checkNames(record: AgentRecord, grant: PortGrant, proxyAlias: string): void {
  const host = grant.target.host.toLowerCase();
  if (grant.alias === host) {
    conflict(`the alias is the same as the target host ('${host}'). Give a different alias.`);
  }
  if (grant.alias === proxyAlias) conflict(`the alias '${proxyAlias}' is reserved`);
  const agent = record.name.toLowerCase();
  const others = record.ports.filter((p) => p.alias !== grant.alias);
  const aliases = others.map((p) => p.alias);
  const hosts = record.ports.map((p) => p.target.host.toLowerCase()).filter((h) => !h.includes('.'));
  if (!host.includes('.') && !isHostComputer(host) && [...aliases, agent, proxyAlias].includes(host)) {
    conflict(
      `target host '${host}' is also a name on the agent network. Use its full name, or remove that alias.`,
    );
  }
  if (hosts.includes(grant.alias) || grant.alias === agent) {
    conflict(
      `the alias '${grant.alias}' is the agent name or the target host of a grant. Give a different alias.`,
    );
  }
}

export const allowPort = defineOperation<AllowPortInput, PortGrant>({
  name: 'allowPort',
  summary: 'Give an agent access to one TCP port (the workload uses ALIAS:PORT)',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    requireManagedNetwork(record);
    const target = { host: assertHost(input.target.host), port: assertPort(input.target.port) };
    const alias = assertAlias(input.alias ?? defaultAlias(target.host));
    const port = assertPort(input.port ?? target.port);
    const networks = [...new Set((input.networks ?? []).map(assertNetworkName))].filter(
      (n) => n !== 'bridge',
    );
    for (const n of networks) {
      if (!(await ctx.docker.network(n)))
        throw new SandboxError(SandboxErrorCode.NetworkNotFound, `network '${n}' not found`);
    }
    const grant: PortGrant = { alias, port, target, networks };
    checkNames(record, grant, resourceNames(ctx.config, record.name).proxyAlias);

    const existing = record.ports.find((p) => p.alias === alias && p.port === port);
    if (existing && (existing.target.host !== target.host || existing.target.port !== target.port)) {
      conflict(
        `${alias}:${port} is used already (${existing.target.host}:${existing.target.port}). Remove it first.`,
      );
    }
    if (existing) {
      for (const n of networks) if (!existing.networks.includes(n)) existing.networks.push(n);
    } else {
      record.ports.push(grant);
    }

    // Also when nothing changed: this repairs a runtime that does not match the record.
    const subnet = await ensureNetworking(ctx, record.name);
    await syncForwarder(ctx, record, alias, subnet);
    await syncProxy(ctx, record);
    await ctx.state.put(record);
    return existing ?? grant;
  },
});
