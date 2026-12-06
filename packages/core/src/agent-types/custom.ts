import { defineAgentType } from './type.js';

/**
 * An agent with no preset: you give its commands (--start-command and others),
 * or you make its container yourself ("agent-manager run", "docker run" or
 * Docker Compose; see "agents show").
 */
export const customType = defineAgentType({
  type: 'custom',
  summary: 'An agent with your commands, or a container that you make yourself',
});
