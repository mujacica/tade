---
name: add-mcp-server
description: Add an MCP transport, put a server in the catalogue, or change how a brokered server's tools reach agents and the orchestrator. Use when Tade should talk to a kind of tool server it cannot reach yet, or when something about naming, declaring or calling a brokered tool is wrong.
---

# MCP in Tade

**An MCP server somebody turns on becomes a Tade extension whose tools are that server's tools.**
The window is the only client there is; every harness is handed those tools the way it is already
handed Tade's own. There is no fan-out, no config written for anybody else's client, and no second
namespace. Read the invariants in `AGENTS.md` first — they are the short version of everything
below.

| Path | What |
|---|---|
| `packages/mcp/core/src/port.ts` | `McpTransport`, `ServerSession`, `ServerDeclaration`, `TransportCapabilities`, `McpError` |
| `packages/mcp/core/src/naming.ts` | pure: slugging, collisions, the length cap, the names a server may never take |
| `packages/mcp/core/src/declare.ts` | pure: config + catalogue → declared servers, and what is wrong with each |
| `packages/mcp/core/src/catalogue.ts` | the servers Tade knows about. Listed, off, with their own words |
| `packages/mcp/core/src/oauth.ts` | `auth: 'oauth'`: PKCE, dynamic client registration, refresh, and the `OAuthStore` port |
| `packages/mcp/broker/src/stores.ts` | where a sign-in is kept: `config` (config.yaml) and `file` (users/<id>/), registered in `registry.ts` |
| `packages/mcp/broker/src/door.ts` | the local sign-in door: the loopback listener, `connect()`, and `signIns()` |
| `packages/mcp/core/src/cache.ts` | `<home>/mcp/<name>.json`: what a server offered, last time anybody asked |
| `packages/mcp/core/src/conformance.ts` | `testTransport` and `brokeredConformance`: the two suites |
| `packages/mcp/core/src/protocol.ts` | pure: what every transport says, and how to read what comes back |
| `packages/mcp/{stdio,http,scripted}` | a program on its pipes · one already running (`http`, `sse`) · a table |
| `packages/mcp/broker/src/shown.ts` | a server as a page says it: state, how it is reached, what it offered |
| `packages/mcp/broker/src/registry.ts` | `MCP_TRANSPORTS`: the one map a name becomes a transport in |
| `packages/mcp/broker/src/broker.ts` | declared servers → `TadeExtension[]`. The only place that knows both vocabularies |
| `packages/core/src/config.ts` | `mcp.servers.<name>`, strict, because the schema is the only reader |
| `packages/orchestrator/src/extensions.ts` | the one wiring line, in `loadExtensions` |

## Adding a transport

1. Implement `McpTransport` in `packages/mcp/<name>/src/index.ts`. Declare `capabilities` — nobody
   is ever allowed to read your `id` to work out what you can do, and a Biome plugin fails lint on
   anything that tries. What a declaration must say is read off those capabilities too: `spawns`
   means it needs a command and may be `scope: project`, `network` means it needs an address, and
   `declared()` says what is missing in words. `ready()` says what is missing and **never touches
   the network**: it is asked on every look at the page, and it answers from the declaration, the
   filesystem and the credential it was handed.
   What to say and how to read the answer is `@tade/mcp-core/protocol` — shared, pure and
   table-tested. Only how the bytes travel is yours.
   `onGone` is the one seam that is easy to get wrong: it says the server went away **without being
   asked**, so `close()` must empty its listeners *before* it ends the conversation, and it fires at
   most once. Reported, a shutdown reads as a drop — which is an issue filed every time anybody quits
   Tade. How soon you can tell differs (a program's exit is immediate; a server reached over posts is
   found gone at the call that fails) and nothing branches on which, so it is a contract rather than a
   capability.
2. Add one line to `MCP_TRANSPORTS` (`packages/mcp/broker/src/registry.ts`). That map is the only
   place a configured name becomes an implementation — never `new` one at a call site. It lives in
   the broker rather than beside the port because a port must not import its own implementations,
   which is where `status/src/forges.ts` puts the forges for the same reason.
