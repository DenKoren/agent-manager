import { ownsContainer, selectorOf, workloadContainers } from '../agent/containers.js';
import type { AgentRecord } from '../agent/record.js';
import { checkWorkloadMount, isStale } from '../agent/workload.js';
import type { Context } from '../context.js';
import { defineOperation } from '../operation.js';
import { restoreAgent } from './prepare-agent.js';
import { message, syncLinks } from './shared.js';

export interface WatchOptions {
  /**
   * Remove running containers that cannot see the drop zone (they started
   * before it, for example after a restart). The program that makes them
   * (Hermes) makes new ones. Containers of this tool are restarted.
   */
  removeStale?: boolean;
  log: (line: string) => void;
  signal?: AbortSignal;
  /** Time between the checks for Docker, in milliseconds. */
  retryMs?: number;
}

/** True if a container (its name and labels from a Docker event) belongs to the agent. */
export function matchesAgent(record: AgentRecord, attributes: Record<string, string>): boolean {
  const selector = selectorOf(record);
  if ('name' in selector) return attributes.name === selector.name;
  return Object.entries(selector.labels).every(([k, v]) => attributes[k] === v);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function waitForDocker(ctx: Context, options: WatchOptions): Promise<void> {
  let told = false;
  while (!options.signal?.aborted) {
    try {
      await ctx.docker.ping();
      return;
    } catch {
      if (!told) options.log('waiting for Docker (OrbStack)');
      told = true;
      await sleep(options.retryMs ?? 5000, options.signal);
    }
  }
}

/**
 * Restore all agents (drop zones, mounts, networks), then handle the running
 * containers that cannot see their zone.
 */
export async function restoreAll(ctx: Context, options: WatchOptions): Promise<void> {
  for (const record of await ctx.state.list()) {
    try {
      const result = await restoreAgent(ctx, record);
      const stale = new Set<string>();
      for (const container of await workloadContainers(ctx, record)) {
        if (!(await isStale(ctx, record, container))) continue;
        stale.add(container.name);
        if (!options.removeStale) {
          options.log(`${record.name}: container ${container.name} started before the drop zone; restart it`);
        } else if (ownsContainer(record)) {
          await ctx.docker.raw(['restart', container.name]);
          options.log(`${record.name}: restarted ${container.name} (it started before the drop zone)`);
        } else {
          await ctx.docker.remove(container.name);
          options.log(`${record.name}: removed ${container.name} (it started before the drop zone)`);
        }
      }
      for (const issue of result.issues.filter((i) => !stale.has(i.item))) {
        options.log(`${record.name}: ${issue.kind} ${issue.item}: ${issue.message}`);
      }
      options.log(`${record.name}: ready (${record.mounts.length} mounts)`);
    } catch (error) {
      options.log(`${record.name}: cannot restore: ${message(error)}`);
    }
  }
}

/** A container of an agent started: check its zone mount and make the same-path links. */
async function onStart(ctx: Context, options: WatchOptions, id: string, attributes: Record<string, string>) {
  for (const record of await ctx.state.list()) {
    if (!matchesAgent(record, attributes)) continue;
    const name = attributes.name ?? id;
    const container = await ctx.docker.container(id);
    if (!container) continue;
    try {
      checkWorkloadMount(ctx, record.name, container);
    } catch (error) {
      options.log(`${record.name}: container ${name}: ${message(error)}`);
      continue;
    }
    const issues = await syncLinks(ctx, record);
    for (const issue of issues) options.log(`${record.name}: ${issue.kind} ${issue.item}: ${issue.message}`);
    options.log(`${record.name}: container ${name} started; mounts are available`);
  }
}

/**
 * Keep the agents ready while Docker runs: restore all agents when Docker
 * starts (and again after it restarts), then follow the container starts:
 * check the zone mount of each new container of an agent and make its
 * same-path links. Returns when the signal aborts.
 */
export const watchAgents = defineOperation<WatchOptions, void>({
  name: 'watchAgents',
  summary: 'Keep all agents ready: restore them when Docker starts, and set up each new workload container',
  run: watch,
});

async function watch(ctx: Context, options: WatchOptions): Promise<void> {
  while (!options.signal?.aborted) {
    await waitForDocker(ctx, options);
    if (options.signal?.aborted) return;
    await restoreAll(ctx, options);
    let queue = Promise.resolve();
    options.log('watching container starts');
    await ctx.docker.containerStarts((id, attributes) => {
      queue = queue.then(() =>
        onStart(ctx, options, id, attributes).catch((error) => options.log(`event: ${message(error)}`)),
      );
    }, options.signal);
    await queue;
    if (options.signal?.aborted) return;
    options.log('Docker events stopped');
    await sleep(options.retryMs ?? 5000, options.signal);
  }
}
