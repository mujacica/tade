---
name: add-worker-adapter
description: Add or change a worker adapter — the thing that runs a coding agent and reports what it is doing (Pi Durable, the one harness, today). Use when supporting a new agent harness, or changing the signals and approval gate.
---

# Adding a worker adapter

The port is `packages/harnesses/core/src/port.ts`. The one implementation is
`packages/harnesses/durable`: Tade's own agent on Pi Durable, held by an agent host per home
(`host.ts`), viewed in a lane (`view.ts`, drawn by `draw.ts`/`terminal.ts`), and run headless for the
orchestrator (`headless.ts`). An adapter's job is to run an agent and answer two questions honestly:
**what is it doing, and may it do this?**

## Where things stand (December 2026)

Every agent is a durable one — projects, chats, the orchestrator and a Tade Server's boxes. The
harnesses that ran another program in a lane (pi, Claude Code, Codex, Grok, OpenCode, ACP agents)
were removed with the tmux driver; most of what follows was learned on them and is kept because the
contract it explains is the same. Read "pi", "Claude Code" or "Codex" below as history, not as code
you will find. What is still true of them:

- **An old record still reads.** A journal line naming one is a run of that harness (`runFactsOf`),
  a lane or task file naming one reads as durable where that state is loaded (`harnessNow`), and a
  sign-in, plan reading or account an older Tade filed as `claude-code` is durable's (`signsInAs`,
  `core/src/borrows.ts`); a config naming one reads as `durable` and says so (`gone.ts`).
- **Claude is reached through the Claude Code a person is signed in to** (`pi-claude-code`,
  vendored), so durable's accounts are Claude Code's folders (`claude-sign-in.ts`); every other
  provider is signed in pi's way (`pi-models.ts`, `~/.pi/agent`).
- **A boxed agent runs beside its box on a key the node keeps**; there is no subscription route for
  a box yet.
- **A fix to the harness reaches running agents by itself.** The agent host outlives windows for
  days and Node loads a module once, so it watches its own code (`own-code.ts`) and, once a change
  has settled, loads and its agents are between turns, hands them to a host on the new code
  (`--handed=0`). Never tell a person to restart the host after a harness fix.

A second harness is an adapter, a line in `HARNESS_ADAPTERS` and an id in `HARNESS_IDS` and
`HARNESS_CHOICES` — and the conformance suite below.

## Three ways in, and which to implement

| Method | What it is for |
|---|---|
| `launchSpec(spec)` | what to run, so Tade can put the agent in a lane. Placing the process is the driver's job, not the adapter's. |
| `supervise(spec)` | open the channel that launch reports back over. Called *before* the lane starts, so the first signal has somewhere to land — and again when a window opens on an agent that kept working (`spec.alreadyRunning`), which is told what it missed. |
| `start(spec)` | run the agent headless under our own protocol, as our child. Only for an agent whose interface Tade draws itself — the orchestrator. Declare `capabilities.headless` when you implement it, and take Tade's own tools as modules (`nativeExtensions`) or an MCP server (`mcp`), because that is how the orchestrator is given them. |

Workers use the first two: an agent is a lane viewing an agent its agent host holds, visible, and
working on when the window closes. If you only implement `start`, you have built something that dies when Tade
closes, which is the thing this design exists to avoid.

## The contract

- Emit `WorkerSignal`s: `started`, `turn_started`, `titled`, `message`, `message_delta`, `writing`, `tool_call`,
  `tool_result`, `extension_call`, `permission_request`, `turn_done`, `failed`, `problem`,
  `server_down`, `idle`, `context`, `compacted`, `usage`, `exited`. These are zod schemas because they cross a socket. A process that
  exits before it answers anything says why with `failed`, from what it wrote to stderr — never leave
  a caller to time out. A turn the provider refused is `turn_done` with `status: 'error'` and the
  provider's `reason`; anything else that goes wrong while the agent carries on (a retry, a harness
  extension that threw) is `problem`. Both end up in front of the person — the orchestrator's
  refusals once ended in silence, because nothing carried the reason. A tool server the harness
  gave up on is `server_down`, said before the turn it begins: Claude Code drops one that misses
  its connect deadline (`MCP_WAITS`) for the whole session, and the orchestrator ran for hours with
  none of Tade's tools and nothing said, so the orchestrator says it and is started again
  (`againForToolsAt`). Claude Code lists the account's own servers too: one of those is said in
  the transcript and never written down as Tade's warning, which is reported (TADE-7).
- **A call the harness or Tade failed is declared, never guessed** (`tool_result`'s `fault`,
  `HARNESS_FAULTS` in `core/src/faults.ts`): a picture it could not prepare, a tool it could not
  run, one of Tade's own tools that could not reach the window, the harness breaking its own
  contract. Declare it from the harness's own structured record — Pi Durable's diagnostic codes
  (`faultOf`, `durable/src/signals.ts`) — and only there: an agent's own command failing is never
  one, and nobody downstream reads `summary` to decide. Where a remedy changes nothing of the
  person's (a retry before anything was sent, a picture prepared again in memory), apply it in the
  harness and say `healed` (`durable/src/heal.ts`, `tools.ts`); a call that may have run is never
  sent again. The workbench writes each as `harness_fault`, telemetry reports a kind once, and the
  window makes one proposal per kind (`change-the-queue`). A harness that cannot tell says nothing.
- **`idle` means the turn is over, not that it paused.** Tade reads it as the end, and a turn that
  reaches it having last emitted `tool_call` with nothing said after is reported to the person as
  having gone quiet (`NEVER_GO_QUIET`, `core/src/quiet.ts`) — the worst failure the conversation
  has, because silence looks exactly like thinking. So say `idle` once a turn has finished and never
  between a tool call and the words that follow it: too eager invents that failure, and never saying
  it leaves somebody on a spinner for ever.
- **A request a provider in between refuses is rewritten in the harness**, not worked around in the
  config: pi's are in `harnesses/pi/src/compat.ts`, loaded into every pi Tade starts, each with a
  test of the payload before and after.
- Accept `WorkerCommand`s back: `decision`, `steer`, `queue`, `abort`, `shutdown`, `name`, `model`,
  `extension_result`. `name` and `model` change only this agent's session: never the harness's default
  for new sessions, which is how one agent's model once leaked into every other.
- **What Tade says to an agent is words unless it is meant as a command.** Declare `commands`: null
  where a message is always words, else the commands a steer may run on purpose (`/compact`). Say
  every opening through `openingWords` and every `prompt`, `steer` and `queue` through
  `steeredWords` (`core/src/words.ts`): a queued prompt beginning "/zatvoreni (apps/web/…)", naming a
  route, was run by Claude Code as a command, and the agent never got its task. The conformance
  suite holds the opening; the orchestrator's steer says when one ran as a command (`ranAsCommand`).
- Where words typed into its lane could answer a form by mistake, refuse with `WorkerRefusedError` when
  you cannot tell whether one is up, and answer `whyNotTyped` the same: Tade's fallback of typing at the
  lane asks it first. Claude Code's is `form.ts`, read out of its own transcript after a restart.