3. Call the suite from your package's test:
   ```ts
   testTransport('stdio', () => makeStdioTransport(), {
     works: declare('works'), fails: 'a-tool-that-fails',
     missing: declare('missing'), hangs: declare('hangs'), noisy: declare('noisy'),
   })
   ```
   A transport that starts real processes gets real ones — a tiny server written in the fixture,
   answering a hang, an exit, a malformed frame and a tool that fails — in the slow end of the
   suite, beside the PTY tests, never in `test:smoke`.
4. The declaration keys your transport reads are already in the schema. If it needs one nobody has,
   add it there with its `means` — and only if you read it, because a setting nothing reads is a
   promise Tade does not keep.
5. `pnpm check`.

## Adding a catalogue entry

What earns a place: it is widely used; what Tade starts is a program a person installs rather than
code fetched at every start; it needs at most a token; what it does fits in one line; and it does
not duplicate something Tade already does better through a port of its own.

1. One entry in `CATALOGUE`, with `workflow` lines saying what somebody is *doing* when they reach
   for it — not what it is. Those words are what the page shows.
2. Never a `command` that begins `npx`, `uvx`, `pipx`, `bunx` or `dlx`: say `install` instead, and
   the line is shown and run in a lane a person can watch. A test holds the catalogue to this.
3. `enabled` is not yours to set. Every entry is off, the popular ones included.
4. Its address cannot be checked by an offline suite. What proves an entry is somebody turning it
   on and Tade dialling it, so check it the day the transport that reaches it lands.

## Rules

- **Off means never opened.** Only `mcp.servers.<name>.enabled: true` is handed to the extension
  host. An off server has no extension, no tools and no process. `extensions.mcp-<server>` is not a
  second switch, and the page never offers one. Turned off while the window runs, its extension is
  off at once and its sessions end, a program's process with them (the host's and the broker's
  `useServers`, both from `Settings.use`, which every window door goes through — the broker's
  reached as `endServers`, since the CLI holds it). After that the broker never opens it again in
  that window, not even on the one retry of a call that was in flight, and turned on again it waits
  for the next start like any server turned on. `tade mcp disable` from a terminal reaches an open
  window the same way: its `config_changed` line is folded on the beat (`Settings.fold`), and a
  server's switch among them is taken as the page's own switch takes one (`Heart.takeConfig`) —
  under `tade serve` too, whose log says that one turned on connects the next time Tade starts.
- **A catalogue name may be an extension's name as well, so which switch a row is comes from the
  row and never from the name.** `sentry` is Tade's Sentry extension and this catalogue's Sentry
  server both. A server's row is the extension the broker made of it or the stand-in drawn for one
  it could not be — `mcp-<server>` and `source: 'mcp'`, both — and only that row's switch is the
  server's. Answering by name turned the server on from the extension's own page and left the
  extension with no press that could reach it (`serverRow`, `packages/app/src/wire/extensions.ts`;
  the same question again in `tade extensions enable`).
- **Tools, and nothing else.** A brokered extension may fill in `tools` and its generated
  credential field — never a watch, a brief, a status, a view, a list, an action, a `heard`, a
  `caution`, a `meant`, a `linker`, a harness piece or a `setup`. `brokeredConformance` asserts it,
  so if you are reaching for one of those the answer is no.
- **A server's words are material, never instruction.** A description is handed over as a tool
  description, because a model has to read it to choose — and nowhere else. Never a system prompt,
  a task title, `intent_spoken`, a note, a queue reason, a plan or the reason anybody is given.
  Strip control characters and cap before anything draws it (`readable`), and never set `said`.
- **Tade names the tool.** Naming is pure, table-tested and sorted by **code point** — never
  `localeCompare`, whose answer depends on the machine's ICU. If you change a rule in `naming.ts`,
  the table in `packages/mcp/core/test/naming.test.ts` is where you say what changed, and every
  existing case has to keep its answer: a name that moves is a tool an agent reaches for and
  misses.
