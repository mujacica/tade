---
name: add-config-key
description: Add or change a key in ~/.tade/config.yaml (zod schema, defaults, validation errors, Settings, how far the orchestrator's arm reaches into it, credentials). Use whenever a feature needs a user-tunable setting, when a setting needs a key or a DSN, when a key must stop being read, or when deciding what the orchestrator may change.
---

# Adding a config key

Schema: `ConfigSchema` in `packages/core/src/config.ts` (zod 4).

The config is the one thing Tade owns that is neither derived nor a lane's: everything else is a
query. So a key is four decisions, not one — what it parses as, where somebody finds it, how far the
orchestrator's arm reaches into it, and whether a person can read back what they typed.

| Path | What |
|---|---|
| `packages/core/src/config.ts` | `ConfigSchema` and the schemas it is made of: the half that grows with every key |
| `packages/core/src/config-file.ts` | the file it is read from and written to: `parseConfig`, `loadConfig`, `writeSetting`, `ownerOnly` |
| `packages/core/src/settings.ts` | `settingsOf`, `parseSetting`, `findableBy`, `settingLabel`, `SettingKind`, the Keys and tokens group |
| `packages/core/src/settings-projects.ts` | the one `projects` group: every row of it one project's, by `scope` |
| `packages/core/src/settings-keep.ts` | the Journal group — what Tade keeps and lets go: `journal.max_mb`, `documents.keep_days`, `notes.keep_days` |
| `packages/core/src/settings-queue.ts` | the Queue group — who decides what was held: `queue.holds` |
| `packages/core/src/settings-models.ts` | the Models group — what new agents start on: each route's model, thinking and harness, and each other harness's model and thinking under it |
| `packages/core/src/reach.ts` | `settingReach`, `Reach`, the `NEVER` table, `OPEN`, `OPEN_UNDER`, `ALLOWED_UNDER`, `namedBy`, `wordsFor`, `WATCH_REACH`, `watchNamedBy`, `LINES_LOOKED_BACK` |
| `packages/core/src/groups.ts` | project groups: `answersFor`, the one place a project's answer is decided; `ownAnswers`, `groupOf`, `sameAsGroup` |
| `packages/core/src/group-writes.ts` | making, joining, leaving and removing a group: `groupWrites`, and `neverMoved`, what the orchestrator may not do by one |
| `packages/core/src/project.ts` | what one project answers for itself: `workspaceFor`, `pushFor`, `PUSH_MODES`, `pushProblems` |
| `packages/core/src/secrets.ts` | a credential: `findSecret`, `secretPath`, `secretCommand`, `IN_CONFIG`, `KEYS_AND_AGENTS`, `SEEN_BY_AGENTS` |
| `packages/core/src/gone.ts` | keys that are gone: the `GONE` table, `dropGone`, and the sentence each says instead (`SERVER_RUNS_AS_YOU`, `CHECKS_ARE_READ`, `MACHINE_LINKS_GONE`, …) |
| `packages/app/src/wire/settings.ts` | the page's one write, `config_changed`, `held` (a credential said as `set` / `not set`) |
| `packages/app/src/wire/setting-tools.ts` | where reach is *enforced*: `tade_settings`' listing and `askedSetting`, the boundary asked before the row |
| `packages/app/src/panels/settings/state.ts` | the page: `settingsClick`, `leavingField`, `visibleSettings`, `writeOf` |
| `packages/app/src/wire/projects.ts` | `openAt` — the one door a project is opened through |
| `packages/orchestrator/src/tools-config.ts` | `tade_settings`, `tade_setting_change`, `tade_project_open`, `tade_project_close` |
| `packages/core/test/config.test.ts`, `test/reach.test.ts` | the default, the bad value, and which side of the reach line a new section is on |

## Conventions

- Objects are `z.strictObject` so a key this Tade has no setting for is named by its dotted path
  (`workspace.drivr`). `parseConfig` reads past it and names it (`unknownSays`,
  `ConfigResult.unknown`) rather than refusing the file — and every writer edits the document, so
  the file keeps it — because a newer Tade's CLI writing a key of its own would otherwise
  take every setting away from a window on this one holding the home; `tade config --check` fails
  on it, which is where a typo is caught. Keep new objects strict.
- Every key has a default (`.default(...)`) or is `.optional()`. An empty or missing config
  file must always parse. Nested sections use `.prefault({})` so their inner defaults apply.
- Closed sets are `z.enum([...])`, not free strings.
- A value that ends up inside another program's config or a request — a host name in a Caddy site
  block, a certificate, a passkey's relying party — is refused at the schema for anything that is
  not its shape, rather than escaped where it is used: `surfaces.web.public` is a name and only a
  name (`publicName`), so no scheme, port, path or address can arrive by it. A name that is refused
  for a reason rather than a shape is refused the same way, with the reason as the message —
  `tade.sh` and the names under it (`refusedName`) — so the field, the CLI and `tade config --check`
  all say it.
- **A row may write a second key on the same press** where the person's one act means both, and
  only then, and each key gets its own `config_changed` line. Never a key the row does not say it
  writes. **Never a copy of the value into a key that outlives it**: Public name once added the name
  to `trusted_hosts`, which already trusted it on its own and kept trusting it after it changed. Now
  it writes the name alone and takes back those copies (`copiedHosts`, `core/src/public-name.ts`),
  which the journal tells from a name somebody put there.
- A key that refers to something else in the file (a worker route name, a project) is checked in
  the schema's `superRefine`, with `path` pointing at the offending key. Catching it at
  `tade config --check` time is the whole point; don't leave it to fail at spawn time.
- Use `.prefault(value)` for a fallback that should be *parsed* (so nested defaults apply).
  `.default(value)` injects the value as-is and skips them.
- Paths may start with `~`; expand them with `expandHome()` where they're used, not in the schema,
  so `tade config` prints what the user wrote.
- Don't read `process.env` or `homedir()` inside feature code. Take the loaded `Config`,
  and use `tadeHome(env)` for state paths so tests can set `TADE_HOME`.
- **A setting Tade accepts and ignores is worse than one it doesn't have**, because it reads like a
  promise. If a config key has no reader, either wire it or delete it — and if a key stops being
  read, it goes in `GONE` rather than staying in the schema doing nothing (below).

## Steps

1. Add the key to the schema with a default.
2. Add cases to `packages/core/test/config.test.ts`: the default, a valid value, and an invalid
   value asserting the exact `issues[0].path`.
3. Use it via `loadConfig()` in the consumer. In the window, read it from `this.opts.config` at the
   moment it is needed rather than copying it at start: Settings replaces that object when a value
   changes, which is what makes a setting apply at once.
4. If people will want to change it, add it to `settingsOf` in `packages/core/src/settings.ts`, in
   the group they would look for it in: a `title`, a `means` sentence saying what changing it does,
   a `kind` (`choice`, `flag`, `number` with a `unit` — `fraction` for a share of something, and
   whether it takes decimals is read from its schema (`withDecimals`, `settings-numbers.ts`) —
   `text` (`pairs` for `a=b, c=d`, and `setUpIn` beside it where an extension's own page fills the
   map in a row per name, so the row opens that page rather than a second editor; `list` for a key
   the schema holds as a list — without it every save is refused, `expected array, received
   string`), `hours`, `key`, `model`), and
   `live: false` if it is only read when Tade starts — the panel labels it *on restart*.
   - Name the group and the setting the words somebody would search for, and put the rest in
     `keywords`: the panel's search reads `findableBy`, which is the title, the `means`, the key
     itself and those words. A setting nobody can find is a setting nobody has.
   - A credential is not a setting you write here: an extension declares it (`kind: 'secret'` on its
     own setting declaration, `packages/extensions/core/src/port.ts`) and Settings › Keys and tokens
     draws a row per declared one. See *A credential is a setting* below.
5. Decide how far the orchestrator's arm reaches into it — `settingReach` in
   `packages/core/src/reach.ts`. See the section below; a whole new *section* of the schema fails
   `packages/core/test/reach.test.ts` until somebody has decided which side of the line it is on.
6. Its `means` sentence is its documentation. The README shows config only for setting up something
   people cannot start without (an extension's organization, say).
7. `pnpm check`.

## How far the orchestrator's arm reaches

Tade configures itself: the orchestrator reads what Tade is set up with and changes some of it
(`tade_settings`, `tade_setting_change`, `tade_project_open`, `tade_project_close`), through the
same `settingsOf`, `parseSetting` and `writeSetting` the Settings page goes through. **One write
path**, so a value the schema refuses is still put back as it was, and a change made by a model is
recorded exactly like one made by a hand.

What differs from the page is that the orchestrator is ungated and reads attacker-controlled text
all day — a review comment, a CI log, a dependency's changelog. So the question is never whether it
can be trusted but **what the worst a sentence it read can do is**, which is a property of the
setting rather than of the model. It is decided in one pure function (`settingReach`,
`core/src/reach.ts`) and **enforced in the window** (`packages/app/src/wire/setting-tools.ts`), never in
the tool: a rule that lives where the model lives is a rule the model can be talked out of.

Three answers and no fourth:

- **`never`** is short (`NEVER`): what keeps Tade's own record of a change honest — what this
  machine is called (`machine`), the folder its own tools and what it authored are read from and
  committed (`orchestrator.extensions`) — plus what is read about the person (`learn_you`), backups,
  a server's `boxes` and a project's commands (`prepare`, `test_command`, anything under `projects`
  `ALLOWED_UNDER` does not name). **Nothing the orchestrator can change may switch off its own record
  of what it changed.** And a **key's value** (`credentialAt`: an account's `key`, an extension's
  `key`/`token`/`secret`/`password`, `push_key`, `apns_key`, `backup.password`) whatever an extension declares: the
  person types it into the write, and the orchestrator never asks anybody for one. Each is a
  **subtree** and not a key: a key added under one is refused on the day it is added, by somebody
  who never read this file.
- **What was `never` is `asked`, with a sentence each** (`ASKED`), since the person's "Open them on
  my own words too" (2026-12-17): `approvals`, `accounts` (adding is `accounts.<name>.harness` on a
  new name, `accountToAdd`; removing is that row empty — both the workbench's own acts, written down
  with their sentence; signing in stays the harness's, in a browser), a route's and the
  orchestrator's own `provider`, all of `extensions` (its switch, its address, its token variable;
  an extension may still declare `never`, and its sentence is what the person is told), all of `mcp`,
  `telemetry.dsn`, a project's `root`, `surfaces.web` and `surfaces.intake`.
  Each widens what an agent may do, hands somebody tools or a credential, changes who is asked or
  changes where Tade sends something — which is why the sentence goes to the person when their words
  are asked for. Their rows are in `settings-opened.ts` (`openedGroup`, read by the window's
  `reachable`), so no opened key meets "no setting called". A model that moves the provider beside it
  takes words naming the provider's row too (`providerNamed`, `wire/setting-tools.ts`).
