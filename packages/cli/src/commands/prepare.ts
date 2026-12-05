import { defineCommand } from '../spec.js';
import agentsPrepare from './agents-prepare.js';

/** Short form of "agents prepare". */
export default defineCommand({ ...agentsPrepare, path: ['prepare'] });
