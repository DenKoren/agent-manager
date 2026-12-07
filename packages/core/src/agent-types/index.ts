import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { customType } from './custom.js';
import { hermesType } from './hermes.js';
import { hermesDesktopType } from './hermes-desktop.js';
import type { AgentTypeDefinition } from './type.js';

/** The registry of all agent types. To add one: write its file, then add it here. */
export const agentTypes: Record<string, AgentTypeDefinition> = {
  [customType.type]: customType,
  [hermesType.type]: hermesType,
  [hermesDesktopType.type]: hermesDesktopType,
};

export const agentTypeNames = Object.keys(agentTypes);

export function agentType(type: string): AgentTypeDefinition {
  const definition = agentTypes[type];
  if (!definition) {
    throw new SandboxError(
      SandboxErrorCode.InvalidArgument,
      `unknown agent type '${type}'. Types: ${agentTypeNames.join(', ')}`,
    );
  }
  return definition;
}
