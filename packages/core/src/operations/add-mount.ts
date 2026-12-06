import { realpath, stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { type MountInfo, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { checkWorkloadMount } from '../agent/workload.js';
import { defineOperation } from '../operation.js';
import { assertMountName } from '../validate.js';
import { ensureZone, requireRecord } from './shared.js';

export interface AddMountInput {
  agent: string;
  hostPath: string;
  name?: string;
  readOnly?: boolean;
  /** Also make the directory appear at its host path in the workload (with a symbolic link). */
  samePath?: boolean;
}

async function hostDirectory(path: string): Promise<string> {
  try {
    const real = await realpath(resolve(path));
    if ((await stat(real)).isDirectory()) return real;
  } catch {
    // Reported below.
  }
  throw new SandboxError(SandboxErrorCode.InvalidArgument, `not a directory: ${path}`);
}

export const addMount = defineOperation<AddMountInput, MountInfo>({
  name: 'addMount',
  summary: 'Attach a host directory to an agent while its workload runs',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    const name = assertMountName(input.name ?? basename(resolve(input.hostPath)));
    if (record.mounts.some((m) => m.name === name)) {
      throw new SandboxError(
        SandboxErrorCode.MountExists,
        `agent '${record.name}' has a mount '${name}' already`,
      );
    }
    const hostPath = await hostDirectory(input.hostPath);
    const spec = {
      name,
      hostPath,
      readOnly: input.readOnly ?? false,
      ...(input.samePath ? { samePath: true } : {}),
    };

    await ensureZone(ctx, record.name);
    const container = await ctx.docker.container(record.name);
    if (container) checkWorkloadMount(ctx, record.name, container);
    await ctx.zone.bind(record.name, spec, container?.running ? container.pid : undefined);
    // The link needs a running workload. Otherwise, "start" makes it.
    if (spec.samePath && container?.running) {
      try {
        await ctx.links.link(record.name, spec);
      } catch (error) {
        await ctx.zone.unbind(record.name, spec.name, true);
        throw error;
      }
    }

    record.mounts.push(spec);
    await ctx.state.put(record);
    return { ...spec, agent: record.name, active: true };
  },
});
