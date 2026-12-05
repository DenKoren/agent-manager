import type { CommandSpec, GroupSpec } from '../spec.js';
import add from './add.js';
import agentsCreate from './agents-create.js';
import agentsDelete from './agents-delete.js';
import agentsList from './agents-list.js';
import agentsPrepare from './agents-prepare.js';
import agentsShow from './agents-show.js';
import completion from './completion.js';
import ls from './ls.js';
import netAllow from './net-allow.js';
import netConnect from './net-connect.js';
import netDeny from './net-deny.js';
import netDisconnect from './net-disconnect.js';
import netInternet from './net-internet.js';
import netLs from './net-ls.js';
import netWebAllow from './net-web-allow.js';
import netWebDeny from './net-web-deny.js';
import prepare from './prepare.js';
import rm from './rm.js';
import run from './run.js';
import start from './start.js';

/** Command groups ("agent-manager agents ...", "agent-manager net ..."). */
export const groups: GroupSpec[] = [
  { name: 'agents', summary: 'Create, restore, list and delete agents' },
  { name: 'net', summary: 'Network access of an agent' },
];

/** The registry of all commands. To add one: write its file, then add it here. */
export const commands: CommandSpec[] = [
  agentsList,
  agentsShow,
  agentsCreate,
  agentsPrepare,
  agentsDelete,
  prepare,
  run,
  start,
  add,
  rm,
  ls,
  netAllow,
  netDeny,
  netWebAllow,
  netWebDeny,
  netInternet,
  netConnect,
  netDisconnect,
  netLs,
  completion,
];