- Honour `WorkerSpec.extras`: instructions appended to the agent's own, the list of extension tools
  it may call (register them, and send `extension_call` when one is used, waiting for
  `extension_result`), and the skills and native extensions extensions ship for this harness.
- Declare `capabilities` truthfully, as *how* rather than whether: each thing a person can ask of a
  running agent is `live`, `idle` (Tade holds it until the turn ends), `restart` (Tade starts the
  agent again on the same conversation) or `none`. Everything short of full carries a sentence in
  `why`, in the harness's own words; the conformance suite fails without one. The window, the
  orchestrator's tools and voice all read them through `offer()` — `none` is not drawn and is
  refused with that sentence, `restart` is done by `restartAgent`. `permissionGate: false` means
  approvals cannot be trusted for that harness — never fake it.
- **`continues` is about a turn that was cut off, and it is not `resume`.** `resume` is coming back
  to a conversation whose process has gone; `continues` is a process that is still sitting there
  with half a turn behind it — a laptop that slept mid-reply, which is how an agent most often stops
  without anybody noticing. Say `true` only if the next thing said to it carries on that
  conversation. A harness that says `false` is left alone on a wake and a person is told your `why`
  instead, which is the right way round: an agent nudged when it cannot pick the turn back up does
  the work twice. What decides who is nudged is `toContinue` (`core/src/sleep.ts`), what is said is
  `CONTINUE` and nothing else, and it is once per wake per agent — never the opening instruction
  again.
- **`typed` says the person answering in its lane reaches the orchestrator.** Declare it only where
  the harness tells a prompt a person submitted in its own lane from what Tade typed there or opened
  it with, and say it as `typed_in_lane`, verbatim (Claude Code's `UserPromptSubmit` against what
  its adapter typed, `typedByPerson`; pi's `input` with `source: 'interactive'`). The supervisor
  checks the words again against what Tade said to that run (`saidByTade`) and writes
  `person_answered`. Absent, the agent is told to call `tade_person_answered` instead, so its tool
  server must offer it (`PERSON_ANSWERED_TOOL`) — and a harness that declares it must not, or an
  answer is told twice.
- Declare what it needs of the machine (`programs`): the program the harness actually is, what it
  is needed for, the arguments that make it print its version, and how to install it (`install`,
  only where you are sure of the package — `instead` says where to get it otherwise). `probe()` says
  whether the one here can run; this says what it is, how to see it and how to get it, which is what
  Settings › Updates, `tade update` and the setup wizard read. A harness Tade ships as a dependency
  of its own says where it is (`at`), so it is read from the copy that will actually run rather than
  reported missing because nothing on PATH answers to its name — and anything inside Tade's own tree
  is reported as moving when Tade moves.
- **`probe()` is not "is it installed".** For two of the three harnesses it is false for one that is
  installed and signed out, so what says the program is here is a version coming back
  (`lookAtHarnesses` in `workbench/src/machine.ts` reads it that way). Reading `ok` as installed is
  how somebody gets offered an `npm install` for a program that just said its version, and how the
  sign-in they actually need is never offered.
- Offer the harness's own sign-in (`signIn`): what to run in a terminal a person can see, and what
  they are about to be asked, in the harness's words. Tade never holds the credential; the wizard
  and Settings › Accounts both run exactly this.
- Say what each tool does (`effectOf`): `read`, `write`, `exec` or `other`. The policy judges by
  that and never learns a harness's tool names; `exec` is judged by its command.
- Own the harness's own record: `conversationKey` (two tasks with the same key share a
  conversation), `hasConversation` (whether coming back needs an opening instruction), `spent`
  (the ledger read on opening), `history` (what was said, a page at a time from the newest end —
  the window draws the orchestrator's conversation from it when it opens again, because the
  harness resumes the conversation and nothing else puts it back on screen). Nothing outside the
  adapter reads a harness's files. `history` reads through `historyIn`, which pages by whole
  exchanges so a tool is never cut from its answer; the adapter only says what one line of its
  record holds (`HistoryLine`), returning null for anything that is not the conversation as it
  was had — bookkeeping, a subagent's side conversation, its own slash commands.
- Give an agent's own words and work as numbered events (`work`, `workThreads`, `core/src/work.ts`):
  declare each kind in `capabilities.work`, and for each it cannot give write the sentence
  (`why['work.<kind>']`) a page shows instead. For a record of one JSON object per line, write only
  the reader — what one line holds, null for a line that is nothing — and hand it to `workIn`
  (`core/src/work-read.ts`), which does the paging, the numbers, the limits and the resets. A number
  is the place of a line in the record, so nothing is counted or kept. `skip` looks at a line's first
  256 characters: skip only what is certainly nothing. A message written in pieces is put together by
  `workIn`, so that a key cut in two by a piece ending is still found and taken out. A harness that is
  asked for its record instead (OpenCode) numbers only what can no longer change. The conformance
  suite needs a record it can make longer (`worked`): put a made-up one in
  `test/fixtures/transcripts/<harness>/`, holding one of every kind you declare. It runs off the
  window's thread, in an adapter made again from plain data (`adapterOf`), so it may use nothing but
  its options and the disk. Where **Tade itself** writes the record (ACP), it has a size limit, and
  `forgetRecord` takes it away with its task.
- List what it keeps for a folder (`sessions(cwd, tasks)`) and carry one into a task's
  (`carrySession`): what bringing back a closed chat, and the window's "Bring a chat back…", ask
  (`workbench/src/chats.ts`). Only the adapter knows how a task's conversation is named, so it says
  which of `tasks` each one is; it reads the head of each record (`firstSaidIn`, `newestIn`),
  never the whole, because a home folder holds hundreds. Carrying never writes over a task's own
  conversation, and leaves the one it came from as it was where the harness lets it be copied
  (Claude Code, pi); Codex names its threads itself, so carrying one is writing it down as the
  task's. A harness whose `resume` is false lists nothing, and every surface reads `resume`
  through `resumeOffer` — restart, or its own `why` — so nothing guesses that one came back.
- Write what launches a run under `runDir/<harness>/` named by `runFolderName(run)`, and take it
  away when asked (`forgetRuns`, through `forgetRunFiles`) — never a conversation, which is the
  task's and named apart. Which runs are over is the workbench's rule (`settleRuns`): a task that
  was made and is gone, with no lane running or `lost`. Nothing took one away before, and one
  machine kept 628. A picture you point the agent at goes through `promptWithImages`, never a name
  of your own made from the time.

- Say which temporary folder a session was given (`scratch`), and only where that folder is that one
  session's alone (`capabilities.scratch`, with `why.scratch` where it is not). **What it names is
  deleted** when the task is removed, so it is worked out and never searched for: each step down is
  looked at as it is, a link or somebody else's folder throws, and a folder sessions share is `false`.
  Claude Code's is `<CLAUDE_CODE_TMPDIR or $TMPDIR>/claude-<uid>/<folder>/<session id>`
  (`claude/src/scratch.ts`), held against the real binary in `live-lane.test.ts`. Saving what is
  unfinished and deleting are the workbench's (`add-workbench-operation`).

