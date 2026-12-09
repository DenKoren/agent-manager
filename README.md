# agent-manager

`agent-manager` gives a sandboxed workload (for example, an AI agent in a Docker container)
access to host directories and network services **while it runs**. No restart
is necessary. All access is saved, and `agent-manager agent prepare` restores it after a
restart of the computer.

It is made for [OrbStack](https://orbstack.dev) on macOS.

## Concepts

- **Agent**: a named sandbox for one workload container. The container has the
  same name as the agent. Each agent has a **type**: `hermes` (the tool starts it from
  the hermes-agent repository) or `custom` (you start the container yourself).
- **Group**: agents with the same `--group` can reach each other's workloads. Without a
  group, each agent is alone on its own network. A group does not share access or data.
- **Drop zone**: a directory in the OrbStack VM. The workload mounts it with
  `rslave` propagation, so that a directory that `agent-manager mount add` binds into the
  zone appears in the workload at once.
- **In-container mount root**: the path in the workload where the drop zone appears
  (`/mnt/dyn` by default, `/workspace/dyn` for the sandboxes of Hermes Desktop). It is one
  setting for each agent (`configure in-container-mount-root`); a mount of the agent is at
  `<root>/<name>`. A container keeps the path it was made with: a change applies to new ones.
- **Sandbox network**: an internal Docker network for each agent. It has no
  access to the internet, to the host computer or to external DNS.
- **Grants**: access to one TCP port (`net allow`, through a socat forwarder),
  to web domains (`net web-allow`, through a tinyproxy allowlist), or to a full
  Docker network (`net connect`).
- **Saved state**: one JSON file for each agent in `~/.config/agent-manager/agents/`.
  `prepare` makes the runtime match it.

## Quick start: hermes

```sh
agent-manager agent create hermes --path ~/src/hermes-agent --start   # make, sandbox and start hermes
agent-manager mount add --rw hermes ~/work/project       # hermes sees /mnt/dyn/project
agent-manager status hermes                          # workload, mounts, network access, setup
agent-manager stop hermes
agent-manager start hermes                           # after a restart: restore and start
agent-manager agent create hermes --name hermes-2 --group team --path ~/src/hermes-agent --start
```

`agent create hermes --start` makes the agent, turns internet mode on, writes a Docker Compose
override in the state directory and runs `docker compose up -d gateway` in your hermes-agent
repository. The repository does not change. The path is saved, so `start hermes` needs no
`--path`. `start NAME --type hermes --path ...` also makes a new agent. Each hermes agent keeps its data in `~/.hermes` (the agent `hermes`) or
`~/.hermes-<name>`; change it with `--data`. See `agent-manager guide hermes`.

## Commands

| Command                                                                   | What it does                                                                                   |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `start NAME [--type T]`                                                   | Restore the agent and start its workload. With `--type`, make a new agent.                     |
| `stop NAME`                                                               | Stop the workload. Its access stays saved.                                                     |
| `status NAME`                                                             | All information about an agent.                                                                |
| `ls`                                                                      | List all agents (short form of `agents list`).                                                 |
| `shell [-u USER] [-c CONTAINER] NAME [COMMAND...]`                        | Open bash in the running workload (or run a command), as the agent user.                       |
| `acp NAME`                                                                | Run the ACP command of the agent on stdin/stdout (agent command for bb and other ACP clients). |
| `run NAME DOCKER_ARGS...`                                                 | Prepare a custom agent, then `docker run` its workload.                                        |
| `watch [--remove-stale] [--install]`                                      | Keep all agents ready: restore them when Docker starts, set up new workload containers.        |
| `agents list\|show\|create\|prepare\|set\|delete` (or `agent ...`)        | Manage agents. `set` changes the commands and settings of an agent.                            |
| `mounts add\|rm\|ls` (or `mount ...`)                                     | Host directories of an agent.                                                                  |
| `net allow\|deny\|web-allow\|web-deny\|internet\|connect\|disconnect\|ls` | Network access.                                                                                |
| `configure in-container-mount-root NAME PATH`                             | Where the drop zone appears in the workload (applies to new containers).                       |
| `guide [TOPIC]`                                                           | Step-by-step guides (for example, `guide hermes`).                                             |

## Usage

```sh
agent-manager agents create custom --name box            # new agent, no access
agent-manager net web-allow box api.anthropic.com       # grant before the start, if you like
agent-manager run box -d my-image                       # docker run, in the sandbox

agent-manager mount add --rw hermes ~/work/project                # read-write, at /mnt/dyn/project
agent-manager mount add --ro hermes ~/work/docs refs          # read-only, at /mnt/dyn/refs
agent-manager net allow hermes localhost:5432           # the workload uses host:5432
agent-manager net allow --as mcp hermes localhost:3000  # the workload uses mcp:3000
agent-manager net internet hermes on                    # all web domains, but not this computer
agent-manager mount ls hermes
agent-manager net ls hermes

agent-manager configure in-container-mount-root box /data/dyn   # the drop zone at /data/dyn
agent-manager configure in-container-mount-root box ''          # the default again

agent-manager agents delete --force hermes              # remove the workload and the agent
# With Docker Compose: docker compose down && agent-manager agents delete hermes
```

All commands: `agent-manager --help`, and `agent-manager <command> --help`. Add `--json`
(in any position) for machine-readable output.

### Guides

`agent-manager guide` lists step-by-step guides for known workloads. `agent-manager guide hermes`
shows how to run the hermes agent in a sandbox, with the real names of your agent, and
`agent-manager guide hermes --override > docker-compose.override.yml` writes the Compose override
for the hermes-agent repository. The tool does not change compose files itself.
`agent-manager guide hermes-desktop` shows how to give directories to the sandboxes of
Hermes Desktop (see below).

### Hermes Desktop and other programs that make their own containers

Some programs make their workload containers themselves. Hermes Desktop, for example, makes a
sandbox container for its terminal tools, with a random name, and controls its network with an
egress proxy. agent-manager can still attach directories to such containers while they run:

- `--container-selector 'label=KEY=VALUE,...'` finds the containers by their labels. All matching
  containers get the mounts and the same-path links. `shell` and `acp` list them; `--container NAME`
  selects one. `stop` and `agents delete --force` do not stop or remove them.
- `--network external` leaves the network to the other program: the tool makes no network, proxy
  or forwarders, and the `net` commands refuse.
- The containers must bind the drop zone. `status` gives the flag, with the in-container mount root
  of the agent: `--mount=type=bind,source=/srv/agent-manager/NAME,target=ROOT,bind-propagation=rslave`.

The `hermes-desktop` type sets all of this for a Hermes profile:

```sh
agent-manager agent create hermes-desktop --configure    # adds the --mount flag to the config of the profile
agent-manager watch --remove-stale --install             # keep the zone ready (launchd, at login)
docker rm -f $(docker ps -aq --filter label=hermes-agent=1 \
  --filter label=hermes-profile=default)                 # once: Hermes makes new sandboxes with the mount
agent-manager mount add --rw hermes-desktop ~/work/project
agent-manager status hermes-desktop                      # each sandbox: ZONE MOUNT rslave
```

The agent can also ask for a directory itself: the Hermes Desktop plugin in
[`integrations/hermes-desktop`](integrations/hermes-desktop) puts an Allow/Deny card in the chat and a
**Host folders** panel in the app, and does the mount with `mount add` after the user decides.

Hermes mounts its own directories in the sandbox: its home (configuration, skills, credentials) at
`/root` and its workspace at `/workspace` (a bind of `<sandbox>/workspace`, or a tmpfs). The type
therefore puts the drop zone at `/workspace/dyn`, inside the workspace of Hermes, and not at
`/workspace`. The `--mount` of `docker_extra_args` is applied after the mounts
of Hermes, so a mount on `/workspace` would cover its workspace in the container. Hermes decides
whether `/workspace` is taken only from `terminal.docker_volumes` (a `:/workspace` substring): it
would neither skip its own mount nor warn, and its file tools, working directory and `MEDIA:` paths
assume its own `/workspace` all the same. Use another path with
`agent-manager configure in-container-mount-root hermes-desktop PATH` (for example
`/workspace/work` or `/data/dyn`), then `agent-manager agent prepare hermes-desktop --configure`,
and remove the old sandboxes so that Hermes makes new ones.

An agent created before this version has no saved root. Its `status` shows the new path
(`/workspace/dyn`) while the sandboxes that already exist still mount the zone at `/mnt/dyn`:
`--configure` replaces the old `--mount` line, and removing the sandboxes makes Hermes use the new
one.

`--configure` adds or updates one line in `terminal.docker_extra_args` of the Hermes configuration
of the profile (`--profile NAME`, `--hermes-config FILE`); it keeps the comments and the other
settings, and saves a backup next to the file. A line of this tool with another mount target is
replaced, so the configuration follows a new in-container mount root. Hermes reuses a sandbox
container that exists already (its reuse fingerprint does not include `docker_extra_args`), so
remove the old containers after a change: Hermes makes new ones at its next command.

### Keep agents ready: watch

`agent-manager watch` waits for Docker, restores all agents (drop zones, mounts, networks), then
follows the container starts. For each new container of an agent, it checks the zone mount and
makes the same-path links. When Docker restarts, it restores the agents again. A container that
started before its zone (for example, after a restart of the computer) cannot see the mounts;
with `--remove-stale`, `watch` removes such containers when another program makes them (Hermes
makes new ones), and restarts the containers of this tool. `watch --install` runs `watch` with the
same flags at login with launchd (log: `~/Library/Logs/agent-manager-watch.log`);
`watch --uninstall` removes it.

### Agent commands

All agents have the same features: start and stop commands, an ACP command, a workload user,
mounts and network access. An agent type gives only what its agent needs in addition: default
commands, a step that prepares files before the start, and default network settings. For
example, `hermes` writes the Docker Compose override, uses `docker compose up` and `stop`, uses
`hermes acp` as user `hermes`, and turns internet mode on for a new agent. A `custom` agent has
no default commands. `status NAME` shows the commands; `(type)` marks the defaults.

| Option                | What it is                                                  | Default                      |
| --------------------- | ----------------------------------------------------------- | ---------------------------- |
| `--start-command CMD` | Starts the workload. Runs with `sh -c` on this computer.    | Start the existing container |
| `--stop-command CMD`  | Stops the workload. Runs with `sh -c` on this computer.     | `docker stop` the container  |
| `--acp-command CMD`   | The ACP program in the workload (`agent-manager acp NAME`). | none                         |
| `--user USER`         | The user in the workload for `shell` and `acp`.             | the user of the image        |

Give the options to `agents create`, `start` or `agents set`. They are saved in the agent record
and replace the commands of the type. An empty value (`--stop-command ''`) removes a saved
command, so the command of the type applies again.

The start and stop commands get the names of the sandbox in environment variables:
`AGM_AGENT`, `AGM_CONTAINER`, `AGM_NETWORK`, `AGM_GROUP_NETWORK`, `AGM_DROP_ZONE`,
`AGM_MOUNT_TARGET`, `AGM_PROXY` and `AGM_DOCKER_RUN_ARGS` (all `docker run` flags of the sandbox,
quoted for `sh`). The start command must make or start the container with the name of the agent;
`start` reports a problem if the container is missing or has no drop zone mount.

```sh
agent-manager agent create custom --name box --user app --acp-command 'my-agent acp' \
  --start-command 'docker start box 2>/dev/null || eval "docker run -d $AGM_DOCKER_RUN_ARGS my-image"'
agent-manager start box
agent-manager agents set box --stop-command 'docker rm -f "$AGM_CONTAINER"'
```

### Start the workload

The workload container must have the same name as the agent. Give a start command (see above),
or make the container yourself in one of these ways:

1. `agent-manager run hermes -d IMAGE [COMMAND...]` adds all sandbox settings to `docker run`.
2. `agent-manager agents show hermes` prints the exact `docker run` flags (container name,
   network, drop zone mount, proxy variables), ready to copy.
3. `agent-manager agents show hermes --compose --image IMAGE > compose.yaml` writes a Docker
   Compose file, for example:

```yaml
services:
  hermes:
    image: hermes-image
    container_name: hermes
    volumes:
      - type: bind
        source: /srv/agent-manager/hermes
        target: /mnt/dyn
        bind:
          propagation: rslave
          create_host_path: false
    networks: [sandbox]
    environment:
      HTTP_PROXY: http://agm-proxy:8888
      HTTPS_PROXY: http://agm-proxy:8888
      http_proxy: http://agm-proxy:8888
      https_proxy: http://agm-proxy:8888
      NO_PROXY: localhost,127.0.0.1
      no_proxy: localhost,127.0.0.1
networks:
  sandbox:
    name: agm-hermes
    external: true
```

To add the sandbox to an existing service, copy `container_name`, the volume, `networks` and
`environment`. The sandbox network must be the only network of the service (another network
would give it more access). `source` is a path in the OrbStack VM, not on the Mac: the tool
makes it. The names and paths above are the defaults. They change with the settings (see below),
so use `agents show` for the exact values. `agm-proxy` is the alias of the proxy container
(`agm-hermes-proxy`) on the agent network.

### Web access and package managers

The workload reaches the web only through its proxy, and only the domains in the allowlist.
Package managers need their mirrors too, for example `dl-cdn.alpinelinux.org` (apk),
`deb.debian.org` (apt), `pypi.org` and `files.pythonhosted.org` (pip), `registry.npmjs.org` (npm).
A refused domain gives `403 Filtered`; tools can show other errors (apk: "no such package").

### Editors with ACP (bb and others)

ACP clients start the agent program themselves and talk to it on its standard input and output.
Use `agent-manager acp hermes` as the agent command: it runs the ACP command of the agent
(for hermes: `hermes acp`) in the sandboxed container, and no port is opened. ACP clients send host paths (for example, the project folder),
so attach such folders with `--same-path`: the workload then also sees them at the host path,
through a symbolic link to the mount.

```sh
agent-manager mount add --rw --same-path hermes ~/work/project
```

With `acp --auto-mount hermes`, the tool does this for you. It reads the session requests of the
client (`session/new`, `session/load`, `session/resume`, `session/fork`). A host directory of a
session that the workload cannot see is attached read-write at its host path (a saved mount, so
`mount ls` shows it and `mount rm` removes it). A temporary path (for example, the directory where
bb asks for the list of models) or a missing path becomes an empty directory in the workload.
Without this, hermes refuses the session ("must be an absolute path to an existing directory"),
and bb shows `invalid_params`. Opening a project in the editor then gives the agent write
access to it.

`agent-manager shell hermes hermes acp` does the same as `agent-manager acp hermes`. `shell` runs
commands as the workload user (for hermes: `hermes`) and prints nothing on standard output.
In bb, add the agent with `bb plugin config provider-acp set customAgents '<json>'`. The id
`hermes-agent` replaces the built-in Hermes entry of bb, which runs hermes outside the sandbox.
Use absolute paths, because bb does not start the command from your shell:

```json
[
  {
    "id": "hermes-agent",
    "displayName": "Hermes (sandbox)",
    "command": "/path/to/node",
    "args": ["/path/to/agent-manager/packages/cli/dist/main.js", "acp", "--auto-mount", "hermes"],
    "env": { "PATH": "/Users/me/.orbstack/bin:/usr/local/bin:/usr/bin:/bin" }
  }
]
```

hermes runs in YOLO mode (`HERMES_YOLO_MODE=1`): it does not ask before commands, because the
sandbox limits what it can do. The ACP client still selects how hermes approves file edits.

### Internet mode

`agent-manager net internet hermes on` lets the proxy permit all public domains and ports.
Services on this computer and in private networks stay refused: a firewall in the proxy
container blocks the host address and the private, link-local and reserved ranges. Port
grants (`net allow`) still work. `off` restores the allowlist. As for the allowlist, only clients
that use the proxy variables reach the internet; raw TCP, SSH and UDP do not.

### Port grants and the proxy

Raw TCP clients (database drivers, `nc`) connect to `ALIAS:PORT` directly. HTTP(S) clients that
use the proxy variables send the request through the proxy, which permits the aliases and their
ports. Both reach the same service.

### After a restart of the computer or OrbStack

A restart removes the drop zone (a tmpfs in the VM) and stops the workload. The proxy and
forwarder containers usually start again, but the saved state is the reference. Restore it:

```sh
agent-manager start hermes                              # restore all access, then start the workload
agent-manager agent prepare hermes && docker compose up -d    # with Docker Compose
```

With `agent-manager watch` (see above), the agents are restored when Docker starts.

`prepare` attaches the saved directories again, makes missing or changed forwarders again,
writes the proxy allowlist and internet mode, and connects the saved networks. It reports the items that it
cannot restore (for example, a deleted host directory) and restores all others.

### Shell completion

```sh
eval "$(agent-manager completion bash)"                               # bash: add to ~/.bashrc
source <(agent-manager completion zsh)                                # zsh: add to ~/.zshrc, after compinit
agent-manager completion fish > ~/.config/fish/completions/agent-manager.fish   # fish
```

Completion is dynamic: it offers agent names, mount names, aliases, networks
and allowlist patterns.

## Repository layout

```
packages/
  contract/   The contract: the SandboxManager interface, error codes, and the
              oracle — tests of the abstract properties that the user sees.
              An in-memory stub implementation proves the oracle is consistent.
  core/       The library. Each operation is one file in src/operations/.
              Components (drop zone, network, proxy, forwarders, state store)
              are in src/components/. Unit tests use a fake command runner;
              end-to-end tests run each component and the oracle on OrbStack.
  cli/        The command line interface: a thin layer that maps commands to
              library functions and formats the output. One file per command
              in src/commands/.
integrations/
  hermes-desktop/  A Hermes Desktop plugin (agent tools, panel, chat card): it
                   asks the user for a host directory and mounts it with this
                   CLI. A workspace package for its scripts only (private, no
                   dependencies, so the lockfile does not change): `pnpm
                   test:integration` runs its Python tests. `pnpm build`,
                   `pnpm test` and `pnpm lint` do not cover it, and the JS
                   follows the conventions of the Desktop Plugin SDK, so biome
                   skips the folder.
```

### Add a new function

1. Library: add `packages/core/src/operations/<name>.ts` with `defineOperation(...)`,
   then add it to the registry in `packages/core/src/operations/index.ts`.
   Guides for workloads are in `packages/core/src/guides/` (registry: `guides/index.ts`).
   The agent model is in `packages/core/src/agent/`: the record and its defaults (`record.ts`),
   how a spec changes a record (`spec.ts`), the workload setup and the common start and stop
   steps (`setup.ts`, `workload.ts`). To add a field to agents, add it to `AgentRecord` and
   `DEFAULTS` in `record.ts`; saved files of older versions get the default when they load.
   To add a command, add one entry to `COMMANDS`: the CLI options and the output use the table.
   Agent types are presets in `packages/core/src/agent-types/` (registry: `agent-types/index.ts`):
   default fields, options (with their flags), default commands, and `prepare` and `cleanup`
   steps. All parts are optional; the CLI makes its options from the types.
2. CLI: add `packages/cli/src/commands/<name>.ts` with `defineCommand(...)`,
   then add it to the registry in `packages/cli/src/commands/index.ts`.
   Help, `--json` and shell completion work automatically.
3. If users can see the new behavior, add a property to the oracle in
   `packages/contract/src/oracle/`.

## Development

```sh
pnpm install
pnpm build          # tsc -b
pnpm test           # unit tests and the oracle on the stub
pnpm test:e2e       # components and the oracle on OrbStack (AGENT_MANAGER_E2E=1)
pnpm lint
pnpm agent-manager --help     # run the built CLI
```

## Settings

| Variable                     | Default                   | Meaning                                                                                                        |
| ---------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `AGENT_MANAGER_STATE_DIR`    | `~/.config/agent-manager` | Saved state of the agents.                                                                                     |
| `AGENT_MANAGER_VM_ROOT`      | `/srv/agent-manager`      | Drop zone root in the OrbStack VM. The drop zone of an agent is `<root>/<agent>`.                              |
| `AGENT_MANAGER_MOUNT_TARGET` | `/mnt/dyn`                | Default path for agents whose type has no default (it cannot change the `/workspace/dyn` of `hermes-desktop`). |
| `AGENT_MANAGER_PREFIX`       | `agm`                     | Prefix of Docker names: network `<prefix>-<agent>`, proxy alias `<prefix>-proxy`.                              |
| `AGENT_MANAGER_HELPER_IMAGE` | `alpine:3.22@sha256:…`    | Image of the VM helper and base of the network image.                                                          |

## Security notes

- Each VM operation uses a short-lived privileged helper container
  (`nsenter` into the VM). Never give the workload the Docker socket: with it,
  the workload can do the same and read all of `/Users`.
- Only TCP is forwarded. UDP, ICMP and IPv6 targets are not supported.
- The proxy filters by domain name only (no TLS inspection). CONNECT is
  permitted to port 443 and to the forwarded ports (all ports in internet mode).
- A firewall in the proxy container refuses the host computer and private networks,
  in all modes. The workload cannot change it.
- Forwarders accept connections only from the agent subnet.
