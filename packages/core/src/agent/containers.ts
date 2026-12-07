import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { agentType } from '../agent-types/index.js';
import type { ContainerInfo } from '../backend/docker.js';
import type { Context } from '../context.js';
import type { AgentRecord } from './record.js';

/**
 * How the tool finds the workload containers of an agent: by a name (one
 * container), or by labels (any number of containers, for example the
 * sandboxes that Hermes makes). Text: a container name, or
 * "label=KEY=VALUE[,KEY=VALUE...]".
 */
export type ContainerSelector = { name: string } | { labels: Record<string, string> };

export function parseSelector(text: string): ContainerSelector {
  if (!text.startsWith('label=')) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(text)) {
      throw new SandboxError(SandboxErrorCode.InvalidArgument, `incorrect container name: '${text}'`);
    }
    return { name: text };
  }
  const labels: Record<string, string> = {};
  for (const pair of text.slice('label='.length).split(',')) {
    const [key, ...rest] = pair.split('=');
    if (!key || rest.length === 0) {
      throw new SandboxError(
        SandboxErrorCode.InvalidArgument,
        `incorrect container selector: '${text}'. Use "label=KEY=VALUE[,KEY=VALUE...]".`,
      );
    }
    labels[key] = rest.join('=');
  }
  return { labels };
}

/** The selector text of an agent: its own, else the one of its type, else the agent name. */
export function selectorText(record: AgentRecord): string {
  return record.container || agentType(record.type).container?.(record) || record.name;
}

export function selectorOf(record: AgentRecord): ContainerSelector {
  return parseSelector(selectorText(record));
}

/** True if the tool owns the container (found by name), false if another program makes it. */
export function ownsContainer(record: AgentRecord): boolean {
  return 'name' in selectorOf(record);
}

/** All workload containers of an agent (running or not). */
export async function workloadContainers(ctx: Context, record: AgentRecord): Promise<ContainerInfo[]> {
  const selector = selectorOf(record);
  if ('labels' in selector) return ctx.docker.containers(selector.labels);
  const container = await ctx.docker.container(selector.name);
  return container ? [container] : [];
}

export async function runningContainers(ctx: Context, record: AgentRecord): Promise<ContainerInfo[]> {
  return (await workloadContainers(ctx, record)).filter((c) => c.running);
}

/** One line about a container, for lists in messages. */
export function describeContainer(c: ContainerInfo): string {
  const labels = Object.entries(c.labels)
    .filter(([k]) => k.endsWith('task-id') || k.endsWith('profile'))
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
  return `${c.name}  ${c.id.slice(0, 12)}  ${c.running ? 'running' : 'stopped'}${labels ? `  ${labels}` : ''}`;
}

/**
 * The one running container for "shell" and "acp". With more than one
 * container, `choice` (a name or the start of an ID) selects one; without it,
 * the error lists the containers.
 */
export async function selectContainer(
  ctx: Context,
  record: AgentRecord,
  choice?: string,
): Promise<ContainerInfo> {
  const all = await workloadContainers(ctx, record);
  const matches = choice
    ? all.filter((c) => c.name === choice || c.name === `/${choice}` || c.id.startsWith(choice))
    : all;
  if (matches.length === 0) {
    throw new SandboxError(
      SandboxErrorCode.WorkloadMissing,
      choice
        ? `agent '${record.name}' has no workload container '${choice}'`
        : `workload '${record.name}' not found`,
    );
  }
  if (matches.length > 1) {
    throw new SandboxError(
      SandboxErrorCode.InvalidArgument,
      `agent '${record.name}' has ${matches.length} workload containers. Select one with --container NAME:\n` +
        matches.map((c) => `  ${describeContainer(c)}`).join('\n'),
      { containers: matches.map((c) => c.name) },
    );
  }
  const [container] = matches as [ContainerInfo];
  if (!container.running) {
    throw new SandboxError(
      SandboxErrorCode.WorkloadNotRunning,
      `workload container '${container.name}' of agent '${record.name}' is not running. Start it with "agent-manager start ${record.name}".`,
    );
  }
  return container;
}
