# hermes-desktop integration: host folders

Give a Hermes sandbox access to host directories **through `agent-manager`**, with
the access decided by the user — in a card right in the chat or in a panel in the
Hermes Desktop app. The agent can *ask*; it can never mount anything itself.

The plugin lives in this repository, in `integrations/hermes-desktop/`. It is a
**unified Hermes package**: one folder with an agent half (tools, backend) and a
desktop half (panel, page, chat card). The plugin id is `hermes-host-dirs`, and
the directory has to be installed under that name.

```
integrations/hermes-desktop/
├── plugin.yaml              # tools + conversation.cards capability
├── __init__.py              # register(ctx): host_dir_request, host_dirs_list
├── hostdirs/
│   ├── cli.py               # finds and runs agent-manager, parses its JSON
│   ├── service.py           # mounts, status, decisions (pure data)
│   └── store.py             # requests + settings, atomic JSON
├── dashboard/
│   ├── manifest.json
│   └── plugin_api.py        # /api/plugins/hermes-host-dirs/*
├── desktop/
│   └── plugin.js            # pane, page, sidebar entry, transcript card
└── tests/                   # fake agent-manager + contract tests
```

## Requirements

- Hermes Desktop with the Docker terminal backend (the sandbox is Hermes's
  container).
- this `agent-manager` on the same computer, with a `hermes-desktop` agent for
  the profile:

  ```sh
  agent-manager agent create hermes-desktop --configure
  agent-manager watch --remove-stale --install   # optional: keeps the zone ready
  ```

  `--configure` adds the drop-zone mount to `terminal.docker_extra_args`; without
  it the sandbox cannot see any mount. The panel reports this as `no_zone`.

## Install

```sh
# from the root of this repository; a symlink makes edits live
ln -s "$PWD/integrations/hermes-desktop" ~/.hermes/plugins/hermes-host-dirs
hermes plugins enable hermes-host-dirs
```

The link name is the plugin id: Hermes loads `~/.hermes/plugins/<name>/plugin.yaml`,
so the folder cannot keep the name of this repository (`hermes-desktop`).

Then in the app: **Capabilities → Plugins → Host folders → enable** (the desktop
half is opt-in like every package half), and restart the gateway once if the
panel does not appear.

The agent half asks for one capability, `conversation.cards` — it lets the plugin
post the Allow/Deny card. Without it the tools still work, but the request is
only listed in the panel.

### Auto-resume (optional)

When the user approves a request, the plugin can send a message into the chat so
the agent continues without the user typing anything. That needs one config line:

```yaml
plugins:
  entries:
    hermes-host-dirs:
      allow_gateway_injection: true
```

Without it the card still shows the final path; the agent picks it up with
`host_dirs_list` on its next turn.

## Using it

### Panel

The sidebar entry **Host folders** (and the pane of the same name, on the right)
shows, for the selected `hermes-desktop` agent:

- whether live mounts work right now (`live`, `stale`, `no_zone`, `stopped`,
  `no_container`), the mount root inside the sandbox and the containers;
- **Pending requests** (while there are any): the path, the mode, the reason and
  the same actions as the chat card — Allow read-only / Allow read-write / Deny /
  Choose another folder… — so a card missed in the chat is decided here;
- every attached directory: host path, container path, attached/saved, a
  **writable** switch and Remove;
- **Request history** (last, it only grows): the decided requests — approved with
  the container path, denied, failed, expired — with how long ago each one
  changed. The list refreshes every 5 s and folds the older entries behind
  **Show N older** (3 rows in the pane, 5 on the page);
- **Diagnostics**: resolved CLI path, its version, the last CLI call and its
  stderr.

**Add a host folder**: pick the mode and press **Choose…** for the OS folder
picker, or type a path. The backend realpaths it, calls
`agent-manager mounts add`, and reports the container path
(`/workspace/dyn/<name>` for `hermes-desktop`). The **writable** switch
remounts the same folder with the new mode; Remove detaches it.

In the browser Webapp there is no OS picker (`ctx.files` is native-only); the
manual path field is the fallback.

### Chat card

The agent calls `host_dir_request(path, mode, reason)`. The tool:

1. resolves the agent for the caller's profile;
2. creates a request;
3. posts a card into the chat with `directive: {name: "hostdirs", attrs: {id}}`;
4. returns `pending` immediately — the card is queued behind the running turn,
   so the tool never blocks waiting for it.

The card renders the path, mode, reason and four actions: **Allow read-only**,
**Allow read-write**, **Deny**, **Choose another folder…**. The path from the
agent is a suggestion; the user can mount something else. Every decision is
recorded in `~/.hermes/plugin-data/hermes-host-dirs/requests.json`.

