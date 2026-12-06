import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { type WorkloadSetup, workloadSetup } from '../agent/setup.js';
import { resourceNames } from '../config.js';
import type { Context } from '../context.js';
import { shellJoin } from '../exec/shell-quote.js';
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
 * proxy variables and the data directory of the agent. hermes runs in YOLO mode
 * (no approval prompts for commands), because the sandbox limits what it can do.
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
    '      - HERMES_YOLO_MODE=1        # no approval prompts: the sandbox is the limit',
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
 * dashboard uses a fixed host port, so it cannot run for several agents. The
 * type adds the compose override (prepare), the compose commands and internet
 * mode for a new agent.
 */
export const hermesType = defineAgentType({
  type: 'hermes',
  summary: 'The hermes agent, started from its hermes-agent repository with Docker Compose',
  options: {
    path: {
      flag: '-p, --path <dir>',
      description: 'the hermes-agent repository (with docker-compose.yml)',
      complete: 'directory',
    },
    data: {
      flag: '-d, --data <dir>',
      description: 'the hermes data directory (default: ~/.hermes for "hermes", else ~/.hermes-NAME)',
      complete: 'directory',
    },
  },
  defaults: { internet: true },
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
  commands(ctx, record) {
    const compose = shellJoin(hermesComposeArgs(ctx, record.name, record.options.path ?? ''));
    return {
      start: `HERMES_UID=$(id -u) HERMES_GID=$(id -g) docker ${compose} up -d gateway`,
      stop: `docker ${compose} stop gateway`,
      acp: 'hermes acp',
      user: 'hermes',
    };
  },
  async prepare(ctx, record) {
    const data = record.options.data ?? hermesDataDir(record.name);
    const file = overrideFile(ctx, record.name);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, hermesOverride(workloadSetup(ctx, record.name, record.group), data));
    await mkdir(data, { recursive: true });
  },
  async cleanup(ctx, record) {
    await rm(join(overrideFile(ctx, record.name), '..'), { recursive: true, force: true });
  },
});
