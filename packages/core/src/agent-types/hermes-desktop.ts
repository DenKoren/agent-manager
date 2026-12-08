import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isSeq, parseDocument, type YAMLSeq } from 'yaml';
import type { AgentRecord } from '../agent/record.js';
import { workloadSetup } from '../agent/setup.js';
import { expandPath } from './hermes.js';
import { defineAgentType } from './type.js';

/** The Hermes configuration file of a profile. */
export function hermesConfigFile(record: AgentRecord): string {
  if (record.options.config) return record.options.config;
  const profile = record.options.profile ?? 'default';
  const home = expandPath('~/.hermes');
  return profile === 'default' ? join(home, 'config.yaml') : join(home, 'profiles', profile, 'config.yaml');
}

/**
 * Put one "--mount" argument for the drop zone in terminal.docker_extra_args
 * of a Hermes configuration (YAML text). An older argument of this tool (a
 * source in the VM root, at any mount target) is replaced: after a change of
 * the in-container mount root, the old argument must go. Comments and the
 * other settings stay. Returns the new text, or null if nothing changes.
 */
export function addZoneMount(text: string, mountArg: string, vmRoot: string): string | null {
  const doc = parseDocument(text);
  const path = ['terminal', 'docker_extra_args'];
  if (!isSeq(doc.getIn(path))) doc.setIn(path, doc.createNode([]));
  const seq = doc.getIn(path) as YAMLSeq;
  const wanted = `--mount=${mountArg}`;
  const ours = (value: unknown) =>
    typeof value === 'string' && value.startsWith('--mount=') && value.includes(`source=${vmRoot}/`);
  const values = seq.items.map((item) =>
    item && typeof item === 'object' && 'value' in item ? item.value : item,
  );
  if (values.includes(wanted) && values.filter(ours).length === 1) return null;
  seq.items = seq.items.filter((_, i) => !ours(values[i]));
  seq.add(wanted);
  return doc.toString();
}

/**
 * The sandboxes of Hermes Desktop. Hermes makes, starts and removes its
 * sandbox containers and controls their network (with its egress proxy).
 * This type finds the containers by their labels and attaches directories
 * to them while they run. The containers must bind the drop zone: run
 * "agent-manager agent prepare NAME --configure" to add it to the Hermes
 * configuration, or add the "--mount" flag (see "status") yourself.
 */
export const hermesDesktopType = defineAgentType({
  type: 'hermes-desktop',
  summary: 'The sandboxes that Hermes Desktop makes: this tool only attaches directories',
  options: {
    profile: { flag: '--profile <name>', description: 'the Hermes profile (default: default)' },
    config: {
      flag: '--hermes-config <file>',
      description: 'the Hermes configuration file (default: ~/.hermes/config.yaml of the profile)',
      complete: 'file',
    },
  },
  defaults: { network: 'external' },
  // Hermes mounts its own workspace directory at /workspace (and its home at
  // /root), so the drop zone goes inside it instead of over it.
  defaultMountTarget: '/workspace/dyn',
  async normalize(_name, options) {
    return {
      profile: options.profile ?? 'default',
      ...(options.config ? { config: expandPath(options.config) } : {}),
    };
  },
  container(record) {
    return `label=hermes-agent=1,hermes-profile=${record.options.profile ?? 'default'}`;
  },
  async configure(ctx, record) {
    const file = hermesConfigFile(record);
    let text = '';
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const setup = workloadSetup(ctx, record);
    const next = addZoneMount(text, setup.mountArg, ctx.config.vmRoot);
    if (next === null) return [`${file} has the drop zone mount already`];
    await mkdir(dirname(file), { recursive: true });
    if (text) await copyFile(file, `${file}.agent-manager.bak`);
    await writeFile(file, next);
    return [
      `added --mount=${setup.mountArg} to terminal.docker_extra_args in ${file}` +
        (text ? ` (backup: ${file}.agent-manager.bak)` : ''),
      'Hermes uses it for new sandbox containers; an existing container keeps its mounts, so remove it.',
    ];
  },
});
