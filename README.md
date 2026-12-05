# agent-manager

`agent-manager` gives a sandboxed workload (for example, an AI agent in a Docker container)
access to host directories and network services **while it runs**. No restart
is necessary. All access is saved, and `agent-manager prepare` restores it after a
restart of the computer.

It is made for [OrbStack](https://orbstack.dev) on macOS.

## Concepts

- **Agent**: a named sandbox for one workload container. The container has the
  same name as the agent.
- **Drop zone**: a directory in the OrbStack VM. The workload mounts it with
  `rslave` propagation, so that a directory that `agent-manager add` binds into the
  zone appears in the workload at once.
- **Sandbox network**: an internal Docker network for each agent. It has no
  access to the internet, to the host computer or to external DNS.
- **Grants**: access to one TCP port (`net allow`, through a socat forwarder),
  to web domains (`net web-allow`, through a tinyproxy allowlist), or to a full
  Docker network (`net connect`).
- **Saved state**: one JSON file for each agent in `~/.config/agent-manager/agents/`.
  `prepare` makes the runtime match it.

## Usage

```sh
agent-manager agents create hermes                      # new agent, no access
agent-manager net web-allow hermes api.anthropic.com    # grant before the start, if you like
agent-manager run hermes -d hermes-image                # docker run, in the sandbox

agent-manager add hermes ~/work/project                 # read-write, at /mnt/dyn/project
agent-manager add --ro hermes ~/work/docs refs          # read-only, at /mnt/dyn/refs
agent-manager net allow hermes localhost:5432           # the workload uses host:5432
agent-manager net allow --as mcp hermes localhost:3000  # the workload uses mcp:3000
agent-manager net internet hermes on                    # all web domains, but not this computer
agent-manager ls hermes
agent-manager net ls hermes

agent-manager agents delete --force hermes              # remove the workload and the agent
# With Docker Compose: docker compose down && agent-manager agents delete hermes
```

All commands: `agent-manager --help`, and `agent-manager <command> --help`. Add `--json`
(in any position) for machine-readable output.

### Start the workload

The workload container must have the same name as the agent. There are three ways to start it:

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
agent-manager prepare hermes && docker compose up -d    # with Docker Compose
```

`prepare` attaches the saved directories again, makes missing or changed forwarders again,
writes the proxy allowlist and internet mode, and connects the saved networks. It reports the items that it
cannot restore (for example, a deleted host directory) and restores all others.

### Shell completion

```sh
eval "$(agent-manager completion bash)"                               # bash: add to ~/.bashrc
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
```

### Add a new function

1. Library: add `packages/core/src/operations/<name>.ts` with `defineOperation(...)`,
   then add it to the registry in `packages/core/src/operations/index.ts`.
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

| Variable                     | Default                   | Meaning                                                                           |
| ---------------------------- | ------------------------- | --------------------------------------------------------------------------------- |
| `AGENT_MANAGER_STATE_DIR`    | `~/.config/agent-manager` | Saved state of the agents.                                                        |
| `AGENT_MANAGER_VM_ROOT`      | `/srv/agent-manager`      | Drop zone root in the OrbStack VM. The drop zone of an agent is `<root>/<agent>`. |
| `AGENT_MANAGER_MOUNT_TARGET` | `/mnt/dyn`                | Path of the drop zone in the workload.                                            |
| `AGENT_MANAGER_PREFIX`       | `agm`                     | Prefix of Docker names: network `<prefix>-<agent>`, proxy alias `<prefix>-proxy`. |
| `AGENT_MANAGER_HELPER_IMAGE` | `alpine:3.22@sha256:…`    | Image of the VM helper and base of the network image.                             |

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
