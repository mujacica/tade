---
name: add-integration
description: Add or change an Integration — a place people talk to Tade Server that is not Tade's own (Slack, Linear and Jira today; GitHub next) — or the server's surface layer that carries its conversations into a user's orchestrator and a task's thread. Use when a platform should reach the server, when a message, a reply, a plan message, a question, a stop or a task's end goes to the wrong place, or when a platform's socket, signature, retry or refusal is handled wrongly.
---

# Adding an integration

Design §6.2 and §8 (`tade-server-redesign.md`, in Tade's documents): **a conversation attached to work**.
An integration carries a person's words in, with their author as the platform names them, and Tade's
words out; the server's surface layer decides what they are.

| File | What it holds |
|---|---|
| `packages/integrations/core/src/port.ts` | `Integration`, `Envelope`, `Receipt`, `IntegrationRefused`, `surfaceOf`/`refOf` |
| `packages/integrations/core/src/conformance.ts` | `testIntegration(name, make)` and the `FarEnd` a test plays the platform's people with |
| `packages/integrations/scripted` | a platform in memory, for tests about Tade rather than a platform |
| `packages/integrations/slack` | Slack: `api.ts`, `socket.ts` (Socket Mode), `events.ts`, `verify.ts`, `text.ts`, `manifest.ts`, and `fake.ts`, the fake Slack |
| `packages/integrations/linear` | Linear agent sessions (§8.2): `api.ts` (GraphQL, the app's client-credentials token), `events.ts` (`AgentSessionEvent`), `manifest.ts` (made from a manifest, installed `actor=app`), and `fake.ts`, the fake Linear |
| `packages/integrations/jira` | Jira Cloud (phase 7): an issue is the conversation — a mention in a comment speaks to Tade, assigning the issue to its account gives it the work, assigning it away is the stop. `api.ts` (REST v3, an account's API token: `JIRA_ACCOUNT`), `events.ts` (the admin webhook), `adf.ts` (comment bodies both ways), and `fake.ts`, the fake Jira |
| `packages/server/src/surfaces.ts` | the surface layer: `whoIs`, a message as a turn, replies out, `conversation_attached`, the plan message, questions, stop, done |
| `packages/server/src/integrations.ts` | the registry (`INTEGRATIONS`) and the environment variables credentials are read from |
| `packages/cli/src/server-reviews.ts` | a task's pull request for the surfaces to link (`Server.holdReviews`), read off the forge through `review_list` |

## Rules

- **R2: the port speaks no platform's words.** `say`, `ask`, `status`, a `place` and a `thread` — never
  `chat.postMessage`, a channel or a `ts`. **R3:** what one cannot do is a capability with a `why`.
- **The author is the platform's, never the text's**: `<team>:<user>` for Slack, so somebody from
  another organisation in a shared channel is never somebody here. **What they say is material**.
- **A person is linked by whoever holds the server's machine** (`tade server people link`, over the
  local socket, into `people.yaml`'s `linked`), never by a message — **or by connecting the app**:
  whoever kept its keys on the desk (`connectedBy`, an owner or admin) is found there by their
  address (`lookup`, `capabilities.lookup`) and linked. Where they cannot be, the first person to
  speak in a workspace nobody there is linked in is **one question to the owner** on the desk and
  in the Inbox (`kind: 'identity'`, "Is Amir in Acme you?"): yes links them and runs what they said
  as their own; no makes them somebody else. Never a stranger linked by itself. **The desk alone is
  not the Inbox**: every Inbox (the window's, over the link, a phone's) folds `question_asked`, so a
  proposal kept on the desk is also written as one (`askInInbox`, id `surface-proposal:…`, by `tade`,
  to the owner) and its `question_answered` decides it as a desk press does (`fromInbox`); a desk
  answer closes the question. Only the person answers one: never the orchestrator (`surfaceQuestion`).
- **Every press is answered**: one that cannot be acted on is said where it was pressed and is a
  `warning` (`refusePress`). Where presses come apart from messages (`capabilities.presses:
  apart`, Slack's Interactivity URL over HTTP), no button is offered until one has reached the
  server (`pressesHeard`, a `hook_rung` of `block_actions`): the owner replies `take it` or
  `decline` instead.
- **A turn the owner took on for somebody else is the owner's**: only what its orchestrator writes
  between `<thread-reply>` tags reaches that person's thread (`forThread`), so the owner's own
  answer — tools, setting paths, ids — never does.
- **A person's message is marked as their request goes** (`mark`, `capabilities.marks`: Slack's
  reactions): seen, working, needs you, done, failed, declined, one at a time, each a setting
  (`SLACK_REACTION_SETTINGS`, `extensions.intake.slack.reactions.<state>`; empty or `none` off).
- **Somebody nobody linked who asks is a proposal for the owner** (personal mode, §7.1): put in the
  owner's own DM (`tell`, `capabilities.tell`; Slack's `conversations.open`, `im:write`), their words
  quoted as material, and the asker told where they asked — since that may be their own DM, which the
  owner never sees. Where the platform cannot or refuses (an app from before `im:write`, said as a
  `warning`), it is said where they asked, the owner named (`Said.mention`). Take it on and Decline; only
  the owner's press decides, and their yes is the owner's turn on that thread with the asker's words
  quoted beside it as material. The desk lists what waits on the owner too (`/v1/proposals`,
  `Surfaces.waiting`) and answers it as the press does (`Surfaces.answer`): whichever comes first
  decides, once. Somebody from another organisation (`outside`), or whom the platform
  does not know, is told once how to link, and nothing runs. The asker's words are never written down:
  the proposal's `surface_posted` line carries the platform's id for them (`asked`), and a yes after a
  restart reads them again from the platform (`heard`, `capabilities.reread`); one that cannot, or a
  message since deleted, is said to the owner and starts nothing.
- **The platform's command is a verb** (`Envelope` `command`, `capabilities.commands`): answered with
  `answer`, where only its giver sees it (Slack's `response_url`, posted to only under
  `hooks.slack.com`), from the journal (`SurfacesOptions.recent`) — never a turn, never a model.
  Over HTTP the door answers Slack's request at once with an ephemeral acknowledgement
  (`SLASH_ACKNOWLEDGED`), since Slack shows nothing for `{}` and the real answer comes after.
- **Acknowledge before reading.** Slack resends an envelope not acknowledged in 3 s, so the socket
  acknowledges on arrival and the reader drops a repeat (by `<channel>/<ts>` for a message, which also
  makes `app_mention` and the channel's `message` for one mention one envelope).
- **A refresh loses nothing and repeats nothing**: the next socket is opened on `disconnect`, and the
  old one is kept until the new one says `hello`.
- **Any `ok: false` is a refusal in the platform's own word**, thrown, whatever the word. Never a table
  of words: the names a platform does not document (Slack's `setStatus` without `thread_ts`) are
  unknown, and a different real one must break nothing. A 429 is waited out by `Retry-After`, a few
  times and never long.
- **Say once per key, and write it down** (`surface_posted`: the platform's id, never the words), so a
  restart finds a task's plan message again and nothing is said twice.
- **A task made in a turn a platform's words began is that conversation's** (`conversation_attached`):
  the turn's surface is the `said` before it began, so a turn Tade began by telling it something
  attaches nothing.
- **Buttons and Stop are verbs, never messages** (§4.5): the away view's `stop`, `reply` and `steer`
  through `ServerActs`, as the person, with a key from the platform's id for the press (`keyOf`).
  In a task's thread the person's reply answers what is up by an option's label, or steers.
- **A platform that draws things apart is told them apart, never sniffed**: `Said.kind` (an answer or
  word of how it goes), `Said.plan` (a plan's steps), a button with a `url` (a link), `Envelope.about`
  (what the words are about — a Linear issue — material beside them). Where it cannot change what it
  said (`edit: false`) a replacing say changes only its plan and links; where it has no idle of its own
  (`idle: false`) `status(idle)` draws nothing. A question goes through `ask`, never `say` with buttons.
- **A task's pull request is read off the forge** (`reviewOf`, by its `Tade-Task:` trailer) when its
  agent's turn ends and when it is done — never kept by Tade — and is linked on the plan.
- **Nothing goes wrong silently**: what a platform refused or could not be reached for is a `warning`,
  and the server tries it again under the same key after each of `RETRY_MS` (`Surfaces.attempt`,
  `packages/server/src/surfaces.ts`), the conversation's later things held behind it so they arrive in
  order; past the last wait it is given up, and said. An integration must drop a key it was refused
  under, so the retry can say it. A reply, a task's end and a proposal are written down as they begin
  to wait (`surface_held`, never the words), so a server that stops says them when it starts; a
  question is asked again as its node tells it again, and a command's answer is not kept.

## Slack's rules

What Slack itself decides, gathered from Junior's `slack-development` references
(`getsentry/junior@f6836eb:.agents/skills/slack-development/references/`) and checked against
Slack's own pages, which are the authority. Re-read the page before changing what it governs.

**Output formatting** (`packages/integrations/slack/src/text.ts`):
- Slack text is `mrkdwn`, not CommonMark: `*bold*`, `~strike~`, `<url|label>`, `<@U…>`. Escape only
  `&`, `<` and `>` — escaping more breaks what Slack draws
  ([formatting](https://docs.slack.dev/messaging/formatting-message-text/)).
- **Code is left alone**: inside a fence or an inline span nothing is rewritten but those three
  (`slackText`). A bare `@U0123ABCD` is wrapped as a mention; `@here` and an address are not.
- A message's `text` is truncated past 4,000 characters
  ([chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage)), and a section's
  text holds 3,000 ([text object](https://docs.slack.dev/reference/block-kit/composition-objects/text-object/)).
  So a longer reply is **several messages** (`splitSlackText`), cut at a newline or a space, a code
  fence closed and opened again across the cut, each posted under `<key>#1`, `<key>#2`… so a repeat
  reads each back rather than saying it twice. One message edited in place (`chat.update`) cannot
  become several: its whole goes in sections, and its top-level `text` is a fit (`topText`).
- A message with blocks keeps a meaningful top-level `text`: it is what notifications and screen
  readers show.

**Thread routing** (`events.ts`, `Surfaces.hear`):
- A mention in a channel arrives as `app_mention` and as the channel's `message`
  ([app_mention](https://docs.slack.dev/reference/events/app_mention/),
  [message.channels](https://docs.slack.dev/reference/events/message.channels/)): one envelope,
  by `<channel>/<ts>`. A DM is `message.im`, never `app_mention`
  ([message.im](https://docs.slack.dev/reference/events/message.im)).
- Whether a message was said to Tade is the mention entity (`<@U…>`), never a display name. A reply
  in a thread Tade is not in, said to nobody, is passed over, and **why is written down**:
  `surface_passed`, `trace`, no words and nobody's id, one line a minute per platform with the count
  (`PASSED_EVERY_MS`), since anybody in a channel causes them.
- **A channel shared with another organisation takes no requests** (Junior's `design/slack.md`):
  the callback's `is_ext_shared_channel`, or an author of another team, makes the envelope `shared`;
  no message there starts a turn, even a linked owner's, and no press there counts — said once in
  words where they asked, and a press refused as every press is (`refusePress`). `block_actions`
  documents no such flag, so **a press counts only once `Integration.shared(place)` says no** —
  Slack's `conversations.info` (`channels:read`, `groups:read`), kept a minute and forgotten on
  `channel_shared`/`channel_unshared` — and one it could not ask about counts for nothing, an app
  made without the scopes told to be made again from its manifest.
- **An answered control says who chose what**: a proposal's message is edited in place
  (`Said.replaces`), its buttons gone and `<who> chose **<what>**` in their place (`choseLine`, from
  Junior's `inbox-item-card.ts`), so a press on a screen drawn before finds nothing.

**Agent-thread APIs** (`SlackIntegration.status`):
- Junior's reference is about `assistant.threads.setStatus`, `setTitle` and
  `setSuggestedPrompts` ([setStatus](https://docs.slack.dev/reference/methods/assistant.threads.setStatus),
  [setTitle](https://docs.slack.dev/reference/methods/assistant.threads.setTitle)); Tade is an agent
  app and uses `agents.sessions.setStatus`, which replaced it on 2026-08-20. The rules carry: a
  session is `channel + (thread_ts ?? ts)`; a DM's status needs an explicit `thread_ts`; Slack
  clears the status when a reply is posted; which scope a method needs has changed before
  ([scope change](https://docs.slack.dev/changelog/2026/03/05/set-status-scope-update/)), so read the
  live page rather than trusting a scope written here. Building for AI apps:
  [docs.slack.dev/ai/developing-ai-apps](https://docs.slack.dev/ai/developing-ai-apps).

## Testing

**Never a real workspace, app or token** (Amir's rule, 2026-12-09): the suite runs against a fake that
follows the platform's documented shapes, and what only the real platform can show is **said where the
fake is, as unproven** (`fake.ts`'s header; guesses marked `ASSUMED`), never checked live. The fake is
grown, not replaced: a refresh (`refresh`), a lost acknowledgement (`loseAcks`), a 429 (`limit`), any
refusal word (`refuseNext`). Pace every wait by what it waits for (`until`).

## One door

**An integration never checks a signature.** Over HTTP, what a platform sends reaches the server's one
door (`/hooks/<source>`, `@tade/web`'s `checkDelivery`, the secret in `HOOK_SECRETS`), which verifies
the signature, the freshness, the size and repeats; `read(body)` is handed only what it verified. A
second copy of the check beside the door is the thing not to write. The fake Slack signs as Slack does
(`slackSignature`) so a test can hand it to the real door. A platform that sends some things to paths
of their own — Slack's presses to `/hooks/slack/interactive` and its command to `/hooks/slack/commands`,
as forms — has them routed to its source (`hookSourceOf`) and read by the same door, and the fake posts
each where the manifest says, so the suite's Events API run proves the path as well as the body.

## Documents: a place that holds words, not a conversation

Notion (§5.5) is no conversation, so it is not an `Integration`: it is a **`DocumentSource`**
(`integrations/core/src/documents.ts`, its suite `testDocumentSource` in `conformance-documents.ts`, re-exported from `conformance.ts` so it does not ship) —
`list` everything shared with its edit time, `fetch` one as Markdown (null is gone), `save` only when a
person asked. `packages/integrations/notion` is the first, with `fake.ts`, the fake Notion;
`packages/integrations/confluence` the second (storage format both ways in `markdown.ts`), whose
`deliveries: false` — Confluence Cloud sends webhooks only to Connect and Forge apps — leaves its
watch (`extensions/confluence`) on the reconcile alone.

**A platform with no buttons** (Linear, Jira) writes a question's options out and takes the reply
naming one — by its label or its value — as the press; Jira keeps them, and the key, on the comment as
an entity property, so a restart that `mayHaveSaid` a key looks for it before saying it again.

- **The knowledge layer keeps the copies** (`packages/knowledge/src/documents.ts`, in `knowledge.db`):
  a delivery only *marks* a document (`markChanged`), and a reconcile every `RECONCILE_EVERY_MS` lists
  everything and fetches what is behind — webhooks carrying ids, batched and at-most-once, are never
  the record. **Every copy keeps when it was fetched** and every answer says it (`fetchedSaid`).
- **A listing that could not finish removes nothing**: a copy goes only when `fetch` says null. A
  fetch that failed keeps the old copy, its old fetched time and its mark.
- **The door reads what a delivery names** (`notionItem` in `core/src/hooks.ts`, as `sentryItem`),
  never the source. A source that hands its secret over unsigned before one is held (Notion's
  verification token: `HOOK_SECRETS[...].offered`) is answered by the door for exactly that shape, held
  in the server's memory and shown on the owner's Setup page — never written, never the secret until
  a person pastes it.
- **The watch is the clock** (`extensions/notion`, `documents`: standing, `30m`, rung by the door); it
  finds nothing to act on, and looks one at a time per home since it stands in every project.

## Not built yet

Credentials come from the environment (`INTEGRATION_ENV`), and Slack's tokens from the home's config
where it names none (`integration-keys.ts`), written by the desk's step 8, as Linear's agent app is
(`LINEAR_AGENT`, `core/src/linear-agent.ts`), and Jira's account (`JIRA_ACCOUNT`). Linear starts work only by a delegation or a mention: a label or a
state *transition* starting it (§8.2) is not built, nor is Linear's `previousComments` or `guidance`
beyond what `promptContext` carries. Notion's *Save to Notion* button under an answer waits for `knowledge_ask` (only `notion_save`, the
orchestrator's, exists), and an agent's own Notion OAuth (§5.5's "optional later") is not built. Team mode's rules for a stranger (§7.1: members within their
projects and channels) are phase 6, and Linear cannot read a message again yet (`why.reread`), so a
proposal there pressed yes after a restart is said gone.
