import { hermesDataDir, hermesOverride } from '../agent-types/hermes.js';
import { defineGuide } from './guide.js';

export const hermesGuide = defineGuide({
  topic: 'hermes',
  summary: 'Run the hermes agent (NousResearch/hermes-agent) in a sandbox',
  defaultAgent: 'hermes',
  type: 'hermes',
  render(s) {
    const a = s.agent;
    const named = a === 'hermes' ? '' : ` --name ${a}`;
    const file = 'docker-compose.override.yml';
    return {
      topic: 'hermes',
      title: `Run hermes in a sandbox (agent "${a}")`,
      files: { [file]: hermesOverride(s) },
      sections: [
        {
          heading: 'What you get',
          body: [
            'hermes runs in its container as usual, but on an internal network: it cannot reach this',
            'computer or other containers. You give it access while it runs:',
            '  - web domains, or all of the internet (internet mode is on for a new hermes agent),',
            '  - ports of services on this computer (for example, MCP servers),',
            `  - host directories, which appear in ${s.mountTarget}/<name> in the container.`,
          ].join('\n'),
        },
        {
          heading: '1. Start hermes',
          body: [
            'Give the path of your hermes-agent repository one time; the tool saves it:',
            `$ agent-manager agent create hermes${named} --path ~/path/to/hermes-agent --start`,
            'This makes the agent, turns internet mode on, writes a',
            'Docker Compose override in the state directory and runs "docker compose up -d gateway".',
            'Your repository does not change. The next time:',
            `$ agent-manager start ${a}`,
            `hermes keeps its data in ${hermesDataDir(a)} (change it with --data).`,
            'More hermes agents: give each one a name. Agents in one group can reach each other:',
            '$ agent-manager agent create hermes --name hermes-2 --group team --path ~/path/to/hermes-agent --start',
            `$ agent-manager status ${a}                      # all information about the agent`,
          ].join('\n'),
        },
        {
          heading: '2. Web access',
          body: [
            'Internet mode gives all public domains, but not this computer or private networks.',
            'For a smaller allowlist, turn it off and allow the domains that hermes needs:',
            `$ agent-manager net internet ${a} off`,
            `$ agent-manager net web-allow ${a} openrouter.ai api.telegram.org`,
            'Changes have an immediate effect; hermes does not restart.',
          ].join('\n'),
        },
        {
          heading: '3. Give directories while hermes runs',
          body: [
            `$ agent-manager mount add --rw ${a} ~/work/my-project         # read-write: ${s.mountTarget}/my-project`,
            `$ agent-manager mount add --ro ${a} ~/work/docs reference     # read-only:  ${s.mountTarget}/reference`,
            `$ agent-manager mount ls ${a}`,
            `$ agent-manager mount rm ${a} reference                       # detach`,
            `The path in the container is a setting: "agent-manager configure in-container-mount-root ${a} /data/dyn".`,
            `Tell hermes to work in ${s.mountTarget}/<name>. Use its "local" terminal backend, so that its`,
            'commands run in this container. Do not give it the Docker socket: with the socket, it can',
            'leave the sandbox.',
          ].join('\n'),
        },
        {
          heading: 'Use hermes from an editor (bb and other ACP clients)',
          body: [
            'ACP clients start the agent program and talk to it on its standard input and output.',
            'Give the client this agent command; it runs "hermes acp" in the sandbox (no port is opened):',
            `$ agent-manager acp ${a}                 # or: agent-manager shell ${a} hermes acp`,
            'The client sends host paths. With --auto-mount, the project of each session is attached',
            'read-write at its host path when the session starts:',
            `$ agent-manager acp --auto-mount ${a}`,
            'Or attach each project yourself:',
            `$ agent-manager mount add --rw --same-path ${a} ~/work/my-project`,
          ].join('\n'),
        },
        {
          heading: '4. Give services on this computer (MCP servers and others)',
          body: [
            `$ agent-manager net allow --as mcp ${a} localhost:3000   # hermes uses http://mcp:3000`,
            `$ agent-manager net allow ${a} localhost:5432            # hermes uses host:5432`,
            `$ agent-manager net ls ${a}`,
            'Use the alias (not "localhost") in the hermes configuration.',
          ].join('\n'),
        },
        {
          heading: '5. After a restart of the computer or OrbStack',
          body: [
            `$ agent-manager start ${a}`,
            'This restores all directories, port grants and web access, then starts hermes again.',
          ].join('\n'),
        },
        {
          heading: '6. Stop or remove',
          body: [
            `$ agent-manager stop ${a}                # stop hermes; its access stays saved`,
            `$ agent-manager agents delete --force ${a}      # remove hermes and its agent (not its data)`,
          ].join('\n'),
        },
        {
          heading: 'Manual setup (instead of step 1)',
          body: [
            'To run Docker Compose yourself, save the override in the hermes-agent repository.',
            'Docker Compose merges it with docker-compose.yml automatically:',
            `$ agent-manager agent prepare ${a}`,
            `$ agent-manager guide hermes --agent ${a} --override > ${file}`,
            '$ HERMES_UID=$(id -u) HERMES_GID=$(id -g) docker compose up -d gateway',
          ].join('\n'),
        },
        {
          heading: 'Security notes',
          body: [
            `The data directory (${hermesDataDir(a)}) holds the API keys and the configuration of hermes.`,
            'hermes can read its keys and change its configuration.',
            'hermes runs in YOLO mode (HERMES_YOLO_MODE=1): it does not ask before commands, because the',
            'sandbox limits what it can do.',
            'Only clients that use the proxy variables reach the web. Raw TCP, SSH and UDP to the',
            'internet do not work; use "net allow" for one TCP service.',
          ].join('\n'),
        },
      ],
    };
  },
});
