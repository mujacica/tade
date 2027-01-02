---
name: add-extension
description: Add a Tade extension — something the orchestrator, agents and the window can use that Tade was not built knowing about (dependencies, Sentry). Use when adding tools that talk to an outside service or a project's files, a brief item, or a new built-in extension.
---

# Adding an extension

An extension is harness-neutral: it declares tools as JSON Schema and runs them **in the window's
process**, where its settings and credentials are. Each harness gets them in its own terms — pi as
tools registered by Tade's own pi extensions, which call back to Tade. What only a harness can do
(a pi skill, a native pi extension) ships beside it under `harness.<id>`.

| Path | What |
|---|---|
| `packages/extensions/core/src/port.ts` | `TadeExtension`, tools, actions, watches, brief items, linkers, caution, meant, context |
| `packages/extensions/core/src/host.ts` | `ExtensionHost`: loads, checks, runs, briefs, prompts |
| `packages/extensions/core/src/conformance.ts` | The suite every extension passes |
| `packages/extensions/<name>/` | A built-in extension: `src/extension.ts`, `skills/`, `test/` |
| `packages/orchestrator/src/extensions.ts` | `BUILTIN_EXTENSIONS` (the registry) and what loading gives each part |
| `~/.tade/extensions/<name>/extension.ts` | Yours: default-export the extension. One folder, and off until turned on |

## Rules

- **Being in the folder is not being on.** Tade's own (`BUILTIN_EXTENSIONS`) are on unless
  `extensions.<name>.enabled: false`; everything in `~/.tade/extensions/` is off until
  `enabled: true`, and one that is off is *never imported* — it is listed by its folder name and
  the first comment line of its file, and nothing in it runs. Turning one on takes effect the next
  time Tade starts (`tade extensions enable <name>`, Extensions, or the setup wizard's last
  question); the host says so rather than loading it mid-session. One of Tade's own that spends
  the person's plan or money every time it runs may say `offByDefault: true` and is then off until
  turned on, as one of yours is (none does; the done-gate is on, and says what a run costs). `extensionEnabled` in
  `packages/core` is the one rule, and `--safe` overrides all of it.
- **One of yours calls itself what its folder is called**, or it is listed as broken: the folder is
  what is turned on and what `extensions.<name>` configures, so two names would mean setting it up
  in one place and switching it in another.
- **Tools start with the extension's name**: `sentry_issues`, `deps_check`. The host refuses anything
  else, which is what keeps two extensions from shadowing each other or Tade's own `tade_*` tools.
- **Say who a tool is for** (`for: ['orchestrator', 'agent']`). Anything that changes something
  outside the project — resolving a Sentry issue — is `['orchestrator']` only, and its description
  says "only when asked".
- **An agent's call sees its own project and no other**, enforced by the host rather than by you
  (`extensions/core/src/scope.ts`): `ctx.projects`, `ctx.project` and `ctx.tade` are its project's,
  and a `project` or `task` input naming another is refused as if there were none. What only the
  tool can tell is yours to narrow with `agentProject(ctx)`: lines of Tade's own records, a cache
  shared with the window, an issue in an outside service, a list in an error. Never say
  `ctx.roots()` to anybody. `packages/cli/test/agent-scope.test.ts` calls every tool an
  agent has over two projects and fails on a word of the second.