- Own its accounts, if it can have more than one (`capabilities.accounts`): an adapter is made
  per account (`HarnessOptions.account`: a folder, and for an API key a *command* that prints it),
  says who it is signed in as (`account`), hands back its own sign-in to run where a person can see
  it (`signIn`, with a sentence saying what they will be asked), makes a new account's folder ready
  (`prepareAccount`), and carries a task's conversation to another account (`carryConversation`).

## A model is chosen per harness

A route's model is for its own harness; what new agents of another harness start on is kept beside
it (`workers.routes.<route>.harnesses.<harness>`), and a model is always resolved by the harness it
is for (`resolveModel`) — never handed across.

- **A picker only ever offers what one harness runs, asked of that harness.** `modelsOffered` asks
  the adapter; `agentModels` asks the harness a task's agent is actually in, `harnessModels` the one
  new agents of a harness would use, and `Orchestrator.models` its own — each **on the account it
  runs as**, since a model is reached through a sign-in and another account's catalog is not this
  agent's. There is **no everybody's list to fall back on**: an adapter that cannot say comes back
  with nothing and the sentence it declared for exactly that (`capabilities.why.models`), and the
  window says that sentence *in place of* a list, because a model of another harness is a name that
  fails at the next launch — silently, in a lane, after the agent has already been started.
- **An account's models are the ones it said it has** (`AccountModels`, `core/src/account-models.ts`; a
  file an account in `<TADE_HOME>/models/`). `modelList` reads what is kept and asks nobody,
  `refreshModels` asks the account without a model turn and keeps the last list where that fails, and
  `settleModel` places a configured name — `opus` is the newest that account has — before a start. A
  list never read is said (`modelListTrouble`), never filled from a catalogue, and a model the account
  lacks is refused with what it has (`modelGoneSaid`), never replaced.
- **Whether a subscription pays for a provider is declared on each `HarnessModel`** (`subscription`),
  and its display name is read from `core/src/providers.ts`: a surface never keeps a second provider
  or subscription table, and the conformance suite holds every adapter to the declaration.
- **Which harness a setting's model is for is part of the question**: the type is
  `{ kind: 'model', harness }`, never a bare string — with the `account` whose models it chooses among
  where that is not the machine's (`modelRowAccount`). How hard a thing can be told to think is the
  harness's too — `capabilities.thinking` for whether it can be told at all and
  `capabilities.thinkingLevels` for what it may be told, least to most, since pi thinks at `off`
  where Claude Code does not. The orchestrator is a harness choice like any other and reads them the
  same way.
- **Choosing a harness clears what was chosen for the one before it** (`clearedByHarness`,
  `core/src/routes.ts`): model, provider and thinking level go back to unset, which is the harness
  deciding and is exactly where a route sits before anybody has chosen anything. Carrying them
  across is how a route ends up asking for something that does not exist there. What was chosen for
  another harness under the same route (`harnesses.<id>`) is untouched — it was never this
  harness's.
- **An unplaced legacy model name is said and stepped over** (`startingModel`, `orchestrator/model.ts`).
  An exact OpenRouter choice is different: don't substitute another ID or provider. The window says
  the start failed and leaves the model picker and Settings available to repair it.
- **OpenRouter catalog and request URLs are not interchangeable** (`openrouter-catalog.ts`): preserve
  the request protocol and its base, and repair stale cache rows before use, without changing Pi's
  user overrides.
- **A harness that is signed in *is* a credential for the provider it declares.** `WorkerAdapter.provider`
  — already what decides whose a run was — is also what a sign-in pays for: `anthropic` for Claude
  Code, `openai` for Codex, and **null for pi**, whose providers are its own `auth.json`'s to say, one
  per model. The window reads both halves together (`paidBy`, `wire/machine.ts`) because reading only
  the keys drew every provider no key covered as "not signed in", so an orchestrator on a live Claude
  subscription said it had no account while agents on that same subscription worked. A key wins where
  there is one: that is the order the harness itself asks in.
- **And the same rule reaches backwards.** A run resumed is only ever told what *that* harness ran
  it on (`modelLastRunOn`, asked per harness): a task moved from Claude Code to pi and back would
  otherwise be handed the model of the harness it is no longer in, which means nothing there. What
  is handed over is the *spelling* rather than the model's own name, because a bare `claude-opus-5`
  is offered by several providers and pi refuses to guess between them — an agent that exits before
  reading a word.

## Starting an agent, and coming back to one

**An opening instruction is said once, and nothing that comes back says it again.** Starting an
agent with a first prompt (`startAgent`) and reattaching to the conversation it already has
(`reopenAgent`) are **two acts**, not one call with an empty string: the reopen request has no
prompt to pass, so no caller can reattach and instruct in one breath. The prompt reaches the harness
as `LaunchSpec.opening`, is appended at that launch only, and is never written into the lane's spec
— so relaunching a lane from what was stored, or reopening the window, reattaches in silence. An
adapter that returned the opening prompt inside `args` would break exactly that, which is why the
port has it come back in `opening` and nowhere else.

**An agent keeps its conversation whichever account new agents run as.** Which account one runs as
is `accountOf`: its own choice, else the lane's record, else the setting, and then the harness is asked
(`hasConversation`, through `keptOn`), because a record can be lost to a failed save and a transcript
cannot. One nobody moved goes back to the sign-in that keeps it; one somebody moved has it carried
there before it launches (`bringConversation`, `carryConversation`). Only an adapter that says
`capabilities.accounts` is asked about more than its own sign-in. Asked to come back with nothing to
say, a harness with `resume` and no conversation anywhere refuses in words if the journal says it was
told something (`wasTold`), because the empty session it would open reads as an agent that
never got its prompt. Nothing was said to it yet is a first start, and opens.

Queued work whose agent already has a conversation is brought back rather than told again
(`hasConversation`, then `reopened` in `queue_started`): an agent that hears its first instruction
twice does the work twice, on top of what it has already done.

**An agent that was running when Tade closed is opened again where it left off.** Alive when
`lanes.json` was last written and gone when the next window looks means the window closed on it, so
the record is marked `lost` (`packages/workbench/src/registry.ts`) and that window starts the agent
again from the spec it kept. Stopping, removing or exiting clears the mark, which is the whole of
what keeps the two apart — an agent somebody ended must never come back. The mark is also what
keeps the evidence: `forgettable` never forgets a lane marked `lost`, so there is still a spec to
relaunch from.

**A run id is its lane's, so a restart starts the same id again — and a lane's exit may only end the
start it followed.** Moving an agent to another account or harness stops its run and starts the same
id; under `pty` the closed lane says it ended *after* `close()` returns, and on 2026-11-25 that late
exit ended four moved agents' new runs, closing the sockets their lanes dialled: every Tade call was
"Tade isn't open" for four hours, unsaid. So `followExit` carries `startOf(run)` and `gone` ignores
another start's exit (`RunState.start`), and since the socket path is a hash of the run id and libuv
unlinks a server's path on close, nothing in the channel can guard it instead. Whatever still leaves
a lane unheard — unsupervised, or its socket gone — is found on two looks a minute apart and mended
(`mendChannels`, `workbench/src/unheard.ts`), written as `agent_unheard` and told.

