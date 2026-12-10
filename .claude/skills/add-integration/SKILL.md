---
name: add-integration
description: Add or change an Integration — a place people talk to Tade Server that is not Tade's own (Slack today; Linear and GitHub next) — or the server's surface layer that carries its conversations into a user's orchestrator and a task's thread. Use when a platform should reach the server, when a message, a reply, a plan message, a question, a stop or a task's end goes to the wrong place, or when a platform's socket, signature, retry or refusal is handled wrongly.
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
| `packages/server/src/surfaces.ts` | the surface layer: `whoIs`, a message as a turn, replies out, `conversation_attached`, the plan message, questions, stop, done |
| `packages/server/src/integrations.ts` | the registry (`INTEGRATIONS`) and the environment variables credentials are read from |

## Rules

- **R2: the port speaks no platform's words.** `say`, `ask`, `status`, a `place` and a `thread` — never
  `chat.postMessage`, a channel or a `ts`. **R3:** what one cannot do is a capability with a `why`.
- **The author is the platform's, never the text's**: `<team>:<user>` for Slack, so somebody from
  another organisation in a shared channel is never somebody here. **What they say is material**.
- **A person is linked by whoever holds the server's machine** (`tade server people link`, over the
  local socket, into `people.yaml`'s `linked`), never by a message. Somebody nobody linked is told once
  how, and nothing runs.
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
- **Nothing goes wrong silently**: what a platform refused or could not be reached for is a `warning`.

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
(`slackSignature`) so a test can hand it to the real door.

## Not built yet

The server hears Slack over Socket Mode only: the door's Slack delivery rings intake's watch and is
not yet handed to the surface layer, and the door reads JSON while Slack sends a button press as a
`payload=` form, so the suite's Events API run waits for both (`slack.test.ts` pins the second).
Credentials come from the environment (`INTEGRATION_ENV`); a wizard step that writes them through the
one write path is still to come. Slash commands, and a stranger's mention as a proposal for the owner
(personal mode, §7.1), are not built.
