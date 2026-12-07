import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { agentType } from '../agent-types/index.js';
import { assertAgentName, assertName } from '../validate.js';
import { parseSelector } from './containers.js';
import { type AgentRecord, COMMAND_KEYS, NETWORK_MODES, newRecord } from './record.js';

/**
 * What a user gives to make or change an agent: the name and the fields to
 * set. A field that is not given stays as it is.
 */
export type AgentSpec = Pick<AgentRecord, 'name'> &
  Partial<Pick<AgentRecord, 'type' | 'group' | 'container' | 'network' | 'options' | 'commands'>>;

/** A new record: the defaults of the type, then the spec. */
export async function newAgentRecord(spec: AgentSpec): Promise<AgentRecord> {
  assertAgentName(spec.name);
  const type = agentType(spec.type ?? 'custom');
  const record = { ...newRecord(spec.name), ...structuredClone(type.defaults ?? {}), type: type.type };
  await applySpec(record, spec, true);
  return record;
}

/**
 * Apply a spec to a record. The type can change only from "custom" (an agent
 * that has no type yet). An empty command removes the saved command. Returns
 * true if the record changed.
 */
export async function applySpec(record: AgentRecord, spec: AgentSpec, isNew = false): Promise<boolean> {
  let changed = false;
  if (spec.type !== undefined && spec.type !== record.type) {
    if (record.type !== 'custom') {
      throw new SandboxError(
        SandboxErrorCode.InvalidArgument,
        `agent '${record.name}' has the type '${record.type}', not '${spec.type}'. Use another name.`,
      );
    }
    record.type = agentType(spec.type).type;
    changed = true;
  }
  if (spec.group !== undefined && spec.group !== record.group) {
    record.group = spec.group === '' ? '' : assertName('group name', spec.group);
    changed = true;
  }
  if (spec.network !== undefined && spec.network !== record.network) {
    if (!NETWORK_MODES.includes(spec.network)) {
      throw new SandboxError(
        SandboxErrorCode.InvalidArgument,
        `incorrect network mode '${spec.network}'. Use one of: ${NETWORK_MODES.join(', ')}`,
      );
    }
    record.network = spec.network;
    changed = true;
  }
  if (spec.container !== undefined && spec.container !== record.container) {
    if (spec.container !== '') parseSelector(spec.container);
    record.container = spec.container;
    changed = true;
  }
  const type = agentType(record.type);
  const unknown = Object.keys(spec.options ?? {}).filter((key) => !type.options?.[key]);
  if (unknown.length > 0) {
    throw new SandboxError(
      SandboxErrorCode.InvalidArgument,
      `agents of the type '${type.type}' have no option ${unknown.join(', ')}`,
    );
  }
  if (isNew || changed || Object.keys(spec.options ?? {}).length > 0) {
    const options = { ...record.options, ...spec.options };
    record.options = type.normalize ? await type.normalize(record.name, options) : options;
    changed = true;
  }
  for (const key of COMMAND_KEYS) {
    const value = spec.commands?.[key];
    if (value === undefined) continue;
    if (value.trim() === '') delete record.commands[key];
    else record.commands[key] = value;
    changed = true;
  }
  return changed;
}
