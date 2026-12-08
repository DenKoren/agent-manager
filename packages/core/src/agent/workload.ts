import { type RestoreIssue, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { agentType } from '../agent-types/index.js';
import type { ContainerInfo, ContainerMount } from '../backend/docker.js';
import type { Context } from '../context.js';
import { shellJoin } from '../exec/shell-quote.js';
import { ownsContainer, runningContainers, workloadContainers } from './containers.js';
import { type AgentCommands, type AgentRecord, COMMAND_KEYS } from './record.js';
import { agentMountTarget, workloadSetup } from './setup.js';

// The workload of an agent: the same steps for all agent types. A type gives
// only its default commands and its prepare and cleanup steps.

export interface StartResult {
  exitCode: number;
  /** Output of the start command. Empty when it ran in the terminal. */
  output: string;
  /** Problems with the workload after the start (for example, no container). */
  issues: RestoreIssue[];
}

/** The commands of an agent: the commands of its type, replaced by the commands in its record. */
export function agentCommands(ctx: Context, record: AgentRecord): AgentCommands {
  const commands: AgentCommands = { ...agentType(record.type).commands?.(ctx, record) };
  for (const key of COMMAND_KEYS) if (record.commands[key]) commands[key] = record.commands[key];
  return commands;
}

/**
 * Environment variables for the start and stop commands: the names that a
 * workload container needs to be in the sandbox.
 */
export function commandEnv(ctx: Context, record: AgentRecord): Record<string, string> {
  const s = workloadSetup(ctx, record);
  return {
    AGM_AGENT: s.agent,
    AGM_CONTAINER: s.containerName,
    AGM_NETWORK: s.network,
    AGM_GROUP_NETWORK: s.groupNetwork ?? '',
    AGM_DROP_ZONE: s.dropZone,
    AGM_MOUNT_TARGET: s.mountTarget,
    AGM_PROXY: s.env.HTTPS_PROXY ?? '',
    AGM_DOCKER_RUN_ARGS: shellJoin(s.dockerRunArgs),
  };
}

/**
 * Start the workload: the prepare step of the type, then the start command.
 * With no start command, start the existing container.
 */
export async function startWorkload(
  ctx: Context,
  record: AgentRecord,
  interactive: boolean,
): Promise<StartResult> {
  await agentType(record.type).prepare?.(ctx, record);
  const { start } = agentCommands(ctx, record);
  // Another program makes and starts the containers (found by labels): nothing to start.
  if (!start && !ownsContainer(record)) return { exitCode: 0, output: '', issues: [] };
  if (!start) {
    const containers = await workloadContainers(ctx, record);
    if (containers.length === 0) {
      throw new SandboxError(
        SandboxErrorCode.WorkloadMissing,
        `workload '${record.name}' not found. Give a start command (--start-command), make the container ` +
          `with "agent-manager run ${record.name} -d IMAGE ...", or see "agent-manager agents show ${record.name}".`,
      );
    }
    for (const container of containers) {
      checkWorkloadMount(ctx, record, container);
      if (!container.running) await ctx.docker.start(container.name);
    }
    return { exitCode: 0, output: '', issues: [] };
  }
  const result = await ctx.host.run(start, commandEnv(ctx, record), interactive);
  const issues: RestoreIssue[] = [];
  if (result.code === 0) {
    const containers = await workloadContainers(ctx, record);
    if (containers.length === 0) {
      issues.push({
        kind: 'environment',
        item: 'workload',
        message: `the start command made no workload container (${record.container || `name '${record.name}'`})`,
      });
    }
    for (const container of containers) {
      try {
        checkWorkloadMount(ctx, record, container);
      } catch (error) {
        issues.push({ kind: 'environment', item: container.name, message: (error as Error).message });
      }
    }
  }
  return { exitCode: result.code, output: (result.stdout + result.stderr).trim(), issues };
}

/** Stop the workload: the stop command, or "docker stop" of the container. */
export async function stopWorkload(ctx: Context, record: AgentRecord): Promise<void> {
  const { stop } = agentCommands(ctx, record);
  if (stop) {
    const result = await ctx.host.run(stop, commandEnv(ctx, record), false);
    if (result.code !== 0) {
      const text = (result.stderr || result.stdout).trim() || `exit code ${result.code}`;
      throw new SandboxError(SandboxErrorCode.BackendFailure, `the stop command failed: ${text}`);
    }
    return;
  }
  // Containers that another program makes stay: that program stops them.
  if (!ownsContainer(record)) return;
  for (const container of await runningContainers(ctx, record)) await ctx.docker.stop(container.name);
}

/**
 * Remove the workload container and the files of the type. Containers that
 * another program makes (found by labels) stay: that program owns them.
 */
export async function removeWorkload(ctx: Context, record: AgentRecord): Promise<void> {
  if (ownsContainer(record)) {
    for (const container of await workloadContainers(ctx, record)) await ctx.docker.remove(container.name);
  }
  await agentType(record.type).cleanup?.(ctx, record);
}

/**
 * A running container that mounts the zone but cannot see it: it started
 * before the zone (for example, after a restart). Only a new start fixes it.
 */
export async function isStale(ctx: Context, record: AgentRecord, container: ContainerInfo): Promise<boolean> {
  const mount = zoneMount(ctx, record.name, container);
  return (
    container.running &&
    mount !== undefined &&
    !(await ctx.zone.workloadSees(record.name, container.pid, mount.destination))
  );
}

/** The mount of the drop zone in a container, at any path, or undefined if it has none. */
export function zoneMount(ctx: Context, agent: string, container: ContainerInfo): ContainerMount | undefined {
  const zone = ctx.zone.zonePath(agent);
  return container.mounts.find((m) => m.source === zone);
}

/** The path where a container mounts the drop zone, or the mount root that the agent wants. */
export function zoneDestination(ctx: Context, record: AgentRecord, container: ContainerInfo): string {
  return zoneMount(ctx, record.name, container)?.destination ?? agentMountTarget(ctx, record);
}

export async function staleIssues(
  ctx: Context,
  record: AgentRecord,
  container: ContainerInfo,
): Promise<RestoreIssue[]> {
  if (!(await isStale(ctx, record, container))) return [];
  return [
    {
      kind: 'environment',
      item: container.name,
      message:
        'the workload started before the drop zone (for example, after a restart). Restart the workload.',
    },
  ];
}

/**
 * Make sure that the workload mounts its drop zone correctly: the zone of
 * this agent, at the mount target of the agent, with rslave or rshared
 * propagation.
 */
export function checkWorkloadMount(ctx: Context, record: AgentRecord, container: ContainerInfo): void {
  const agent = record.name;
  const target = agentMountTarget(ctx, record);
  const zone = ctx.zone.zonePath(agent);
  const atTarget = container.mounts.find((m) => m.destination === target);
  if (atTarget && atTarget.source !== zone) {
    throw new SandboxError(
      SandboxErrorCode.WorkloadMisconfigured,
      `workload '${agent}' mounts '${atTarget.source}' at ${target}. It must mount '${zone}'.`,
    );
  }
  const mount = atTarget ?? zoneMount(ctx, agent, container);
  if (!mount) {
    throw new SandboxError(
      SandboxErrorCode.WorkloadMisconfigured,
      `workload '${agent}' does not mount its drop zone (${zone}). Mount it at ${target} with propagation rslave.`,
    );
  }
  if (mount.destination !== target) {
    throw new SandboxError(
      SandboxErrorCode.WorkloadStale,
      `workload '${agent}' mounts its drop zone at ${mount.destination}, not at ${target} (the in-container mount root). ` +
        'A container keeps the mounts it was made with: remove it, so that a new one uses the new path.',
    );
  }
  if (!['rslave', 'rshared'].includes(mount.propagation)) {
    throw new SandboxError(
      SandboxErrorCode.WorkloadMisconfigured,
      `mount propagation of workload '${agent}' is '${mount.propagation}'. It must be rslave or rshared.`,
    );
  }
}