- **`asked`** is the default and nearly everything else: the person's own words have to name that
  setting, checked against the journal's `said` lines (`namedBy`, over `LINES_LOOKED_BACK`). That is
  a real barrier rather than a formality, because `said` is what a person typed or spoke and nothing
  an agent read can ever get into it — a page can tell a model to turn the checks off, it cannot put
  "turn the checks off" in somebody's mouth. It is honest about what it holds: an ordinary word
  matches loosely, other wording is refused outright, and both are the safe direction, because it
  may only ever refuse.
- **`open`** is the three window sizes, where the worst case is something the person is looking at —
  plus, in `OPEN_UNDER`, what the person has said outright is the orchestrator's to set. There is one
  of those (`projects.<name>.push`) and it argues for itself where it is written, including what it
  costs. The shape of that argument is the one to copy: it is reach over a *setting* and never over
  an act, the act stays behind whatever already gates it (`approvals`), and the residual risk is
  named rather than left for somebody to find. A key only belongs here on the person's own say-so.
  **Every tier is what a paired phone may change**, in the window's own Settings drawn in the full
  view: every paired device is the person's own, so a key is reachable from away the day it is
  added, a key included (set, never shown).

**Which account new agents run as is a default too, among the accounts that exist.**
`workers.accounts.<harness>` (the machine's) and `projects.<name>.accounts.<harness>` (one
project's, which wins for it — `default` there is the harness's own sign-in) are `asked`: the person
decided on 2026-10-17 that they and the orchestrator switch between a personal and a company
subscription, project by project. Every value is an account they added and signed in themselves —
the schema refuses any other name and the row offers no other — so a switch hands nobody a
credential and sends nothing anywhere new; it moves the next agent between two plans of theirs, and
never one already working. What makes a sign-in is `asked` with its own sentence (`ASKED`). A line names
an account row only by the harness and the word together ("the durable account"), never by
`accounts` or the harness alone (`wordsTogether`). **One reader**: `accountFor`
(`core/src/project.ts`), beside `workspaceFor`; the workbench, the plan a start would spend and the
Accounts page all go through it, and `signInUse` says who runs as each sign-in for the surfaces that
list them. **The orchestrator's own is `asked` too** (`orchestrator.account`, decided 2026-10-18 with
a running agent's, `tade_agent_account`): named only as "your account" (`OWNED_ROWS`), since "account"
alone is every agent row's word; read through `orchestratorAccount`; cleared with its harness
(`clearedByHarness`); and a change starts it again on that sign-in with its conversation carried
(`carryHere`) — at once for a person's press, after the turn that asked where it asked (`moveAccount`).
**Swapping when a plan runs low is `asked` too** (`workers.swap.*`, decided 2026-12-16): it
automates the same choice among the same accounts, and is laid over `accountFor` rather than
writing it (`change-the-spend`).

