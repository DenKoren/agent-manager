import { defineGuide } from './guide.js';

export const hermesDesktopGuide = defineGuide({
  topic: 'hermes-desktop',
  summary: 'Give directories to the sandboxes of Hermes Desktop while they run',
  defaultAgent: 'hermes-desktop',
  type: 'hermes-desktop',
  render(s) {
    const a = s.agent;
    const named = a === 'hermes-desktop' ? '' : ` --name ${a}`;
    return {
      topic: 'hermes-desktop',
      title: `Directories for the sandboxes of Hermes Desktop (agent "${a}")`,
      files: {},
      sections: [
        {
          heading: 'What you get',
          body: [
            'Hermes Desktop runs on this computer and makes its own sandbox containers (terminal backend',
            '"docker"). It controls their network with its egress proxy. agent-manager does not change that:',
            'it attaches host directories to the sandboxes while they run, without a restart. A directory',
            `appears in ${s.mountTarget}/<name> in each sandbox of the profile, and with --same-path also at`,
            'its host path.',
          ].join('\n'),
        },
        {
          heading: '1. Make the agent and configure Hermes',
          body: [
            `$ agent-manager agent create hermes-desktop${named} --configure`,
            'This makes the drop zone and adds this line to terminal.docker_extra_args in the',
            'config.yaml of the profile (a backup is made; other settings and comments stay):',
            `  --mount=${s.mountArg}`,
            'Use --profile NAME for another Hermes profile, and --hermes-config FILE for another file.',
            'Without --configure, add the line yourself.',
            `Hermes mounts its own workspace at /workspace and its home at /root, so the zone is at`,
            `${s.mountTarget} (not /workspace). Change it with "agent-manager configure`,
            `in-container-mount-root ${a} PATH", then "agent-manager agent prepare ${a} --configure"`,
            'and remove the old sandboxes: a container keeps the mounts it was made with.',
            'The sandbox containers of the profile are found by their labels:',
            '  hermes-agent=1, hermes-profile=PROFILE',
          ].join('\n'),
        },
        {
          heading: '2. Keep the zone ready (at login)',
          body: [
            'The zone must exist before Hermes starts a sandbox, also after a restart of the computer.',
            '$ agent-manager watch --remove-stale --install',
            'This runs "watch" now and at each login (launchd). It restores the zones when Docker starts,',
            'makes the same-path links in each new sandbox, and removes the sandboxes that started before',
            'the zone. Hermes makes new ones; what the old sandbox wrote outside /root is lost.',
          ].join('\n'),
        },
        {
          heading: '3. Remove the old sandboxes once',
          body: [
            'Sandboxes that exist already have the mounts they were made with, also after a change of the',
            'mount root. Remove them; Hermes makes new ones at its next command:',
            '$ docker rm -f $(docker ps -aq --filter label=hermes-agent=1 --filter label=hermes-profile=PROFILE)',
            `$ agent-manager status ${a}       # each container: ZONE MOUNT rslave`,
          ].join('\n'),
        },
        {
          heading: '4. Give directories while Hermes works',
          body: [
            `$ agent-manager mount add --rw ${a} ~/work/my-project              # ${s.mountTarget}/my-project`,
            `$ agent-manager mount add --ro --same-path ${a} ~/work/docs        # also at its host path`,
            `$ agent-manager mount rm ${a} docs`,
            `$ agent-manager shell ${a}                 # lists the sandboxes; select one with --container NAME`,
          ].join('\n'),
        },
        {
          heading: 'Notes',
          body: [
            'The network stays with Hermes: "net" commands refuse for this agent (network: external).',
            'If a sandbox shows "ZONE MOUNT missing" in status, Hermes did not use docker_extra_args: check the',
            'configuration file of the profile, and check the container with "docker inspect".',
            'An agent made before this version has no saved root: status shows /workspace/dyn, the old',
            'sandboxes still mount /mnt/dyn (status: "rslave at /mnt/dyn"). Run',
            '"agent-manager agent prepare NAME --configure" and remove the sandboxes.',
            'The zone is a path in the OrbStack VM. This needs OrbStack (mount propagation).',
          ].join('\n'),
        },
      ],
    };
  },
});
