import { stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, resolve } from 'node:path';
import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { selectContainer } from '../agent/containers.js';
import type { AgentRecord } from '../agent/record.js';
import { agentCommands } from '../agent/workload.js';
import type { Context } from '../context.js';
import { defineOperation } from '../operation.js';
import { addMount } from './add-mount.js';
import { message, requireRecord } from './shared.js';

export interface RunAcpInput {
  name: string;
  /** Arguments for the ACP command. */
  args?: string[];
  /**
   * Make the directories of the ACP sessions available in the workload at
   * their host paths: attach a host directory read-write (a saved mount), or
   * make an empty directory for a temporary or missing path.
   */
  autoMount?: boolean;
  /** The container, if the agent has more than one (a name or the start of an ID). */
  container?: string;
}

/** The ACP requests that give the working directory of a session. */
const SESSION_METHODS = new Set(['session/new', 'session/load', 'session/resume', 'session/fork']);
const TEMP_ROOTS = [tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'];

function within(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root.replace(/\/$/, '')}/`);
}

async function isHostDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** A mount name from the last part of the path that the agent does not use yet. */
function freeMountName(record: AgentRecord, path: string): string {
  const base =
    basename(path)
      .replace(/^\.+/, '')
      .replace(/[\t\n]/g, '') || 'dir';
  let name = base;
  for (let n = 2; record.mounts.some((m) => m.name === name); n++) name = `${base}-${n}`;
  return name;
}

/** Make one session directory available in the workload at its host path. */
async function makeAvailable(
  ctx: Context,
  agent: string,
  container: string,
  user: string | undefined,
  path: string,
) {
  const record = await requireRecord(ctx, agent);
  if (record.mounts.some((m) => m.samePath && within(path, m.hostPath))) return;
  if ((await isHostDirectory(path)) && !TEMP_ROOTS.some((root) => within(path, root))) {
    await addMount.run(ctx, {
      agent,
      hostPath: path,
      name: freeMountName(record, path),
      readOnly: false,
      samePath: true,
    });
    process.stderr.write(`agent-manager: attached ${path} (read-write) to agent '${agent}'\n`);
    return;
  }
  // A temporary or missing path: an empty directory, so that the session can start.
  const owner = user ? 'chown "$2" "$1"' : 'true';
  await ctx.docker.ok([
    'exec',
    '-u',
    '0',
    container,
    'sh',
    '-c',
    `[ -e "$1" ] || { mkdir -p "$1" && ${owner}; }`,
    'sh',
    path,
    user ?? '',
  ]);
}

/**
 * Run the ACP (Agent Client Protocol) command of an agent in its running
 * workload, as the workload user. Its standard input and output are connected
 * to this process, so that an ACP client (an editor such as bb) can use
 * "agent-manager acp NAME" as the agent command. No port is opened.
 */
export const runAcp = defineOperation<RunAcpInput, { exitCode: number }>({
  name: 'runAcp',
  summary: 'Run the ACP command of an agent in its workload, connected to standard input and output',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.name);
    const { acp, user } = agentCommands(ctx, record);
    if (!acp) {
      throw new SandboxError(
        SandboxErrorCode.InvalidArgument,
        `agent '${input.name}' has no ACP command. Set it with "agent-manager agents set ${input.name} --acp-command CMD".`,
      );
    }
    const container = await selectContainer(ctx, record, input.container);
    const args = [
      'exec',
      '-i',
      ...(user ? ['-u', user] : []),
      container.name,
      'sh',
      '-c',
      `exec ${acp} "$@"`,
      'sh',
      ...(input.args ?? []),
    ];
    if (!input.autoMount) return { exitCode: (await ctx.docker.raw(args, { inheritStdio: true })).code };

    const transformInput = async (line: string): Promise<string> => {
      let request: { method?: unknown; params?: { cwd?: unknown; additionalDirectories?: unknown } };
      try {
        request = JSON.parse(line);
      } catch {
        return line;
      }
      if (typeof request?.method !== 'string' || !SESSION_METHODS.has(request.method)) return line;
      const dirs = [
        request.params?.cwd,
        ...(Array.isArray(request.params?.additionalDirectories) ? request.params.additionalDirectories : []),
      ];
      for (const dir of dirs) {
        if (typeof dir !== 'string' || !dir.startsWith('/')) continue;
        try {
          await makeAvailable(ctx, input.name, container.name, user, resolve(dir));
        } catch (error) {
          process.stderr.write(`agent-manager: cannot make ${dir} available: ${message(error)}\n`);
        }
      }
      return line;
    };
    return { exitCode: (await ctx.docker.raw(args, { transformInput })).code };
  },
});