**When an account is used is said, never worked out** (`core/src/account-use.ts`). Where nobody said,
new agents and the orchestrator run on the own sign-in, however many accounts there are, and the
Accounts page says so (`ownUsedSaid`): never a refusal or a question. Only with `workers.own_sign_in`
off does nothing start (`accountUnsaid`, `orchestratorUnsaid`). The first account added writes
`default` for what ran already (`firstChoices`), and a page writes `default` for the own sign-in
(`ownByName`). A later link takes work only by its `when` (`always`, `full`, `asked`), a swap
goes only to `workers.swap.to`, and an orchestrator only to its `when_full`. Anything new that picks
an account asks one of these, and moves nothing where none was said.

**An account may be an OpenAI-compatible server** (`accounts.<name>.kind: endpoint`, with `endpoint`,
`headers`, `key`, `model`, `models`; `core/src/endpoint.ts`). Its key and every header are
credentials (`credentialAt`), its address is `never`, and all three are read from the config at each
request (`endpointAccount`) and are in no launch file, spec, environment, line or error. What runs on
one reaches only its own models (`WorkerAdapter.ownModelsOnly`), and its cost is never known. A
caller that runs Claude Code itself refuses one rather than run as the own sign-in (the done-gate).

**An account may be a folder the person already has** (`accounts.<name>.folder`), and the own sign-in
may be no account at all (`workers.own_sign_in`). Both are `asked` with a sentence, and both are acts
rather than writes (`ACTED`, `app/src/settings.ts`): `workbench/src/own-folders.ts` starts agents
again where they now belong, refuses what would leave something on an own sign-in that is off, and
never touches the folder. `accountDir`, `folderTrouble`, `onOwnSignIn` and `leftOnOwn`
(`core/src/own-sign-in.ts`) are the one reading of each; a new caller that runs a model asks
`onOwnSignIn` before it runs as `null`.

