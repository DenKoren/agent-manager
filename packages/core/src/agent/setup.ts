import { agentType } from '../agent-types/index.js';
import type { Context } from '../context.js';
import type { AgentRecord } from './record.js';

/**
 * Where the drop zone of an agent appears in its workload: the saved value of
 * the agent, else the default of its type, else the setting of this tool
 * (AGENT_MANAGER_MOUNT_TARGET).
 */
export function agentMountTarget(ctx: Context, record: Pick<AgentRecord, 'type' | 'mountTarget'>): string {
  return record.mountTarget || agentType(record.type).defaultMountTarget || ctx.config.mountTarget;
}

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
  /** The value of "--mount" that binds the drop zone (for "docker run" of another program). */
  mountArg: string;
  /** The "docker run" arguments for all of the above. */
  dockerRunArgs: string[];
}

/**
 * What a workload container needs. With an external network, only the name
 * and the drop zone: the other program controls the network.
 */
export function workloadSetup(
  ctx: Context,
  {
    name,
    group,
    network: mode,
    type,
    mountTarget,
  }: Pick<AgentRecord, 'name' | 'group' | 'network' | 'type' | 'mountTarget'>,
): WorkloadSetup {
  const managed = mode !== 'external';
  const proxy = ctx.proxy.url();
  const noProxy = 'localhost,127.0.0.1';
  const env: Record<string, string> = managed
    ? {
        HTTP_PROXY: proxy,
        HTTPS_PROXY: proxy,
        http_proxy: proxy,
        https_proxy: proxy,
        NO_PROXY: noProxy,
        no_proxy: noProxy,
      }
    : {};
  const dropZone = ctx.zone.zonePath(name);
  const network = managed ? ctx.network.name(name) : '';
  const groupNetwork = managed && group ? ctx.network.groupName(group) : undefined;
  const target = agentMountTarget(ctx, { type, mountTarget });
  const mountArg = `type=bind,source=${dropZone},target=${target},bind-propagation=rslave`;
  return {
    agent: name,
    containerName: name,
    network,
    ...(groupNetwork ? { groupNetwork } : {}),
    dropZone,
    mountTarget: target,
    env,
    proxyContainer: managed ? ctx.proxy.name(name) : '',
    mountArg,
    dockerRunArgs: [
      '--name',
      name,
      '--mount',
      mountArg,
      ...(managed ? ['--network', network] : []),
      ...(groupNetwork ? ['--network', groupNetwork] : []),
      ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    ],
  };
}
