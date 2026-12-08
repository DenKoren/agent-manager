import type {
  AgentInfo,
  MountInfo,
  NetworkAccess,
  PrepareResult,
  RestoreIssue,
  WorkloadState,
} from '@agent-manager/contract';
import {
  type AgentCommands,
  type AgentSummary,
  COMMAND_KEYS,
  COMMANDS,
  type ConfigureMountRootResult,
  shellQuote,
  type WorkloadContainerStatus,
  type WorkloadSetup,
} from '@agent-manager/core';
import { type Output, paint } from './output.js';

// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escape codes.
const ANSI = /\x1b\[[0-9;]*m/g;

function visibleLength(text: string): number {
  return text.replace(ANSI, '').length;
}

/** A plain text table. The columns are aligned; the last column is not padded. */
export function table(output: Output, headers: string[], rows: string[][]): string {
  const all = [headers.map((h) => paint(output, 'bold', h)), ...rows];
  const widths = headers.map((_, i) => Math.max(...all.map((r) => visibleLength(r[i] ?? ''))));
  return all
    .map((row) =>
      row
        .map((cell, i) =>
          i === row.length - 1 ? cell : cell + ' '.repeat((widths[i] ?? 0) - visibleLength(cell)),
        )
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

export function workload(output: Output, state: WorkloadState): string {
  const style = state === 'running' ? 'green' : state === 'stopped' ? 'yellow' : 'gray';
  return paint(output, style, state);
}

export function formatAgents(output: Output, agents: AgentSummary[]): string {
  if (agents.length === 0)
    return paint(output, 'gray', 'No agents. Make one with "agent-manager agent create TYPE --start".');
  return table(
    output,
    ['NAME', 'TYPE', 'GROUP', 'WORKLOAD', 'MOUNTS', 'PORTS', 'WEB', 'NETWORKS'],
    agents.map((a) => [
      a.name,
      a.type,
      a.group ?? '-',
      workload(output, a.workload),
      String(a.mounts),
      String(a.ports),
      String(a.web),
      String(a.networks),
    ]),
  );
}

/** Name, type, group, options, workload state and access counts of an agent. */
export function formatAgentHeader(output: Output, a: AgentSummary): string {
  return [
    `${paint(output, 'bold', 'Agent:')}    ${a.name}`,
    `${paint(output, 'bold', 'Type:')}     ${a.type}${a.group ? `   group: ${a.group}` : ''}`,
    ...Object.entries(a.options).map(([k, v]) => `${paint(output, 'bold', `${k}:`.padEnd(10))}${v}`),
    `${paint(output, 'bold', 'Workload:')} ${workload(output, a.workload)}`,
    `${paint(output, 'bold', 'Created:')}  ${a.createdAt}`,
    `${paint(output, 'bold', 'Access:')}   ${accessSummary(a)}`,
  ].join('\n');
}

/** The workload containers of an agent, with the state of their zone mount. */
export function formatContainers(
  output: Output,
  containers: readonly WorkloadContainerStatus[],
  expectedTarget: string,
): string {
  if (containers.length === 0) return paint(output, 'gray', '  none yet');
  const zone = (c: WorkloadContainerStatus): string => {
    if (c.stale) return paint(output, 'red', 'stale: restart the container');
    if (c.propagation === 'missing') return paint(output, 'red', 'missing: add the mount flag below');
    if (!['rslave', 'rshared'].includes(c.propagation))
      return paint(output, 'red', `${c.propagation}: must be rslave`);
    if (c.mountTarget && c.mountTarget !== expectedTarget)
      return paint(
        output,
        'yellow',
        `${c.propagation} at ${c.mountTarget}: remove it, a new container uses ${expectedTarget}`,
      );
    return paint(output, 'green', `${c.propagation} at ${c.mountTarget ?? expectedTarget}`);
  };
  return table(
    output,
    ['  NAME', 'ID', 'STATE', 'ZONE MOUNT'],
    containers.map((c) => [
      `  ${c.name}`,
      c.id.slice(0, 12),
      c.running ? paint(output, 'green', 'running') : paint(output, 'gray', 'stopped'),
      zone(c),
    ]),
  );
}

/** The commands of an agent. "(type)" marks the commands that come from the agent type. */
export function formatCommands(output: Output, commands: AgentCommands, own: readonly string[]): string {
  return COMMAND_KEYS.map((key) => {
    const value = commands[key];
    const text = value ?? paint(output, 'dim', `(${COMMANDS[key].fallback})`);
    const from = value && !own.includes(key) ? paint(output, 'dim', '  (type)') : '';
    return `  ${`${key}:`.padEnd(7)}${text}${from}`;
  }).join('\n');
}

export function formatAgent(output: Output, a: AgentSummary, setup?: WorkloadSetup): string {
  if (!setup) return formatAgentHeader(output, a);
  return [
    formatAgentHeader(output, a),
    '',
    paint(output, 'bold', 'Workload setup'),
    formatSetup(output, setup),
    '',
    paint(output, 'bold', 'Start with docker run') +
      paint(output, 'gray', ` (or: agent-manager run ${a.name} -d IMAGE [COMMAND...])`),
    formatDockerRun(setup),
    '',
    paint(output, 'bold', 'Docker Compose'),
    formatCompose(setup),
  ].join('\n');
}

export function formatIssues(output: Output, issues: RestoreIssue[]): string {
  return issues
    .map((i) => `${paint(output, 'yellow', 'warning:')} ${i.kind} '${i.item}': ${i.message}`)
    .join('\n');
}

/** "1 mount", "2 mounts". */
export function count(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** "2 mounts, 1 port, 0 web patterns, 0 networks". */
export function accessSummary(a: AgentInfo): string {
  return [
    count(a.mounts, 'mount'),
    count(a.ports, 'port'),
    count(a.web, 'web pattern'),
    count(a.networks, 'network'),
  ].join(', ');
}

/** The facts that a workload container needs, as a short list. */
export function formatSetup(output: Output, s: WorkloadSetup): string {
  const label = (text: string) => paint(output, 'bold', text.padEnd(16));
  return [
    `  ${label('container name:')}${s.containerName}`,
    s.network
      ? `  ${label('network:')}${s.network} (internal: no internet, no host)`
      : `  ${label('network:')}external (another program controls it)`,
    ...(s.groupNetwork ? [`  ${label('group network:')}${s.groupNetwork} (the workloads of the group)`] : []),
    `  ${label('drop zone:')}${s.dropZone} -> ${s.mountTarget} (bind, propagation rslave)`,
    `  ${label('mount flag:')}--mount=${s.mountArg}`,
    ...(s.network
      ? [
          `  ${label('web proxy:')}${s.env.HTTPS_PROXY} (container ${s.proxyContainer}; set the proxy variables)`,
        ]
      : []),
  ].join('\n');
}

/** The "docker run" flags, one flag on each line. */
export function formatDockerRun(s: WorkloadSetup, image?: string): string {
  const pairs: string[] = [];
  for (let i = 0; i < s.dockerRunArgs.length; i += 2) {
    pairs.push(`${s.dockerRunArgs[i]} ${shellQuote(s.dockerRunArgs[i + 1] ?? '')}`);
  }
  return `docker run -d \\\n  ${pairs.join(' \\\n  ')} \\\n  ${image ?? 'IMAGE'} [COMMAND...]`;
}

/** A Docker Compose fragment for the workload service. */
export function formatCompose(s: WorkloadSetup, image?: string): string {
  return [
    'services:',
    `  ${s.containerName}:`,
    `    image: ${image ?? 'IMAGE  # your image'}`,
    `    container_name: ${s.containerName}`,
    '    volumes:',
    '      - type: bind',
    `        source: ${s.dropZone}   # a path in the OrbStack VM, not on the Mac`,
    `        target: ${s.mountTarget}`,
    '        bind:',
    '          propagation: rslave',
    '          create_host_path: false',
    ...(s.network
      ? [
          `    networks: ${s.groupNetwork ? '[sandbox, group]' : '[sandbox]'}           # the only networks of the service`,
          '    environment:',
          ...Object.entries(s.env).map(([k, v]) => `      ${k}: ${v}`),
          'networks:',
          '  sandbox:',
          `    name: ${s.network}`,
          '    external: true',
          ...(s.groupNetwork ? ['  group:', `    name: ${s.groupNetwork}`, '    external: true'] : []),
        ]
      : []),
  ].join('\n');
}

/** What the tool changed outside of the sandbox. */
export function formatNotes(output: Output, notes: readonly string[] | undefined): string[] {
  return (notes ?? []).map((n) => `${paint(output, 'cyan', 'note:')} ${n}`);
}

export function formatPrepare(output: Output, result: PrepareResult, setup: WorkloadSetup): string {
  const a = result.agent;
  const head = result.created
    ? `${paint(output, 'green', 'Created')} agent ${paint(output, 'bold', a.name)}.`
    : `${paint(output, 'green', 'Prepared')} agent ${paint(output, 'bold', a.name)}: ${accessSummary(a)}. ${result.issues.length ? 'Some items were not restored:' : 'All saved access is in effect.'}`;
  const lines = [head, formatSetup(output, setup), ...formatNotes(output, result.notes)];
  if (result.issues.length > 0) lines.push(formatIssues(output, result.issues));
  if (a.workload === 'missing' && !setup.network) {
    lines.push(
      '',
      paint(output, 'gray', `The workload containers must bind the zone:  --mount=${setup.mountArg}`),
    );
  } else if (a.workload === 'missing') {
    lines.push(
      '',
      paint(output, 'gray', `Start the workload:  agent-manager run ${a.name} -d IMAGE [COMMAND...]`),
      paint(output, 'gray', `docker run / compose: agent-manager agents show ${a.name}`),
    );
  }
  return lines.join('\n');
}

export function formatMounts(output: Output, mounts: MountInfo[], mountTarget: string): string {
  if (mounts.length === 0) return paint(output, 'gray', 'No directories attached.');
  return table(
    output,
    ['NAME', 'MODE', 'STATE', 'HOST PATH', 'IN WORKLOAD'],
    mounts.map((m) => [
      m.name,
      m.readOnly ? 'ro' : 'rw',
      m.active ? paint(output, 'green', 'attached') : paint(output, 'yellow', 'saved'),
      m.hostPath,
      `${mountTarget}/${m.name}${m.samePath ? ` + ${m.hostPath}` : ''}`,
    ]),
  );
}

export function formatAccess(output: Output, access: NetworkAccess, proxyUrl: string): string {
  if (access.external) {
    return `${paint(output, 'bold', 'Network')}\n  ${paint(output, 'yellow', 'external')}: another program controls the network of the workload (for example, Hermes)`;
  }
  const parts: string[] = [];
  parts.push(
    paint(output, 'bold', 'Port grants') + paint(output, 'gray', ' (the workload connects to ALIAS:PORT)'),
  );
  parts.push(
    access.ports.length === 0
      ? paint(output, 'gray', '  none')
      : table(
          output,
          ['  ALIAS:PORT', 'TARGET', 'STATE', 'NETWORKS'],
          access.ports.map((p) => [
            `  ${p.alias}:${p.port}`,
            `${p.target.host}:${p.target.port}`,
            p.active ? paint(output, 'green', 'active') : paint(output, 'yellow', 'saved'),
            p.networks.join(', ') || '-',
          ]),
        ),
  );
  parts.push('');
  parts.push(
    paint(output, 'bold', 'Web allowlist') +
      paint(output, 'gray', ` (proxy ${proxyUrl}, `) +
      (access.webActive
        ? paint(output, 'green', 'running')
        : paint(output, 'yellow', 'not running: run prepare')) +
      paint(output, 'gray', ')'),
  );
  if (access.internet) {
    parts.push(
      `  ${paint(output, 'green', 'internet mode: on')} — all public domains; this computer and private networks are refused`,
    );
  }
  parts.push(
    access.web.length === 0
      ? paint(output, 'gray', access.internet ? '  (allowlist: empty)' : '  empty: all domains are refused')
      : access.web.map((p) => `  ${p}`).join('\n'),
  );
  parts.push('');
  parts.push(paint(output, 'bold', 'Connected networks'));
  parts.push(
    access.networks.length === 0
      ? paint(output, 'gray', '  none')
      : access.networks.map((n) => `  ${n}`).join('\n'),
  );
  return parts.join('\n');
}

/** The result of "configure in-container-mount-root". */
export function formatMountTarget(output: Output, r: ConfigureMountRootResult): string {
  const lines = [
    `${paint(output, 'bold', r.agent)}: the drop zone is at ${r.effective} in the workload`,
    r.root === ''
      ? `saved path removed: the default of the agent type (or of the tool) applies`
      : `saved: ${r.root}${r.previous === r.root ? ' (unchanged)' : ` (was: ${r.previous || 'the default'})`}`,
  ];
  if (r.containers.length > 0) {
    lines.push(
      paint(
        output,
        'yellow',
        `these containers keep the path they were made with: ${r.containers.join(', ')}. ` +
          `Remove them, so that a new one mounts the drop zone at ${r.effective}.`,
      ),
    );
  }
  if (r.configurable) {
    lines.push(
      `update the mount flag of the other program: agent-manager agent prepare ${r.agent} --configure`,
    );
  }
  return lines.join('\n');
}
