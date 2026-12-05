import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { customType } from './custom.js';
import { hermesType } from './hermes.js';
import type { AgentTypeDefinition } from './type.js';

/** The registry of all agent types. To add one: write its file, then add it here. */
export const agentTypes: Record<string, AgentTypeDefinition> = {
  [customType.type]: customType,
  [hermesType.type]: hermesType,
};

export const agentTypeNames = Object.keys(agentTypes);

/** The type of a record. Records of older versions have no type: "custom". */
export function agentType(type: string | undefined): AgentTypeDefinition {
  const definition = agentTypes[type ?? 'custom'];
  if (!definition) {
    throw new SandboxError(
      SandboxErrorCode.InvalidArgument,
      `unknown agent type '${type}'. Types: ${agentTypeNames.join(', ')}`,
    );
  }
  return definition;
}
