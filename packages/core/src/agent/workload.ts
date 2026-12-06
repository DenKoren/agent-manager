import { type RestoreIssue, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { agentType } from '../agent-types/index.js';
import type { ContainerInfo } from '../backend/docker.js';
import type { Context } from '../context.js';
import { shellJoin } from '../exec/shell-quote.js';
import { type AgentCommands, type AgentRecord, COMMAND_KEYS } from './record.js';
import { workloadSetup } from './setup.js';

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
  const s = workloadSetup(ctx, record.name, record.group);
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
  if (!start) {
    const container = await ctx.docker.container(record.name);
    if (!container) {
      throw new SandboxError(
        SandboxErrorCode.WorkloadMissing,
        `workload '${record.name}' not found. Give a start command (--start-command), make the container ` +
          `with "agent-manager run ${record.name} -d IMAGE ...", or see "agent-manager agents show ${record.name}".`,
      );
    }
    checkWorkloadMount(ctx, record.name, container);
    if (!container.running) await ctx.docker.start(record.name);
    return { exitCode: 0, output: '', issues: [] };
  }
  const result = await ctx.host.run(start, commandEnv(ctx, record), interactive);
  const issues: RestoreIssue[] = [];
  if (result.code === 0) {
    const container = await ctx.docker.container(record.name);
    if (!container) {
      issues.push({
        kind: 'environment',
        item: 'workload',
        message: `the start command made no container with the name '${record.name}'`,
      });
    } else {
      try {
        checkWorkloadMount(ctx, record.name, container);
      } catch (error) {
        issues.push({ kind: 'environment', item: 'workload', message: (error as Error).message });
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
  const container = await ctx.docker.container(record.name);
  if (container?.running) await ctx.docker.stop(record.name);
}

/** Remove the workload container and the files of the type. */
export async function removeWorkload(ctx: Context, record: AgentRecord): Promise<void> {
  await ctx.docker.remove(record.name);
  await agentType(record.type).cleanup?.(ctx, record);
}

/** The workload container. Fails with WORKLOAD_MISSING or WORKLOAD_NOT_RUNNING. */
export async function requireRunning(ctx: Context, name: string): Promise<void> {
  const container = await ctx.docker.container(name);
  if (!container) throw new SandboxError(SandboxErrorCode.WorkloadMissing, `workload '${name}' not found`);
  if (!container.running) {
    throw new SandboxError(
      SandboxErrorCode.WorkloadNotRunning,
      `workload '${name}' is not running. Start it with "agent-manager start ${name}".`,
    );
  }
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
