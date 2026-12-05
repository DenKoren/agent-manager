import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { resourceNames } from '../config.js';
import type { Context } from '../context.js';
import type { WorkloadSetup } from '../operations/get-workload-setup.js';
import { workloadSetup } from '../operations/get-workload-setup.js';
import { defineAgentType } from './type.js';

/** Expand a leading "~" and make the path absolute. */
export function expandPath(path: string): string {
  return resolve(path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path);
}

/** The default data directory: ~/.hermes for the agent "hermes", else ~/.hermes-<name>. */
export function hermesDataDir(name: string): string {
  return join(homedir(), name === 'hermes' ? '.hermes' : `.hermes-${name}`);
}

/**
 * The Docker Compose override for the hermes-agent repository. Its
 * docker-compose.yml has the service "gateway" on the host network. The
 * override gives it the name of the agent, removes the host network and adds
 * the sandbox: the agent network (and the group network), the drop zone, the
 * proxy variables and the data directory of the agent.
 */
export function hermesOverride(s: WorkloadSetup, data = hermesDataDir(s.agent)): string {
  const networks = s.groupNetwork ? '[sandbox, group]' : '[sandbox]';
  return [
    `# Sandbox override for hermes-agent (agent "${s.agent}"), made by agent-manager.`,
    'services:',
    '  gateway:',
    `    container_name: ${s.containerName}`,
    '    network_mode: !reset null      # remove the host network of docker-compose.yml',
    `    networks: ${networks}            # internal networks only: no internet, no host`,
    '    volumes:',
    '      - type: bind',
    `        source: ${data}`,
    '        target: /opt/data',
    '      - type: bind',
    `        source: ${s.dropZone}   # a path in the OrbStack VM`,
    `        target: ${s.mountTarget}`,
    '        bind:',
    '          propagation: rslave',
    '          create_host_path: false  # fail if "agent-manager agent prepare" did not run',
    '    environment:',
    ...Object.entries(s.env).map(([k, v]) => `      - ${k}=${v}`),
    'networks:',
    '  sandbox:',
    `    name: ${s.network}`,
    '    external: true',
    ...(s.groupNetwork ? ['  group:', `    name: ${s.groupNetwork}`, '    external: true'] : []),
    '',
  ].join('\n');
}

function overrideFile(ctx: Context, name: string): string {
  return join(ctx.config.stateDir, 'workloads', name, 'docker-compose.override.yml');
}

/** The "docker compose" arguments for the hermes workload of an agent. */
export function hermesComposeArgs(ctx: Context, name: string, path: string): string[] {
  return [
    'compose',
    '--project-directory',
    path,
    '-f',
    join(path, 'docker-compose.yml'),
    '-f',
    overrideFile(ctx, name),
    '-p',
    resourceNames(ctx.config, name).project,
  ];
}

/**
 * The hermes agent (NousResearch/hermes-agent), started with the Docker
 * Compose setup of its repository. Only the "gateway" service starts: the
 * dashboard uses a fixed host port, so it cannot run for several agents.
 */
export const hermesType = defineAgentType({
  type: 'hermes',
  summary: 'The hermes agent, started from its hermes-agent repository with Docker Compose',
  options: {
    path: { description: 'the hermes-agent repository (with docker-compose.yml)', required: true },
    data: { description: 'the hermes data directory (default: ~/.hermes for "hermes", else ~/.hermes-NAME)' },
  },
  acp: { command: ['/opt/hermes/.venv/bin/hermes-acp'], user: 'hermes' },
  internetByDefault: true,
  async normalize(name, options) {
    if (!options.path) {
      throw new SandboxError(
        SandboxErrorCode.InvalidArgument,
        'give the hermes-agent repository with --path (it is saved for the next starts)',
      );
    }
    const path = expandPath(options.path);
    try {
      await stat(join(path, 'docker-compose.yml'));
    } catch {
      throw new SandboxError(SandboxErrorCode.InvalidArgument, `no docker-compose.yml in ${path}`);
    }
    return { path, data: expandPath(options.data ?? hermesDataDir(name)) };
  },
  async start(ctx, record, io) {
    const path = record.options?.path ?? '';
    const data = record.options?.data ?? hermesDataDir(record.name);
    const file = overrideFile(ctx, record.name);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, hermesOverride(workloadSetup(ctx, record.name, record.group), data));
    await mkdir(data, { recursive: true });
    const result = await ctx.docker.raw(
      [...hermesComposeArgs(ctx, record.name, path), 'up', '-d', 'gateway'],
      {
        inheritStdio: io.interactive,
        env: {
          HERMES_UID: String(process.getuid?.() ?? 10000),
          HERMES_GID: String(process.getgid?.() ?? 10000),
        },
      },
    );
    return { exitCode: result.code, output: (result.stdout + result.stderr).trim() };
  },
  async stop(ctx, record) {
    const container = await ctx.docker.container(record.name);
    if (container?.running) await ctx.docker.stop(record.name);
  },
  async remove(ctx, record) {
    await ctx.docker.remove(record.name);
    await rm(join(overrideFile(ctx, record.name), '..'), { recursive: true, force: true });
  },
});
