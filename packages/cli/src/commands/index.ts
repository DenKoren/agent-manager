import type { CommandSpec, GroupSpec } from '../spec.js';
import acp from './acp.js';
import agentsCreate from './agents-create.js';
import agentsDelete from './agents-delete.js';
import agentsList from './agents-list.js';
import agentsPrepare from './agents-prepare.js';
import agentsSet from './agents-set.js';
import agentsShow from './agents-show.js';
import completion from './completion.js';
import configureMountRoot from './configure-mount-root.js';
import guide from './guide.js';
import ls from './ls.js';
import mountsAdd from './mounts-add.js';
import mountsLs from './mounts-ls.js';
import mountsRm from './mounts-rm.js';
import netAllow from './net-allow.js';
import netConnect from './net-connect.js';
import netDeny from './net-deny.js';
import netDisconnect from './net-disconnect.js';
import netInternet from './net-internet.js';
import netLs from './net-ls.js';
import netWebAllow from './net-web-allow.js';
import netWebDeny from './net-web-deny.js';
import run from './run.js';
import shell from './shell.js';
import start from './start.js';
import status from './status.js';
import stop from './stop.js';
import watch from './watch.js';

/** Command groups (scopes). Each group can have short aliases. */
export const groups: GroupSpec[] = [
  { name: 'agents', summary: 'Create, list, show, prepare and delete agents', aliases: ['agent'] },
  { name: 'mounts', summary: 'Host directories of an agent', aliases: ['mount'] },
  { name: 'net', summary: 'Network access of an agent' },
  {
    name: 'configure',
    summary: 'Settings of the container of an agent (saved; they apply at the next start)',
  },
];

/** The registry of all commands. To add one: write its file, then add it here. */
export const commands: CommandSpec[] = [
  // Global commands for daily use.
  start,
  stop,
  status,
  ls,
  run,
  shell,
  acp,
  watch,
  // Scoped commands.
  agentsList,
  agentsShow,
  agentsCreate,
  agentsPrepare,
  agentsSet,
  agentsDelete,
  mountsAdd,
  mountsRm,
  mountsLs,
  netAllow,
  netDeny,
  netWebAllow,
  netWebDeny,
  netInternet,
  netConnect,
  netDisconnect,
  netLs,
  configureMountRoot,
  guide,
  completion,
];
