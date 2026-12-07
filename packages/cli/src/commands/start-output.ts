import type { StartAgentResult } from '@agent-manager/core';
import { accessSummary, formatIssues, formatNotes } from '../format.js';
import { type Output, paint } from '../output.js';

/** The text output of a start (for "start" and "agents create --start"). */
export function formatStart(output: Output, result: StartAgentResult): string {
  const a = result.prepare.agent;
  const lines: string[] = [];
  if (result.exitCode !== 0) {
    lines.push(
      `${paint(output, 'red', 'error:')} the workload of ${a.name} did not start (exit code ${result.exitCode}).`,
    );
    if (result.output) lines.push(result.output);
  } else {
    const verb = result.created ? 'Created and started' : 'Started';
    lines.push(`${paint(output, 'green', verb)} ${a.name}: ${accessSummary(a)}.`);
    lines.push(
      paint(
        output,
        'gray',
        `Next: agent-manager mount add --rw ${a.name} ~/work/project   |   agent-manager status ${a.name}`,
      ),
    );
  }
  lines.push(...formatNotes(output, result.prepare.notes));
  if (result.prepare.issues.length > 0) lines.push(formatIssues(output, result.prepare.issues));
  return lines.join('\n');
}

export function startExitCode(result: StartAgentResult): number {
  return result.exitCode === 0 && result.prepare.issues.length === 0 ? 0 : 1;
}
