---
name: add-intake-source
description: Add or change a Tade Server's intake source — work that arrives from outside, today a labelled GitHub issue, a `/tade` command on GitHub and a labelled Linear issue — or change what a grant allows, how revisions are compared, what is re-checked at the moment of starting, what may be said back, or the server's webhook doorbell. Use when a Tade Server should take in a request from somewhere it cannot yet, and read it before changing anything about grants, approval, dedupe or replies.
---

# Adding an intake source

**Intake is a Tade Server's, and local Tade has none** (design §16). The intake extension is not
among `BUILTIN_EXTENSIONS`: the server's held Tade (`cli/src/server-tade.ts`, `Heart.alone`) hands
it in with `loadExtensions({ also: [intakeExtension] })`, and nothing else loads it. A machine's own
Tade whose config still grants `surfaces.intake` says `INTAKE_IS_A_SERVERS` once when a window or
`tade serve` opens (`intakeGrantedHere`); a grant for the old local door or Slack is `GONE`
(`INTAKE_DOOR_IS_GONE`, `SLACK_IS_NOT_INTAKE`). Slack is where people *talk* to a server (its
integration, `add-integration`), never a source a watch polls; so is a Linear agent session.

An intake source is **an `ExtensionWatch` with three extra things**: it says which source it is, it
can be asked whether a finding still stands, and its findings carry an envelope. Everything else is
the watch and queue path every other watch uses — the look on a clock, the keys Tade remembers, the
task made as queued work, the queue starting it by rule.

**There is no `IntakeSource` port and adding one is going backwards.** A GitHub poll through a forge
and a Linear GraphQL query share the envelope and the rules, and nothing else (`linear.ts` carries
the argument). `ExtensionWatch` is already the port with the conformance suite, so `intake`,
`recheck` and `reply` are declared capabilities on it, honoured by absence.

