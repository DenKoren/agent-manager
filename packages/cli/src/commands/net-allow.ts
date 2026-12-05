import { parsePort, parseTarget } from '@agent-manager/core';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['net', 'allow'],
  summary: 'Give an agent access to one TCP port (no restart)',
  description:
    'The workload connects to ALIAS:PORT. A forwarder sends the connection to HOST:PORT.\n' +
    'HOST can be "localhost" (a service on this computer), a container name (give --network ' +
    'and --as), or a host name or IPv4 address (for an IP address, give --as).\n' +
    'Default alias: "host" for this computer, else the first part of HOST. The grant is saved.\n' +
    'Raw TCP clients connect to ALIAS:PORT directly. HTTP(S) clients that use the proxy variables go through ' +
    'the proxy, which permits the aliases and their ports. Both reach the same service.',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'target', description: 'HOST:PORT' },
  ],
  options: [
    { flags: '-a, --as <alias>', description: 'name that the workload uses (no dots)' },
    { flags: '-p, --port <port>', description: 'port that the workload uses (default: the target port)' },
    {
      flags: '-n, --network <network>',
      description: 'extra network for the forwarder (repeatable)',
      repeatable: true,
      complete: 'network',
    },
  ],
  examples: [
    'agent-manager net allow hermes localhost:5432                   # hermes uses host:5432',
    'agent-manager net allow --as mcp hermes localhost:3000          # hermes uses mcp:3000',
    'agent-manager net allow -n devnet --as pg hermes postgres:5432  # container on network devnet',
  ],
  async run(ctx, args, opts) {
    const grant = await ctx.toolkit().allowPort({
      agent: str(args, 'agent'),
      target: parseTarget(str(args, 'target')),
      alias: typeof opts.as === 'string' ? opts.as : undefined,
      port: typeof opts.port === 'string' ? parsePort(opts.port) : undefined,
      networks: Array.isArray(opts.network) ? (opts.network as string[]) : [],
    });
    ctx.print(
      grant,
      () =>
        `${str(args, 'agent')} can reach ${grant.alias}:${grant.port} -> ${grant.target.host}:${grant.target.port}`,
    );
    return 0;
  },
});
