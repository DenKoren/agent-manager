import type { Context } from '../context.js';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

/** What a workload container needs to be in the sandbox of an agent. */
export interface WorkloadSetup {
  agent: string;
  /** The container must have this name: the tool finds the workload by it. */
  containerName: string;
  /** The internal network of the agent. */
  network: string;
  /** The internal network of the group of the agent, if it has a group. */
  groupNetwork?: string;
  /** The drop zone in the OrbStack VM. Bind it at `mountTarget` with propagation rslave. */
  dropZone: string;
  mountTarget: string;
  /** The proxy container. The workload reaches it by the alias in the proxy URL. */
  proxyContainer: string;
  /** Proxy variables for the workload. */
  env: Record<string, string>;
  /** The "docker run" arguments for all of the above. */
  dockerRunArgs: string[];
}

export function workloadSetup(ctx: Context, name: string, group?: string): WorkloadSetup {
  const proxy = ctx.proxy.url();
  const noProxy = 'localhost,127.0.0.1';
  const env = {
    HTTP_PROXY: proxy,
    HTTPS_PROXY: proxy,
    http_proxy: proxy,
    https_proxy: proxy,
    NO_PROXY: noProxy,
    no_proxy: noProxy,
  };
  const dropZone = ctx.zone.zonePath(name);
  const network = ctx.network.name(name);
  const groupNetwork = group ? ctx.network.groupName(group) : undefined;
  return {
    agent: name,
    containerName: name,
    network,
    ...(groupNetwork ? { groupNetwork } : {}),
    dropZone,
    mountTarget: ctx.config.mountTarget,
    env,
    proxyContainer: ctx.proxy.name(name),
    dockerRunArgs: [
      '--name',
      name,
      '--mount',
      `type=bind,src=${dropZone},dst=${ctx.config.mountTarget},bind-propagation=rslave`,
      '--network',
      network,
      ...(groupNetwork ? ['--network', groupNetwork] : []),
      ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    ],
  };
}

export const getWorkloadSetup = defineOperation<{ name: string }, WorkloadSetup>({
  name: 'getWorkloadSetup',
  summary: 'Show what a workload container needs: name, network, drop zone and proxy variables',
  async run(ctx, { name }) {
    const record = await requireRecord(ctx, name);
    return workloadSetup(ctx, name, record.group);
  },
});
