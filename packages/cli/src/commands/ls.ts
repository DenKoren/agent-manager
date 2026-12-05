import { defineCommand } from '../spec.js';
import agentsList from './agents-list.js';

/** Short form of "agents list". */
export default defineCommand({ ...agentsList, path: ['ls'], aliases: [] });
