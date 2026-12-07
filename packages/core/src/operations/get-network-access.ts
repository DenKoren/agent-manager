import type { NetworkAccess } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

export const getNetworkAccess = defineOperation<{ agent: string }, NetworkAccess>({
  name: 'getNetworkAccess',
  summary: 'Show the network access of an agent',
  async run(ctx, { agent }) {
    const record = await requireRecord(ctx, agent);
    if (record.network === 'external') {
      return { agent, ports: [], web: [], webActive: false, internet: false, networks: [], external: true };
    }
    const forwarders = await ctx.forwarders.list(agent);
    const proxy = await ctx.docker.container(ctx.proxy.name(agent));
    return {
      agent,
      ports: record.ports.map((grant) => {
        const f = forwarders.find((x) => x.alias === grant.alias);
        const rule = f?.rules.find((r) => r.port === grant.port);
        const active =
          !!f?.running &&
          !!rule &&
          rule.target.host === grant.target.host &&
          rule.target.port === grant.target.port;
        return { ...grant, active };
      }),
      web: [...record.web],
      webActive: proxy?.running ?? false,
      internet: record.internet,
      networks: [...record.networks],
    };
  },
});
