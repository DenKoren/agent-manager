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
agent-manager ls hermes
agent-manager net ls hermes

# After a restart of the computer:
agent-manager start hermes        # restore all access, then start the workload
# or, with docker compose:
agent-manager prepare hermes && docker compose up -d
```

All commands: `agent-manager --help`, and `agent-manager <command> --help`. Add `--json` for
machine-readable output.

### Docker Compose

Give the workload service the drop zone, the sandbox network and the proxy:

```yaml
services:
  agent:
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
      - HTTP_PROXY=http://agm-proxy:8888
      - HTTPS_PROXY=http://agm-proxy:8888
      - NO_PROXY=localhost,127.0.0.1
networks:
  sandbox:
    name: agm-hermes
    external: true
```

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

Settings (environment variables): `AGENT_MANAGER_STATE_DIR`, `AGENT_MANAGER_VM_ROOT`,
`AGENT_MANAGER_MOUNT_TARGET`, `AGENT_MANAGER_HELPER_IMAGE`, `AGENT_MANAGER_PREFIX`.

## Security notes

- Each VM operation uses a short-lived privileged helper container
  (`nsenter` into the VM). Never give the workload the Docker socket: with it,
  the workload can do the same and read all of `/Users`.
- Only TCP is forwarded. UDP, ICMP and IPv6 targets are not supported.
- The proxy filters by domain name only (no TLS inspection). CONNECT is
  permitted to port 443 and to the forwarded ports.
- Forwarders accept connections only from the agent subnet.