A pending card polls its request every 2 s; once decided it stops polling and
stays on screen for 15 seconds (`DECIDED_CARD_MS` in `desktop/plugin.js`), then
the row renders nothing — the card is a message in the transcript, so it scrolls
with the history while it lives, and the result stays visible in the panel and in
`requests.json`. The card is a Hermes *completion note* row, and it is the app
that decides where a row sits: the plugin can hide its own content, not move the
row.

If auto-resume is on, the agent gets a new message with the container path or
the denial; otherwise it calls `host_dirs_list`.

### Tools

| Tool | What it does |
|---|---|
| `host_dir_request(path, mode, reason)` | Ask the user; never mounts. |
| `host_dirs_list()` | Current mounts with host and container paths. |

## Status meanings

| State | Meaning |
|---|---|
| `live` | A running sandbox mounts the drop zone with `rslave`; new mounts appear at once. |
| `stale` | The sandbox started before its drop zone. Restart it, or `agent-manager watch --remove-stale`. |
| `no_zone` | The container does not bind the drop zone. Apply the `--mount` flag and restart it. |
| `stopped` | The container exists but is not running. |
| `no_container` | No sandbox for this profile yet. |

The panel and the tool results carry the same state, so “the folder did not
appear” is visible instead of silent.

## Security model

- The agent only **requests**. `agent-manager` is executed by the Python backend
  after a user action in the renderer; the sandbox cannot reach that endpoint
  (isolated network, app auth).
- No auto-approve, no “always allow”, no path patterns. Every mount is a
  decision on one request.
- Default mode is **read-only**; read-write is a separate button or switch.
- The backend refuses Hermes data (`$HERMES_HOME`), `~/.ssh`, `/proc`, `/sys` and
  `/dev`, the same rule the native folder picker enforces.
- The OS picker grant from `ctx.files` and the mount are two separate things:
  revoking the grant in **Capabilities → Plugins → Folder access** does **not**
  unmount the directory. Use the panel’s Remove for that.
- The plugin runs in the gateway process with the user’s rights. Treat the
  package like any other plugin you install.

## Limitations

- **Local gateway only.** The chosen path lives on the machine that runs the
  gateway; a remote backend would mount a path that does not exist there. The
  panel and the tools target the local case.
- Mounts belong to an `agent-manager` agent, which `hermes-desktop` maps to one
  Hermes **profile**. Every sandbox container of that profile sees the same
  directories; there is no per-chat granularity (Hermes has no such label).
- `agent-manager` must be findable. The gateway often starts with a GUI PATH
  that lacks Homebrew/npm bins; the resolver asks the login shell once, and the
  panel lets you set the CLI path explicitly.
- One set of directories for all containers of the profile is intentional at
  this stage.
- The chat card uses `ctx.post_card`, which Hermes marks *experimental*; the card
  shape may change in a later release. The panel does not depend on it.

## Development

The integration is a workspace package for its scripts only: it is `private`,
has no dependencies and is never published, so it adds nothing to the lockfile.
`pnpm build`, `pnpm test` and `pnpm lint` of the monorepo do not cover it; its
own scripts do:

```sh
pnpm -C integrations/hermes-desktop check    # node --check desktop/plugin.js
pnpm -C integrations/hermes-desktop test     # both Python test files
pnpm -C integrations/hermes-desktop link     # ~/.hermes/plugins/hermes-host-dirs
pnpm -C integrations/hermes-desktop doctor   # hermes plugins doctor
```

The JS follows the conventions of the Hermes Desktop Plugin SDK (no semicolons),
which is why `biome.json` at the root of the repository ignores the
`integrations` folder; the Python half has no linter here either.

The tests import the Hermes runtime (`gateway.session_context`, the plugin
storage helper) and need the Hermes source tree on `PYTHONPATH`; the scripts use
`$HERMES_SOURCE`, or `~/.hermes/hermes-agent` (what `hermes --version` prints as
the install directory):

```sh
HERMES_SOURCE=~/src/hermes-agent pnpm -C integrations/hermes-desktop test
```

`tests/fake_agent_manager` implements the JSON contract the plugin consumes
(`ls`, `status`, `mounts add/rm`, `--version`), so the backend and the tool half
can be exercised without Docker or OrbStack.

`hermes plugins doctor hermes-host-dirs` checks the manifest, the import and
the registrations.

## Compatibility

Built and tested against Hermes `v1.0.0+6.g17da59f` (the Desktop Plugin SDK at
commit `17da59f`, Python 3.14) and the `agent-manager` CLI with
`status --json` `apiVersion: 2`.

MIT.
