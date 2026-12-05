import type {
  AgentInfo,
  MountInfo,
  NetworkAccess,
  PrepareResult,
  RestoreIssue,
  WorkloadState,
} from '@agent-manager/contract';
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

export function formatAgents(output: Output, agents: AgentInfo[]): string {
  if (agents.length === 0)
    return paint(output, 'gray', 'No agents. Make one with "agent-manager agents create NAME".');
  return table(
    output,
    ['NAME', 'WORKLOAD', 'MOUNTS', 'PORTS', 'WEB', 'NETWORKS'],
    agents.map((a) => [
      a.name,
      workload(output, a.workload),
      String(a.mounts),
      String(a.ports),
      String(a.web),
      String(a.networks),
    ]),
  );
}

export function formatAgent(output: Output, a: AgentInfo): string {
  return [
    `${paint(output, 'bold', 'Agent:')}    ${a.name}`,
    `${paint(output, 'bold', 'Workload:')} ${workload(output, a.workload)}`,
    `${paint(output, 'bold', 'Created:')}  ${a.createdAt}`,
    `${paint(output, 'bold', 'Access:')}   ${a.mounts} mounts, ${a.ports} ports, ${a.web} web patterns, ${a.networks} networks`,
  ].join('\n');
}

export function formatIssues(output: Output, issues: RestoreIssue[]): string {
  return issues
    .map((i) => `${paint(output, 'yellow', 'warning:')} ${i.kind} '${i.item}': ${i.message}`)
    .join('\n');
}

export function formatPrepare(
  output: Output,
  result: PrepareResult,
  settings: { mountTarget: string; proxyUrl: string },
): string {
  const a = result.agent;
  const head = result.created
    ? `${paint(output, 'green', 'Created')} agent ${paint(output, 'bold', a.name)}.`
    : `${paint(output, 'green', 'Prepared')} agent ${paint(output, 'bold', a.name)}: restored ${a.mounts} mounts, ${a.ports} ports, ${a.web} web patterns, ${a.networks} networks.`;
  const lines = [
    head,
    `  drop zone in the workload: ${settings.mountTarget} (bind with propagation rslave)`,
    `  network:                   the internal sandbox network of the agent`,
    `  web proxy:                 ${settings.proxyUrl}`,
  ];
  if (result.issues.length > 0) lines.push(formatIssues(output, result.issues));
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
      `${mountTarget}/${m.name}`,
    ]),
  );
}

export function formatAccess(output: Output, access: NetworkAccess, proxyUrl: string): string {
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
  parts.push(paint(output, 'bold', 'Web allowlist') + paint(output, 'gray', ` (proxy ${proxyUrl})`));
  parts.push(
    access.web.length === 0
      ? paint(output, 'gray', '  empty: all domains are refused')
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