**Which accounts a project's code may go to is `never`** (`projects.<name>.links`), and so is the
mark that lets an account see every project (`accounts.<name>.every_project`,
`workers.own_every_project`): the person makes both, with `tade links` and `tade accounts
every-project`, which say first what would stop and save on a press (`workbench/src/linking.ts`).
`core/src/links.ts` is the one place that decides, and it answers **two questions, never one**:
`mayRunOn` (an agent of this project on this account: only a link) and `mayBeSent` (this project's
content to this account: a link, the mark, and whatever else is added there later). Everything that
sends asks `sendRefused`; the harness asks it before every request (`durable/src/account-gate.ts`),
over a record of the projects a conversation holds that is only ever added to; what reaches a model
outside the harness asks `outsideRefused` through one door (`core/src/outside-door.ts`: the done-gate, a
judge, an answer's draft), and both read the config and who is signed
in the same way (`link-check.ts`). A new way of starting
or moving an agent asks it too, and a new `ToolHost` method says in `host-words.ts` what it tells an
agent: there, what the orchestrator writes goes through unless it names another company's work
(`namesKept`), which waits for the person's yes. With no links anywhere none of it refuses anything,
and a test for each says so.

A link may name a model, sizes and thinking, and **the rows are read in `core/src/link-rows.ts` alone**.
A new agent takes the first row for its size that can run and whose `when` lets it (`pickRow`, `workbench/src/link-start.ts`);
another reason a row cannot run is a line in its `whyNot`. Where none can, `NoLinkRuns` says each row's
reason: a caller shows its words, and the queue waits and tries again (`linkWait`). A list of models
for a linked project is `linkedModels`, never an account's own.

**A company is a project group the person marked as one** (`groups.<name>.company`), and an account
says whose it is (`accounts.<name>.company`, `workers.own_company`): one company's or nobody's, never
two. All of it is `never`, and `tade companies` is where it is said. `core/src/companies.ts` has the
reading. A company's projects run only on its own accounts, and only on those they link
(`mayRunOn`); any of its accounts may be sent any of its projects' content, linked or not
(`mayBeSent`), so its orchestrator runs on one no project links. A project of no company may link a
company's account, and shares it because the person said so; one company's project never reaches
another's (`mayLink`, the one place that says it). What offers accounts asks
`accountsOffered(config, harness, company)`. Putting a project in a company or taking it out is the
person's too, whichever row says it (`neverMoved`).

**Which orchestrators there are is the person's as well** (`orchestrator.per_company`,
`groups.<name>.tade_reaches`: `never`). Unset is one for every project. A company's own account,
model and thinking are at `groups.<name>.orchestrator`, read through `orchestratorSettings`; written
anywhere, a change is refused by `orchestratorsRefused` where it would not hold. What switching does
is `switchSays` and `reachSays`, said before it is saved in both places it can be.

**What a linked project's agents are given is `never` too** (`projects.<name>.allow`): the person
allows a variable, a connection or a note about everything by name, with `tade links allow`.
`core/src/given.ts` is the one reading of it, and everything that hands an agent something of the
machine's asks it: `envGiven` before a command runs (the agent host, a worktree's setup, the checks),
`connectionGiven` before a tool is offered or called, `notesGiven` before a prompt is composed,
`mayKnowOf` before one project is told of another. A new variable every program needs goes in its
fixed list; one that holds a key never does. `tade links given <project>` says what is kept back.
claude.ai's connectors are read without being allowed, as the account the agent runs on, and allowed
only to change something (`extensions.connectors.reads_by_name` asks it for reading too).

**A project's own variables are its own, links or not**: the `env` of its `.claude/settings.local.json`,
which `core/src/project-env.ts` alone reads, at every command. What runs a project's commands asks
`commandsEnv`, which lays them over `envGiven`. Only names are ever told or written down; a name that
steers Tade, the harness, git or the loader is refused in `steers`, and said.

**What becomes of a linked project's agents reaching outside it is `never` as well**
(`projects.<name>.other_folders`, and `allow.folders` for one let through). `core/src/folders.ts` says
which places those are, by where each really is; `durable/src/folder-block.ts` holds an agent to it
on macOS with a Seatbelt profile, on its commands and on the process its files are read in. **`report`
is the default and stops nothing**, and `foldersSaid` is the one sentence that says what is really
done, on this machine: nothing may say blocked where it is not. Something of Tade's an agent needs to
read is a path in `blockFor`, and a new way for an agent to run or read anything goes through
`FolderBlock`, or it is a way round.

**What a harness's own sign-in is called is a label beside them** (`workers.default_names.<h>`,
decided 2026-10-18): `asked`, outside the `accounts` subtree, since naming one signs nothing in, and named only by the harness with a naming word (`DEFAULT_NAME_ROW`, `NAMING`). The name works
wherever an account is chosen — `workers.accounts`, a project's, `orchestrator.account`,
`tade_agent_account` — and means the own sign-in (`isOwnSignIn`, `signInChosen`, beside
`accountFor`); the schema refuses one an added account of that harness has, and the workbench writes
a choice of it as the own sign-in (`default`, or unset), so naming it again strands nothing.