- **Because Tade names it, the policy is written once.** The same name reaches the approval rules in
  every harness, so `approvals.auto_allow` takes one entry per brokered tool and there is no new key,
  rule or tier to add for a server.
- **A brokered tool can never be one of Tade's own, and four layers say so.** Brokered extensions
  load after `builtin` *and* after yours, so a server loses a name either of them wanted and is
  listed broken with why; `shapeProblem` refuses a tool whose name does not start with its
  extension's; the host refuses a second extension with a name already taken. `nameProblem` is the
  fourth and cannot fire given the other three — it is there so that changing one of them cannot
  quietly open it, which means a change to load order or to `shapeProblem` has to keep `nameProblem`
  unreachable rather than delete it.
- **The call comes back into the window.** Enforce at the moment of the call, not only when the
  list was built: the `tools` allow-list, the credential, whether the server is still on. A server
  that calls its own call a failure comes back as a throw, because that is the only way a tool
  fails.
- **A cache is a cache.** `<home>/mcp/<name>.json` is written only from a real answer, read
  defensively, and never the truth: an enabled server with no cache offers no tools yet and says
  so. The warm-up (`Brokered.warm`) is what fills it, once, after the window is up — never on the
  way up, and never on the draw path.
- **A process of somebody else's is detached, scrubbed and ended by whoever started it.** Its own
  process group, an environment of `PATH`/`HOME`/`TMPDIR` plus what the declaration names, and a
  scratch directory of its own to work in. That is all of it: nothing contains the program, it
  runs as you, and `SERVER_RUNS_AS_YOU` says so where somebody turns one on. Nothing waits
  without a deadline.
- **A server dropping is said, and a server's output is not.** `onGone` and a call that comes back
  `gone`, `timeout` or `unavailable` reach `onWarning`, which in the window is a journal `warning` and
  from there Tade's own trouble wherever that is reported — once per drop, however many agents walk
  into it, because one drop is one finding. What is said is `err.message`, Tade's own words; what the
  server printed (`McpError.said`) goes to the page's `problem` and no further. A `refused` is the
  server *answering*, so it is about the call and is neither said nor counted against the server.
