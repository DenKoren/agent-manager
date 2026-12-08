import type { MountTargetInfo } from '@agent-manager/contract';
import { workloadContainers } from '../agent/containers.js';
import { agentMountTarget } from '../agent/setup.js';
import { agentType } from '../agent-types/index.js';
import { defineOperation } from '../operation.js';
import { assertMountTarget } from '../validate.js';
import { requireRecord } from './shared.js';

/** The input of the "setMountTarget" operation. */
export interface ConfigureMountRootInput {
  agent: string;
  /** The path in the workload. Empty: remove the saved path, so the default applies again. */
  root: string;
}

/** The result of a "configure" command: the saved path and what it needs. */
export interface ConfigureMountRootResult extends MountTargetInfo {
  /** The name of the setting, as the command line gives it. */
  setting: 'in-container-mount-root';
  /** The saved path before the change. */
  previous: string;
  /** Running workload containers that mount the drop zone at another path. */
  containers: string[];
  /** True if the agent type can change the configuration of the other program (--configure). */
  configurable: boolean;
}

/**
 * Set the in-container mount root of an agent: the path where the drop zone of
 * the agent appears in its workload. The path is saved; a workload that exists
 * keeps the path it started with, and a new workload uses the new path.
 */
export const setMountTarget = defineOperation<ConfigureMountRootInput, ConfigureMountRootResult>({
  name: 'setMountTarget',
  summary: 'Change where the drop zone of an agent appears in its workload (it applies to new containers)',
  async run(ctx, { agent, root }) {
    const record = await requireRecord(ctx, agent);
    const previous = record.mountTarget;
    const value = root.trim() === '' ? '' : assertMountTarget(root.trim());
    record.mountTarget = value;
    await ctx.state.put(record);

    const effective = agentMountTarget(ctx, record);
    const zone = ctx.zone.zonePath(agent);
    const containers: string[] = [];
    for (const container of await workloadContainers(ctx, record)) {
      if (!container.running) continue;
      const mount = container.mounts.find((m) => m.destination === effective);
      if (!mount || mount.source !== zone) containers.push(container.name);
    }
    return {
      agent,
      root: value,
      effective,
      restart: containers.length > 0,
      setting: 'in-container-mount-root',
      previous,
      containers,
      configurable: Boolean(agentType(record.type).configure),
    };
  },
});
