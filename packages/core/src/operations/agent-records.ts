import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { agentType } from '../agent-types/index.js';
import { type AgentRecord, newRecord } from '../components/state-store.js';
import { assertAgentName, assertName } from '../validate.js';

// These functions use the agent type registry. They are not in "shared.ts",
// because the agent types use "shared.ts" (an import cycle).

export interface AgentSpec {
  name: string;
  /** Agent type. Default: "custom". */
  type?: string;
  group?: string;
  /** Options of the agent type. */
  options?: Record<string, string>;
}

/** A new record for an agent spec: the type is known, the options are complete. */
export async function newAgentRecord(spec: AgentSpec): Promise<AgentRecord> {
  assertAgentName(spec.name);
  const type = agentType(spec.type ?? 'custom');
  const record = newRecord(spec.name);
  record.type = type.type;
  if (spec.group !== undefined) record.group = assertName('group name', spec.group);
  record.options = await type.normalize(spec.name, spec.options ?? {});
  record.internet = type.internetByDefault;
  return record;
}

/**
 * Apply an agent spec to an existing record. The type cannot change. Returns
 * true if the record changed.
 */
export async function updateAgentRecord(record: AgentRecord, spec: AgentSpec): Promise<boolean> {
  let changed = false;
  // A record of an older version has no type. Its first typed start sets the type.
  if (record.type === undefined && spec.type !== undefined) {
    record.type = agentType(spec.type).type;
    changed = true;
  }
  const type = agentType(record.type ?? 'custom');
  if (spec.type !== undefined && spec.type !== type.type) {
    throw new SandboxError(
      SandboxErrorCode.InvalidArgument,
      `agent '${record.name}' has the type '${type.type}', not '${spec.type}'. Use another name.`,
    );
  }
  if (spec.group !== undefined && spec.group !== record.group) {
    record.group = assertName('group name', spec.group);
    changed = true;
  }
  if (spec.options && Object.keys(spec.options).length > 0) {
    record.options = await type.normalize(record.name, { ...record.options, ...spec.options });
    changed = true;
  }
  return changed;
}