## What is kept about a running agent

- **What an agent has been doing is a reading, and is never journalled.** The supervisor keeps the
  last tools each run called and how its last turns ended, in memory, by task (`doingByTask`,
  `packages/workbench/src/workers.ts`), for a watch that reads whether an agent is getting anywhere
  (`circlingIn`). The journal keeps what was *decided* about a tool call; writing down every step of
  every turn is the log becoming the transcript. Nothing in it decides anything, and nothing in it
  outlives the window.
- **A lane's output is sampled, never recorded.** The output itself lives in the lane's scrollback;
  what reaches the journal is a byte count every `DEFAULT_OUTPUT_SAMPLE_MS` (30s in
  `workbench/src/registry.ts`, and 1s once), a thirtieth of the lines for the same trace. It paces
  nothing live: `lastOutputAt` is set on **every** chunk, so liveness, stall detection and the
  window's own idea of activity are unchanged — which is why a signal that needs to see an agent
  moving reads `lastOutputAt`, and why sampling more often to make one work buys nothing and costs
  the journal (the sizing argument is in `add-event-type`).

## Running in a box (Tade Server)

A node runs a harness in a sandbox with **its own adapter**, declared in
`packages/node/src/harnesses.ts` (`BoxedHarness.adapter`), and the workbench's own
`WorkerSupervisor` over it, writing to the node's journal (`packages/node/src/supervised.ts`). The
master runs no agent code. What makes that work, and what an adapter must keep true for it:

- **Everything it writes goes under one folder it is given** — run files, its channel's socket,
  its harness's own record (Claude Code's config folder, pi's agent folder) — which the box is
  shown at the same path (`SandboxSpec.shared`). Nothing under the node's own home or `$HOME`.
- **Its environment is `{}`**, never `process.env`: what a box's processes get is the box's.
- **A folder in the box is not a folder here.** `cwd` is the box's working folder; anything the
  adapter does with it on the node must work where it is not there (`trustFolder` names it as
  given), or say why.
