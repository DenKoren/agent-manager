import { defineOperation } from '../operation.js';

export interface NetworkSummary {
  name: string;
  internal: boolean;
  /** True for the sandbox networks that this tool made. */
  managed: boolean;
}

export const listNetworks = defineOperation<void, NetworkSummary[]>({
  name: 'listNetworks',
  summary: 'List the Docker networks',
  async run(ctx) {
    const networks = await ctx.docker.networks();
    return networks
      .map((n) => ({
        name: n.name,
        internal: n.internal,
        managed: `${ctx.config.labelPrefix}.agent` in n.labels,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});