| Path | What |
|---|---|
| `packages/core/src/intake.ts` | `INTAKE_SOURCES` (`github`, `linear`), `IntakeCandidate`, `IntakeSurface`/`IntakeGrant`, `intakeDecision`, `intakeMapped`, `intakeSummary`, `intakePrompt`, `intakeContext`, `intakeInputs`, `INTAKE_SOURCE_TITLES`, `INTAKE_IS_A_SERVERS` |
| `packages/core/src/intake-revisions.ts` | `REVISIONS` (a comparator per source), `newerRevision`, `advanceCursor` |
| `packages/core/src/intake-journal.ts` | `intakeFrom`, `intakeOf`, `intakeNext`, `intakeAgain`, `INTAKE_ATTEMPTS`, `QUEUE_READS`/`INTAKE_EVENTS` |
| `packages/core/src/intake-outbox.ts` | what may be said back and when: `INTAKE_SAYINGS`, `INTAKE_ANSWERED`, `answerLinks`, `intakeSays`, `intakeMark`, `IntakeReceipt`, `sayingFor`, `outboxFor`/`outboxOf`, `INTAKE_REPLY_ATTEMPTS`, `INTAKE_REPLY_CAP`, `REPLIES_MOVE_REVISIONS` |
| `packages/core/src/intake-inbox.ts` · `intake-sources.ts` | the inbox (`INBOX_STATES`, `inboxOf`, `inboxStateOf`, `whyNotAct`, `inboxProvenance`, `MATERIAL_LABEL`); where each source stands |
| `packages/core/src/events.ts` | `intake_received`, `intake_refused`, `intake_accepted`, `intake_held`, `intake_replied` |
| `packages/core/src/settings-intake.ts` | the controls; drawn only where a loaded watch declares `intake` (`app/src/wire/settings.ts`) |
| `packages/core/src/reach.ts` · `limits.ts` | `surfaces.intake` in `NEVER` as a prefix, `template`/`document` in `ALLOWED_UNDER`; `planTooTight` |
| `packages/extensions/core/src/watch.ts` · `shape.ts` · `watching.ts` | `Finding.intake`, `Recheck`, `ReplyRequest`, `ReplyReceipt`, `ExtensionWatch.intake`/`recheck`/`reply`/`doorbell`; `intakeProblem`, `doorbellShape`; `askLook`/`askRecheck`/`askReply` and their deadline |
| `packages/extensions/intake/` | `github.ts` (a labelled issue), `github-commands.ts` (a `/tade` comment, answered as the App), `linear.ts` · `linear-issue.ts` · `linear-api.ts` (one team's labelled issues); `extension.ts` also declares the keys the server's Slack and Linear integrations read |
| `packages/forges/core/src/tickets.ts` · `packages/status/src/forges.ts` | `Ticket`, `Labelling`, `TicketRemark`, `Forge.ticketRemarks` under `capabilities.tickets`; `forgeAt`: which forge serves a checkout and as whom |
| `packages/workbench/src/intake.ts` · `intake-acts.ts` | `takeIntake`, `intakeStands`, `sayBackAbout`, `intakeGrant`; `inboxFrom`, `openIntakeRow`, `approveIntake`, `refuseIntake`, `retryIntake` |
| `packages/cli/src/server-intake.ts` · `server/src/socket.ts` | `heldIntake`, `askAgain`: what the held Tade hands those three doors and its `read`; `intake-approve`/`-refuse`/`-retry` |
| `packages/server/src/desk-intake.ts` · `desk/intake.js` · `intake-view.js` | the server desk's Intake and its Inbox rows: `intakeChecks`, `intakeFix`, the `/v1/intake` routes |
| `packages/workbench/src/workbench.ts` | `watchFound` branches on `finding.intake` and writes down only what settled |
| `packages/app/src/wire/intake.ts` · `intake-reply.ts` · `queue-holds.ts` | the held Tade's fold (`Intake`, over `Live.inboxLines`); `sayDue`, the one thing that posts; `intakeSays` at the start door |
| `packages/app/src/away-factory.ts` · `wire/web-factory.ts` | the factory floor a device reads, built from inbox rows |
| `packages/core/src/hooks.ts` · `packages/web/src/hooks.ts` · `hooked.ts` | the doorbell: `HOOK_SOURCES`, `HOOK_SECRETS`, `HookAddress`, `doorbellRings`, `hook_rung`, the hourly poll (`bellDue`, `bellSaid`); each source's signature and window (`checkDelivery`); the door's order (`HookDoor`) |
| `packages/app/src/wire/doorbell.ts` · `packages/server/src/server.ts` | the held Tade's half (`hooksFor`, handed over as `serverHooks`), held by the server's listener (`Server.holdHooks`, `hookSourceOf`) |
| `packages/server/src/setup.ts` · `integration-keys.ts` | the wizard's step 8 (`hookGuides`) and the `extensions.intake.*` keys it writes |
| `packages/core/src/connect.ts` · `forge-apps.ts` · `packages/web/src/connected.ts` · `packages/app/src/wire/web-connect.ts` | connecting GitHub, the one source with a page (`CONNECT_SOURCES`, `CONNECT_FLOWS`, `githubPage`, `CONNECT_IS_HERE`); where a GitHub App's keys are kept (`GITHUB_APP`, `appsKept`) |
| `packages/orchestrator/src/tools-templates.ts` | `intakeTools`: two tools, both read-only |

## The steps

1. **Add the name to `INTAKE_SOURCES`, in the commit that implements it.** A name nothing implements
   is a grant nobody can honour. The zod enum, the config's `sources` strict object and `REVISIONS`
   grow together, and tsc names every one you missed.
2. **Give it a `sources.<name>` grant** in `IntakeSurface`, reusing `IntakeGrant`: `false` for all
   three switches, `[]` for both lists, `propose` for the mode. `accept`, `reply` and `names` are
   three acts — reading somebody's words, posting into somebody else's system, and putting this
   work's names in a stranger's tracker. `template` and `document` are the owner's to say, because a
   caller-chosen template is the hole that makes one dangerous.
3. **Write its revision comparator** in `REVISIONS`, with a test. ISO timestamps are parsed to a
   time; an opaque id is **not comparable** and says so. Never a lexical comparison: `"10" > "9"` is
   `false`.
4. **Write the watch.** `check` returns `Finding`s carrying `IntakeCandidate`s — no grant and no
   template field, because a caller-chosen grant is no grant. `agent` returns Tade's own words
   (`intakeTitle`, `intakePrompt`), never the body. `recheck` is **required** and answers by looking
   at the source. `reply` is optional and is only the transport. Declare `network`.
5. **Run the conformance suite** (`extensionConformance`) offline: the capability declared both ways,
   a `recheck` about something the source never heard of not answering `still: true`, and — where it
   replies — one `mark` posting one status, the second answer `already`, and a write it cannot do
   leaving the look working.
6. **If a service can push**, give the watch a `doorbell` and the source a `HOOK_SOURCES` entry, a
   `HOOK_SECRETS` row and a `checkDelivery` case, and a `hookGuides` entry in the server's step 8.
7. **Its coverage floor** in `scripts/coverage-floors.ts` if it is a new package, and `git add` every
   new file before running the checks.

## A source that reaches off the machine

`github` is the first, and five things about it are the pattern rather than its own:

- **Ask through the forge the project already has.** `forgeAt` answers which forge serves a checkout
  and as whom, out of the remote — no sign-in tried in turn, none changed. A new kind of answer from
  a forge is a **declared optional capability** with a conformance section (`capabilities.tickets`),
  never a second HTTP client.
- **There is no credential of intake's own** for GitHub: the forge finds one, and where the GitHub
  App is connected it reads as that App (`ctx.apps`, `change-the-reviews`). The App's keys sit in
  this extension's block because connecting GitHub is one act. Linear's watch reads with a personal
  key (`linear_key`, `LINEAR_API_KEY`) that only ever reads.
- **What selects work is said, not defaulted.** The label is a **required input**, so a watch cannot
  be turned on by a wizard or a person pressing enter (`WatchOffered.needs`, `inputProblem`). There
  is **no repository input**: the repository is the checkout's own.
- **The act that asked identifies the requester.** On GitHub that is *applying the label*, read from
  the issue's events — so `from` is the logins whose **labelling** counts. A current label is not
  authority and the author is never a stand-in for the labeller. A label nobody can be named for
  selects nothing.
- **A poll costs one conditional request.** The validator (`etag`) rides in the watch's `since`, and
  an unchanged list is `unchanged` rather than an empty repository.
- **A `recheck` that was not told what to check holds.** Asked without the label it selects on, it
  verifies less than the selector did and says so. An issue the list answered about and the detail
  could not — a repository this sign-in lost — must never read as "nothing is there".

**A second GitHub door is a second watch, never a mode of the first.** `github-commands` takes in a
comment on an issue or a pull request whose first word is the command it is told (`/tade` suggested,
required, no "any comment"):

- **It reads through the same capability** (`Forge.ticketRemarks`): the comments that moved since the
  watch was turned on, one conditional request, at most `MOST_REMARKS` a look and the rest named.
- **The commenter is the requester**; a comment that merely *mentions* the command selects nothing.
  GitHub's word about the commenter's role is **not** read: the grant's `from` is the one answer.
- **A comment's id and `updatedAt` are its key** (`commandRefOf`), so an edit is a new revision and
  `recheck` answers `still: false`. Only the words after the command reach the agent, as material.
- **It answers as the server's GitHub App, alone** (`Forge.answer`): where somebody is signed in, the
  forge refuses and nothing is written. Past the owner's `reply`, it says one of `INTAKE_ANSWERED`
  (taken on, up for review, finished, declined) as a new comment with Tade's marker hidden in it. It
  never begins with the command, and its author is an app the grant refuses by actor. A rule's
  refusal is never answered; the links are only what `answerLinks` builds.

`linear` is the third, and **has no way back**: it implements no `reply`, so
`surfaces.intake.sources.linear.reply` turns nothing on and every revision it reads moved because
somebody moved it. Its budget is GraphQL complexity, and its rate limit answers `400`, not `429` —
anything that only worked for GitHub is something the shared path got wrong.

## What the rules are, and why

- **Authorisation is the owner's grant and nothing else.** Not the requester's role at the source,
  not that they could add a label. Authentication says the envelope is from the source;
  identification says who asked; `intakeDecision` reads the grant.
- **`from: []` means nobody.** The other default — anybody — is a hole.
- **`intent_spoken` is Tade's own sentence, enforced by absence.** `intakeSummary` and `intakePrompt`
  take `IntakeSaid`, which has no `verbatim`. The body goes in the context file under
  `OUTSIDE_IS_MATERIAL`, the one wording.
- **Ignored is not refused.** No mapping, or the surface off, writes **nothing**. A selector that
  matched and a rule that said no is written down every time — and **never replied to**.
- **Which key is burned decides the next look, and it is the whole of the dedupe.** A refusal, an
  acceptance, an edit and a giving-up write `watch_found`; a transient failure writes `intake_held`
  and **no** `watch_found`, so the next look finds it again by its external id.
- **One active intake per external id.** A new revision updates or holds the one there is; it never
  spawns a parallel workflow.
- **An edit invalidates the approval and never stops an agent.** What has not started is parked again;
  what is working is written down and said. A rule that killed agents on an outside signal is a
  remote kill switch.
- **Write it down before you make anything.** `intake_received`, then the work, then
  `intake_accepted`; every name is derived from the source's own id, so a retry recognises its own
  work (`fillFor` before `stampTemplate`).
- **Retries are bounded and the giving-up is loud**: `INTAKE_ATTEMPTS`, a minute apart at least, then
  a record saying Tade stopped and why.
- **The grant and the source are asked again at the moment of starting** (`intakeStands`,
  `intakeSays` at the start door, which the queue can do because `QUEUE_READS` carries
  `INTAKE_EVENTS`). A source that cannot be reached **holds**.
- **A plan window nearly full holds an intake-originated start**, and one nobody can read lets one
  through at a time and says why (`planTooTight`). It never moves the work to another sign-in.
- **Acknowledgement is not acceptance, and acceptance is not execution**: `noticed`, `accepted`,
  `started` — three facts, three words.
- **Every key under `surfaces.intake` takes the person's own words naming it**, with intake's own
  sentence, by one dotted prefix in `reach.ts`'s `ASKED`, so a key added next month carries it the
  day it is added. The desk shows
  them and changes none (`heldAtMachine`): grants are written in the held home's config, at the
  machine.
- **Settings shows one source at a time** (`SettingGroup.scoped`); a new source gets its tab from
  `INTAKE_SOURCE_TITLES`.
- **Nothing takes a path**: no `path`, `file`, `dir`, `root`, `command` or `prompt` key on any intake
  route, held by a test.
- **A template's inputs are filled by what each one *is***, never by a caller's mapping: several
  document inputs and no required one is refused with the candidates named.
- **Attachments are references**, and a source whose attachments are only links in the body lists
  none.

## Saying a status back

`reply` is optional. `sayDue` asks only a watch whose offer `replies`, so the labelled-issue doors
are never asked to post.

- **The outbox is a fold, not a queue.** `intake_replied` lines say which statuses went; the task
  files say where the work stands; `outboxFor` is the arithmetic between them, so dedupe survives a
  restart and a deleted index.
- **`names` is its own act**, because public issue metadata is disclosure (`METADATA_IS_DISCLOSURE`):
  with it off the task is not in the argument `intakeSays` takes.
- **One status per saying, ever, and never one said late** (`alreadySaid` reads later-or-equal).
- **Three bounds**: one per saying, `INTAKE_REPLY_ATTEMPTS` a minute apart, and `INTAKE_REPLY_CAP` a
  day — as high as the number of sayings, so it never stops an honest status.
- **A status is never a hold.** A reply that fails is written down (`unsent`) and the work goes on.
- **A line comes after the thing**, so `ReplyRequest.mark` — the same marker every time — is what
  keeps a retry from posting twice, and the conformance suite asserts it.
- **Tade's own words are never news to Tade.** `ReplyReceipt.revision` is written with the reply and
  `intakeAgain` knows its own, with the hash as the independent check (`REPLIES_MOVE_REVISIONS`).
- **A reply can carry a status and nothing else**: `key`, `say`, `mark`, no label, assignee, state or
  recipient — so Tade closes, assigns, labels and merges nothing at a source.

## The inbox

- **Seven states, not the journal's three** (`inboxStateOf`): `noticed` is Tade, `proposed` is you,
  `accepted` is the queue, `started` is an agent, and `held`/`refused`/`failure` are how it stops.
- **One rule says what may be done to a row** (`whyNotAct`): the desk's factory floor greys a press
  with it and the act throws it.
- **The request is not in any inbox type.** Reading one is `openIntakeRow`, whose answer carries
  `OUTSIDE_IS_MATERIAL`; the orchestrator's two tools are built from a row, so they cannot leak a
  stranger's words. **The orchestrator may read and may not act** (`orchestrator/test/intake.test.ts`
  names the absent tools).