- **Its hooks run Tade's own code**, which is shared read-only (`TADE_CODE`).
- **A subscription is its vendor's, per person, and never in the box** (`BoxedHarness.subscriptions`,
  `SUBSCRIPTIONS` in `@tade/egress`, kept as `subscriptionSecret(person, vendor)`). Every vendor's
  credential stays on the node: Claude's `claude setup-token` token and Codex's refreshable
  `auth.json` alike are attached by the proxy's route for it (`claude`, `chatgpt`), from
  `REFRESHABLE` in `packages/node/src/subscriptions.ts` — the only thing that refreshes one, because a
  box refreshing one signs every other box out. A boxed durable agent is told only which route
  (`proxyRouteOf`), and speaks to it with pi-ai's own provider and a placeholder shaped like the
  token (`boxed.ts`'s `SHAPED`), so the provider talks as the plan expects and the proxy swaps in the
  real one. The proxy sees every call, so it writes the usage and says a refused token.
- **A box reaches what its route gives it, and what the server's person listed** — nothing else.
  Its tunnels are `allowFor(route, also)` (`@tade/egress`): none of its route's own — a model call
  goes by a route — then `boxes.allow` from the server's `config.yaml`
  (`core/src/boxes.ts`) — `host:port`, read at each start and sent as `BoxStart.allow` only when
  not empty, so an older node is asked nothing it would refuse. The whole `boxes` section is
  `never` for the orchestrator. Listing GitHub and npm is what lets a box install and push over its
  tunnels; the git route still attaches the token and reads a push before the forge does.
- **A sign-in (`SignInWay`) takes one of two shapes, the same as the vendor's own program.** A
  printed token (`claude setup-token`): the code from the page is typed back into the program,
  and it prints the token. A device sign-in (`codex login --device-auth`): the program prints a
  one-time code for the page and gets nothing back. It writes its credential into a home the node
  made (`SignInHome`). The node reads that credential through `REFRESHABLE` before it keeps it,
  and deletes the home together with the box. A harness declares its sign-ins by the account's
  name (`BoxedHarness.signIns`: durable's are `claude` and `chatgpt`), and the desk offers exactly
  those (`SIGN_IN_ACCOUNTS` in `@tade/protocol/node`, `SIGN_INS` in `server/src/setup.ts`), never a
  harness's name.
- Held by `packages/node/test/link.test.ts` (signals, gate and spend through the folder; durable on
  a key and on a Claude plan through the proxy), `boxed-durable.test.ts`, `sign-in.test.ts` (a fake
  `claude setup-token`, and the accounts the desk offers) and
  `harnesses/durable/test/boxed.test.ts` (what a boxed agent sends each subscription route).

## What Claude Code taught (`packages/harnesses/claude`)

When the harness has nothing of ours inside it, everything comes through what it offers — hooks,
its status line, an MCP server — handed to it for one run (`--settings`, `--mcp-config`), and
everything said to it is typed into its lane. Each of these was found the hard way:

- **One line must both start and continue a session.** Claude Code refuses `--session-id` for an id
  it has and `--resume` for one it has not, so the launch line is a small `sh -c` that looks for the
  transcript first. The id is a UUID made from the task's name.
- **A flag that takes several values swallows the opening prompt** (`--mcp-config`, `--add-dir`):
  put them first on the line, never last.
- **Unset what a parent session tells its children.** Started from inside a Claude Code
  (`CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_CHILD_SESSION`, …) it takes itself for a child and keeps
  no transcript. An inherited `ANTHROPIC_API_KEY` stops it at a dialog in its lane.
- **Anything that stops it before its first hook looks like an agent thinking**: the folder-trust
  dialog, the bypass-mode warning, first-run onboarding. Answer them before launch (`trust.ts`,
  `skipDangerousModePermissionPrompt`), never by typing into the dialog.
- **A run gets Tade's tool server and none of claude.ai's connectors.** Signed in with a
  subscription, Claude Code connects the account's Gmail, Drive, Calendar… at every start: tools
  nothing uses, and a "did not connect (needs-auth)" for each one somebody never signed in to.
  Every `claude` Tade starts, lane and headless, is given `ENABLE_CLAUDEAI_MCP_SERVERS=false`
  (`NO_CLAUDE_AI_CONNECTORS`, set last over `spec.env`); `--mcp-config` is untouched by it. This
  only narrows what that run gets: never write `disableClaudeAiConnectors` or anything else into the
  person's own settings, and a `claude` they start themselves still loads them all.
- **Never type a command that changes a default.** `/model` saves itself as every new session's
  model; change a model by restarting on the same conversation (`model: 'restart'`).
- **Type one thing at a time**, pasted (bracketed) so several lines arrive as one, Enter after it,
  all through one queue per lane.
- **No hook runs when a turn is cut short**, and the Stop hook runs *before* the last of the reply is
  in the transcript: say the abort yourself, and count tokens after the status line is drawn.
- **Bypass mode still asks, so Tade answers.** Claude Code shows its own yes/no for a few things
  even under `bypassPermissions` (in 2.1.326, a command it cannot be sure it read the way the shell
  will; writes into `.git`/`.claude` it ran unasked — `live-lane.test.ts` holds which). Its
  `PermissionRequest` hook answers by `answerPrompt` (`core/src/policy.ts`, which imports only
  `node:` so the hook can load it by path): the window when it can be asked, the hook itself when
  it cannot (`prompt.ts`). Under `policy` it is left to the person. **Only a prompt for a person is
  answered** (`isPrompt`: one with `permission_suggestions`) — Claude Code also runs the hook for an
  earlier look that only lets a hook refuse a call bypass then runs, and refusing that blocked work
  that had always run. **Only a command's own arguments are judged** (`argumentsOf`): a heredoc's
  body or a quoted script is text, and a path that cannot be placed is let be. The port carried that
  prompt as a `permission_prompt` signal, with a form a phone could answer by its options
  (`answerInLane`); no harness Tade runs now puts one up, so both went (December 2026), and a
  harness that brings one back brings back the signal, the capability and their test with it.
- **Containment is the harness's, never Tade's.** Tade has no sandbox and offers none: where the
  harness has one of its own, the adapter decides what to pass it — Codex's adapter passes
  `--sandbox danger-full-access`, because Tade's approval gate is what decides here.
- **Subscriptions are the user's own, through the harness's own sign-in.** Tade runs the unmodified
  binary, never reads or stores a subscription token, and an API key it keeps is read by the harness
  through a command, so it is never written into a launch line.
- **A conversation resumed for good must not pin what it was first told.** Claude Code records the
  system prompt at a conversation's first request and each deferred tool's schema at its first
  load, and declares both from those records on every resume; the orchestrator's session never
  changes, so for days it never saw a new note or `tade_queue_change after`, and re-planned queued
  work instead. Its line passes `--system-prompt-snapshot off` where `claude --help` lists it
  (`optionsOf`) and `ENABLE_TOOL_SEARCH=false`, last over `spec.env` (`headless.ts`); the test that
  holds it resumes a real `claude` with new instructions.
- **A reopened conversation keeps the habits of the version it was recorded on.** Claude Code
  backgrounds an MCP call still running after two minutes — `checks_run` nearly always — and once
  the answer was fetched with a tool 2.1.287 retired (`RETIRED_TOOLS`). Agents reopened on it called
  it anyway, from their own history. A lane is told how the answer comes now (`background.ts`), and
  `RETIRED_TOOLS` is held by a test: nothing Tade ships may name one.

## What Codex taught (`packages/harnesses/codex`)

Codex is the second harness with nothing of ours inside it, and it answered the same questions
differently enough to be worth writing down:

- **A harness that names its own conversation is still a conversation you come back to.** Codex
  makes the thread id itself and takes none from us, so there is nothing to put in the launch line
  — until its first hook says which thread it made. Tade writes that down beside the task
  (`rememberThread`) and the line reads the file (`codex resume "$thread"`), so it is still one
  line that both starts and continues, still written down, still silent on reattach. A note
  pointing at a thread the harness has forgotten is not a conversation: `hasConversation` looks for
  the record too.
- **Settings can go on the line when there is no file to hand over.** Codex has no `--settings`; it
  has `-c <key>=<TOML>`, which is per-launch and touches nobody's `~/.codex`. That is what carries
  the hooks, the MCP servers, the effort — and what makes a folder trusted for this launch alone
  (`projects.<cwd>.trust_level`), which is the dialog that would otherwise hold the agent before it
  started. Write the TOML through one encoder (`toml.ts`): a table the harness refuses is a launch
  that never happens, and the only way to know is to run the real binary against it.
- **A flag that belongs to one subcommand is a usage message in the lane.** `--skip-git-repo-check`
  is `codex exec`'s; on the line that draws a terminal Codex refuses the whole invocation, and what
  the person sees is a usage message where an agent should be. Every flag has to be checked against
  the subcommand it is actually on.
- **Saying nothing can be the only way to approve.** Codex's PreToolUse hook takes a refusal and
  rejects `permissionDecision: allow` outright, so approving is printing nothing. That makes "Tade
  said carry on" and "Tade never answered" look identical on standard output: the hook has to tell
  them apart by whether a *reply* came back, not by what was in it, or an approved call is refused
  the moment the fail-closed default fires.
- **Instructions can arrive as a hook's answer.** With no flag that appends to a harness's own
  prompt, the SessionStart hook's `additionalContext` is what carries `extras.instructions` — said
  at every launch, appended rather than replacing, and the same place an extension's skills are
  named when the harness only finds skills in folders Tade must not write to.
- **Headless can be one process per turn.** Codex runs an instruction to the end and exits, so
  `start()` spawns `codex exec resume <thread> --json` per turn and maps its event stream
  (`thread.started`, `turn.started`, `item.*`, `turn.completed`) to the same signals. It is a real
  conversation — the thread is what makes it one — but there is no mid-turn steering and no
  `message_delta`, so the reply arrives whole.
- **Tokens without a price are `spend.usd: 'none'`.** Codex counts every turn in its rollout and
  prices none of it. Adding an estimate would be money that was guessed sitting beside money that
  was priced, so the number is simply not given, and `why` says so.
- **What a plan has left is `spend.limits` and `limits()`, and never money.** Say `anytime` only if
  the harness can be asked whenever without running a turn, and answer `askLimits` by asking — Codex
  does, through its app server (`codex/src/plan.ts`); Claude Code is told only as its agents run, so
  it says `while-working`, answers `askLimits` with `null`, and `why.limits` says what a person sees
  until one has. `limits()` must be cheap
  and never reach the network — the window reads it every frame — so hold the last thing the harness
  said and return it, `null` when nothing has been said. Percentages of a window and when that
  window starts over, nothing else: Claude Code's status line carries `rate_limits.five_hour` and
  `.seven_day`, Codex writes `token_count.rate_limits` into its rollout. Never turn either into a
  dollar.
- **A folder is trusted under the name the harness looks it up by.** Codex asks "do you trust this
  directory?" before anything else happens, by the *real* path — a worktree Tade calls `/var/...`
  is `/private/var/...` to it on macOS — so the answer has to be written under both names or it is
  no answer at all, and the lane holds a dialog instead of an agent. Two other things it says at
  startup are only noise: the bypass-hook-trust warning, and a hook whose timeout it clamps (it
  caps Interrupt and SessionEnd at three seconds, so ask for three).
- **Its own counts are not Tade's.** Codex's `input_tokens` includes what was read from the cache;
  every other harness reports them apart. Convert once, where the record is read.

## What ACP taught (`packages/harnesses/acp`)

The third shape of harness: a protocol rather than a program with a terminal. One adapter reaches
every agent that speaks the Agent Client Protocol (pinned in `protocol.ts`: version 1, as
`schema-v1.25.0` has it), and what it could not do is in its `why`s rather than worked around.

- **No terminal is still a lane.** An ACP agent speaks JSON-RPC on its stdio and draws nothing, so
  what runs in the lane is Tade's own program (`lane.ts`): the editor the agent talks to, drawing
  the conversation the way the orchestrator strip does (`draw.ts`, the same marks), with a line to
  type on. The agent is its child, so it lives and dies with the lane, and the window draws nothing
  new — under tmux it outlives the window like any agent.
- **A lane Tade draws is one harness's look, shared** — ACP's and Pi Durable's alike: `draw.ts`
  (what is on screen, pure), `markdown.ts` (an answer laid out by the window's own renderer, pi-tui's
  `Markdown`, in the viewer's tones), `terminal.ts` (the keys and the redraw). What was asked sits on
  a band, Tade's words under `◆ from Tade`; a run of calls folds to one line (`runSummary`) and a
  failure never folds away; ctrl+e unfolds (ctrl+o is the window's); the live line says what it is
  doing *now* and for how long, never the whole turn as "thinking". **Only the cells that changed
  are written** (`Painter`, in DEC 2026), counted by `draw.test.ts` and held to an emulator there:
  clearing and drawing the live rows ten times a second was what blinked. Words typed in the lane
  are drawn at Enter, not when the harness commits them — drawn late, they landed under a heredoc
  and scrolled away. **Load all of it statically**: a running lane must never pick up drawing code
  edited after it started.
- **It opens on a banner and types in the orchestrator's box.** The banner (`withBanner`) is Tade's
  mark (`BANNER_MARK`, held to the splash's `restingMark(4)`), the harness, the task, model and
  account, and the folder; drawn in place until the lane calls `bannerSettled` — once what it says
  has arrived — then printed once to scroll away. The box is **pi's editor** (`input.ts`), never a
  second one: wraps, grows to 30% of the rows then scrolls, shift+enter is a new line, a paste is
  whole. Its rule is amber while the lane has the keyboard, which it learns as any program learns
  it has focus: it turns on DECSET 1004 and the window sends `ESC [ I`/`ESC [ O`
  (`WorkspaceDriver.keyboard`, told from `wire/lane-keyboard.ts`). **Under the box it says only what
  the window does not** while its supervision link is up (`framed`): the window's header has the
  model, thinking and context, its rule the account and plan, so the line is time, tokens, a
  fallback and the key. With no link — attached alone, Tade closed — nothing else says them, so it
  says all of it on two lines. **Touch `process.stderr` while the terminal is there**: Node makes it
  lazily, and making it after a hangup blocks for ever — a lane whose window closed never ended.
- **Which agent is the model's provider.** `gemini/default`, `opencode/anthropic/claude-sonnet-5`:
  the harness routes (`provider: null`), the agent is part of the model chosen for it, and a
  conversation stays with the agent it started in — `setModel` to another agent is refused.
- **Every agent is optional, so each is declared.** `programs` has one entry per configured agent
  (`agents.ts`, from the ACP registry's `agent.json`s), each `optional`, with `npm` only where the
  registry names a package. `probe()` is fine if any one answers its version.
- **There is no record to read, so the lane writes one.** ACP carries a conversation and keeps
  none a client can read; each agent's own is private. The lane writes what it heard under
  `<home>/runs/acp/` (`record.ts`, versioned, a fold that skips what it does not know), and
  `history`, `spent` and `hasConversation` read that — never the agent's own files.
- **Come back the cheapest way the agent offers.** `session/resume` when it has it, `session/load`
  (whose replay is ignored — the lane has its record) when it has that, otherwise a new session,
  said in the lane. That is why `resume` is `false` with a `why`: it is the agent's to offer.
- **ACP only asks about what the agent chooses to ask about.** `session/request_permission` is
  forwarded to Tade's gate under `policy` (fail-closed when Tade is gone), answered `allow_once`
  rather than `allow_always`, and `permissionGate` is still `false`: what the agent does without
  asking, Tade sees only after.
- **A tool is named by its ACP kind** (`read`, `edit`, `execute`, …) and its input carries `command`
  and `path` for the policy beside the agent's own; `effectOf` maps the kinds, so the policy never
  learns any one agent's tool names.

## What Grok Build taught (`packages/harnesses/grok`)

The fourth shape: Claude Code's dialect on purpose — its hooks carry the same fields, `-s` takes a
UUID we choose — with nothing handed over for one run. Each line below was seen in Grok 1.0.92 in a
lane, against a scripted model (`fake-model.ts`'s `main` and `usage`, since Grok lists models and
asks for a title on the side), which needs no sign-in: an account folder's own `[model.<id>]`.

- **A harness that reads only its home gets a home of Tade's.** No `--settings`, no
  `--mcp-config`, and its overlay (`GROK_CONFIG`) refuses hooks and servers by design, so every
  account — its own sign-in too — is a `GROK_HOME` Tade makes (`home.ts`): `hooks/tade.json`, Tade's
  own file; `[mcp_servers.tade]` and `[ui.status_line]`, the two tables it owns in a `config.toml`
  Grok's `/settings` also writes, replaced in place; a `trusted_folders.toml` entry per folder. All
  of it inert without `TADE_RUN_SOCKET`, and the person signs in once there (`grok login`). Grok
  makes a missing folder `0755`; `readyHome` narrows it to `0700` before anything runs `grok`.
- **Hooks and servers inherit the lane's environment**, so the run's socket reaches them without
  being written into the static config. One entry serves the headless run too: `TADE_GROK_MCP`
  names the orchestrator's tool server and `mcp.ts` becomes it.
- **What another tool's settings bring in is switched off per launch** — `GROK_CLAUDE_HOOKS_ENABLED`,
  `GROK_CLAUDE_MCPS_ENABLED` and Cursor's, which outrank any config — or the person's Claude Code
  hooks fire inside a Grok lane and their MCP servers attach. Its `~/.claude` permission rules are
  still read, with no switch: they only ever narrow.
- **Every hook fails open, so the gate says where.** `failClosed` under `policy` closes a crash or a
  timeout, but a hook switched off in Grok's `/hooks`, or skipped by `allow_managed_hooks_only`,
  lets a call run unasked — `why.permissionGate`.
- **Three hooks end a turn, and one `Stop` is not a turn.** `Stop` (`reason: end_turn`),
  `StopFailure`, `StopCancelled`; a `Stop` also fires as the session closes (`shutdown`) and a
  cancelled turn's report can arrive after the next prompt, so ends are matched by `promptId`.
- **Escape never stops a turn; Ctrl+C does, and puts the prompt back on the line**, where the next
  paste would be joined onto it — so `abort` is Ctrl+C, a pause, and Ctrl+C again to clear it, and
  says the turn's end itself: a stop before anything was answered fires no hook.
- **What is typed during a turn is queued by Grok**, so `steer` is `idle` and nothing waits in Tade.
- **The record is ACP session updates** (`updates.jsonl`): a reply is a line per streamed chunk
  (`joinReplies`), usage is `turn_completed`'s, written just after the Stop hook (count a moment
  later), and `inputTokens` holds the cached ones. `grok usage <id>` is the promised reading.
- **A plan's usage is not readable from a lane**: `grok usage` without an id answers only on its
  shared-daemon route, so `limits` is `none` and says so.

## What OpenCode taught (`packages/harnesses/opencode`)

The fifth shape: pi's, again — something of Tade's inside the agent — reached through a harness
that is a server with a TUI in front. Each line was seen in OpenCode 2.4.1 in a lane against
`fake-model.ts`, through a provider in the account's own config folder, which needs no sign-in.

- **A per-run setting must reach the process that reads it.** Every OpenCode client talks to one
  shared background service, which keeps the environment it started with, so the lane runs
  `opencode --standalone` — a private server, the TUI's child — and `OPENCODE_CONFIG_CONTENT`
  (`config.ts`) carries the plugin, Tade's tool server (outside Code Mode, `codemode: false`), the
  instructions and the skills. Everything Tade runs of it outside a lane says `--standalone` too,
  or it would start that service and leave it running.
- **The in-agent half is an OpenCode plugin** (`plugin/index.ts`, a folder, since OpenCode loads a
  local plugin from no file): OpenCode's events become signals, `permission.hook('evaluate')` holds
  each permission for Tade, and steer, queue, abort, rename and model go through the session API —
  so a message lands as if typed and shows in the TUI, and no key is ever pressed. Under approvals
  the config also makes every action ask, so a plugin that failed to load leaves OpenCode asking in
  its own terminal: the gate fails closed even without its gatekeeper.
- **A TUI on a session that does not exist yet is on no session.** It shows a blank one, and a
  prompt it sends goes with whatever model it chose before its config loaded. So the line makes
  the session first (`api session.create`, which leaves one that exists alone) with the task's
  model and name, and hands the opening to the plugin (`--tade-opening`), which makes the session
  itself if the line could not.
- **An account folder must not move the agent's own world.** Its database — sessions and sign-ins
  — follows `XDG_DATA_HOME`, which pnpm and others read too, so the plugin puts back what the
  person's shell commands see (`TADE_OPENCODE_SHELL_ENV`, `shell.hook('create.before')`).
- **The ledger is `opencode session export`**, never the database: a promised JSON document, an
  `idle` line at every turn's end, which is also how a run taken back knows it is between turns.
- **Headless is a process per turn, with the same plugin**: `opencode --standalone run -s <id>
  --auto -- <message>`, its JSON output ignored. `opencode serve --stdio` is not it — it binds a
  fixed port and loads no plugin until something asks it about a folder. The plugin says `idle` as
  it connects, before its turn has begun, so the adapter drops the plugin's `idle` and
  `turn_started` and says both itself, from the process; a turn whose plugin never said
  `turn_done` is said from its stderr. The orchestrator's own tool server is also named `tade`, so
  headless there is no agent's tool server (`configFor({ tools: null })`) and the one handed over
  goes through.

## What Pi Durable taught (`packages/harnesses/durable`)

The sixth shape: Tade's own agent. Pi Durable is a library, not a program, so the lane runs Tade's
program (`lane.ts`, the ACP lane's shape and drawing) holding a Harness on the task's own SQLite
store — one writer per store, because Pi Durable has no locking between processes.

- **Signals are a fold over the committed view** (`signals.ts`, `Watcher`): a new assistant entry is
  `message` and `usage`, a call in it `tool_call`, a tool-result entry `tool_result`, `pi.live.run`
  appearing and leaving `turn_started` and `turn_done` then `idle`, the partial answer growing
  `message_delta`. An entry is said once, by id, and the first view is taken as said, so a lane
  opened again never says its history over.
- **The gate parks the call on a durable signal** (`gate.ts`): `beforeTool` sleeps on
  `Decision.key(requestId)` and the lane answers with `harness.signal()`. A lane closed while a call
  waits finds it still parked; the hook runs again on reopening and asks again under the same id.
- **The orchestrator runs it headless** (`headless.ts`, `start()`): the same Harness on its own
  store as Tade's child, over its pipes (`wire.ts`) — words and `compact` are requests with a reply.
  Tade's tools are the pi modules every orchestrator loads, run on Pi Durable (`modules.ts`:
  `registerTool` a tool, `on('tool_call')` a `beforeTool` hook over every tool, so the away gate
  holds `bash` too). Coming back, killed mid-turn included, is opening the store: `resume()` takes
  the cut-off turn up again by itself and says `turn_started`, which the Orchestrator reads as busy.
  `compact()` is Pi Durable's own, told to keep `MUST_CARRY`; going fresh still works on its store.
- **Claude Code is a model pipe** (vendored pi-claude-code, `vendor/pi-claude-code/README.md`): the
  account is the lane's `CLAUDE_CONFIG_DIR`, so durable runs on Claude Code's accounts
  (`signsInAs`, `core/src/project.ts`) and has no sign-ins of its own to list. Its plan reading comes
  with every answer (`limits.ts`) and is handed to the adapter as a file, read on `usage`.
- **A sign-in moves an agent only when it is known to be missing**: the availability list is not
  settled at start, and reading it as the answer moved a signed-in agent (`LOGIN_CHECK_MS`).
- **With no attribution a request does not name Tade** (`WorkerExtras.plain`, `plain.ts`): the
  `Models` a Harness is given is wrapped, so it is done as a request leaves and undone as the answer
  comes back, and the store and every signal keep the real names. Only words Tade's own source has are
  reworded (`core/src/own-words.ts` reads them out of it; `plain-words.ts` has the wording), so a new
  sentence needs nothing — but one built by putting `Tade` or a tool's name in a `${…}` is not found.
  `orchestrator/test/plain-request.test.ts` builds whole requests and fails on the name. Never let it
  change who the client says it is, or tell a model it runs in something it does not.
- **An opening is a submission with a request id** (`tade-opening`), so it is said once whatever
  starts the line again.

## Being the thing you talk to

A harness can run the orchestrator when three things are true, and it says so rather than being
asked by name:

- **`capabilities.headless`** — it can be a child of Tade's process, speaking a protocol rather
  than drawing a terminal (pi's `--mode rpc`, Claude Code's `-p --input-format stream-json`).
  `start(spec)` maps that protocol to the same signals a lane agent sends, deltas included: the
  window draws the conversation itself. Spawn it through `reaped()` — it has no lane to carry on
  in, so it must not outlive Tade even when Tade is killed outright. And **`detach()` ends it**,
  with `endHeadless`, as `shutdown()` does: "let go" is for a lane's agent. A headless child only
  forgotten keeps its pipes open, so Tade's process cannot end, while its reaper waits for Tade to
  end before ending it — the quit that needed a second ctrl+c. Each adapter's test holds it.
- **`capabilities.mcp` or `capabilities.nativeExtensions`** — some way to be handed Tade's own
  tools. They are declared once in `orchestratorTools` and served to pi as registered tools and to
  an MCP-speaking harness by `tools-mcp.ts`; an adapter never declares a tool of its own.
- **`modelOf(run)`** — what it is actually thinking with, which the window shows. A harness whose
  `model` is `restart` is started again on the same conversation when somebody changes it, which
  `Orchestrator.capabilities` is what tells the window to do.

Everything else the orchestrator needs is already neutral: `extras.instructions` for what Tade is
and what it missed, `spec.env` for what its tools need to find their way back, and the run's task
name for the one conversation it keeps.

**Its conversation is Tade's to keep in shape, because nobody else can.** The person talks to it
through Tade, so a `/compact` is not theirs to send. Two declarations and one method make that work:

- **`capabilities.compact`** — whether a headless run can be summarised between turns, keeping its
  session and its id (`compact(run)`, which resolves once it is done and says how full it is now with
  a `context` signal). Claude Code takes `/compact` as a protocol message, pi its RPC `compact`;
  Codex's is only in its own terminal, so it is `none`, and the window *says* that rather than
  compacting nothing. A headless run must also report `context` after each turn, or nothing can tell
  it is filling: Claude Code's from the last request's usage over `modelUsage.contextWindow`, pi's
  from `get_session_stats`. And every compaction that left a summary, the harness's own included,
  is a `compacted` signal: only the harness sees its own, and the orchestrator says its notes again
  after one (Claude Code's `compact_boundary`, pi's `compaction_end` with a `result`, a new
  `context_compacted` in Codex's rollout as a turn ends, OpenCode's own `session.compaction.ended`).
  Grok's headless stream has no word for one yet, so a Grok orchestrator's goes unsaid.
- **`capabilities.pins`** — whether a conversation it comes back to is declared what it was *first*
  told rather than what this launch passes. Claude Code's is read off the binary (`--help` lists
  `--system-prompt-snapshot`), so it is a getter rather than a constant. Where it pins, a changed
  tool, instruction or note reaches the model only through a compaction.
- What the window does with them — compact past `orchestrator.compact_at`, compact a pinned
  conversation whose fingerprint moved, start it again on the same session when a note it never
  heard changes what it would be told, never across a turn or under somebody typing, one line each
  and an `orchestrator_told` / `orchestrator_compacted` in the journal — is `keepingDue`
  (`core/src/told.ts`) and `app/src/wire/keeping.ts`. Nothing in it names a harness.
- **An agent's is a size, `agents.compact_tokens`, handed over as `WorkerSpec.compactAt`**, and never a
  share of the window: every request reads the conversation again whatever the window holds, and on a
  million tokens Pi Durable's own limit is never reached. The durable harness turns it into the
  model's own compaction policy (`compaction.ts`), read at each use, so a move of model is followed.

**Where its record is, where Tade can name it** (`WorkerAdapter.conversation`, a
`ConversationRecord`): `recordFor(task, cwd)` is what the orchestrator's `recordBytes` measures,
which is how `fresh.ts` knows a conversation has passed `FRESH_FROM_BYTES`. A harness with no
record Tade can name leaves it out, and the size is unknown, not small. Tade only names the record;
reading and writing it is the harness's.

## Rules

- **Never infer state from rendered output.** A signal comes from a structured channel (an
  in-agent extension, a hook, a protocol message) or it doesn't exist. If a harness can't tell you
  a turn ended, report `unknown` rather than guessing.
- **What to do when Tade is unreachable depends on the mode, and the agent is told which**
  (`TADE_APPROVALS`). Under `policy` the gate fails closed: block, because an agent running
  unsupervised is worse than one that stalls. Under `bypass` — the default — nothing was ever going
  to be held, and under a driver whose lanes outlive the window losing Tade is ordinary rather than
  a fault, so the agent carries on and the journal catches up later. Deciding this at the moment of
  disconnection instead of at launch is how a gate turns itself off without anyone noticing. **A
  turn that ended while Tade was away is said when it is back**, stamped when it ended, once: pi's
  extension keeps the last one (`missed`) and sends it after `started`; Claude Code's and Codex's
  hooks are processes that ask once and exit, so the one that found nobody listening (`reach`)
  leaves it beside the run's socket (`missed.ts`) for `supervise` to take — said only to a run taken
  back (`alreadyRunning`), because a launch is a new process. Dropped, a hand-over and a done rule
  waited on a `turn_done` that never came. **A run taken back then says where it is**, in a turn or
  idle, from what was left or else its own record (`turnIn`): no hook says so until a turn ends, so
  one taken back idle stayed `starting`, drawn as working with everything said to it held. What
  reaches a run while it is taken in waits for it, and a window with no such run answers `UNHEARD`,
  which `reach` reads as nobody listening — answered `{}`, a hook took it as heard and dropped it,
  and Codex's took it for an approval.
- **Whatever the harness records for itself is the ledger.** Tade reads pi's own session files to
  account for turns that happened while nothing was listening, so an adapter should prefer the
  harness's durable record over anything it reports live.
- **Be inert when unsupervised.** If the supervision environment variables are absent, the agent
  must behave exactly as if Tade were not installed.
- **`permission_request.summary` must be exact.** It is read back to a human before they approve a
  destructive command, so it carries the real command, not a paraphrase.
- **Keep in-agent code self-contained.** Code loaded *into* the agent (a pi extension, a hook
  script) runs under that tool's module resolution, not ours: no workspace imports. The Tade side
  validates what arrives.
- **Tade's own agent tools are on every harness, and go through one door.** `tade_done`,
  `tade_document_ready` and `tade_leftovers` are offered by pi's extension, by the MCP server Claude
  Code and Codex start, and by the one an ACP agent is handed. All but `done` are lent like an
  extension's tool and answered in the window by `answerAgentTool`, so a refusal is a failed call the
  agent reads. What an agent may report it left is one spec, `@tade/harnesses-core/agent-tools`,
  which imports nothing so a tool server can load it as its session starts; pi's extension may import
  nothing of ours, so it keeps a copy held to that one by its test. **`tade_done`'s `leftovers` go
  first, as a `tade_leftovers` call**: refused, no `done` is sent and the agent is told nothing is
  finished, so a report can never be lost to a task that already said it was done. A new harness
  does the same, and its test shows the call landing before the `done` signal.
- **The adapter never owns credentials.** Model, provider and auth belong to the harness, which is
  what keeps subscriptions, API keys and local models all working.

## Steps

1. Implement `WorkerAdapter` in `packages/harnesses/<name>/src/adapter.ts`, and pass
   `testHarness` from `@tade/harnesses-core/conformance` in its tests before anything else.
2. Write the in-agent half if the harness has one, plus the channel that carries its signals.
3. Test without a model first: prove the agent loads your code, connects, and answers control
   commands. That catches loading, resolution and framing bugs on their own.
4. Then test the gate with a fake provider so a real agent makes a real tool call,
   deterministically and offline. Which fake depends on the wire the harness speaks:
   `test/fixtures/fake-model.ts` answers OpenAI chat completions, `fake-anthropic.ts` answers
   Anthropic messages — and a harness that speaks neither (Codex 0.154 dropped chat completions for
   the Responses API) needs a fixture of its own before it can have a live test at all.
5. Register the adapter in `HARNESS_ADAPTERS` (`packages/workbench/src/harnesses.ts`), add it to
   `HARNESS_IDS` in `packages/core/src/config.ts` and to `HARNESS_CHOICES` in
   `packages/core/src/model.ts` — a name in the choices with no adapter behind it is a promise the
   code does not keep, and `ready: false` is how one says so until there is.
6. `pnpm check`.