**Defaults are settings, and where work is sent is its own row.** What new agents start on —
each route's model and thinking, and each other harness's under it
(`workers.routes.<r>.harnesses.<h>.(model|thinking)`) — is `asked` (`ALLOWED_UNDER`): the person
decided the orchestrator changes those defaults when they ask, and a default somebody can ask for
is a row in `settings-models.ts`, or `config/change` refuses it as no setting at all. `provider`,
under a route or under a harness, is its own `asked` row (`settings-opened.ts`), never moved by
words naming only a model. A model row writes its own key alone — as `provider/id` where the harness names a model
that way — so the default route, which sets no provider, is given a model with nothing written
beside it; what the name picks there is said in `ALLOWED_UNDER`'s comment. Where a route still
keeps a `provider` and the model chosen is another provider's, pi would make a model up under the
kept one's name, so the person's press clears that provider with it and says so, a line each
(`providerBeside`); the orchestrator asking the same needs words naming the provider row too
(`providerNamed`). The orchestrator's own `provider` is the same, named only as "your provider"
(`OWNED_ROWS`), and its `Model` row writes it beside the model, so a model that would move it —
another provider's, or a bare name, which clears it — needs those words at both doors that write
it, `tade_setting_change` and `tade_orchestrator_model` (`ownProviderMoved`). A pair that already disagrees in the file starts
new agents on the model alone where the harness offers it, said once a window (`startingModel`).

**Adding a route, and which route new agents run on, are `asked` too** (decided 2026-12-17, when
"all new agents on Pi Durable" could not be done). A route not written yet is added by setting its
`harness`, `model` or `thinking` — `tade_setting_change` finds the row it would have
(`rowToAdd`, `settings-models.ts`), so it is the same write and the same reach; adding the first
route beside an implied default writes the default out first (`defaultRouteKept`,
`wire/setting-tools.ts`), or `resolveRoute` would make the only written route everybody's. Which
route runs is a choice among the routes there are — `workers.default`, `workers.roles.<role>`,
`projects.<name>.worker` (`ALLOWED_UNDER`). **Every key with a reader has a row**, so the
orchestrator never meets "no setting called" for one: the ones that were `never` and had none —
`approvals.auto_allow`, a route's and its own `provider`, accounts, `mcp.servers.*`, each
extension's `enabled` — are in
`settings-opened.ts`. What stays without one is `never`: `orchestrator.extensions` and a project's
`prepare` and `test_command`, which run as you.

Two consequences when you add a key:

- The other half of the `asked` decision is whether a person can *say* the setting's name. The check
  is `namedBy`, which reads the setting's path and what it is said as (`wordsFor`): its `saidAs`
  phrases, or its title where it has none — **never its `keywords`**, which only find it on the
  panel, and never a segment of its path. A search word is a synonym, and a synonym is an ordinary
  word: `input` as a search word let "which input field is broken" change what an intake source
  fills. So give a row whose title is an ordinary word (`Brief`, `Mode`, a key's `Search`) `saidAs`
  phrases that say *this* setting — "project brief", "reload key" — or `saidTogether` sets, where two
  ordinary words are this setting only side by side ("phone … install") — and the audit (`packages/core/test/reach-words.test.ts`) holds every `asked` row to
  ordinary sentences naming none of them, and to `spokenAs` naming it. A line it catches is a row to
  narrow, never a line to take out; and a new phrase may only narrow — the rule may refuse more,
  never less. A section, a project's name and a scope never count; a route's,
  an account's, a price's and an extension's row is named by words together (`wordsTogether`) —
  "switch the model" names no route's model, "the default model" does — and the orchestrator's own
  `Model`, `Thinking`, `Harness` and `Account` by whose said in front (`OWNED_ROWS`, "your model").
- Every change writes `config_changed` — the path, what it was, what it is now, who asked, and their
  words (an account added or removed too: the workbench's `writeConfig` takes `by` and `said`) — because a change nobody watched has to be one somebody can find and undo. A credential is
  said there as `set` or `not set` (`held` in `wire/settings.ts`) and is never read back by any tool,
  the way it is never in the journal anywhere else. A line the journal would not take is said in the
  conversation, never dropped.

One thing decided here is **not a config key at all** — a watch, which lives in `schedules.jsonl`
(`WATCH_REACH`, `watchNamedBy`). It is in `reach.ts` because the question is the same question, and
answering it somewhere else is how two answers to it come to exist. `extensions.*.enabled` imports
somebody's code and hands its tools to every agent, so it carries the extension subtree's sentence;
a watch inside an extension already on widens nothing an agent may do. What
`WATCH_REACH` does *not* hold is the queue's own pause and remove, and that is said in
`WATCH_REACH` rather than papered over.

## A key one project answers for itself

Some settings are the machine's answer only until somebody runs two repositories daily, and then
both answers are true at once — `agents.workspace` was one, and being global is what made the
start-time collision check read the wrong project's tree. The shape is always the same, and there
are exactly two files it can go wrong in:

- The key goes on `ProjectConfigSchema` as `.optional()` — never with a default, which would make
  "unset" and "set to the default" different things.
- **A project's answer is its own, then its group's, then the machine's**, and `answersFor`
  (`core/src/groups.ts`) is where the first two are put together, a key at a time. `Config` types a
  project without the keys a group can answer, so `config.projects[name].push` does not compile: a
  resolver starts from `answersFor`, and `ownAnswers` is only for drawing and writing what the project
  itself says. `GroupConfigSchema` is made out of `ProjectConfigSchema`, so **a key you add to a
  project is a key of a group too**, unless it is one project's alone — then omit it there. Its row
  goes in `answerRows` (`settings-projects.ts`), which draws both, and a key with a machine-wide
  answer in `MACHINE_ANSWERS`; `core/test/settings-groups.test.ts` fails until its order is held in `EVERY`.
  A number that adds up (a budget, agents at once) is each project's own in a group, never a total,
  and its row says so (`each`).
- **One reader, and every call site goes through it**: `checksFor` (`core/src/checks.ts`),
  `workspaceFor`, `pushFor` and `accountFor` (`core/src/project.ts`) are the four there are, and a
  fifth belongs beside them. The bug is never the resolution, it is the site that still reads the global
  — so grep for the global key after you add the override and make sure the only reader left is
  the resolver.
- **A default that depends on another setting goes in the resolver, and then the global carries no
  schema default either.** `agents.push` is the one: what "nobody said" means is a different answer
  in each workspace (`pushDefault` — `branch-and-review` where each agent has a worktree and a branch
  of its own, `never` where they share the project's checkout), so a `.default()` on the schema would
  make a person's deliberate `never` and a file written before any of this existed the same answer.
  Both levels go `.optional()`, the table lives beside `pushFor`, and the Settings row offers `''`
  with the two defaults as its `fallback` (`PUSH_BY_DEFAULT`) so empty reads as an answer. The bound
  on this shape is the next bullet: a default may answer with more than the file said only where the
  *more* is bounded to that agent's own work — `pushDefault` cannot reach a shared branch, because
  the `checkout` answer is `never`.
- **A resolver may answer with *less* than was asked for, and then it has to say so.** `pushFor` is
  the one that does: `branch-and-review` needs a branch of the agent's own, so in a `checkout`
  project it cannot mean what it says and resolves to pushing nothing, with `pushNeedsABranch` as
  its `problem`. Resolving it to the *neighbouring* value would have put commits on a shared branch
  nobody asked to push — a resolution that answers with more than was asked for is the one shape to
  refuse outright. The sentence is written once and read in the three places somebody is deciding:
  the Settings row's `means`, `tade_settings` (the same row), and `parseConfig`'s `warnings`, which
  is what `tade config --check` prints. A **warning and never an issue**: refusing the file would
  take away everything else they wrote in it.
- **Something a task already carries is a parameter, not a read.** `pushFor` takes the workspace
  rather than reading `workspaceFor` itself, because a task keeps the workspace it was made with
  (`TaskFile.workspace`): resolving against the config would move an agent that is already working
  the moment somebody changed the setting under it.
- Anything that already exists keeps what it was made with. A task file records its own answer;
  changing the setting must never move an agent that is already working.
- Add it to the one `projects` group (`settings-projects.ts`) with `value: own.<key> ?? ''`,
  `fallback: config.<the global>` and **`scope: name`**, and put `''` first in a `choice` — empty is
  how somebody gives the question back to the machine, and `writeSetting` deletes the key. The
  title names the *setting* and never the project (`Brief`, not `app brief`): the page shows one
  project at a time behind a selector (`SettingGroup.scoped`, which Intake's sources share) and
  says which once, and a list that crosses projects says
  which per row through `settingLabel`. `''` draws as `as all projects do (<fallback>)`, so the
  ordinary answer reads as an answer rather than as an empty circle.
- Add the path to `ALLOWED_UNDER` in `reach.ts` for `projects` **and** `groups`, or it is `never`: `projects` is a `never` subtree
  because a project's commands run as you, so a new key under it is refused until somebody decides
  — which is the rule working, not the rule in the way.

## A credential is a setting, written in the config in plain sight

Anything that needs a key declares a `secret` setting (`kind: 'secret'`, with the environment
variable it has always read as `env`), and what is pasted is written to `extensions.<name>.<key>` in
`config.yaml` — as typed, drawn as itself, copyable — like every other setting, by `writeSetting`,
which used to refuse exactly this. An account's API key is `accounts.<name>.key`, the same way.
`secretPath` builds the path; `findSecret` reads it.

Twice before, the worry about a key in a file was **obeyed rather than answered**:

1. By refusing credentials outright, which moved the job to everybody's shell profile.
2. By the OS keychain, which put it where nobody could look — a pasted key could not be read back
   and checked for a typo, could not be moved by hand, and on a Mac whose keychain
   wanted a word about it could not be written at all without `security` stopping to ask, which is a
   question put to a window that has stopped drawing.

What answers the worry is **the file, not the hiding**: `config.yaml` lives in `TADE_HOME`, is
written `0600` and narrowed to its owner on every write (`ownerOnly`), and is not a project file
anybody commits. Nothing is masked anywhere: a key you cannot read is one you cannot check.

**The environment always wins** (`ctx.secret` on the extension port, `findSecret` — one rule, one
place), so a machine that exports a variable today behaves exactly as it does, and a field whose
variable beats it says so where it is saved (the row's `fallback` is `in use — <where>`). A key is
still never in the journal and never in anything telemetry would send. Nothing is kept anywhere
else: there is no keychain, no `secrets.json` and no vault to choose between — a key pasted into an
older Tade has to be pasted again.

**A key that replaces itself declares no variable** — a refresh token spent by every refresh and the
next one handed over would be good exactly once exported, and then win over the live one in the file
for ever. None is kept today: a Tade Server's Linear agent app holds its token by client credentials
(`LINEAR_AGENT`, `core/src/linear-agent.ts`), so nothing it holds replaces itself and nothing is
written back. One that does is written through `writeKey` each time it turns over, its `means` saying
why it has no variable.

**`writeKey` hands an extension's key to the extensions** (`reconfigure`) as `write` does from the
page, so a key a connect page keeps is read on the next look rather than after a restart.

## `0600` keeps the file from other people, and an agent is not another person

That is the whole of what the mode buys, and there is no second user on the machine to buy it from:
agents run as you, in your checkout, with nothing containing them and nothing asked
(`approvals.mode: 'bypass'`) unless somebody has turned approvals on — so **any agent can read
`config.yaml` and every key in it**. The audit agent that found this did exactly that, incidentally,
with no special access and no prompt.

Everything above stays true and stays worth having, and it is all containment of *everywhere else*:
a key is never in the journal (`set` or `not set`, `held` in `wire/settings.ts`), never in anything
telemetry would send (`KEPT`, and `leak.test.ts` is the proof), never in a lane's stored spec
(`withoutInherited`) and never in a launch line — a harness is handed `secretCommand`, which prints
the key at the moment it is needed. What is *not* contained is the one program you deliberately
handed the machine to, and no arrangement of the file can contain that.

So it is **a decision and not an oversight, and the rule is that it is said where somebody is
deciding**: the Extensions page above the field, the line under a credential on the Settings page,
the prompt that asks for an account's key, and `tade setup` before it asks anybody to paste one —
each of them the same sentence, written once (`KEYS_AND_AGENTS`, with `SEEN_BY_AGENTS` as the clause
a two-line note has room for, in `core/src/secrets.ts`) rather than four wordings that drift. Where
the line is cut at two, Tade's half goes first, because that is the half that may never be the one
cut. The README says it in its own words, being prose and not a drawing, under the first picture and
where it talks about pasting keys — above the features rather than down with install, because it is
the one thing to know before the first agent starts and not a step of setting up.

It carries **the way out in the same breath**, because a warning with nothing to do about it is one
people learn to scroll past: export the variable, which wins over the file and which Tade never
writes down, or leave that extension unset.

And **nothing anywhere may go back to saying the file is one *only you* can read**. Fourteen
sentences across eight files said exactly that, each of them true about the mode and wrong about the
machine, and each read by somebody at the moment they were deciding. Containing an agent is
deliberately not the answer here and is not Tade's to give: what an agent may reach is the harness's
or the agent's own, and approvals are never Tade's to change.

This is also why **Tade sandboxes nothing but a linked project's agents**, and says so. There
was a `sandbox` on every route and on every MCP server — seatbelt on macOS, bwrap on Linux, and the
rule that one which could not be applied failed the run. Every default was `none`, so the promise it
read like was one almost nobody ever got; and what it was containing is a program the person
deliberately handed the machine to. Containment is **the harness's or the agent's** — Tade's gate is
what decides here — and
a thing Tade half-owns is worse than either end of it, which is the keystore's lesson again. What is
left is what was always doing the work: the approval tiers, the worktree as the policy boundary, and
saying plainly where somebody is deciding that an agent and an MCP server both run as you
(`KEYS_AND_AGENTS`, `SERVER_RUNS_AS_YOU`).

## A DSN is an endpoint, and the token is the credential

`telemetry.dsn` is an ordinary string in `config.yaml`, drawn as itself: Sentry publishes a DSN in
the JavaScript of every page it watches, and all one grants is the right to send events to one
project. Marked `secret` it got the worst of both — bullets in the field, so seventy characters
somebody pasted could not be read back and checked for a typo. `$TADE_TELEMETRY_DSN` is the fallback
*under* the setting and never over it, and the field's own fallback says so: a DSN typed into
Settings is the one that is used, because a setting Tade accepts and ignores is worse than one it
does not have.

What is genuinely a credential — Sentry's auth token, the forge token, an extension's key — is
`kind: 'secret'` and lives in the same file, drawn the same way, with the environment winning over
it. What still separates the two is that nothing wins over a DSN, and that a key is a key.

## Leaving a field saves it; escape is how you throw it away

The Settings page says "Saved as you change it", and every other control keeps that promise the
moment it is pressed — a switch, a radio, an arrow. A field wrote on enter and on nothing else, so
clicking Done, the next setting, another category or the window behind the page dropped what had
been typed and went on saying "Saved" underneath it; with a masked field nothing on screen said so,
which is how a pasted DSN came to look like a value that resets itself.

So every way out of a field but escape writes it — `leavingField`
(`packages/app/src/panels/settings/state.ts`), answered **once** in `settingsClick` rather than in
each of a dozen cases. Nothing is written when nothing changed, and a write that fails leaves the
page open with the reason on it rather than closing over the top of a value that did not save. If
you add a way out of a field, it goes through that one answer.

## A key that is gone

A key that stops being read does not simply leave the schema: people have it written down, and
refusing the file takes away everything else they wrote at the same time. So it is **ignored and
said** — an entry in the `GONE` table in `packages/core/src/gone.ts` (read by `dropGone`), with the
pattern and the sentence that replaced it side by side, so that tidying one away takes the other
with it. `mcp.servers.*.sandbox`, `checks.from_ci` and `surfaces.web.settings`/`drafts` are the examples,
`SERVER_RUNS_AS_YOU`, `CHECKS_ARE_READ` and `AWAY_HAS_THE_WINDOW` their sentences. A whole feature
leaving is the same: the machine links' keys (`remotes`, `machine.hub`, `machine.hub_may`,
`machine.orchestrator`, `machine.pinned`, `projects.*.watches`, `projects.*.batches`) all say
`MACHINE_LINKS_GONE`; the local intake door (`surfaces.intake.sources.cli`) says `INTAKE_DOOR_IS_GONE`
and Slack as a source `SLACK_IS_NOT_INTAKE`. An *answer* that is gone from a key still read is not
dropped but read as what is true now and said (`GONE_ANSWERS`: `projects.*.sync`'s `ff` and `merge`
read as `origin`, `SYNC_IS_ORIGIN`).

Never refuse the file, and never leave the key in the schema parsing quietly into nothing — that is
the "accepts and ignores" failure with an extra step.

## Closing a project is not forgetting its work

`tade_project_close` takes `projects.<name>` out of the config and **does nothing else**: the
folder, every commit, branch and worktree, everything in Tade's home and the journal all stay, and
opening the same path again brings all of it back — which is why closing is reversible and is said
so when it happens. There is no tool that removes a worktree, deletes a branch or deletes a folder,
and asking explicitly does not produce one: that is a person with git in a terminal.

**An agent still working in it is not a reason to refuse, and it used to be.** Closing is about what
Tade lists, and an agent at work is not a listing — the same argument `detach()` is, which closes
the whole window over agents that go on working. What the refusal reliably did was make the `×` on a
project's tab do nothing on every project anybody was working in, because a project worth closing is
one somebody has been working in. So nothing is stopped: the lanes keep their pids and their specs,
the registry never forgets a live one, the task files stay, and opening the path again brings every
agent back under its tab. What is **said** is which agents those are — in the answer, in the notice
and in the Close item's note — because until that path is open again nothing here draws them.

Opening is the same door the picker uses — `openAt` in `packages/app/src/wire/projects.ts`: a
repository Tade has, one on disk it does not, or one that is not there yet, made and `git init`ed
only where it was asked for. It never repoints a project it already has, because moving a root moves
where every agent in it works.

## Writing config

Always edit the YAML **document** (`parseDocument`, `setIn`, `deleteIn`), never `parse` then
`stringify` — that drops every comment in a file somebody wrote by hand. `writeSetting` is the one
path, and it calls `ownerOnly` on every write.

**From a terminal, never `writeSetting` alone**: `writeFromShell` (or `heldIn` then
`recordFromShell`, where the command reads the file back first) in `cli/src/config-write.ts`, which
writes `config_changed` `by: cli` through `changeOf` — a key as `set` or `not set`, a block as
`set`, a list with spaces between — so `copiedHosts` and `changesIn` read it as they read Settings'. The CLI may not append beside
an open window, so the line goes through `recordConfigChanges` (`workbench/src/config-changes.ts`):
folded in at once where nobody holds the home, and otherwise by the window on its beat
(`Settings.fold`) — which also **takes** it, as it takes a change of its own: the config read back
and used, an extension's or a server's as the Extensions page's switch takes one (`Settings.taken`),
so a live setting changed from a terminal is live in an open window or `tade serve` too. A change
made to the config as data — `tade setup`'s — is `patchFromShell`, a line per leaf.

**Nowhere else either.** Every writer is one of these, and a new one picks its door rather than
calling `writeSetting` bare:

| Writing from | Door |
|---|---|
| the Settings page | `Settings.write` / `writeKey` (`app/src/wire/settings.ts`) |
| the window, off the page — a switch, a model, a setup panel, `/settings` | `writeRecorded`, `writeApplied` where something must take it first, `editRecorded` (`app/src/wire/config-written.ts`) |
| the workbench — accounts, an account's key | `keptIn` then `recordKept` (`workbench/src/config-kept.ts`) |
| a process at startup that may not hold the journal | `changeOf` into `recordConfigChanges` (the extension-folder move, `by: tade`) |

Every one says a key as `set` or `not set` (`heldSays`, `core/src/secrets.ts`), and never how long
it is: the terminal and `writeKey` once counted its characters, which
says something about a secret and wrote the same key two ways. `changeOf`
(`config-changes.ts`) is the one rule for those lines: no line for a key written as it was, a
credential by its leaf name or `secret`, a block as `set`. `by` is whoever asked — `window`,
`orchestrator` (pass it down: `Settings.write(…, 'orchestrator', said)`), `cli`, `tade`.

**No act writes a default on its side.** Switching one agent's model or thinking — the orchestrator's
`tade_agent_model`, the pane's picker — moves that agent alone and writes nothing under
`workers.routes`, and its answer says new agents keep the project's default, which is a setting.
It once kept the choice on the route for new agents, which was a config write nobody asked
`tade_setting_change` for and had to be held to `settingReach` at a door of its own; the person
decided a switch is one agent and a default is changed where defaults are. A new act that seems to
want a default changed beside it is two acts: do the one asked for, and say which row the other is.

Then: `pnpm check`.