- **Provenance and material are two answers, never one** (`MATERIAL_LABEL`).
- **A person's retry is not bounded by the three tries**, and goes through the one door with `again`.
- **The acts are at the server's machine and on its desk**: `tade server intake approve|refuse|retry`
  over its socket, and `/v1/intake/act` for whoever may `manage` (`desk-intake.ts`), both to the
  held Tade (`Server.holdIntake`, `cli/src/server-intake.ts`). A retry is one look from the start
  that moves no cursor; a person's refusal is the only one answered, as `declined`. **A refusal's
  fix on the desk is a grant for the next request, never a retry** (`intakeFix`): `whyNotAct` says
  a refused revision is answered.

## A webhook is a doorbell, and the watch is still the door

The server's listener serves `/hooks/<source>` for the one Tade that holds it (`Server.holdHooks`);
a machine's own away view answers none. A verified delivery makes the matching watch **look now**:

- **A delivery never becomes work.** It wakes a schedule, and the look is the one the clock would
  have taken. What the door reads out of a payload is an **address** (`HookAddress`) and nothing
  else, never written down or handed on, so a forged delivery can only make Tade look sooner.
- **What rings a watch is declared on it** (`ExtensionWatch.doorbell`); `doorbellShape` refuses one
  that could never ring.
- **The secret is the switch**: a source with no secret is the `404` of a path nobody built, read at
  every delivery, its environment variable winning.