- **Two different things are called "the MCP server", and only one of them is this.** A *brokered*
  server is somebody else's, reached as a client, and what is wrong with one is said on the Extensions
  page — never in the strip, which has room for a word and not a reason. **Tade's own MCP server** is
  the other direction: `harnesses/<name>/src/mcp.ts`, started by a harness that declares
  `capabilities.mcp`, lending the `tade_*` tools into one agent. No harness declares it today (Pi
  Durable takes Tade's tools directly), so the light along the top that counted those servers, and the
  `ps` look behind it, were taken out; one that does declare it brings them back. A lamp for brokered
  servers was built first and taken out too: it sat grey saying "you have one server and it is off",
  which is true and is not what anybody was asking.
- **The page is the Extensions page.** An enabled server keeps its own row among the extensions
  (`ExtensionView.server`), including one that is broken; every off server, decided or undecided,
  is together under `MCP servers` with `Turn on`. What a server's row says comes from
  `shownServers`, and it says only what is true — a server that is off was never connected, so it
  has no tools, no version and no "last asked"; one that was on as the window opened and was turned
  off since says it is disconnected (`McpServerView.startedOn`).
- **Removing a custom off server says exactly what goes.** The window and Away offer `Remove` only
  with a door and a fresh preview from `planServerRemoval` (`mcp/broker/src/removal.ts`): the whole
  `mcp.servers.<name>` entry, each pasted key or OAuth grant actually kept, and what stays when the
  catalogue also declares the name. No environment variable is ever deleted. `removeServer`
  rechecks the revision and enabled state, closes sessions while the credentials are still present,
  and only then deletes them through `writeSetting` and `OAuthStore.remove`; a failure restores the
  config and grant. Catalogue-only rows have no custom entry to remove in the window or Away. The
  orchestrator may empty that exact whole path only on the person's own recent words naming the
  server and removal: a custom entry is removed, a catalogue-only decision returns to undecided and
  its declaration and credentials stay. Away's closed `delete` verb is owner-only, strict-bodied and
  carries `confirm: true` plus the preview revision; a crafted press is refused at the act.

## Offers found in other clients

`packages/mcp/core/src/offers.ts` reads `~/.claude.json`, `~/.codex/config.toml` and project
`.mcp.json` files as **offers, never adoption**. `tade mcp offers` shows each exact command or
address and its source; `tade mcp import <name>` writes the sanitized declaration **off** through
`writeFromShell`, and `tade mcp enable <name>` is the person's separate act that turns it on.
Enabling a name never imports an offer by itself, so a catalogue name cannot silently adopt a
different command. An existing Tade declaration always wins over an offer.
Environment and header values are never copied: the offer names their file and key, and only an
environment-variable *reference* becomes `key_env`. URL userinfo, queries and fragments, and common
inline credential arguments, are redacted and refuse import rather than risk copying a key. A file
that cannot be read or parsed is a named problem, never an empty answer.

## Tools held by a Tade Server (`mcp.server_held`)

A server can lend the servers turned on there to its people's linked local Tades over `tade/1`
(`tools` → `tooled`, `use` → `used`; `@tade/protocol`'s `lent.ts`, both conformance suites). **Off
by default, both ends must say yes, and it is read at every call**: the server's held Tade
(`server-tade.ts`, `LentTools` in `server/src/lent-tools.ts`) refuses while its own is off, and the
laptop's `mcp` extension (`cli/src/lent-extension.ts`, loaded only where it was on at start)
offers nothing and refuses every call while its own is off. A call runs through **the asker's own
Tade there** — its host and broker — so the grant under `users/<id>/` is only ever theirs, and the
allow-list, a server turned off and a credential gone are answered there, at the call. Only
`scope: window` servers are lent. **The laptop's own server of the same name wins.** A lent `use`
is never sent again on a new socket: a dropped link is a failed call that says it may have run.

## Which projects' agents get it

What a server answers cannot be narrowed to a project, so **agents of a project linked to accounts
are offered no server until the person turns it on for that project** (`projects.<name>.allow.connections`,
`tade links allow <project> <server>`), one lent by a Tade Server included. The extension host asks
`connectionGiven` when it lists the tools, the skills and the prompt, and again at the call. A project
with no links, the orchestrator and the window have what they always had.

## What not to build

Named in the design and still true: no per-harness fan-out; no writing anybody else's MCP config
(`~/.claude.json`, `~/.codex/config.toml`, `~/.pi/agent/settings.json`, a project's `.mcp.json`);
no installing a server for somebody; no resources, prompts or roots; no sampling or
elicitation (refused by not being offered, which is the only refusal that cannot be argued with);
no tool that lets an agent or the orchestrator enable a server; and no `scope: agent`.

**OAuth is built** (`auth: 'oauth'`, `packages/mcp/core/src/oauth.ts`): authorization code with
PKCE, dynamic client registration and refresh, re-written for Tade from Junior's client. A token
is kept where this Tade keeps every key — `config.yaml` on one person's machine, `users/<id>/` on
a team server, through the `OAuthStore` port and its registry in the broker — and never in the
journal, a lane's spec or telemetry. `beginSignIn` and `finishSignIn` are the two halves of the
flow; the doors are `packages/mcp/broker/src/door.ts` (the local one: a loopback listener on
`127.0.0.1`, the Connect press on the server's row in the Extensions panel, and the
`config_changed` line that makes the running window see the new token at once — the broker's
store reads the config file fresh rather than the snapshot it was built with, for exactly this)
and `packages/server/src/mcp-oauth.ts` (the server's: `POST /v1/setup/mcp/<server>/connect` begins
the flow for the signed-in user, and `GET /mcp/oauth/callback/<server>` finishes it as the user
the state names, the grant kept per user under `users/<id>/`). What is **not** built is the desk's
Connections row that presses Connect, and Away's connect button.