- **One sign-in for the whole machine, and no way to tell whose a thing is, is a `connection`**
  (`connection: true`, `notion`, `confluence`): agents of a project linked to accounts are offered
  none of its tools until the person turns it on for that project. A tool that can tell reads
  `ctx.linked` and leaves out what `knows` says no to. What the orchestrator hands a tool that an
  agent later reads goes in `TOOLS_CARRY` (`orchestrator/src/host-words.ts`). One that reaches
  several connections of an account (`connectors`) is no `connection` itself: it holds its own calls
  to `ctx.linked.connection(name)` and says the names it knows in `connections()`, which is what lets
  a person allow one by name. `connectors` holds only what *changes* something to that, and reads as
  any account the project links (`signIn`'s `linked`), since linking it was the person's own act; an
  extension that does says so in `readsUnallowed`, or `tade links given` tells the person otherwise.
- **Something done as whoever asked asks whose sign-in that is** (`ctx.tade.signIn`): the account the
  agent runs as, not the one the config names today. `notClaude` says it is no Claude plan: refuse
  plainly rather than use another account. `agents()` and `orchestrator()` are told it too (`as`),
  and never say what one account has to another's. Never look it up in the config yourself: an
  agent's call is handed no routing. It throws where the sign-in cannot be used from here.
- **claude.ai's connectors are called with `connectors_*`, never with `claude -p "…"`.** The second is
  a whole conversation on the person's plan, with every connector's tools in it and in none of Tade's
  figures; the first is Claude Code's own control protocol, which no model answers
  (`extensions/connectors/src/session.ts`).
- **A call gets ten minutes, then it is stopped and given up on.** A tool that bounds its own work and
  needs longer says so (`deadlineMs`, `checks_run` has one), below what an agent's side waits
  (`TOOL_CALL_MS`).
- **Work happens in agents.** A tool that changes a project calls `ctx.tade.startAgent(...)` with a
  `context` (becomes `context.md` in the task's own folder in Tade's home, so it is the agent's to read and
  nobody's to commit), `links` (kept in `task.yaml`, shown under GIT) and
  `prepare` (changes the directory it will work in before it starts: the checkout or its
  worktree, as `agents.workspace` says). When `ctx.tade` is null there is no
  window: say so, don't do the work somewhere else. When `ctx.caller.kind === 'agent'`, work in
  `ctx.caller.cwd`, which is where that agent works.
- **Work that cannot share a tree says `alone: true`** — on the `startAgent` request, or on what a
  watch's `agent()` returns (`WatchAgent.alone`) — and gets a worktree and a branch of its own even
  in a project whose agents all work in its own checkout. It is for work whose whole shape is
  rewriting files nobody can share: `deps` bumps every manifest and one lockfile, and two of those
  in one tree is two installs racing each other. Said by the work rather than read off the config,
  because `workspaceFor` answers *where agents work* and this is about *what this work does*; and it
  may only ever **narrow** — there is no value here that puts work into a shared checkout a project
  did not already name. Everything else leaves it alone and goes where the project says.
- **Work a person has to agree to first says `parked: true`** on what a watch's `agent()` returns
  (`WatchAgent.parked`): the task is made and parked through the one park door (`found.ts`), and
  picking it up is approving it, as for a Tade Server's intake under `propose`. `jev.mistakes` is the one that does,
  because a check proposed by a judge changes how a project checks itself. It may only ever **hold**
  — there is no value that hurries work a watch would otherwise have made.
- **Something it can say about a change goes in the review's description as its own section**
  (`describe`, `extensions/core/src/describe.ts`; the done-gate's screenshots are the example). It may
  take minutes, is asked again after each push, answers null to leave what is there, and puts what
  went wrong in `problem`, which stays on this machine. `private: null` is public.
- **A finding that is the orchestrator's to decide says so** (`Finding.yours`: what each answer does):
  it is told the whole finding, and never to put it to the person first.
- **`ready()` never touches the network** — it runs before the window opens. Return what to do
  ("set $SENTRY_AUTH_TOKEN…"), not that something failed. It reads files, so it is **asked
  again** (`askReady`) before every look, when the Extensions page or `tade_watches` reads it, and
  after an install — a program installed by hand stops being reported missing without a restart.
- **What a command installs is a button, not a sentence to copy** (`install()`): while it needs
  setting up, return the one pinned command; the window types it in a terminal in front of the
  person (`Machine.runWatched`), reads how it ended and asks `ready()` again. Null where no command
  fixes it (a sign-in). The done-gate's runner is the example.
- **What a device reads of this machine is the window's to copy, never an extension's to fold**
  (`ExtensionWorkbench.frozen`): Away's own glance, standings and stream lines, cleaned, copied
  once. The done-gate serves it to a phone app on a throwaway `tade/1` that refuses every press
  (`frozen.ts`), so the app is judged against the person's real work and touches none of it.
- **Say what it does in `summary`**, under 30 characters and with no tool names, and pick its `icon`
  (`ExtensionIcon`): both are its row on every surface's Extensions list. A `boolean` setting says
  what it is `unset`, so its switch stands right; an action says its verb in `press`.
- **Say how it is used, in `workflow`.** A few lines for a person, each one way it is actually
  reached for, in the order somebody would meet them — shown on its page in Extensions, unedited.
  `description` is one sentence and `orchestrator()` / `agents()` are written for models; this is
  the only thing that tells the person who installed it what it is for. Write what somebody is
  doing when this happens and what it gets them, not a feature list: with nothing here, a page
  showing one watch reads as an extension that does one thing — which is exactly how Jev, with
  eight tools, came to look like a thing that reviews diffs.
- **Every setting is declared** in `settings`. A key under `extensions.<name>` that is not declared is
  reported as not read, in the panel and `tade extensions`.
- **Every setting says how far the orchestrator reaches into it** (`reach`, beside the setting):
  `{ reach: 'asked', because }`, which `tade_setting_change` writes on the person's words naming
  it: the extension's name *with* the key ("deps ignore"), or with every map entry the write
  changes ("vrolta-platform's Sentry"), never either alone (`wordsTogether`). Since 2026-12-17
  that is every setting of Tade's own, and `because` says what it reaches — which of their things
  it reads (Sentry's `projects`), where it sends anything, whose it reads as, what an agent or a
  watch may do on its own — told to the person when their words are asked for. `{ reach: 'never',
  because }` is kept where an extension declares it: one may refuse more than Tade does, never
  less. Undeclared is `asked` with the `extensions` subtree's sentence; a `secret`'s value is
  `never` whatever is declared (`credentialAt`, `declaredReach`, `core/src/reach.ts`; the
  conformance suite fails an `asked` on one). The window passes the loaded extensions'
  declarations (`ExtensionHost.reaches`) to `settingReach`, and every declared setting is a row the
  orchestrator reads (`extensionsGroup`, `Settings.reachable`) — not one the Settings page draws.
- **A credential is a `secret` setting, never a string one.** Declare it once —
  `{ key: 'token', kind: 'secret', env: 'SENTRY_AUTH_TOKEN', envFrom: 'token_env', means: … }` — and
  read it with `ctx.secret('token')`, which answers `{ value, from }` or null. Tade gives you the
  rest: a field in your `setup` (`kind: 'secret'`), a row in Settings › Keys and tokens, and the
  setting written into `config.yaml` under `extensions.<name>.<key>` — in plain text, in a file
  that is `0600` and one person's, so a pasted key can be read back and checked. What marks it as a
  secret is that the environment wins over it (so anything that worked before still does) and that
  you read it through `ctx.secret` rather than out of `ctx.settings`. Never put a credential in
  `settings` as a string — the field, the Settings row and the environment rule all hang off
  `kind: 'secret'` — and never put its value in an answer, a log line or a `ready()` message: say
  where it came from (`found.from`), which is a place, not a value.
- **Answers are markdown for a reader** — a model or a person. Put URLs in `links` so they are
  written out and clickable; add `linkers` for ids that should open somewhere (Sentry short ids).
- **Throw with a reason someone can act on.** The host turns it into the tool's failure, which the
  model reads and the window shows in full.
- **Setup is a guide and fields** (`setup(ctx)`): steps in markdown, links to where the thing is
  made, and one field per setting — with `choices` looked up once the panel is open (the
  organizations a token can see). Saving writes the config, reloads the host and says whether it is
  ready now.
- **Status bar items are cheap and shared** (`status(ctx)`): the window asks every few seconds and
  gives up after two, so cache a sample and let every caller — status, `view`, tools — read the same
  one. `view(ctx)` is the markdown a click on the item opens, asked again while it is open.
- **`heard` on an action is for narrow phrases only** ("how much is Tade using"): matched against the
  whole utterance and run with no model. Anything looser is the orchestrator's, through the tool's
  description. Give the answer a `said` sentence, because the markdown is not for speaking.
- **A list is a section in the sidebar** (`lists`): an id, a heading, how often it may be asked
  again (`every`, never oftener than 30s), an optional `timeoutMs`, and `rows(ctx, filter)` reading
  the extension's own cache. A throw is a failed ask, one quiet row when there are no earlier rows.
  A failed ask keeps the last good rows for that filter, marked as of then with the problem; a
  section with no rows and no problem is not drawn at all, and the window never asks it from a draw.
- **A row is drawn as two rows, and which half a thing goes in is the contract.** `label` is what it
  is called on its own (`#412`) and `title` the rest, kept apart so nothing has to split a drawn
  string back up; `marks` are what it **is** and sit beside the name; `figures` are what it
  **counts** and sit under it; `age` is `{ since, says }` — the moment, never an elapsed figure,
  because the side draws four times a second and a list is polled once a minute. One row for all of
  it made the name and the marks fight for the same columns in a side twenty-eight wide, and the
  name is the one column that cannot be abbreviated without lying.
- **A row says which project's work it is (`project`), and the side draws it in that project and
  nowhere else.** One poll serves every reader, so what comes back is every project's — a list that
  does not say whose each row is gets drawn in all of them, which is what "reviews are shown
  everywhere" was. Say it from the thing itself (a review's repository, matched against the
  projects' own), never from whichever project's turn it was to ask. **Absent means nobody could
  say**, and such a row is drawn wherever you are rather than nowhere: one hidden in every project
  is one nobody can find.
- **`summary(ctx, id)` is one row in full, and it is asked on the click.** What it answers
  (`RowSummary`) is a heading, marks, named groups of marks and label-and-value facts — the window
  draws all of that knowing nothing about what is in it — and it opens in the shared panel shell.
  Never on the poll: in full is what costs a request. `null` is "nothing more to say", and the click
  then does what a click always did, which is run the row's `opens`. A group with nothing in it says
  so in its `note` rather than going, and a look that **failed** says that instead of coming back
  empty — "nothing has run" is what an unreadable list of checks must never read as.
- **Polling costs something; measure it.** Anything polled gets a performance test (see
  `extensions/resources`): one command for the whole picture, bounded history, a time limit in the
  test.
- **A watch finds work on a clock** (`watches`): `check(ctx)` looks cheaply — no model, a minute at
  most — and returns findings with a `key` that stays the same each time the same thing is found,
  and the `since` its next look starts from (`ctx.since`, or `ctx.turnedOn` the first time: what
  was there before it was turned on is not new). A finding is one thing somebody would fix, never
  one row of whatever the service answered with: the key is what decides how many agents a look
  can start, so put in it exactly what makes two findings different work and nothing else.
  Overlap the cursor rather than risk a gap; Tade drops what it has seen. `agent(finding, ctx)` is
  asked only for what work starts on, so fetch the details there, and write them as `context`. Nothing found is an empty list; throw only when it
  cannot look, with why. Declare what it takes as `input`, and how often it looks as `every`
  (`30m`, `1h`). Tade does the rest: turning it on, the journal, the queue, telling people.
  Test it through `host.look(...)` with a fake `fetch` (see `extensions/sentry`).
- **A second reading of a command runs with an agent held at it** (`caution`): Tade's approval rules
  have already answered the call, and this is asked beside them about what no rule names. It may
  only return a stricter tier (`soft`, `hard`) or null — there is no answer that allows anything —
  and the `reason` is a clause written in advance, never a sentence about the command. It is given
  a short deadline and a late answer is dropped, so never do anything here that must not be
  abandoned, and let a setting turn it off. The conformance suite holds every one of these to it.
- **A watch may be for telling rather than starting** (`offers: 'ask'`): then it has no `agent` at
  all, and Tade tells the orchestrator about each finding instead. Use it when what it finds is
  work already going — an agent stuck — where there is nothing to start. A watch that reads what
  Tade is running gets the window as `ctx.tade`, and says it cannot look without one rather than
  finding nothing.
- **A watch that reaches off this machine says so** (`network: true`): with no network the
  scheduler does not start its look at all — no request, no timeout, no red line, and `since`
  untouched, so the first look once it is back finds everything since. Say it wherever `check`
  dials anything, and also throw `Unreachable(host, said)` from `check` where **nothing came back**
  — never for a 404, a 500, an auth failure or a rate limit, which are answers and keep the
  behaviour they have. One endpoint being down is never the machine being offline: the throw is
  only the prompt, and what decides is the reach (`change-the-queue`). A watch that reads this
  machine and nothing else leaves it alone and keeps looking through an outage.
- **A watch may be on without anybody turning it on** (`standing: true`): the window writes its
  schedule once per project, the first time its extension can look (`standingSchedules`), and from
  then on it is an ordinary schedule — pausable, changeable, removable, and removed it stays
  removed. Declare it only where being on costs nothing anybody has to agree to: no credential of
  somebody else's, nothing outside told anything, and a look that finds nothing spending nothing.
  It may start agents (the default `offers: 'agent'`) only where you would do that to somebody on
  the day they installed Tade, which means the fan-out has to be bounded by the finding rather
  than by `most`: `review.branch-checks` looks at one commit and makes **one** finding of it,
  however many checks went red, so a look can start one agent and not six, and past `attempts`
  fixes on one thing it stops fixing and only reports. Anything that could find ten at once is
  `offers: 'ask'`. It has to be turnable on with nothing said to it, so nothing in its `input` may
  be `required` — the conformance suite holds you to that. An extension that needs
  setting up has no standing schedule at all, which is what makes the no-key case nothing rather
  than a schedule that fails on a clock.
- **A sentence typed into search reaches whoever offers to read one** (`meant`): the choices are
  what the window already has in its list, the answer is ids from that list and nothing else, and
  it has a deadline of a couple of seconds because somebody is watching the box.
- **Anything you send to a model goes through the door first** (`ctx.outside`,
  `core/src/outside-door.ts`), and so does anything sent to a service that keeps or learns from what
  it is given. The harness's own requests have a gate; yours do not pass it. Just before **each**
  send, say who receives it and which projects are in it:
  ```ts
  await ctx.outside.pass({
    projects: [project.name],                       // whose files, diffs, screens or words it has in it
    to: { service: 'the weather model' },           // what a person would call whoever receives it
  })
  await ctx.outside.pass({ projects: [project.name], to: { claude: account, env } })
  ```
  The second is for starting `claude` yourself: the account by name (null for the own sign-in) and
  the very environment you start it in, because the folder in it is what decides who receives it.
  It throws `NotSent`, in words that say what to do. `why` answers the same without throwing, for a
  watch that should say it once as a standing fact (`said`) rather than fail at every look.
  - **While no project has links it lets everything out.** Once one has, a linked project goes only to
    a Claude account it links or one marked for every project. A service with a key of its own is no
    account that can be linked yet, so nothing of a linked project goes to one.
  - **One that names no project is refused** then. Never guess: words an agent or the orchestrator
    wrote may have more in them than the project they are about, so what they may hold is
    `await ctx.holds(task)`, and what comes from no one task (a search, the whole journal, the
    orchestrator's own question) is `{ projects: [], every: true }`. Join two with `holdsBoth`.
  - **A judge asks the door for you** (`makeJudge(name, options, ctx.outside)`): put `about` on the ask.
  - **A new built-in way of sending** is a line in `packages/workbench/test/outside-door.test.ts`, which
    lists the files that may.
- **An extension that goes around the door is stopped by nothing.** The door is asked, never
  enforced: an extension is code running in the window, as the person. One that calls `ctx.fetch`,
  `fetch` or `ctx.exec` without asking can still read every project's folder, Tade's home with every
  task, note, journal line and key in `config.yaml`, and any account's sign-in, and can send all of it
  anywhere, on any account, with nothing refused and nothing written down. An MCP server is the same:
  what an agent passes to its tools goes wherever that server sends it. So linking a project keeps in
  only what Tade and extensions that ask send. Turn on one of somebody else's as you would run any
  program of theirs, and say in your own `description` where what it reads is sent.
- **Tests never reach the network.** Pass `fetch` to `ExtensionHost.load`, and `env: {}` — `pnpm run`
  puts its own `npm_config_*` in the environment. Use `mkrepo` for anything reading a project.

## Steps

1. Create `packages/extensions/<name>/` with `package.json` (`@tade/extension-<name>`, depending on
   `@tade/extensions-core`), `tsconfig.json`, `src/extension.ts`, `src/index.ts`.
2. Write the extension. Keep what talks to the service (`api.ts`), what formats answers
   (`format.ts`) and the extension itself (`extension.ts`) apart, so each is tested alone.
3. In `test/`, call `extensionConformance(() => yourExtension, { settings, env })` and test the tools
   through `ExtensionHost.load(...).call(...)` with a fake `fetch`.
4. If agents should know how to work with it, add a pi skill under `skills/<skill>/SKILL.md` and list
   it in `harness.pi.skills`; write `agents(ctx, project, agent)` for the one paragraph every agent is
   told — and where a tool of yours refuses a box's checkout, tell `agent.boxed` what it does instead.
   Words only some work needs are not for every agent: `wrote(ctx, change)` is asked by path when an
   agent first writes a file, and tells that agent once (`impeccable` is the example).
5. Add it to `BUILTIN_EXTENSIONS` and to `packages/orchestrator/package.json`; `pnpm install`.
6. If the window should show something new about it, follow `change-the-window`.
7. Mention it in the README's extensions section, and run `pnpm check`.