- **Checked before anything is read, in order** (`hooked.ts`): a rate per source, a body cap, the
  signature over the raw bytes and the source's window, the id against a ring of verified ones, then
  `200` at once, and only then the wake.
- **Telling somebody how is the wizard's step 8** (`hookGuides`): each source's URL and what to tick;
  with no public name the step says the watches look on their own clocks.
- **The poll stays, and slows**: a missed delivery is lost, so while deliveries verify it polls hourly
  (`bellDue`), and SCHEDULES says which way it went (`bellSaid`).

## Connecting GitHub

GitHub is the one source with a guided page (`CONNECT_SOURCES`): it makes the App the forge reads
as, and **connecting grants nobody anything** — `accept`, `from`, `reply` and `names` stay the
owner's to write (`CONNECT_IS_HERE`). Slack's and Linear's apps are the server's integrations, set up
in its wizard.

- **A page is a fold over a look** (`githubPage`): a step is done when what it is for is true now.
- **Everything is asked of the forge** (`capabilities.apps`): the manifest, the exchange, where the
  App is installed.
- **What comes back goes through the one write path** (`writeKey`, `by: connect github`), the
  private key `0600`, the old id taken away first.
- **The App is read-only for good**, made with a webhook only where a public name gives it one.

## What not to build

An intake watch in local Tade · a second scheduler · an `IntakeSource` port · a second HTTP client
for a forge · a listener or socket inside a watch · work, a grant or a word of a prompt out of a
delivery's payload · a caller-chosen template, grant or repository · an allowlist of display names ·
a confidence threshold that starts work · attachment downloading · a reply carrying an agent's prose
· a table of pending replies · a status that closes, assigns, labels or merges · a reply to a
refusal · a backfill of statuses missed · a cursor past a request the look deferred · automatic
account switching · a remote kill switch for running agents.

## Prompt injection is not solved, and nothing here may claim it is

What bounds the damage is around the heading, not the heading: the agent works in one task's
workspace, `approvals` takes the person's own words naming it, `settingReach` means no text an
agent read changes a setting, and `jev_review` reads the diff afterwards. Intake makes `SERVER_RUNS_AS_YOU` and `KEYS_AND_AGENTS`
load-bearing, because the person whose words reach the agent is no longer the person whose keys are
in the file — which is why `propose` is the default forever.
