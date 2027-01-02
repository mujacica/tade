---
name: add-away-surface
description: Add or change what the away view serves — or Tade Server's `tade/1` (devices, sessions, streams, says, acts, terminals, the desk, `tade server link`) — a route, a verb a device may ask for, the live stream, what a device reads, the pairing flow, the session credential, the window's pairing panel, `tade web`, or what the guard asks of a request. Use when a phone should be able to read or do something it cannot, when a security claim about the away view needs changing, or when something about pairing, sessions, devices, acting, idempotency, reconnection or the listener's lifetime does the wrong thing.
---

# Changing what the away view serves

The away view is `packages/web` plus the window's own end of it: a contract, a pure projection, a
`node:http` server behind pairing, a session and a guard, and a listener the window owns and dies
with. **It is off by default and listens on this machine alone**, and turning either of those round
is a person's act with its own setting, which only their own words reach (`surfaces.web` in
`reach.ts`'s `ASKED`). **Every capability under the
switch is on by default** (the person asked for turning it on to be one click). **Every paired device
is the person's own** (decided 26 Nov, §10 T1 of `away-view-on-iphone-duo`): it reads everything and
does everything the person can, so there are no grants, no scopes a device holds and no per-project
reach. What stands is pairing, the session, the passkey, revocation and the guard's origin, CSRF and
`Host` checks. **No machine links another** (design §8.4): the away view is this machine's own, its
devices are phones and browsers, and the one way to another Tade is a Tade Server over `tade/1`
(the last section).

| Changing | File |
|---|---|
| a route | `src/routes.ts`, then the `switch` in `src/server.ts` |
| a **verb** a device may ask for | `src/verbs.ts` (the closed table), a method on `WebActing` in `src/acting.ts`, the window's own half in `packages/app/src/wire/web-acting.ts`, and the page's control in `src/assets/acts.js` |
| what a device may **read of the config, or change in it**: nothing of its own — a phone changes a setting by the verb `set`; `surfaces.web.settings` and `surfaces.web.drafts` are `GONE` (`@tade/core`'s `gone.ts`) | `isCredential` in `src/configuring.ts` is all that is left, asked by the window's own Settings and its tools; `test/routes.test.ts` holds that no route is under `/api/settings` or `/api/draft` |
| what a device may ask about **being told** | `src/pushing.ts` (the interface and what the page is told), `src/pushed.ts` (the closed table, the gate and the sequence), `PUSHES` in `src/routes.ts`, the window's half in `packages/app/src/wire/web-push.ts`, and the control in `src/assets/push.js` |
| what is worth a notification, and what it may say | `src/noticed.ts` — pure: the five transitions, the payload, the budget, the quiet hours, the presence rule and the dedupe |
| where a notification may be sent | `src/endpoint.ts` (the URL and the addresses), `src/push-out.ts` (the sender), `src/push-scripted.ts` (the one every test uses) |
| which devices asked to be told | `src/pushes.ts` — `<home>/web-pushes.jsonl`, and `sendable` is the binding |
| the notification a phone draws, and the tap | `src/assets/sw.js`'s `push` and `notificationclick` |
| **several orchestrators** (`@tade/core`'s `orchestrators.ts`): listed by name, each read and talked to alone | `src/talks.ts`: `you.talks` is the list, `?o=<id>` on the stream, the snapshot, `/api/chat`, find and page is one conversation and nothing else (`Reach.talk`), `to` on an ask or a stop is whom it is to, and none of them is Tade's own. The window answers with `Orchestrators.listed` and `talkWith`. On the page `next/talks.js` keeps a `talkScreen` each, follows only the one in front beside the page's own stream, and puts the open project's in front; what is handed over goes by its project (`handTo(words, project)`). A `tade/1` device talks to Tade's own |
| **who works for an orchestrator, in the panel its tab opens**, and every orchestrator in the navbar | the names are `tadesOf` (`next/talks.js`), with each one's running and waiting counts. The conversation keeps `tabsOf` on a desk; the top bar's `team-screen.js` reuses `projectTabsOf` (`agents.js`) and its `.ptab` classes, never a lookalike: another tab calls `talk.pick` and switches in one press, the selected tab opens the team, and a measured narrow row keeps the selected tab plus a ▾ whose others are the same component. The panel is read when the Tade screen first opens (`teamBeside`): `next/team.js` is the rules, pure — which agents have a row, when a finished one leaves (only `done`, never one that asks, failed or is in review) and what a call told whom (`toldBy`, off the brief of `steer`, `task create`, `run start`); `team-screen.js` draws it: a tap opens the agent, which is messaged from its own page, and ⋯ is the sidebar row's own menu (`pane.rowMenu`). Nothing stands over the conversation: it starts right under the top bar; `team-kept.js` keeps how long a finished one stays, per device. Nothing new is asked of the machine. `test/desk-team.test.ts`, and by hand `scripts/browser-desk-team.ts` |
| **which accounts a project runs on, and the groups of projects** (`?v=links`, `?v=groups`, in the menu beside Accounts) | one door, `MACHINE`'s `projects` (`POST /api/projects`, `here`; `src/projects.ts`): a look, `says` then `link`, `says-relink` then `relink` (one link's model and thinking, changed where it stands: `linksEdited`), `unlink`, and for a group `says-group` then `group` with the very words that were read (`seen`). What it answers is core's own rules (`project-cards.ts`, `group-cards.ts`), and `wire/projects-here.ts` carries a change out by the workbench's one door (`linking.ts`). The pages are `next/project-cards.js` and `next/groups-page.js` over `plain-parts.js`: a group's settings are placed there out of Settings' own page of it (`project-groups/<id>`), never written twice, and the old address leads to it. An account's letter and colour is `next/account-marks.js`, the same on every page. Who asked an Inbox question is its row's `from` (`inbox-out.ts`). `test/desk-groups.test.ts`, `test/desk-project-cards.test.ts`, and by hand, over the real rules and settings rows, `packages/app/scripts/browser-groups.ts` |
| **an address for everything** (roam P1): `/t/<project>/<task>`, `/d/<project>/<task>/<name>`, `/i/<inbox key>`, `/f/<finding key>`, Copy link, and the links in a notification and in the orchestrator's news | the shape is `@tade/core`'s `addresses.ts` (each part encoded, read back after the whole path is decoded); this listener's four `leads` routes in `src/routes.ts`, answered with a `302` to the Desk's own place by `src/addresses.ts` (held to `placeOf` by `test/addresses.test.ts`), so the doors are the Desk's; a Tade Server's desk leads them too (`deskOfAddress` in `packages/server/src/desk-tasks.ts`, a laptop's by `?m=` to its tile with `?a=` its agent, `rail-view.js`). Copy link is `next/link-copy.js` (the address written again, `test/desk-links.test.ts`) at `you.link` — the linked Server's address — else the page's own; the window's is `wire/links.ts` over `link-at.ts` (an agent's menu, ctrl+l in Search, `c` on the Inbox card). A notification carries its work's address only where `push_details` named it (`Notice.opens`); the orchestrator's news ends a line about a task with its link (`withNews`) |
| the two files a listener serves | `src/files.ts` — the asset map and the worker, each read once |
| which halves the window hands over | `packages/app/src/wire/web-halves.ts` |
| the pairing exchange's own five steps | `src/paired.ts` (the order), `src/tickets.ts` (the burn) |
| a code the terminal writes (`tade web pair`), and its claim | `src/pending.ts` — the one ticket on a disk, with the argument; the `pending` and `claimed` lines in `src/devices.ts` |
| what a device may **say to Tade** | `src/asking.ts` (the interface and the revision), `src/asked.ts` (the gate and the sequence), `ASKS` in `src/routes.ts`, the window's half in `packages/app/src/wire/web-asking.ts`, and the screen in `src/assets/talk.js` |
| what a turn from away may **reach** | `packages/core/src/origin.ts` (the arm, the provenance, the sentences) and `packages/orchestrator/src/origin.ts` (the two tables); a paired device's turn is `Arm`'s `owner` variant with `theirs` (`armOf` in `packages/app/src/wire/web-asking.ts`), answered as local by every gate (`narrowedArm`), its words a `said` line (`theirSaid`) |
| the conversation, as a device reads it | `ChatIn`/`TalkIn` in `src/input.ts`, `chatRows` in `src/snapshot.ts`, `talkIn`/`chatLines` in `packages/app/src/away.ts` — a line's kind is the strip's (`CHAT_LINE_KINDS`: `own` is Tade answering, `tade` its news, `routed`, `suggestion` with its `ask`) |
| **the conversation with Tade read back to its first line** — nothing only in the window and no line saying it is elsewhere | `src/earlier.ts` (`chatHere`, the `WebEarlier` half), `chatBefore` in `src/snapshot.ts` (a line's id is compared, never looked up), `GET /api/chat?before=` in `src/routes.ts`; the window's half `earlierHalf` in `packages/app/src/wire/web.ts` reads it through its own scrollback (`Earlier`, the heart's, which reads the record from its end once lines fell off — `READ_FROM_END`); the page's `src/assets/next/talk-lines.js`; `scripts/browser-desk-talk.ts`. `tade serve` stays open, so it holds only the newest page (`earlierHeld: 'newest'`): a page further back is read on the record's thread for the one who asked and let go (`WebEarlier.page`, `packages/app/src/wire/web-earlier.ts`). An agent's conversation, timeline and changes are read from away as the window's own panels in the full view (`/draw/`), never by a route of their own |
| **finding something in the whole conversation with Tade**, and opening it where it was said | `src/finding.ts` (`findHere`, `placeHere`, the `WebFinding` half; a place in the record is opaque, and one that is not a place is answered as nothing), `GET /api/chat/find` and `GET /api/chat/page` in `src/routes.ts`, told when the page stops asking (`goneSignal`); the window's half `packages/app/src/wire/web-finding.ts` — **the record is read on a thread of its own** (`record-door.ts`, `record-serve.ts`, the entry `packages/cli/src/record-thread.ts`), because one line of it can be many megabytes and parsing that holds whoever does it; the job is `record.ts`, which matches **what is sent out after cleaning, never the raw words** (a search must not answer whether a key is there); the Desk's `assets/next/over.js` (`lookedSaid`), `talk.js` (`search`, `open`) and `talk-lines.js` (`stretch`); `found` in `scripts/browser-desk-talk.ts` |
| the model in the Tade heading, and a device's name on what it said | `TalkIn.model` and `TalkIn.devices` in `src/input.ts`; `deviceOf` in `src/snapshot.ts` sends the name and nothing else of the device |
| **an agent's moments**, on `GET /api/agent/:project/:task` — every one back to its task's making | `activityIn`/`ACTIVITY_TYPES` in `packages/app/src/away-activity.ts` (the newest stretch out of what the window holds, and the cursor: a journal line's number, which a compaction keeps); `AgentOut.earlier` in `src/agent.ts`. **`?only=activity` is its moments alone** (`ActivityOut`, `activityOf`; `src/activity.ts`): no screen or conversation, so no lane is watched — what the Timeline (`next/timeline-screen.js`) asks. **`?before=` is the stretch before a cursor, out of the whole journal**, never `Live`'s 500 lines: the window's `activityHalf` (`WebActivity`) reads `EventFilter.before` and `activityBefore` says where it reached the first |
| **how a conversation is drawn** — a reply as markdown, a tool call as a row that opens onto what it was handed and answered — in Tade's and an agent's alike | `src/assets/markdown.js` (the reader: a closed list of tags, `hrefOf`, parts redrawn only where the words changed, so streaming costs the part being written), `src/assets/conversation.js` (`wordsIn`, `callRow`/`callIn`), `talk.js`'s `fillChatLine`, `pages/agent-said.js`; `test/markdown-client.test.ts` throws markup at it. **A line takes the window strip's own mark and colour** (`CHAT_KINDS`, `CALL_STATES`, `lineMark`: `●` news, `◆` an answer, `✓`/`✗` a call, `❯` asked), and the dock's last lines are the same `createChatLine` (`test/talk-client.test.ts`); a call's brief lets paths out by an approval's rule (`briefOut`) |
| **an agent's own words and work**, as numbered events: a page before or after a number, a stream that carries on from one, and a piece of one long text | `src/work.ts` (what crosses, cleaned whole before any cut; what may be asked), `src/work-follow.ts` (the stream's frames), `src/work-streams.ts` (its own caps and end, `Streams.work`), the three `agent work` routes; the window's half `packages/app/src/wire/web-work.ts`, **which reads nothing**: a thread (`work-door.ts`, `work-serve.ts`, `cli/src/work-thread.ts`) reads, cleans and makes the JSON, and the window passes it on. A stream's id is `<record>:<number>`, so nothing is kept to resume one; the next events are read only once the page took the last (`WorkPeer.ready`). A page and a stream fit together by `next`. A new kind of event is a case in `WorkIn`, `WorkOut` and `kindOut`, and in `@tade/harnesses-core`'s `work.ts` first. Words typed live would be a frame with no id: `part` on an event says where they belong |
| **finding what every agent said**, beside the conversation with Tade in Find's "Search the conversations" | `src/said-find.ts` (`saidHere`, the `WebSaid` half), `GET /api/said`, `SaidPageSchema` in `src/protocol.ts`; the window's half `packages/app/src/wire/web-said.ts` over the same search ctrl+k makes (`wire/said.ts`, the index of what was said) — **a page asks once, so the window asks again** while agents are not all read in or their records are busy, for `SAID_READING_MS`, under the route's `SAID_MS`; the page's `assets/next/over.js` (`withAgents`, beside `talk-find.js`'s look: still looking until agents answer, and what could not be read said under Find, Try again asking again), an agent's line opening its agent with its own search on the words (`boot.js`'s `openSaid`, `pane-later.js`'s `search`, `agent-find.js`'s `open`). On a Tade Server a person's Tade answers it out of the server's one index inside what they may see (`packages/cli/src/server-said.ts`), and the server's desk has `GET /v1/said` under its History's find |
| **finding something in an agent's whole work** | `src/work-find.ts` (`WebWorkFinding`, which matches what is sent out after cleaning), `GET …/work/find`, `find` in `packages/app/src/wire/work.ts` on the same thread; `test/work-find.test.ts` in both packages |
| **how hard an agent thinks**, changed from away | `THINKING` in `src/verbs.ts`, `wire/agent-doors.ts` and `web-agent.ts` (the levels are asked of the machine again at the press), `away-menu.ts` |
| **a call's arguments and answer, and an agent's conversation, leaving the machine** — both an agent's own bytes, on `lanes` | `src/conversation.ts` (`callOf`, `turnsOf`, a large one off the window's thread — `callsAway`, `turnsAway`; a large call's row crosses without it until it is made — cleaned whole by `cleanText` in `src/screen.ts`; each turn kept as it was made, by the turn, and an agent's turns of `OFF_THREAD_FROM` or more made on a thread of their own before they are held — `turnsAway` in `src/cleaning.ts`, from `Lanes`' `ready` — so an ask, on the window's thread, finds them made), `withCalls` in `src/snapshot.ts`, `conversation` on `AgentOut` (sent only when it moved since `?seen=`), `Lanes.readTalk` in `packages/app/src/wire/web-lanes.ts` over `Workbench.agentHistory`; `test/conversation.test.ts` |
| **a call's answer, which is never on a row and never cut**: a row says whether it answered (`Call.answered`) and its `id`; opening it reads the whole out of the harness's record | `src/answered.ts` (the answer and what it says), `src/answering.ts` (asking the window), `src/cleaning.ts` (`cleanText` on a thread of its own past `OFF_THREAD_FROM`, because the server answers on the window's thread and an answer is never cut), `GET /api/talk/answer/:call` in `src/routes.ts` (the orchestrator's calls; an agent's are its events'), the window's half `answers()` in `packages/app/src/wire/web.ts` over `AppOptions.callAnswer`, `WorkerAdapter.callAnswer` over `answerIn` (`@tade/harnesses-core`); the page's `answerIn` in `src/assets/conversation.js`. A history page holds only an answer's start (`headOf`, `cut`), which is never what a person reads |
| what a task's revision is made of | `taskRev`/`TaskFacts` in `src/acting.ts`, `factsOf` in `src/input.ts` |
| the factory floor's four collections | `src/protocol-factory.ts` (the schemas), `src/factory.ts` (the input types and the projection), `packages/app/src/away-factory.ts` (the window's own mapping), `packages/app/src/wire/web-factory.ts` (the fold it keeps) |
| where one source of outside work stands — filled only where intake runs, a Tade Server's held Tade (`add-intake-source`); a local Tade's are empty | `intake-sources.ts` in `@tade/core` (the nine states), `doorsOf` in `wire/web-factory.ts` |
| what kind of trouble a look ran into | `watch-looks.ts` in `@tade/core`, `troubleOf` in `@tade/extensions-core`, written down by `wire/schedules.ts` |
| a request's own words, as a device reads them | `IntakeIn.material` in `src/factory.ts`, `Bodies` in `wire/web-factory.ts`, `MATERIAL_LABEL` in `@tade/core` |
| what may be asked of one task | `ableOn`/`steeringOf` in `packages/app/src/away.ts` |
| what a project says past its tasks (branch, limit, cost, what finished, its paused queue, its schedules), as the Desk draws it | `src/desk.ts` (`DeskIn`, the schema, `queueRev`, `clockRev`), the window's mapping in `packages/app/src/away-desk.ts`, what it reads and how often in `packages/app/src/wire/web-desk.ts`, who paused a whole queue in `packages/core/src/queue-paused.ts` |
| moving queued work, adding work in a person's words, pausing a whole queue, turning a schedule | `PLACE`/`ADD`/`QUEUES`/`CLOCK` in `src/verbs.ts`, the window's doors in `packages/app/src/wire/web-queue.ts`, held by `packages/app/test/wire/away-queue-acts.test.ts` |
| stopping an agent, closing a project | `STOP`/`CLOSE` in `src/verbs.ts`, the window's door in `packages/app/src/wire/web-lifecycle.ts`, the pure reading (`agentLaneOf`, `projectLines`, `projectAble`) in `packages/app/src/away-lifecycle.ts`; a stopped agent comes back by `start`, and a closed project is opened again by `open` |
| **the rest of an agent's own menu** — start, remove, rename, model, account — and **the menu itself** | `START`…`ACCOUNT` in `src/verbs.ts`, the window's verbs in `packages/app/src/wire/web-agent.ts` over its doors in `wire/agent-doors.ts` (the same calls the row's presses make, every name asked again of what the machine offers); the menu is the window's own `menuItems` mapped by `packages/app/src/away-menu.ts` (an item it cannot carry out is `here`, off with why), read at `GET /api/agent/:project/:task/menu` (`src/agent-menu.ts`, cut by `menuFor`, which leaves out a verb not in the table); `MENU_SHOWN` in `acts.js` is the page's copy |
| one agent looked into: the answer, its activity's words | `src/agent.ts` (`agentOf`, `activitySaid`), `AgentOutSchema` in `src/protocol.ts`, `GET /api/agent/:project/:task` in `src/routes.ts` |
| what of an agent's screen may leave the machine | `src/screen.ts` — pure: the bounds, the wrap, the keys, the shapes, the paths |
| **shares: one thing handed to somebody outside by a link** (roam P6) — a task's document or its change, read and commented on by somebody who never paired | the lines and the fold are `@tade/core`'s `shares.ts` (`sharesFrom`, `SHARE_DAYS` 7, `SHARE_DAYS_MOST` 30, `SHARES_MOST` 200), kept by `src/share-store.ts` (`<home>/shares.jsonl`, `0600`, **the token's sha256 only**, expired and revoked swept on open and on every make, one store the window holds — `wire/web-shares.ts`, made in `heart.ts`); the link is `/s#<token>` — **the token in the fragment**, so no log or `Referer` has it — and the reader's page (`next/share.html`, `share.js`, `share.css`: no worker, nothing kept, `sw.js` never answers `/s`) hands it over in `SHARE_HEADER`. **The reader's door** is `SHARED` in `src/shared.ts` (built only where `sharing` is handed over, `routesFor(surface, true)`) and the guard's `reading` layer: `Host`, `Sec-Fetch-Site`, an exact `Origin` and JSON on the comment, and in place of a session the live share its token opens, looked up at **every** request (`shareOf` in `server.ts`, with `shares.enabled` read now) — none is the `404` of nothing, a read-only one `locked` for the comment, and the verdict names the share and no device. **It opens one thing and nothing else**: the task, document and whether its change is shared are the share's, never the request's; a diff only for a path the task's change lists (`changed`); a document's words without its row; a change without its tree. The person's half is `MACHINE`'s `shares` (`POST /api/shares`: a look, `make`, `set` read-only, `revoke`, and a reader's comments `send` through `steer`'s door — `forGuests` in `comments.ts`, every word quoted as material — or `dismiss`, each up to the comment that was drawn). A reader's comments are **one Inbox item a share** (`guest` in `waitingItems`, `GUEST_ANSWERS`, the reader's words its `brief`), on the Desk (`inbox.js`, `inbox-press.js` → `shares.js`'s `guestPress`) and in the window (`wire/decisions.ts`). Share is one press that makes and copies the link — on a document (`doc-comments.js` puts it beside Copy link) and on a change (`tree-screen.js`, changes on), drawn where it was pressed with read-only one toggle and Revoke (`shares.js`, `shares.css`, read on the press); the window's is the agent menu's Share its changes (`Links.share`, at the away view's own origin). Settings › Shares lists every live link with a revoke (`plain-own.js`'s `sharesPage`; the window's under the switch, `sharesLines`). `shares.*` is `never` for widening and `asked` for narrowing (`changeReach`). Tests: `test/shared.test.ts`, `test/desk-shares.test.ts`, `packages/app/test/wire/web-shares.test.ts`, `packages/core/test/shares.test.ts`. **A linked Tade Server keeps them too** (the server half, `tade/1`'s `shares` below): while one that keeps them is linked, a new link opens at its address (`WebSharing.at`, `link-at.ts`'s `shareAtOf`), and a reader there is answered by this same door for that share alone (`carrySharedThere`, tests `test/shared-there.test.ts`) |
| **an agent's dev server, opened from the person's own device** (roam P3): `/p/<project>/<task>/<port>/…` is the address people open, and the page is served **at an origin of its own** — a port Away listens on for that agent and port alone — carried to `127.0.0.1`/`::1`, every method and its WebSockets | `src/previews.ts` (the address, read off the URL as sent; the header has the argument and each door; what crosses each way — Tade's cookies (`isOurCookie`: the away view's and every `PREVIEW_COOKIE`) and token never go, `Host`/`Origin`/`Referer` as `localhost:<port>` would have them, the server never sets one of Tade's names, no `clear-site-data`/HSTS back since a host's cookies and pinning are every port's; `carryPreview`, `carryPreviewUpgrade` with `PREVIEW_ANSWER_MS` until it answers), `src/preview-origins.ts` (`PreviewOrigins`: a listener per agent and port on a port the system hands out, closed when the port is no longer held, past `PREVIEW_ORIGINS_MOST` and with the away view; `previewDoor` picks the door the person came in by — loopback for this machine, the home network's TLS and name, the very address on a `lan` bind, the tailnet's own address with `http://<machine>.ts.net:<port>` straight over WireGuard and nothing in tailscaled — and refuses the public name and any other proxy in words, `PROXIED`, nothing of the port in them; the one-time grant at `ENTER_PATH`, `GRANT_MS`, random and nothing of the away view's cookie or token, spent for a host-only `HttpOnly` cookie; the `Host`, the cookie, the device — paired, not revoked, its passkey login — acting and the port asked again at **every** request and WebSocket; a request with no cookie led back to `/p/…` to be entered again), `PREVIEW` in `src/routes.ts` (acting's table, `steer`, never public, never a share's, matched by `previewRouteFor` whatever the method; only a `GET` makes a grant), the guard's `previews` (`Sec-Fetch-Site` this origin's or `none`, never `same-site` — which is exactly what a preview's own page is, so one agent's page cannot open another's; the scheme by `readScheme`), `upgrade` in `src/server.ts` (the away view carries none: a `404`), a refused navigation led to its agent on the Desk. **Only a port the window says that agent's lanes serve a page on** (`WebPreviews.portsOf`: `devServerPorts` over the lanes' `ports`, a local Tade's alone — `previewsHalf` in `wire/web.ts`). The page's press is the agent menu's `Open preview :<port>` (`menuItems`' `preview:<port>`, `away-menu.ts` → `{ kind: 'page', does: 'preview' }`, `agent-menu.js` opens a tab with no opener, `menuFor` drops it with acting off); the window's opens `localhost:<port>` itself. The worker never answers under `/p/` (`sw.js`). Public-name previews could come back as a wildcard host per preview, as `boxes.previews` is on a Tade Server. Tests: `test/previews.test.ts` (each door, a real dev server and WebSocket on loopback at a preview's own origin), `its menu` in `test/desk-agent-page.test.ts`, `app/test/away-menu.test.ts` |
| **a real shell, or an agent's own screen, typed into from the Desk** (`?v=terminals`; an agent's is its Screen tab, first beside its task) | `src/shells.ts` (what is asked and sent, `carryShell`), `src/shell-follow.ts` (its stream, `GET /api/shell/stream`: a frame is what changed, its id is `record:rev`, so a page carries on from it), the `SHELL` table in `src/routes.ts` (built with acting alone); the window's `packages/app/src/wire/shell-lane.ts` (**which lanes are shells, and `agentScreenOf`: `<task>/agent` is followed and typed into, never closed — stopping is `stop`**) and `web-shells.ts` (keys taken out by `screenWithoutCredentials`, which is told the widths it has had, the row being written and the keys it has shown before). A shell is its lane **and when it opened**, so an act meant for a closed one is `gone`. This machine's lanes alone. The page's `assets/next/shells.js` (pure), `shell-grid.js`, `shell-screen.js`; `scripts/browser-desk-shell.ts`. **On a desk or tablet they are tabs beside the orchestrator** (`shell-beside.js`; `terminalsInDrawer` in `frame.js` reads the coarse pointer, `rail-right` and screen shape), with no entry down the side or in the drawer; a phone and a Duo open the same machine list from Terminals immediately after Tade in the drawer. Phone and Duo classification is `pocketScreen()`'s one answer, from the same coarse pointer, `rail-right` and screen shape as the rest of the page; `terminalsInDrawer` adds only a fine-pointer window no wider than 1100px, rather than a collapsed orchestrator with tabs beside it. A wide fine-pointer window is not a pocket merely because its short edge is small. `terminalsHeld` (`terminal-count.js`) is the one list both read. An open always makes a project's terminal (`openTerminal`), so it is the window's and the orchestrator's too |
| **allowing only a command shown whole** | the page's one rule, `shownWhole` (`src/assets/acts.js`), read by the Desk; the machine asks it again of the device's own snapshot (`src/whole.ts`, `not_whole`). Denying is never refused for it |
| what of an approval's **command** may leave the machine | `src/command.ts` — pure: `shortenPaths` is the one rule for paths (where the task works `.`, Tade's home `~/.tade`, the home `~`, any other absolute path its last name behind `…/`), `commandOut` takes credentials out first (`withoutCredentials`, the screen's own rule) and reads the rest `'whole'`, `commandShown` cuts it to `budget.material` with a count; the window builds it in `wire/web-beat.ts` (`commandsFrom`, the only reader of `PendingApproval.summary` here) and the page draws it in `next/pane.js` |
| when the window reads an agent's screen, and which keys it knows | `packages/app/src/wire/web-lanes.ts` (`Lanes`, `knownKeys`) |
| what a task has been doing, out of the journal | `packages/app/src/away-activity.ts` — pure, an allow-list over types and fields |
| **the Desk, the page at `/`** (`/next` and `/draw` are where it and the old full view were, and lead to it) | `src/assets/next/`: `place.js` (the address), `folds.js`, `work.js` and `words.js` (what is drawn, pure: `test/desk-*.test.ts`), `acts.js` and `work-acts.js` (what may be pressed: a row's, then a queue's and a project's), `list.js`/`pane.js`/`over.js`/`frame.js` (the nodes), `screens.js` (the Projects, a project, the documents and the rest, which take the pane whole — there is no Queue screen: a project's overview draws its queue with `queue-part.js`, and `?v=queue` leads there — a word in `VIEWS` and `PANE_VIEWS`; a new one is read when it is first opened, with all its files asked for together — `later.js`, held by `installable.test.ts`), `boot.js` (the keys, the stream); **the Inbox** is `inbox.js` (what waits on the person and in what order, pure: rows never move under a finger, `seenIn`; **every machine's** — each linked place's agents that ask or failed, the two its tile counts, are rows wearing its tile, `thereRows`, and their card answers there with `place` on the body, only by a verb that place listed, `thereActs`; the phone's pill says `All machines` on it, `pillSaid`) and `inbox-press.js` (its one press a row), with `standing.js` in the pane's place on a wide screen when nothing is open — never a working agent; filtering is the Inbox's filter alone; Settings' first page is `settings-groups.js` and `settings-home.js` (a group or screen nobody placed lands in More, never lost); `test/desk-inbox.test.ts`; its route's `page`, `ofTheDesk` in `installable.ts` (it is never precached), and `scripts/browser-desk.ts` (every size, dark and light: look at its pictures) |
| **the Desk's plain screens** — settings, usage, accounts, devices, notes, extensions, updates, chats, projects, requests, a new agent, queued work, schedules, agent branches, words in files: one drawing of all of them | `src/plain.ts` (what one is, and `plainOut`, which takes keys out of every word), `GET /api/plain/:page` (a person's device alone), one `packages/app/src/wire/web-plain-*.ts` a screen, read together in `web-plain.ts`; `assets/next/plain-screen.js` draws them and `plain-own.js` the two other doors answer (accounts, devices). A new one is a word in `PLAIN_PAGES`, its words in `plain.js` and a reader; `scripts/browser-desk-plain.ts` looks at it |
| **a press on this machine** rather than a task or project (`on: 'machine'`, `machine: 'here'`) | `src/verbs-machine.ts`, `acting.ts`, the window's doors in `packages/app/src/wire/web-plain-acts.ts`. **All a person's alone**, and every setting has its press (`set`): a device past the door is the person at the keyboard; the orchestrator's reach is about a model, and a press is not one. A Tade with no screen answers these pages itself through doors handed over as `AppOptions.plain` and merged by the heart (`heart.ts`) — `tade serve` (`cli/src/commands/serve.ts`), whose Connect answers the authorization URL, and a Tade Server's held Tade (`cli/src/server-tade.ts`), whose Tool servers page begins a sign-in through the server's own door (`signInDoor` in `packages/server/src/acting.ts`, the one the desk's Setup row and the server's own acting use) and whose owner also has the on/off switch through the heart's write path; anybody else sees it disabled with why. Each door method is optional (`PlainFace.tools`): `offeredBy` (`web-plain-tools.ts`) takes a press off the page whose door was not handed over, because a control nothing could carry out is never drawn, and a crafted call at one is refused in words. A custom off MCP server's `Remove` is the closed, owner-only `delete` verb: its first press shows the broker's exact deletion, and only the confirmed second press sends `confirm: true` with the preview revision. The act reads the row and revision again, refuses catalogue-only rows and missing doors, and never deletes an environment variable; the server fallback removes only the asking owner's config entry and per-user grant. |
| **turning a tool on** — the press that starts something, asked for on 3 Dec | `ENABLE` in `src/verbs-machine.ts`: a body names one thing and carries nothing of it. All of it is shown first on a page of its own (`?v=extensions&at=on/<kind>/<name>`), built by `packages/app/src/wire/web-plain-whole.ts` and reached from the switch on its own page (`one/<kind>/<name>`, `web-plain-tool.ts`), which turns one off at once and turns nothing on; `was` is a digest of every word shown (`wholeOf` in `src/plain.ts`), made again from the files at the press. **Where the cleaning would change one character, or which tools it brings is not known, there is no digest and the answer is `at_machine`.** A server's tools are known only from an answer by the same command or address (`declarationMark`, `wholeServers`); one of yours only while its folder is what was loaded (`ExtensionHost.whole`); a template is the very bytes `previewPublish` gives and `publishTemplate` is told to `expect`. Nothing is waited for between that check and the write. Turning off is `TOOL`, which has no body that means on |
| **no passkey for one press** (two doors, decided 16 Dec) | no verb asks one: the door asked it at the login (`proven`). A Tade Server is the same: a browser's session is its passkey login, `passkey_hours` long (`Desk.loginUntil`, `LinkServerOptions.loginUntil`), and `tade/1` has no `prove` frame |
| the automatic review's findings on the Desk, to read | `packages/app/src/wire/web-findings.ts`, `findings` in `src/trees.ts`, `assets/next/tree-findings.js` |
| the conversation with Tade on the Desk | `src/assets/next/`: `talk-lines.js` (the lines held, read back and joined up, and `partsIn`: what comes between two beats), `talk-items.js` (what is drawn, pure), `vlist.js` (a list that keeps only what is near the screen; a new thing in a row needs a `guess` of its height and, if it opens, to be found by `keeps`), `outbox.js` (sent once, in order: one key for as long as a message is here), `composer.js` and `attach.js`, `talk-row.js` and `talk.js` (one node for the screen and the wide column, moved by the stylesheet alone); `scripts/browser-desk-talk.ts` |
| **an agent's screen on the Desk** | `src/assets/next/`: `agent-held.js` (the events held: sorted by `n`, a reset starts again), `agent-feed.js` (the stream, or the asking where there is none), `agent-items.js` (what is drawn, pure), `agent-row.js`, `agent-find.js`, `agent-menu.js`, `agent-work.js` (the list, the helpers, the to-do list, what was sent and is not in the record yet), `pane.js` (what it waits on, the message box and its drafts), `agent.css`; `test/desk-agent*.test.ts`, and `scripts/browser-desk-agent.ts`, where the list never lets go of the foot while words arrive and a slow swipe up is never pulled back |
| **the list a character opens over a box** — `/` today: the skills this conversation can use, then the commands the page carries out | The page: `src/assets/next/trigger.js` (on the first visit: notices the character) and `trigger-list.js`, `.css` (read then: the caret's rule `triggerAt`, narrowing, keys, a screen reader's half). **Another character is another source** in the box's `sources`: `char`, `at` (`start` of the message, or any `word`), `label` and `read()`, which answers `{ rows, note }`. The reads are `GET /api/agent/:project/:task/skills` and `/api/talk/skills` (`src/skills.ts`), cleaned in the window's `wire/web-skills.ts`. **A page sends only words**: `skillFor` looks the skill up again at the act, among that conversation's own (`Workbench.agentSkills`, `Orchestrator.skills`, each over the harness's `WorkerAdapter.skills`), and refuses the message where it cannot go. **No harness runs a skill itself**, so its whole file goes under the words (`withSkill`), and `withoutSkill` takes it off wherever a person reads them (`harnesses/core/src/skills.ts`). In a browser, over both boxes with the keyboard's space gone: `scripts/browser-desk-talk.ts --slash`. Tests: `test/desk-trigger.test.ts`, `test/skills.test.ts`, `packages/app/test/wire/web-skills.test.ts`, `packages/harnesses/core/test/skills.test.ts` |
| **dictating into a box with the keyboard down** — the microphone beside Tade's box and an agent's | `src/assets/next/mic.js`: the browser's own speech recognition (`SpeechRecognition`, `webkitSpeechRecognition`), no audio to the machine and no route; tap to listen, tap to stop, the words after what is typed (`joined`), never sent by it and stopped by Send, typing or another agent. No recognition, no press. The microphone is allowed on the Desk's document alone (`Route.hears` → `headersFor`'s `permissions-policy`), every other answer `microphone=()`. Tests: `test/desk-mic.test.ts`, `the microphone` in `test/server.test.ts` |
| **what was typed to Tade or to an agent on the Desk and not sent**, kept in the browser past the page | `src/assets/next/unsent.js` (a draft and the waiting messages by conversation, under one `localStorage` key and one pairing; words, and of files only how many), read back by `talk.js`'s `restore` once the device is known; `src/assets/unsent.js` (`forgetUnsent`, which both pages call when a session is over); `outbox.js` writes and drops each one, and for an agent `boxesOf` does: its message box and its question's other words (`pane.js`) and what is said of a line (`tree-line.js`), each a name from `boxName`, which begins with its row's key, and all under it goes with its agent; no answer says `MAYBE_WENT` and is never sent again by itself; `UNSENT_IS_KEPT` says it; `test/desk-unsent.test.ts`, `closed` and `signedOut` in `scripts/browser-desk-talk.ts`, `unsent`, `unsentAnswer` and `signedOut` in `browser-desk-agent.ts`, and `keptLine` in `browser-desk-trees.ts` |
| **the documents agents wrote**: the list, one whole, its pictures | `src/documents.ts` (the routes), the window's `wire/web-documents.ts`; read in bounded pieces, keys cleaned out of each. **A phone's app reads the same over `tade/1`**: the reads `documents` (one project's page, waiting first) and `document piece` (`place.ts`'s `DOCUMENT_READS`, shapes in `@tade/protocol`'s `documents.ts`) are answered by `wire/document-reads.ts`'s `documentReads` over this very half (`documentsFor`), from a laptop's `Away.readsHere` and a Server's held Tade alike, under the welcome's `documents` — and the files beside them nobody handed over, marked `loose` and read only, for a device whose hello says `looseDocuments` (`documentsAskOf`); a Server asks the project's grant at every one (`ServerActs`' `sees`). Tests: `test/documents.test.ts`, `packages/app/test/wire/web-documents.test.ts`, `test/reads.test.ts`, the server conformance suite |
| **deciding about a document** (answer, approve, nothing follows) | the project verb `decide` (`verbs.ts`, `acting.ts`) and the window's `wire/web-decide.ts`, which records it as the person's own, as `tade_document_triage` does; `was` is the document's revision, so one written again is refused. Test: `packages/app/test/wire/web-decide.test.ts` |
| **paths shown to the person's own devices, and a file opened from one** | `shownUnder`/`withShown`/`hidePathsIn` in `src/fields.ts` (carried in the roots, so every cleaning thread agrees), `pathsShown` and `opened` on `ServerOptions` — set by a local Tade's `wire/web.ts` only (`client.scope === null`), never a Tade Server's held one; what a local Tade relays to a server's desk is elided again (`web-place.ts`). The three `/api/open/*` reads (`src/opened.ts`: `opensAt`, `sensitive`), the window's `wire/web-opened.ts` (`allowedPath`: `realpath`, inside an open project, a worktree or a project's documents, no sensitive name, `O_NOFOLLOW`); the page's `next/file-links.js` (linked after markdown draws, `afterMarkdown`) and `next/file-view.js` (a document opens its own view, a picture the picture viewer). Tests: `test/paths-shown.test.ts`, `packages/app/test/wire/web-opened.test.ts` |
| **documents on the Desk** | `src/assets/next/`: `docs.js` (reading, pure), `docs-pane.js` (one document and its choices: one line on a small screen until wanted), `docs-screen.js` (the list, undecided first), `docs.css`; a queue row that waits for one is approved by `queueActs` (`work-acts.js`). `test/desk-docs.test.ts`, and by hand `scripts/browser-desk-docs.ts` |
| **how a Markdown document is laid out**, wherever one is read: the document pane, a file, a share link, the server's Shared | `src/assets/next/doc-page.js`'s `docPage` and its `doc-page.css`, read with the first document: title, lead, contents beside or folded by the width it was given, tables of three columns or more as labelled blocks when narrow, and lines wrapped by hand joined (`settled`, handed to `markdownIn`; **a reply hands none and keeps its lines**). Tests: `test/markdown-client.test.ts`, `test/desk-docs.test.ts`; pictures: `scripts/browser-desk-docs.ts --look=doc-contents --look=doc-menu --look=doc-file` |
| **the documents gallery and a film's player** | `doc-tile.js` draws each document small as itself: Markdown in its template, an `.html` or `.svg` in a closed frame that runs nothing (its words where it has none to draw), a film stopped early on; one far from view is let go. A row's title is the one handed over, else the file's own, else its name (`titleOf`, `web-documents.ts`), and `q` searches titles and names before the page is cut. A film (`doc-preview.js`) is `/api/document/film`, a part at a time (`rangeOf`: 206, or 416) and streamed, never held whole; the words beside it (`.vtt`, else `.srt`) are `/api/document/captions`, 204 where there are none. Tests: `test/documents.test.ts`, `test/desk-previews.test.ts`, and by hand `scripts/browser-desk-docs.ts --doc=<film>`, which plays and jumps in it |
| **an `.html` document whose own scripts run** | `/api/document/page?run=1`, asked for by the document pane alone (never a tile, a share link or `tade/1`) after `/api/document/scripts` said `on`. `src/document-run.ts` makes the page and its walls, `src/document-origin.ts` serves it once at an address of its own with no login, and a page of ours round it (`runningAround`) lets its frame go nowhere else. The setting is `documents.scripts`; one with anything cleaned out of it as a key answers `keys`. **A wall is changed only with its way out in `scripts/browser-doc-scripts.ts`**, which tries each with and without it in Chromium and WebKit; the links half is a list and not a wall, so a new way to make or follow a link is a new line there first. What the frame says is the page's word: `tade` is matched against names Tade knows and nothing else is believed. Tests: `test/document-run.test.ts`, `test/documents.test.ts`, `test/desk-docs.test.ts` |
| **comments on a document's passages, sent to the task that wrote it** | `src/assets/next/doc-comments.js` (and its own `doc-comments.css`), read when a document is first opened (`docs-pane.js`'s `noted`): a selection inside the document's words offers Comment on this passage; the words are kept as a draft under `boxName(<its agent's row>, 'doc', <name>, <passage>)` (`unsent.js`, as a change's line comments are), listed over the document with Take it out, and Send all sends them as **one** `annotate` (`annotateOf`: each passage as it was selected, `passageOf`, and its words; past `PASSAGES_MOST`, `PASSAGE_MOST` or `ANNOTATE_MOST` the press is off and says by how much), clearing only what went. Not offered where the task has no row. The verb is `ANNOTATE` in `src/verbs.ts`, offered as `steer` is while its agent runs and, where it has stopped (finished work too), as `how: 'reopen'` (`ableOn`'s `reopens`); the window's half `packages/app/src/wire/web-annotate.ts` finds the document in the journal again, refuses a writing other than the one the page showed (`written`), and says all of it with `comments.ts`'s `forDocument` — a passage quoted as the person's selection, never as the document's bytes — through `web-send.ts`'s door (below). Tests: `comments on its passages` in `test/desk-docs.test.ts`, `packages/app/test/wire/web-annotate.test.ts` |
| **a project's work**: what it changed, its commits, checks with their whole logs, reviews, files — of a task or of the project | `src/trees.ts` (every kind's strict ask and its answer, `NOTHING`, `pieceFrom`/`pieceUpTo`: a big text is cut at a line's end with a stretch either side, so a key across the cut is still cleaned out); `/api/tree/:kind`; the window's `wire/web-trees.ts` (which tree, every read with a deadline and so many at once), `web-reviews.ts` (the forge, kept a little while). A new kind is a row in `WANTED` and in `NOTHING`. Tests: `test/trees.test.ts`, `packages/app/test/wire/web-trees.test.ts`, `web-reviews.test.ts` |
| **running the checks, overruling a red one, merging** from a device | the verbs `check`, `overrule`, `merge` in `src/verbs.ts`, `was` is `checksRev` or `reviewRev`; the window's `wire/web-finish.ts`. A run is started and answered before it ends; an overrule leaves the check red; a merge reads the setting first, then the review again, and hands the forge the commit that was read. Tests: `packages/app/test/wire/web-finish.test.ts`, `runs-asked.test.ts` |
| **writing a comment on a review, or a reply in one of its conversations** — sent only by the person's own press | the verb `comment` in `src/verbs.ts` (no passkey of its own: the door asked it at the login; a Tade Server asks one for these very words, `PROVED_ON_SERVER`); `was` is `sayRev` in `src/trees.ts`, which a posted comment moves. `wire/web-finish.ts` reads the review again, checks the conversation is one of that review's and who the forge says Tade is, then runs `review_say` with `as`. **Only the forge's own yes or no is an answer**: anything else is `Unsure` (`acting.ts`), answered `unsure`, and its key never runs again. The page's half is `next/tree-say.js`, read when Comment or Reply is pressed: the box, then all of it shown back, then one press (never a script's: `isTrusted`). What is typed is kept in memory alone; where it is not known whether it was posted there is no press for those words until the person says they looked. Text from the forge is drawn with `textContent`. Tests: `web-finish.test.ts`, `test/acted.test.ts`, `test/passkey-routes.test.ts`, `test/desk-trees.test.ts`, and `commented` in `scripts/browser-desk-trees.ts` |
| **a project's plan on the Desk** (`?v=plan&j=`) | the steps, waits and counts are the TUI's: `packages/core/src/plan-layout.ts`, copied to the page by `node packages/web/scripts/plan-layout.ts`. `src/assets/next/plan-picture.js` draws it (a queued task's chain too), `plan-screen.js` is the screen, `plan.css`. `test/desk-plan.test.ts`; `packages/app/test/plan-page.test.ts` holds page and TUI to the same rows; by hand `packages/app/scripts/browser-plan-page.ts` |
| **a project's work on the Desk** | `src/assets/next/`: `trees.js` (the words and the two readers), `tree-files.js` (a change's files, and a text in pieces; a change is one column on a phone and side by side on a wide screen — `WIDE`, `splitRows`, drawn again when the screen turns), `tree-checks.js`, `tree-reviews.js` (and the merge), `tree-screen.js`, `review-rows.js` (the reviews in the list), `tree.css`; the address's `j`, `w`, `wm` and `at` (`place.js`). `test/desk-trees.test.ts` over `test/desk-trees-world.ts`, and by hand `scripts/browser-desk-trees.ts` |
| **an agent's open questions on the Desk** | `src/assets/next/asking.js`: one question with one choice is answered by its button, several are picked and sent as one message, each with a box for other words, which are kept by the question's `call` until it is answered, cleared or gone (`ends` in `agent-work.js`, which says nothing where it cannot tell). All of it is the `steer` verb, so nothing new may be done. A plan is answered in the box below |
| words sent as they are written, between two beats | `src/parts.ts` (a part moves no revision and may be lost; the next delta is whole), `Streams.part`, `talkMoved` in the window's `wire/web.ts`, and `PLACES` in `talk-lines.js`: an agent's words are one more `in` and one more row there |
| **a line of a file or a change told to its agent** | `src/assets/next/tree-line.js`: `pickLines` (a listbox of the lines, with the arrows and Enter; a tap that missed is put right by Line above and Line below), `lineDialog`, and `lineSaid`, which is what goes in the box; drawn by `tree-files.js` where `tells` is set (its own agent, where `steer` may be pressed), put there by `ctx.tell` and the pane's `put`, and never sent by any of it; `told` in `scripts/browser-desk-trees.ts` |
| **comments on the lines of a change, sent to its agent** | `tree-line.js` again: Add as a comment keeps the words under `boxName(<agent>, 'comment', lineSaid(…, ''))` (`unsent.js`, so they outlive the page as a draft does; `boxesOf().under` lists them), `commentsBar` draws them over the tree's screens with Take it out, marks their lines `is-said`, and Send all sends all of them as **one** `review` act (`reviewOf`: each one's place read back by `placeOf` and its words — never a line of source; past `REVIEW_MOST`, `COMMENT_MOST` or `REVIEW_WORDS_MOST` the press is off and says by how much), clearing only what went. The verb is `REVIEW` in `src/verbs.ts`, offered as `annotate` is (`ableOn`); the window's half `packages/app/src/wire/web-review.ts` asks git again for each file's hunk (the change as the page measured it, or the commit's) and says it with `comments.ts`'s `forAgent`, the window's own Send's words, through `web-send.ts`'s door. Tests: `comments on lines` in `test/desk-trees.test.ts`, `packages/app/test/wire/web-review.test.ts` |
| **Send all to an agent that has stopped** — finished work included — opening it again where it left off with the comments as its message | `packages/app/src/wire/web-send.ts` (`sendTo`): `steer`'s door while a run takes messages; otherwise `Agents.tellReopening` (`reopenAgent`, then the words — never a start carrying them), the window's own Send's door too. **Only an agent told something before** (`toldAnything`, read off the journal at the act; `toldOf` on the beat may only say less): never told, it is `untold` and a `NotOffered`. Not where opening is another act's (`reopens`: queued work, an unapproved request from outside). The page says it before the press (`tree-line.js`'s `reopens`, in the `draftsBar` a document's comments share, off `how: 'reopen'`, a `HOWS` word of the away view's own). Only a paired device reaches either verb — a share's reader meets a `401` (`test/shared.test.ts`), and a reader's comments reach the same door only by the owner's Send to agent (`wire/web-shares.ts`'s `send`), never by a reader's comment alone. Tests: `web-shares.test.ts`, `packages/app/test/wire/web-annotate.test.ts`, `web-review.test.ts`, `comments-documents.test.ts`, `comments.test.ts`, `opens a stopped agent` in `app/test/away.test.ts` |
| **the page of one queued task** | `next/queued-page.js` (`queuedView`, pure; read by `queued-later.js` with Settings' sheet) off the queue row: `waitsOn[].finishedAt`, `needs`, `notBefore`, `runs`, `rev`, all optional. Its words are the plain page `queued` with `at` a task's id, read again when `rev` moves and never put in the snapshot. A linked device gets the same as `GlanceQueued.page`, behind `queuedPages`. `test/desk-queued-page.test.ts` |
| **a file edited in the page** (the menu's `editor` item opens its Files) | the read is the tree kind `source` (`src/trees.ts`: `sourceOf`, `blobOf` — git's blob id of the bytes, `lineEndsOf`; all of a text file up to `SOURCE_MOST`, or why not: `binary`, `too big`, `line ends`, and `kept here` where `cleanPiece` would take anything out or `placesOnly` would shorten a place — then nothing of it crosses); the write is the project verb `save` (`SAVE` in `src/verbs.ts`, the one verb with a body past `BODY_MAX`, `Verb.most` → `Route.most` → `door`), `was` the blob's id; the window's half is `packages/app/src/wire/web-save.ts` (the tree asked again, `within` and `O_NOFOLLOW`, the blob compared before and again just before a rename over it, its mode and `\r\n` kept, one save of a file at a time). The page's `next/tree-edit.js` (read when Edit is pressed: kept by the file while the page is open, a refused save keeps the words and says the file moved). Tests: `packages/app/test/wire/web-save.test.ts`, `test/save.test.ts`, `a file edited in the page` in `test/desk-trees.test.ts` |
| **the branch of an agent with a folder of its own, renamed or pushed** (`?v=branches`) | `packages/app/src/wire/web-agent-branch.ts`, the `branch` verb with a `task` (`rename` alone): `git branch -m`, and the new name in the journal as `task_named`, or it is put back. Refused where it is pushed (git's own refs, then each remote asked at the press; one that cannot be asked is a no), has a review, queued work begins from it, or `taskFolderOf` (the rule status finds a task by) would not find this task by the new name. The same page's `push` verb pushes that branch, never forced |
| **a picture the person sent to an agent**, drawn in its work | `src/sent-picture.ts`, `GET …/work/picture/:id` (the event's number and which of its pictures, with its record: never a path), `pictures` on a `sent` event; the window's `packages/app/src/wire/web-sent-pictures.ts` looks it up in the agent's record and sends only a file `promptWithImages` wrote for that agent (`keptPicture`): no link of either kind, and a picture by its first bytes. `test/sent-picture.test.ts`, `pictures` in `scripts/browser-desk-agent.ts` |
| a picture or a file handed to Tade | `src/handed.ts` (the two routes), the window's `packages/app/src/wire/web-files.ts` (kept in Tade's home, with a limit) |
| live reload while working on the page | `src/reloading.ts` — only a listener running from the repository (its own module is a `.ts`; the tarball's are `.js`; `liveReloads`, no switch: the person asked to see an away change without restarting Tade) watches `src/assets/` **recursively** (a plain watch on macOS hears nothing under `next/`), and once it has been quiet for `QUIET_MS` reads it again **as a whole shell or not at all** (`Files.refresh`, `wholeShell` — that, not an opt-in, is what keeps an agent's half-saved edit off the phone), so `/sw.js` is new bytes, then sends every stream a `reload` frame (`Streams.reloadAll`). The page asks its worker for the new shell (`install.js`'s `shellChanged`) and takes it by itself where nothing is typed and no menu is open (`switch.js`'s `untouched`), otherwise a bar; it also asks every `LOOK_EVERY_MS` and when looked at again, because a home-screen app is seldom navigated. Nothing reloads the server: under live reload a change to its own `.ts` (`isServerCode`), and **always a new `version` in the root manifest** (`app/src/wire/own-version.ts`, once a minute on the beat, told once per version), sends every page a `restart` frame naming the version (`Streams.restartAll`). **Never an ordinary commit**: agents commit to Tade's checkout all hour, so `own-code.ts` (any package's `src/`, a `package.json`, the lockfile) is only the strip's reload and `tade_updates`' `reloadOwed`. The frame puts up the page's restart bar (`src/assets/restart.js`), put away per version on the device (`next/restart-hidden.js`, one `localStorage` key) until a newer one; its press is `MACHINE`'s `restart` — Tade started again from the phone, below |
| what a file costs on the wire | `src/files.ts` — brotli, then gzip, for text, each encoding its own etag; `test/installable.test.ts` bounds the compressed bytes far over what they are (1 MiB for the first visit, 4 MiB for the install), for something large that got in by accident: growth is fine, so never trim to fit |
| **how much of a list goes out**: all of it — every task, queued piece, plan, workflow, run, request (with its words), finding and note a device reads, and no line anywhere saying the rest is elsewhere | `BUDGET` in `src/page.ts` (every list `WHOLE`; `chat` the one stretch, read back on scroll); `pageOf` keeps the cap-and-count shape for a finite `most`. A count on a page is a count of what it holds |
| an icon | `src/assets/icons.js` (a `<use>` of the sprite in `next/index.html` — the parser puts it in the SVG namespace, so no module spells a URL) |
| what the window hands the projection each beat | `packages/app/src/wire/web-beat.ts` |
| adding to a task's context | `packages/workbench/src/context.ts` |
| what has to be true of an **act** | `src/acts.ts` — pure, and `test/acts.test.ts` runs the cross-product |
| the act's own sequence, claim to receipt | `src/acted.ts` — no sockets, so a replay, a restart and an altered payload are each one line of setup |
| idempotency, and what a repeat is answered with | `src/receipts.ts` — `<home>/web-acts.jsonl` |
| what the window hands the listener | `src/serving.ts` — the contract; `src/server.ts` is only the listener |
| the live stream's protocol | `src/stream.ts` — pure: the cursor, the ring, the resume rule, the frames, the budgets |
| who is listening, and what they are sent | `src/peers.ts` — pure, over a `Sink`; the caps, the fan-out, the backpressure, the stall |
| what a request *is* | `src/request.ts` — reading an `IncomingMessage`, and every bound on one |
| what a request must satisfy | `src/guard.ts` — pure, and `test/guard.test.ts` runs the cross-product |
| a route only this machine may reach (`MACHINE`'s, and the pages that connect a source) | `Route.here` — `allowed` answers it the `404` of a path nobody built anywhere but `thisMachine`, unless a paired device asks (the next row) |
| **a paired phone asking a `here` route** — every route of `MACHINE`, and the connect page with its presses | every `here` route: `allowed` lets one through off this machine's door for any session and asks it a trusted origin and the passkey, whatever it needs, and nobody without a session meets the `404`; a connect page or press off the door is asked the whole session path instead of `connecting` — the page carries the session's token (`TOKEN_META`) for its presses. `test/theirs.test.ts` is the cross-product (`THEIRS` names `MACHINE`'s four), `test/public.test.ts` the same over Caddy's socket |
| **the pages that connect a source** (`/connect`, a press per step, where the source sends the browser back) — GitHub's alone (`CONNECT_SOURCES`), which makes the App the forge reads as; Slack and Linear are a Tade Server's own setup | `CONNECTS` in `src/routes.ts` (`Route.connects`, `source`), the guard's `connecting` layer, `src/connected.ts` (`ConnectStates`, `carryConnect`, `pressed`, `connectHere`, `ConnectAnswerSchema`), `src/connect-page.ts` (the HTML and `PAGE_CSP`), the fold in `@tade/core`'s `connect.ts` (`CONNECT_FLOWS`), the window's half in `packages/app/src/wire/web-connect.ts` |
| **Tade started again from the person's own phone**: the restart bar's press, and `tade_reload` asked from it | `MACHINE`'s `restart` (`POST /api/restart`, `here`), `src/restarted.ts` (the body names the lanes the device was told would stop; a different count is answered with the count and nothing done, so ending work is a second press on a number somebody saw); the window's half in `packages/app/src/wire/web-restart.ts` (`reloadWindow` a moment after a `web_did`; the count is `reloadStopsOf`, the window's reload panel's own fold, with a face or without). **`tade serve` restarts as its service**: under the unit `tade host service` wrote — read off its own cgroup, never `INVOCATION_ID` — its reload is `systemctl --user restart --no-block tade.service` (`cli/src/commands/serve-restart.ts`); started by hand it re-execs in place (`cli/src/serve-again.ts`): the new code is asked whether it starts (`serve --starts`) while the old one still answers, and a start that fails after that is tried again with a doubling wait, its reason said in the conversation once it is up. `NO_WINDOW` is only for a Node with no `execve`. Run from the repository, `follow-commit.ts` does the same reload when a new commit changes Tade's code (`surfaces.window.reload_on_commit`). **`tade_reload` from that phone is the same press** (`Updates.reload`, `UpdatesDeps.arm`): where lanes would stop, a paired device's arm (`theirs`) gets the count said in the conversation (`stopsAndComeBack`) and the reload, never the panel at a screen it cannot reach; the keyboard gets the panel |
| **The orchestrator signed in from the person's own phone**: `/login` on the away line, carried out rather than pointed at the machine | `MACHINE`'s `orchestrator sign-in` (`POST /api/orchestrator/sign-in`, `here`), `src/signing-in.ts` (five things a body may ask — look, start, type a line, press one of `SIGN_IN_KEYS`, cancel — each answered at once with what is held; `signInLink` reads the link across wrapped rows); the window's half in `packages/app/src/wire/web-sign-in.ts` over `sign-in-lane.ts` (the harness's own sign-in with `{ browser: false }` in a lane nobody's task owns, its screen read on the beat only while somebody looks and cleaned by `cleanScreen`, whether it ended read every beat so a finished sign-in restarts the orchestrator with the phone put away; nothing typed is journaled); the page's sheet in `src/assets/sign-in.js`, opened by `talk.js` for a full-access session. Any other device's `/login` is `LOG_IN_IS_HERE` |
| **this machine's accounts, from the Desk's Settings › Accounts** | `MACHINE`'s `accounts` (`POST /api/accounts`, `here`), `src/accounts.ts` (a look or one press, strict bodies, bounded by `accountsAnswerOf`); the window's half in `packages/app/src/wire/accounts-here.ts`, held by the heart so `tade serve` answers it too — the workbench's own acts, a `web_did` per press and never a key. Signing an account in is the harness's own, run at the machine (`tade accounts`); no away route drives it |
| the public listener: Caddy's socket, its directory, the PROXY header | `src/listeners.ts` (every socket one server listens on, `dirSeen`, `answering`), `src/proxied.ts` (the header read before HTTP, `peerOf`), `src/proxy-protocol.ts` (pure: what the bytes are), and `public-listener.ts` in `@tade/core` (the directory, the socket, `caddySite`, what a health look says); `test/public.test.ts` is all of it over a real socket |
| a **webhook delivery** (`POST /hooks/<source>`) — **a Tade Server's door, never this listener's** (`routes.ts` builds no `/hooks` path) | `hookSourceOf` and `HookDoor` in `packages/server/src/server.ts`, which uses `src/hooks.ts` (pure: each source's signature and window, the address) and `src/hooked.ts` (`HookDoor`, `WebHooks`); the held Tade's half is `packages/app/src/wire/doorbell.ts` (`hooksFor`, handed over by `wire/web.ts` and held by `Server.holdHooks` from `cli/src/server-tade.ts`). `test/hook-door.test.ts` is the door alone, `packages/server/test/hooks.test.ts` the server's. What a delivery may do is `add-intake-source`'s |
| the public listener's health: the certificate, Tade behind | `packages/app/src/wire/web-public.ts` (`PublicHealth`, on clocks of its own), `@tade/workbench/certificate` (one handshake), `tade host caddy --check` (`packages/cli/src/commands/host-caddy.ts`) |
| whose a reading is | `src/reach.ts` (`Reach` is the device and nothing else: every device reads everything), `src/surface.ts`'s `reachOf` |
| what kind of act a route is | `SCOPES` in `src/surface.ts` — never a list a device holds; which table a setting builds it in, and whether the guard asks it what an act is |
| a device paired in the clear | `clear` on the `paired` line and on `Device` (`src/devices.ts`, `wasClear` for a line an older Tade wrote): its credential crossed a network anybody could read, so the guard answers its acts `locked` for ever |
| the credential | `src/sessions.ts` — a page's cookie, and **a native client's `Authorization: Bearer`** (`bearerIn`): the `tade/1` session its device key minted, looked up at every request through `WebLink.sessionOf` at the door it was minted at (`bearerNow` in `server.ts`). The guard asks it no `Origin` and no CSRF token on a verb (nothing attaches the header by itself) and lets it reach **a verb and nothing else**; a request carrying the header is never read for a cookie. `POST /v1/act` is the protocol's one-shot act for a notification's action. Tests: `test/bearer.test.ts`, `away-link.test.ts` |
| **a phone's app pushed over `tade/1`**: its APNs token, its push-to-start token and each Live Activity's update token | the `push` frame (`@tade/protocol`'s `push-tokens.ts`, capability `pushes`, phones only, no device in any ask) is kept by `WebPush.asked` (`wire/web-push.ts`) as `registered`/`live`/`unlive` lines in `web-pushes.jsonl` under the asking device, dropped by `forgot` and refused by `sendable`/`liveSendable` once it is revoked. A laptop's `AwayBackend.push`; a Server's `Pushes` (`server/src/pushes.ts`), held by its Tade (`server-tade.ts`, `pushesThere`, the server's linked phones read every beat). Live Activities are `live-out.ts` (**`LIVE_SAYS_NOTHING`**: the summary is counts and a mark, an agent's update its mark, since and — with `push_details` — the clause; never a name, so only the summary is started by a push) and the beat in `wire/web-live.ts`. Tests: the server conformance suite, `test/live-out.test.ts`, `test/apns-out.test.ts`, `app/test/wire/web-push.test.ts` |
| **the push relay** (`push.tade.sh`), which sends for a Tade with no Apple key of its own | `packages/push-relay` (a Cloudflare Worker) over the shapes in `@tade/protocol`'s `push-relay.ts`; `CONTRACT.md` there first, whose tables `test/contract.test.ts` holds to the shapes and its pushes to `live-out.ts` and `apns-out.ts`. Nothing in Tade sends through it yet. **Nobody but its owner deploys it or sees its secrets** |
| **a phone's enclave key standing in for the passkey** (decided 26 Dec) | off a laptop's own door, `away-link.ts`'s `doorAt` makes the signature the login: only a `phone` with a P-256 key (`standsIn`) mints, its session lasts `passkey_hours` from the signature (`DoorAt.lasting`), and `proved` is when it signed, for that device alone. The key is bound at the Approve pressed at the machine — the first pairing's proof — and never swapped from away; revoking ends its sessions. Every other key is told `login_lapsed` there. Tests: `packages/app/test/wire/away-enclave.test.ts`, `packages/protocol/test/doors.test.ts` |
| **a device's passkey**: the login, the two routes, checking an answer, the page's login screen | `proven` in `src/guard.ts` (the eighth layer), `LOGGING_IN` in `src/routes.ts` (all an unproven remote session may ask); `login` in `src/assets/next/boot.js` and `mustLogIn` in `src/assets/passkey.js`; `src/passkeys.ts` (the challenges, `ENROL_MS`, what a device is offered and told — `passkeyStanding`); `src/passkeyed.ts` (the two routes, in order); `src/webauthn.ts` and `src/cbor.ts` (an answer, checked); the `passkey` and `proved` lines in `src/devices.ts`; `src/assets/passkey.js` (the bar and its press); `passkey_hours` in `@tade/core`'s `away.ts` |
| the device list | `src/devices.ts` — `<home>/web-devices.jsonl` |
| the headers and the content policy | `src/headers.ts` — Trusted Types on, one policy (`tade-worker`, `install.js`'s `workerURLs`) that makes `/sw.js` alone; HSTS is Caddy's (`caddySite`), which ends TLS; `test/trusted-types.test.ts` |
| what a refusal says | `src/errors.ts` — and what the **page** draws for one is `src/assets/trouble.js`: a title and a fix per kind, never the body's own text, drawn by `ui.js`'s `problem`/`answerIn` (red, an icon, one press). A new kind there is a row here or `trouble-client.test.ts` fails |
| the config | `surfaces.web` in `@tade/core`'s `away.ts`, read only by `surfaceOf`; `awayProblems` says any key that is on and cannot mean what it says |
| the sentences that may never get comfortable | `packages/core/src/away.ts`, re-exported by `src/surface.ts` |
| the browser's files | `src/assets/` — `.html`/`.css`/`.js`/`.png`/`.webmanifest` only, **never `.ts`** |
| what an installed shell is, and its version | `src/installable.ts` (the version, the prelude, the names), `src/assets/sw.js` (the worker) |
| the page's half of installing | `src/assets/install.js` (register, update, forget) |
| what a device may keep **of the work** on its own disk, for opening with nothing to ask | `src/assets/offline.js` (the allow-list, the store, the screen) — unsent words are the other thing kept, and have their own row above |
| the icons and the manifest | `scripts/icons.ts` — **generated**; `test/icons.test.ts` decodes the committed PNGs |
| the frame: sidebar, bars, panes | `src/assets/next/frame.css`, `src/assets/next/frame.js` |
| which controls a screen offers, and what each sends | `src/assets/acts.js` — pure; `controls.js` builds the nodes |
| what a figure says | `src/assets/figures.js` — money, tokens, ages, plan bars |
| what a state looks like | `src/assets/glyphs.js` — glyph, word and tone, never colour alone |
| what an agent's state is | `markOf` in `@tade/core`'s `mark.ts` — the window's own rule, computed over its panes and carried on each row as `mark`; the page draws it and derives nothing. `finished` is `Live`'s whole-journal fold, never `live.events` |
| the Agents list's **Hide finished**, its row menus and closing the project's finished agents | `next/agents.js` and `agent-lifecycle.js`: all agents shown by default, one remembered switch (including merged as finished), the open agent kept visible, as in `tasksOf`. Closing lists the exact agents and confirms before sending their existing `remove` acts one at a time. The row and the agent header both open `agent-menu.js`; queued removal goes through `Queue.removeQueuedExactly` and the same removal as the terminal queue menu, not through stopping an agent |
| the delta merge and the selectors | `src/assets/store.js` |
| **how tall the page is on a phone** | `src/assets/room.js`: `--room` above the keyboard, and `--glass`, the screen's height where iOS laid a home-screen app's page out a status bar short of it. **Judge that gap only by the root's `clientHeight`**: iOS moves every other height in answer to the page's own, and the page jumped without end. What is as tall as the screen is `var(--tall)` (`desk.css`), never `100dvh`, and what is held to its foot is the body's (`absolute`) or `calc(0px - var(--under))`. `test/room-client.test.ts`, and `scripts/browser-desk-talk.ts --turned` |
| the browser, a11y and visual harness | `scripts/browser-desk.ts` and `browser-desk-*.ts` over `desk-harness.ts`, with `test/browser-plan.ts`: every screen at eight sizes, light and dark, nothing cut, nothing under a camera band, axe; pairing, old addresses and the kept copy in `browser-desk-door.ts` |
| **where a head starts on a phone, and which way a Duo stands** | `--head` (`desk.css`): at the inset with nothing more over it, never inside it on a phone (iOS keeps those taps), and a bar over a head keeps it instead (`phone.css`). A Duo is told by its screen's shape (`foldScreen`, `frame.js`), since iOS says no segments and no insets there and may still name the other display after a fold; `has-brow` (`aside.js`) stands the head beside its status pill. `scripts/browser-desk-top.ts` folds it, opens it and types |
| **which machine you are on, and who you talk to there** (the desk's rail, the phone's drawer) | one `.machine` box for a machine and what belongs to it, `on` drawn on the box. `machineTades` (`next/talks.js`) is the listing rule, **counted per machine**: orchestrators are listed only where there is more than one, and another machine's only one is a press in the box (`talkPress`, `next/rail.js`). **A machine's press always lands on its agents** (`chosenPlace`, `next/machine-at.js`), and **an orchestrator's is its tab in the panel with the cursor in it, never a page** (`talkOn`, `next/boot.js`): on a desk only ⤢ makes the conversation whole, an old `?v=tade` link is the agents with the panel open (`history.state.behind` tells them apart), and a script wanting it whole calls `toTalk` (`scripts/desk-harness.ts`). A phone has no panel, so there Tade is its own tab. `test/desk-machine-at.test.ts`, `test/desk-rail-threads.test.ts`, `test/desk-phone-drawer.test.ts`, and by hand `scripts/browser-machines.ts` |
| **where the orchestrator's panel stands** (the bottom, the right or the left) | `next/sizes.js` keeps `dock`, the strip's height `orch` and the side's width `orchw` under one key, and `roomIn` says what each may be; `next/dock.js` puts `tade-side`/`tade-left` on `<body>` where `SIDE_FITS` holds, and everything drawn off them is in `frame.css` and `talk.css` (the panel is one node wherever it is). The drag and the menu are `next/dock-move.js`, read after the first visit. A new region or full screen is looked at beside all three: `scripts/browser-desk-dock.ts`, by hand. Tests: `test/desk-dock.test.ts`, `test/desk-sizes.test.ts` |
| **the README's pictures of the page**: the Desk at a desk and on a phone | `PAGE_REEL` in `packages/app/scripts/pictures.ts` over `packages/app/test/screens/scenarios/away-page.ts`; the page booted with no browser in `scripts/still*.ts`; held to Chromium by `scripts/browser-stills.ts` (`pnpm screens --page`). **A change that shows on one of those screens redraws them in the same commit** (`pnpm screens --assets`, or `pictures.test.ts` fails) — the `redraw-the-pictures` skill has the rest |
| the listener's lifetime, the beat, the pairing panel | `packages/app/src/wire/web.ts` — `follow` brings it up, down, or up again as a setting it was built from changes (`web-follow.ts`, `builtFrom`). It is the heart's (`heart.ts`): opened by `Heart.begin` and beaten on its beat, so `tade serve` listens and sends notifications with no screen, and only its pairing panel and `Copy` are a face's |
| what the window hands it | `packages/app/src/away.ts` — pure: `Workspace` in, the collections out |
| what the panel draws | `packages/app/src/panels/away/{state,view,cards}.ts`, with six goldens in `test/screens/scenarios/away.ts` — and the Away page of Settings draws the same lines under its switch (`awayLines`, `codeShownOn`), never a second copy. Two address cards come first: **This laptop**, at the localhost URL and port actually bound, with Open/Copy and no pairing or passkey; **Phone & other devices**, at the runtime Tailscale HTTPS name (or its fallback), with the pairing QR/link and passkey said. Optional localhost pairing stays on the laptop's card. A device at the door is a card **above** the code, then the devices and controls. A device is its name, where it came from (`whereFrom`'s words, never only an address), its passkey and a revoke — nothing to tick, because every device is the person's own |
| **the away view's own devices and codes from the Desk's Devices screen**: a look, a code written, a device signed out, every one | `MACHINE`'s `away` (`POST /api/away`, `here`), `src/away-there.ts` (the bodies, `AwayAnswerSchema`, `AWAY_ITSELF`, `WebAway`); the window's half is the panel's own facts, `tade web pair`'s `writeCode` and `revokeOne`/`revokeEvery`, a `web_did` a press; the page's `assets/next/plain-own.js` draws the same two addresses as responsive cards, beside each other on a desk and stacked on a phone |
| the strip's `away on` / `away off` chip | `awaySaid` in `view/foot.ts`: this machine's listener (`Away.facts`, `Frame.remote`, never the config). The beat draws when the streams open differ from what the last **frame** drew, not the last beat: a page that opens and closes between two beats is otherwise left on screen |
| the terminal's end of it | `packages/cli/src/commands/web.ts` |

## The rules that break things quietly

- **The document never scrolls; the regions inside the frame do** (`next/frame.css`), so nothing is
  `sticky` to the page. That nothing scrolls sideways at any size, and nothing is cut, is
  `scripts/browser-desk.ts`'s.
- **No route in `ROUTES` mutates a project or a task.** The non-`GET` routes there are session
  lifecycle — this browser's own credential, created, destroyed and proved with its passkey, and a
  device saying its own page is being looked at (`looking`) — and `test/routes.test.ts` asserts that
  set is exactly `LIFECYCLE` **by name**. Another fails the test until somebody puts it there
  deliberately, which is the conversation the rule is for.
- **A phone's word about the person counts for that phone and nothing else** (`looking.ts`, which
  carries the argument). Any device, any listener, a body of nothing: its page visible and touched in
  the last minute (`push.js`'s `looking`) quiets what *that device* is sent for the two minutes a
  keypress counts — held in the window's push half per device (`looking` in `wire/web-push.ts`),
  never written down, never read for another device, never "somebody is here". `looking` is no more
  than a session's own `forget`, which is why it asks no passkey and no trusted origin.
- **"Nobody is here" is said to the orchestrator, from this window's keyboard** (`nobodyHere`,
  `core/src/nobody-here.ts`, asked by `wire/web.ts`): above Tade's words on a turn Tade starts
  (`tell`), after `AWAY_MS` with no key in this window — and a window a service manager opened
  (`keptBy`) is no sign of anybody. It carries its own rule (decide what `queue.holds` makes yours,
  park the rest, say what you parked), so it needs no line in the prompt.
- **On an always-on box the Settings line says the window always is** (`alwaysOpenHere`, after
  `AWAY_IS_WHILE_OPEN` and `PUSH_IS_WHILE_OPEN`, which stay true word for word): `keptByService`
  (`core/src/service.ts`) reads systemd's `INVOCATION_ID`, which the unit sets on `tade serve`,
  once, where the window is started (`AppOptions.keptBy`) — never out of the environment by what needs it.
- **What a device asks of this machine itself is `MACHINE`, a table in no setting** (`restart`,
  `orchestrator sign-in`, `accounts`, `away`): each reaches past a project — Tade's process, a
  harness's sign-in, who may pair — so each is `here` and `test/routes.test.ts` names each. **Why a
  paired phone may**: every paired device is the person's own, the screen they can pull the plug
  on; off this machine's door it is asked a trusted origin and the passkey, as acting is, and
  revoking it is read at every request. None of them writes a key or answers with one.
- **Connecting a source is its own table** (`CONNECTS`), and **GitHub's is the only one**
  (`CONNECT_SOURCES`): it makes the App the forge reads as. Turning a source on is a person's (`surfaces.intake`,
  on their own words only), so the page and its presses answer on this machine's own door (`here`) **and ask no session, but a
  press asks a ticket** (`src/connect-tickets.ts`): every cross-site layer that can apply is asked
  of a press (exact `Origin`, JSON, `Sec-Fetch-Site`), so no page in a browser here can make one for
  somebody — but loopback is every account on this machine and a program that is not a browser
  sends any header it likes, so a press also carries, in the token header, a ticket its link was
  opened with: `tade web connect` prints one, the window's Open and Copy mint one. The digest is in
  `<home>/connect-tickets.jsonl` (`0600`), the ticket in the link's fragment alone, an hour each,
  sixteen at most; the server reads whether it holds (`Guarding.ticketed`) for a press alone. A
  press mints a one-time word (`ConnectStates`, in memory, ten minutes, sixteen at most) **for the
  host the source will send the browser back to** — the public name where there is one, else the
  door the press came in at — and a callback (`connects: 'back'`, on any door) is answered only for
  that word at that host, burned before the code is exchanged. The pages are drawn by the server,
  not the away view's page: no session, no worker, no asset, and a content policy of their own that
  names their one script and stylesheet by digest and lets a form go to GitHub alone (`PAGE_CSP`),
  each press held to its source's hosts (`CONNECT_FLOWS.goes`). `CONNECT_IS_HERE` says on the page
  where a link with a ticket comes from. **A paired phone may** open the page and press: it already
  turns that setting on from Settings and types a key into it. **Off this machine's door
  the page and presses are not sessionless**: the guard asks them the whole path an act of that
  phone's is — its cookie bound to the host, its token (which only the page it was drawn carries,
  in `TOKEN_META`, and its one script sends), an exact `Origin`, JSON, `Sec-Fetch-Site`, a trusted
  origin and the passkey; the page, a navigation with no `Origin`, is `https` only by a name the
  config trusts (`readScheme`). No session is the `404` of a path nobody built, and the sessionless
  door stays this machine's alone. A browser off the door is sent back to the public name, else to
  its own host on `https` where the config trusts it (`homeOf`). Slack's and Linear's apps are a
  Tade Server's, made by its own setup (`add-integration`), never here.
- **Two doors** (decided 16 Dec, `proven`, `test/proven.test.ts` over every route). **This
  machine's own door** — the loopback listener *and* a loopback `Host`, or a browser here at the
  `.local` name or this machine's own address (`thisMachine`, `ownDoor`) — asks nothing past
  `Host`, `Origin` and the token: the away view is the terminal, and pairing there is `here: true`
  with no code and nobody asked (`paired.ts`, the page's `inHere`). **Anywhere else** a
  session *is* a passkey login younger than `passkey_hours`: without one it reaches only
  `LOGGING_IN` (its standing, the two passkey routes, signing out) and reads nothing; with one it
  is the terminal, every route, until it runs out. No verb asks a passkey of its own, and nothing
  is held at the machine. **Every https name offers one** (`asks`): the public name, a
  `trusted_hosts` name (a tailnet's, through `tailscale serve`) and the home network's `.local`
  name; a plain `lan` bind or a bare address pairs nothing at all (`paired.ts`, `LAN_CANNOT_PAIR`),
  because a phone paired there could never log in. **An hour at least**
  (`PASSKEY_FLOOR_HOURS`, `passkeyHoursOf`), and nought proves nothing. A device's row says when
  its passkey was **made** as well as used, because in the minutes after pairing a copied cookie
  can make one.
- **A passkey is made in the minutes after pairing and never later** (`ENROL_MS`). The pairing is
  the one moment something stood behind the session; later, a session copied off a phone that never
  made one could make its own and act. Missed, the device can do nothing from away until it pairs again —
  said on the page (`missed`) and in `PASSKEY_BEFORE_ACTING`. One per device, and its user id is the device's,
  so two devices on one keychain never replace each other's.
- **A read cannot say its scheme.** A browser sends no `Origin` on a same-origin `GET`, so a read
  through Caddy's plaintext socket is `http` to `originOf` while the page is `https`. Anything a read
  decides (`asks`, `passkeyStanding`) goes by listener and host; the two passkey routes are mutations
  and ask `https` themselves. A test client that sends `Origin` on a `GET` hides exactly this —
  Chromium found it, the socket test did not.
- **The page draws from the machine's answer, never its own clock** (`proven` on `you.passkey`): a
  phone's clock is somebody else's. A proof that runs out with a page open is said by the act it
  refuses — `unproven` makes `ask` read `/api/devices` again and the bar goes up.
- **A press goes straight to the authenticator, and only a press.** The challenge is fetched while
  the bar is up and replaced before the machine's five minutes run out; the press awaits nothing
  before `create()`/`get()`; one ceremony at a time, abandoned after `GIVE_UP_MS`. Safari
  rate-limits a page that asks repeatedly (WebKit 273712) and a burst of asks has put Face ID inside
  another home-screen app (WebKit 291258). Never the Signal API: on iOS 26 it deletes other
  accounts' passkeys (WebKit 322267).
- **The verifier is Tade's own** (`webauthn.ts`), not `@simplewebauthn/server`, whose ten packages
  are almost all attestation, which Tade asks for none of and checks none of. What it checks is a
  list, and `test/webauthn.test.ts` is that list as rows over a software authenticator and over
  answers real authenticators gave; a refusal's reason goes in `web_proved`, never to the page.
- **There are three second tables, each with its own setting, and absence is
  the enforcement for all three.** `ACTS` is `surfaces.web.acting`, `ASKS` is
  `surfaces.web.orchestrator`, `PUSHES` is `surfaces.web.push`. `halvesFor`
  hands over the matching interface and nothing else, so with a setting off a
  crafted call is the `404` of a path nobody built. Each one's `unlocked()` is
  re-read at every act, turn and subscribe: on builds the listener again
  (`web-follow.ts`), and off is now.
- **`PUSHES` is the one second table whose subject is not the work**, which is
  why it has no receipt and no entity revision: a subscription is *this browser
  saying where to reach it*, so a repeat meets its own row (one per device, last
  one wins) and there is nothing a key would buy. It would have belonged in
  `LIFECYCLE` beside pairing and signing out, and it is a table of its own only
  because it has a setting — and in this package a setting is enforced by a
  table that is not built when it is off.
- **The page's half of notifications** (`push.js`) **asks nothing without a press**: a permission
  prompt may only come from a gesture (Safari refuses one outside a page on the home screen), and a
  *no* nobody asked for cannot be asked again from here — only `resend` and `looking` run on their
  own. It is the second of **two switches** (`surfaces.web.push` at the machine, then this device,
  `PUSH_NEEDS_A_GESTURE`). **It asks the browser about the browser** — a permission taken back in
  the phone's settings leaves a row here and a browser that delivers nothing — so its state is one
  of six words read off `pushManager`, `denied` before the subscription, never a boolean.
  **Subscribing is browser first, then the machine; unsubscribing the machine first, then the
  browser** — each the order that cannot leave a row for a device that is never delivered to, and
  a subscription the machine refused is dropped from the browser too.
- **The page re-sends the subscription its browser holds on every visit, and a
  repeat writes nothing** (`resend` in `push.js`, `sameSubscription` in
  `web-push.ts`). iOS may answer for a subscription it replaced and never fires
  `pushsubscriptionchange` (WebKit 249766, 294421). It reads what is held —
  never a prompt, never a new subscription — and a row is written only where
  the endpoint or a key moved; a visit also clears a device's failures.
- **A notification is a Declarative Web Push message too** (`payloadOf`): drawn
  by an iOS 18.4+ phone with no worker at all, and with the three fields kept at
  the top for everything else, which hands the worker the message as data. Not
  `mutable`. Its `navigate` is the root of the device's own host (`rootOf`), and
  the worker's tap calls `preventDefault` so an open page is focused rather than
  navigated over what was typed in it.
- **A notification is sent on the window's beat or not at all, and nothing is
  caught up.** The transitions are between this beat and the last one, held in
  memory, so a window that has just opened sends nothing: a laptop shut
  overnight must not wake up and send six notifications about last night
  (`PUSH_IS_WHILE_OPEN`). There is no route that asks for one — a device able
  to ask would be a device able to make this machine POST to an address of its
  choosing, at a rate of its choosing.
- **The endpoint is the one value in Tade that decides what this machine
  connects to, and it comes from a browser.** Two layers and both are needed:
  the URL (`https`, no credentials, port 443, a name rather than an address)
  and *every* address it resolves to. The connection is then made to the
  address that was checked, by handing `node:https` a `lookup` that answers
  with it — a checker that lets the HTTP client resolve again is the
  DNS-rebinding bug with a validator in front of it. The vetted library
  (`web-push`, MPL-2.0) is called for the cryptography only: its own sender
  reads `HTTPS_PROXY`, which would make *where Tade sends something* a variable
  rather than a setting.
- **A notification is per device, and so is what it may be about.** The
  collections are the window's own and are built once for every phone, so
  the budget is per device, so one device's silence does not spend another's.
- **A push notification leads with `[Status]`, then a count or generic subject, never the work's name or words unless details are on**, and the detail is two halves:
  `surfaces.web.push_details` decides it for every phone, because what may be on
  a lock screen is one answer for all of them. A `410` or `404` is the one answer that forgets a
  subscription; everything else that goes wrong is a retry paced by the next
  transition, because a window has no scheduler to pace one with.
- **A draft's revision is its content hash, and that is the opposite of
  `TaskFacts` on purpose.** A task changes constantly in ways no act depends
  on, so its revision is a handful of named facts; a draft changes only when
  somebody writes one, so every change to it is one a save depends on and the
  whole file is the fact.
- **Acting is a second table a setting turns on, and absence is the enforcement.** `routesFor`
  adds `ACTS` only where `surfaces.web.acting` is true, and the window hands over a `WebActing`
  only there — so with it off a crafted call is the `404` of a path nobody built, not a `403`
  naming a setting. Turning it **on** builds the listener again, because the table is built with
  it; turning it **off** does too, and is also read at every act (`WebActing.unlocked`), so the
  direction that takes authority away holds while the listener is still being rebuilt.
- **A verb is a method, never a name and a payload.** There is no `run(verb, args)` anywhere:
  `verbs.ts` parses a body into an `Asked` that already knows how to do itself, so nothing
  downstream switches on a name and there is no shape a path, a command, a credential or a new
  agent could arrive in. Each verb gets its **own route**, so the guard's per-route scope check
  stays exact.
- **Every verb is a target plus the state it expects**, and `test/verbs.test.ts` asserts it of
  every entry. The idempotency key is a *fast path*; the guarantee is that the window re-checks the
  state at the moment of the write and a replay meets a target that has moved on.
  A verb that cannot be expressed that way does not ship.
- **The claim is synchronous and the file append is what the answer waits on.** `Receipts.claim`
  decides and marks before its first `await`: the tempting shape — look, append, then answer
  `fresh` — has an append's worth of event loop in the middle, and two requests in one tick are
  both told they are first.
- **An `asked` line with nothing after it is `unsure`, for ever.** That is a window that died
  mid-act, and the answer is that Tade does not know, will not do it again, and says so. **Nothing
  promises exactly-once side effects**: a key past `KEPT`, or a receipts file somebody deleted, is
  a *new* act — which is safe only because of the state re-check.
- **A read-modify-write of a task file is one act only because of `aloneOn`** (`tasks.ts`). Two
  parks asked for at once both read the old world and both write without it, and the one working
  from a world that no longer exists wins silently instead of being refused.
- **Provenance is an argument, not a prompt line.** `From` is carried into the verb and `byOf`
  turns it into the `by` on the journal line — `you` at the keyboard, `device <id>` from away. A
  remote act recorded as `you` would make `historyFrom` count it as the person's own doing, and
  a sentence to a model is not a mitigation, because a model can be talked out of one.
- **A device is let in at the machine and nowhere else.** Pairing is a code only this machine shows
  or a shell here writes; there is no orchestrator tool and no config key that pairs one, because
  the thing that grants authority is never reachable from inside the authority it granted. **The
  one route is `MACHINE`'s `away`** (`away-there.ts`): it writes the code `tade web pair` writes,
  pressed on the Desk's Devices screen by a paired phone, because the person decided their phone
  may do what they can. It is a `web_did` a press, and the link goes back once and is kept nowhere
  here.
  **There is nothing to grant afterwards**: a device is the person's own from the pairing on, and
  the one act on it is revoking it. Never bring back a per-device list of what one may read or do —
  §10 T1 removed it, and its lines in an old `web-devices.jsonl` (`allowed`, `granted`, a `paired`
  line's `scopes`) parse and say nothing.
- **A `web_did` line goes in whatever happened**, a refusal at the door included: a device that
  asked to change something and was not allowed to is the case the audit matters most in.
- **A path that is not in the table is a `404`, never a `405` and never a `403` with a hint.** An off
  capability is not a thing to probe: a `403` saying "turn `diffs` on" tells whoever holds a stolen
  session that there is a diff route and what the setting is called.
- **The guard is pure and has one call site.** A guard that read `req` could only be tested by making
  a request, and then the attacks it exists for get asked once each, for the one route somebody
  remembered. Add a layer in `allowed`, not in a handler.
- **No forwarded header is ever read** (`NEVER_TRUSTED`), *and a proxy may be in front of this* —
  `tailscale serve` is the recommended way to give a phone HTTPS. A deliberate proxy is trusted by
  being **named in `surfaces.web.trusted_hosts`** (`schemesFor`, `trusted`), a setting only
  the person's own words reach (`surfaces.web` in `reach.ts`'s `ASKED`); a header is
  anybody-on-the-network's. Read one and
  `X-Forwarded-Host` walks past the `Host` allow-list (the rebinding defence), `X-Forwarded-Proto`
  makes a plaintext session look trusted enough to act, and `X-Forwarded-For` makes the rate limit and
  the journalled address whatever the attacker typed. The address is the socket's and the host is
  `Host`. **Pairing tries are counted per address, and per /64 for IPv6** (`pairKeyOf`), and the
  `Window` past its key ceiling forgets the peers still under their allowance first, so a thousand
  fresh addresses never reset one that is at its limit. **The device list is read only where a
  cookie shaped like a session came** (`mayBeSession`): a request with none is anybody's, as often
  as they like.
- **"This machine" is the loopback listener *and* a loopback `Host`, both** (`thisMachine`) — **or,
  on a listener anybody can reach, `ownDoor`**: the socket's own peer is one of this machine's
  addresses as its interfaces say at the request (`Guarding.own`), the socket is no proxy's
  (`isRelayed`: Caddy's, whatever its PROXY header says), and the `Host` is the `.local` name over
  its own TLS or an address a `lan` bind answers on — never the public name or a `trusted_hosts`
  one, which a proxy on this box reaches from loopback for whoever is outside
  (`test/here.test.ts`). A proxy somebody points at this machine's own address and `Host` is
  this machine, as one rewriting `Host: localhost` onto loopback always was. Which listener is
  decided where each server is created (`listenerAt`), never from the request — not the `Host`,
  and never the peer alone, which is `127.0.0.1` for everything through a proxy on this box (the
  OpenClaw hole). It rides on the `Origin` every gate re-asks at the act. A public listener refuses
  this machine's names at the door (`hostAllowed`), so a session minted for this machine is never
  usable from one; a wildcard (`lan`) bind is public too, and a browser here reaches it by the
  address the network knows — this machine's own, read off its interfaces at every request
  (`routesOf`, never once at start), and an allowed `Host` and nothing more. **A new listener says
  which it is**: a proxy's socket is `public`,
  whatever is on the other end. `test/guard.test.ts` holds every cell of {listener} × {`Host`} ×
  {session}, and `server.test.ts` the same over sockets.
- **The home network is a listener of its own, on by default** (`surfaces.web.network`, decided
  16 Dec: *"always start available on the network"*): every interface, `port + 1`, at
  `localNameOf`'s `<host>.local`, beside the loopback listener and never instead of it. **One port,
  told apart by the first byte** (`network-listener.ts`): https is the away view, `public` like any
  remote door; plain http answers only `CA_PAGE`, `CA_PATH` and a redirect to https, never a route
  of the away view's. The TLS half is handed a stream carrying the first chunk (Node's TLS reads a
  socket's handle, so an `unshift` is lost and the handshake hangs) and the peer is carried by
  `peerIs`. **The certificate is this machine's own CA, name-constrained to that one name**
  (`certificates.ts`, hand-built DER; `network-tls.ts` keeps it in `<home>/away-tls/`, `0700`/`0600`,
  and makes the leaf again a month before its 397 days end), which a phone installs once from the
  plain-http page — chosen over a tailnet's (needs Tailscale on the phone; still works as a
  `trusted_hosts` name) and a public one (needs DNS). **The name is allowed only on that TLS
  listener** (`hostAllowed`'s `tls`), and is never put in `trusted_hosts`, so no plain listener or
  proxy can claim it is https. `NETWORK_CA_IS_HERE` says the CA's key is readable by agents.
- **A public name is a second socket, and everything on it is public** (`surfaces.web.public`,
  `listeners.ts`). The loopback listener stays as it was; Caddy connects to `/run/tade/away.sock`,
  in a directory that must be this user's, `2750`, setgid, Caddy's group — **refused, never
  repaired** (`publicDirProblem`), because loosening it would be deciding who may connect. A socket
  a dead Tade left is taken over; one something answers on, or a file, never. The name is the first
  trusted host, so it is `https` and the name a code carries — on its own, and **never copied into
  `trusted_hosts`**, where it would outlive the name (`publicWrite`, `core/src/public-name.ts`).
- **This listener answers no webhook.** A delivery (`/hooks/<source>`) is a Tade Server's door
  (`packages/server/src/server.ts`), which uses this package's `HookDoor` and `hooks.ts` — checked
  over the raw body before anything is parsed, verified first and counted second — and wakes the
  held Tade's schedules (`add-intake-source` has the rest). Never add a `/hooks` route here.
- **The PROXY header is the one address that is not the socket's**, read only on that socket
  (`proxied.ts`, v1 and v2) and **optional**: Caddy writes the request itself, so no client's bytes
  start the upstream connection, and a missing header is one shared address said once, never a
  refusal. Caddy 2.11.7 sends it over a `unix//` upstream and keeps one upstream connection per
  client address — so it is right for every request on one — which was checked against the real
  binary, not its docs (the V3 commit says how). It moves the pairing limit and the journal's
  address, never a permission. The server's own `connection` listener is wrapped rather than a
  second server put in front, so Node's timeouts and `closeAllConnections` stay the ones every
  listener has.
- **`Sec-Fetch-Site` is not checked on a document navigation.** A scanned code is a typed URL
  (`none`) and a followed link is `cross-site`, so requiring `same-origin` on the shell refuses every
  real way in. Everything else — every `fetch` the page makes — is checked.
- **The pairing ticket is burned on the *claim*, before anybody at the machine is asked.** That one
  ordering is what makes a replay, a concurrent attempt, a refusal, a deadline and a throw all find
  nothing. The tempting shape — check, ask, then delete on success — is wrong in all five ways. A
  code the terminal wrote is burned twice: in memory before the first `await` (`Tickets.spend`), so
  two racing claims never both mint, then by a `claimed` line written **before** the device is, so a
  restart cannot make it claimable again. Expired, on the wrong host or used, it is spent all the same.
- **A machine link an older Tade made is listed and answers nothing.** `tade web pair --owner` is
  gone; an `owner` line in an old `web-devices.jsonl` still folds (`ownerOf`), `sessionOf` gives it
  no session, `armOf` refuses it in words, and `tade web devices` names it (`OLD_LINK`) so it can be
  revoked like any other.
- **Every paired device is the person's own** (`armOf`): the owner arm with `theirs`, from any door
  the guard let it through, on any harness; what they type is `said`. It is answered every `here`
  route — all of `MACHINE`, the connect page and presses — from any door. Its orchestrator turn
  reaches **every** tool and method `origin.ts` holds `local` — `tade_project_sync`, starting work,
  a terminal, a setting — because neither table is asked of an owner arm; a `local` clause is a
  reason the words might not be the person's, so never add one that would hold their own phone
  (`origin.test.ts` asserts every `local` line is open to it, `tool-host-away.test.ts` over the
  socket). What it still cannot reach is what the keyboard cannot either, held in the window for
  every arm: a setting no words reach (`NEVER`, a key's value), and an act needing a `said` line an
  agent's output never is.
  Revoking it is read at every call. The narrowed `remote` arm (`narrowedArm`) is no device's: it is
  what a turn is narrowed to when its device is no longer paired, and it reaches nothing but a read
  its own projection refuses.
- **A body of `null` is a body.** `readBody` returns a discriminated answer, because `unknown | null`
  made a four-byte `null` indistinguishable from "already refused" and held the request open for ever.
- **`(epoch, rev)` is the cursor, and nothing reads `seq` or a byte offset.** The epoch is minted by
  `webServer` — *the thing that starts* — and the window reads `server.epoch` for `lifetime.epoch`,
  so a snapshot's freshness and a delta's `id` are the same string. Two sources for one value makes
  every reconnection resnapshot, which is **correct**, so no test goes red while a phone downloads
  the whole tree every two seconds.
- **The stream has no timer, and neither does the window's end of it.** Heartbeats, slow clients and
  expired sessions are all decided in `Streams.beat(now)`, called on `Live`'s existing refresh.
  `test/stream.test.ts` asserts neither pure file so much as names `setTimeout`.
- **A reopened dead session is `204`, not `401`.** A non-200 kills an `EventSource` permanently and
  `204` is the one status that tells a browser to *stop reconnecting*; a `401` every two seconds for
  as long as the phone is awake is what the alternative looks like. The guard still runs first, so a
  bad `Host` is still a `403` — it is not a session problem.
- **Over the budget, deltas stop and one `resync` is owed.** The layer underneath buffers whatever it
  is handed, so the only bound that holds is to stop handing it anything; a snapshot replaces
  anything, which is why dropping a run of deltas is correct rather than lossy.
- **Nothing is built for nobody.** `Away.beat` marks the collections stale and does two empty loops;
  the collections are built on demand (`collections()`) and memoised until the next beat, because a
  request is not idle. Building them means four folds over the whole journal, and an enabled away
  view nobody paired a phone to must not pay for one every two seconds
  (`packages/app/test/wire/away.test.ts`).
- **No handler does any work.** No `git`, no `ps`, no spawn, no file read but the device list: every
  read answers from what the window already holds, through `WebReading`. The window draws on this
  thread.
- **The projection is built per device** (`readingFor(reach)`): each device has its own projector,
  revisions and ring, and what is about one device — its own row, what it said — is in its own.
- **`bind: lan` is a read-only transport.** A device paired off a trusted origin is `clear` on its
  line, and its acts are `locked` for ever: a credential that crossed a network in the clear never
  buys an act, whatever is trusted later. A trusted origin is also **re-asked at every act**, because
  the network a device is on changes.
- **The assets folder is reached with `fileURLToPath`, never `new URL(...).pathname`.** A URL
  percent-encodes, so under any install path with a space in it — `~/Library/Application Support/…`,
  a `Program Files`, an account that is two words — `readdir` was handed `…Application%20Sup…`,
  found nothing, and every page and every file became a `404` with nothing anywhere saying why.
  `listen()` now says it when the map comes back empty, because a folder that could not be read is
  not a folder with no files in it.
- **`fresh.warnings` is the one metadata field whose words this package did not write**, so the
  *no path of its own* claim is kept at the boundary (`withoutPaths`) and not inherited:
  `collectStatus` writes `<project>: <its root>: <what git said>`. Its fixture carries the shapes
  status really produces, because a fixture whose warnings happen to be tidy is the leakage test
  passing while the claim is false. Bounded by `budget.warnings` too — the freshness rides on
  every frame, so it is the one collection whose budget is about what a connected phone pays for
  ever rather than about what fits on a screen.
- **A money figure is drawn with the period it covers** (`fresh.spendSince`, `sinceSaid`). The
  window folds from **its** midnight, so a task that cost forty dollars yesterday arrives with no
  cost at all and the dash's own word is *not recorded* — the three-dashes lie one period out. The
  instant is on the wire rather than a word on the page, because the phone is somewhere else and
  *today* is not the same day there.
- **API-key money sits beside plan usage, never in its total** (`api-keys.ts`, `apiKeysOut`,
  `assets/next/foot.js`). The optional whole `apiKeys` projection field carries short cleaned words;
  a null delta clears it. Only a key actually set and used is drawn. The foot keeps one line for
  the first key — provider, key-paid tokens, cost today and over seven days — and Usage lists every
  key with the provider's own reading and a label naming a saved key or environment variable,
  never its value. Plan tokens and API-rate estimates are not key spend.
- **No account is left out of the page without a sign** (`accountsSaid` in `next/foot.js`): one that
  has reported nothing says so and is never 0%, and what an account is recorded as paying by never
  hides limits it reports. The foot gives accounts the room there is (`footFits`) and links to the
  rest by their number; beside Tade's words each limit is a ring with its figure in words
  (`talk-usage.js`), and tokens by model are a second list (`model-tokens.ts`, over `spendToday`'s
  period), since a model has no limit. A picture has no layout, so its foot's widths are written
  down (`FOOT_AT` in `pictures.ts`).
- **A `.ts` file in `src/assets/` is renamed to `.js` at publish**, so it is served under one name here
  and another on somebody else's machine. `git add` every asset, too: staging copies only
  `git ls-files` output, so an un-added `.css` is a page with no styles everywhere but here
  (`test/release.test.ts` reads the staged tree the way the server does).
- **A screen is a word in the address** (`?v=`, `next/place.js`), so `src/routes.ts` serves one
  document for all of them; `test/desk-place.test.ts` holds that an address comes back the same.
- **An old address keeps answering.** Bookmarks, installed apps and pushed links outlive a page:
  `/next`, `/draw` and `/draw/?agent=…` serve the Desk, `placeAt` reads what they named, and the
  worker's `DESKS` does the same offline.
- **Nothing in the page derives a state.** `deriveState` already decided and the projection carries
  its answer and its own `reason` clause, verbatim. A second wording is a second state machine — the
  queue's words are `describeQueueState`'s, copied into `glyphs.js` because a browser cannot import a
  `.ts` file and held equal by `test/glyphs.test.ts`. Four rules in `figures.js` are the domain's the
  same way.
- **Outside text is a third kind of value.** `AUTHORED` is the owner's;
  `OUTSIDE` (`fields.ts`) is a stranger's. Neither is scrubbed — rewording somebody's request is the same
  lie as rewording a note, and what an agent was handed and what a person reads
  have to be the same text. What stands instead is the budget, the
  heading (`MATERIAL_LABEL`, which travels **with** the body rather than being
  the page's to choose), and the page never building markup.
- **Every request's body crosses, framed as material** (`intakeIn`) — requests arrive only at a
  Tade Server's held Tade, so on a local Tade this collection is empty: a request
  somebody opens on a phone is read there, waiting on anybody or not. A body is
  bounded by `budget.material` and sent once, then only when it moved
  (`delta.ts`), and `materialSays` says where nothing was written down.
- **An empty inbox has five meanings and four of them are somebody's to fix**,
  which is why the doors are their own collection (`sources`): off, ungranted,
  unwatched, unreachable, rate-limited, refused and found-nothing are seven
  different things to do next, and a page with one word for them says *nothing
  yet* while a connector has been answering `429` since Tuesday. The *kind* of
  trouble is recorded at the look (`troubleOf`) and never parsed back out of
  the sentence.
- **`proposed` and `started` are never one word.** One is waiting for a person
  and the other is an agent spending money; `glyphs.js` keeps them as far apart
  in shape and tone as *wants you* and *working*, because that is what they are.
- **A run is an effort and nothing new**, so its graph is the fold of the task
  files that name it and its edges are the `start.after` the queue's own rule
  reads. The depth is a **number** on the wire and not a drawing: the window
  draws boxes and lines because it has eighty columns, a phone stacks the
  layers, and both read the same `waits` rather than being two layouts of two
  graphs. A cycle is walked with a visited set — these are files anybody can
  edit, and a projection may not hang the window on one.
- **No intake row carries the acts that stay at this machine.** The
  page draws neither (§10 T5), so a per-row `locally` list went to devices and
  was never drawn; the long form is said once where somebody is deciding
  (`LOCAL_ONLY_ACTS`, on the control in Settings).
- **An approval shows the command it is answering.** Saying yes to a command you cannot see is what
  an approval exists to prevent, and on a box with no screen the phone is where the yes comes from.
  It crosses only as `commandOut` made it — **never the raw
  summary**, which is the command with this machine's paths in it — and the reason beside it is still
  the tool's name (`reasonOf`). The rule is lexical on purpose: a symlink is named and never followed,
  a `..` that climbs out of a place is outside it, another spelling of a place (`/private/var`) is cut,
  and erring that way is a shorter line where the other way is a leak. `test/command.test.ts` is the
  paths that try to get past it.
- **A null is *not recorded*, and only that.** No device is withheld anything, so a page draws a dash
  for a figure nobody recorded and never says *not granted*.
- **A screen is built once and then patched.** A delta writes text and classes into nodes that
  already exist (`keyed`, `textIn`), so focus, a half-made selection and the scroll position survive
  it — and **a delta never moves the current tab**, which only navigation does.
- **An age freezes when the stream is not live** and gains the moment it was last true. An age
  counting up against a snapshot nothing can refresh is the lie the freshness line exists to prevent, so `asOf`
  hands the server's own last word to every row rather than the device's clock.
- **Nothing in the client touches `innerHTML`**, the one Markdown reader (`markdown.js`) builds
  nodes from a closed list of tags with attributes it chose — every character a text node, a link
  only `http(s)`/`mailto` with `rel="noopener noreferrer"`, no picture fetched — and the content
  policy has no `unsafe-inline`. Those three are what actually stands against injected script; `HttpOnly`
  stops the *theft* of a credential and not its use.
- **A page with no session is the pairing screen alone** (`outside` in `boot.js`, `insideIn`,
  `outsideOf`): no rail, no desk, no retry, and `not paired` rather than `reconnecting` — it
  opens no stream. Drawn inside the desk it said *no agent is running* and talking *not turned
  on* off an empty store, and read as a broken connection. Before the first snapshot the same
  two say nothing (`talkOf` is `undefined`, `noAgentsSaid`); the harness's `unpaired` holds it.
- **Wherever the code is drawn, one is outstanding** (`keepCode`, from `Away.panel`): opening
  the Away page of Settings shows one, and one that ran out or was claimed is replaced on the
  next frame. Minted in memory — never journaled; the terminal's code is the one ticket on a disk.
- **`[hidden]` is an author rule with `!important`.** The page turns a region off
  with `el.hidden = true`, which is `display: none` in the *user agent's* stylesheet — and any author
  rule beats a UA one. The moment a region gained `display: flex`, `hidden` stopped hiding it and
  every control a row said could **not** be asked for was drawn anyway, with its reason beside it.
  Nothing offline could see it; the browser harness found it in one run.
- **A control nothing could carry out is absent with its reason, never disabled.** A task row carries
  two lists — `can`, and `cannot` with a `why` — and `ableOn` puts every verb in exactly one of them
  (`packages/app/test/away.test.ts` asserts it over the cross-product). A verb in neither is a hole
  somebody has to guess at; in both is two answers to one question. **It is not permission**: the
  gate re-asks the setting, the state and the origin at the act, and the page's `actsOf`
  is a drawing hint read off its own session.
- **Only a `200` clears a box.** A `409` is the world having moved, and throwing away a paragraph
  somebody typed on a phone because of it is the one failure they cannot undo (`afterAnswer`).
- **Two presses for the acts asking again does not undo** — `done` and `remove` — **and the two
  that are destructive-adjacent** — `stop` and `close` — and the body's own `confirm: true` literal
  is the other half. Neither stands in for the other: the tap stops a
  mis-tap, and the literal means there is no shape of the body that says *do not*.
- **The shell's version is a hash of its own bytes, and there is no stamp anywhere.**
  `shellOf` hashes every file's path and etag; `/sw.js` answers with that as a line of JSON in
  front of `assets/sw.js`. So a browser sees an update because the script's bytes changed, and
  there is nothing to bump — a constant would be right on the machine that wrote it and wrong in
  the tarball, and the symptom is a phone a week out of date with nothing saying why.
- **The worker's source is in the folder and is not served as a file.** `assetFor` refuses
  `/assets/sw.js`: a worker's URL is its scope, so one registered there could only control
  `/assets/`, and the source without its prelude caches nothing while looking exactly like the
  real thing.
- **Turning installing off serves an *uninstalling* worker, never a `404`.** A worker whose script
  fetch fails is left exactly where it was — w3c/ServiceWorker#204, closed as *will not do* in
  2017 — so deactivation is something a device is **told**, and only when it next reaches this
  machine. `INSTALLED_IS_NOT_REVOCABLE` says what that does not cover, and the off worker's bytes
  are a **constant** so that *off* settles instead of reinstalling on every load.
- **The worker precaches a folder and intercepts nothing else** (the page a share's link opens is
  served and not kept, `READERS`). There is one `addAll`, no `put`
  in the fetch path, and `/api` is not a path it will answer — so an authenticated answer on a
  disk would have to be written on purpose. `test/worker.test.ts` runs the served bytes in a fake
  scope and drives install, upgrade, rollback and uninstall; the browser harness cannot, because
  each means different bytes at one URL and a second listener is a second origin.
- **Nothing reloads a page somebody is typing in.** The serving worker never calls `skipWaiting`
  on install; the page tells a waiting one to take over only where it is `untouched` — on opening,
  on a look, on a `reload` frame — and otherwise it is a bar with a button, and the swap happens on
  a press (`test/shell-follow-client.test.ts`). **A page knows it is behind** without a watch:
  `/api/devices` names the shell served now (`Keeping.version`), the worker names the one it
  served the page from while it still holds that copy (`servedVersion`), and the page compares
  them at opening and after every reconnection — which is what a reload of Tade is (`behind`).
  Quiet, it refreshes; otherwise it is *Away has a new version* with Refresh, its own bar, apart
  from the restart bar (Tade's code). Refresh drops the shell's copies (never the view, never the
  registration, which holds notifications), so a stuck worker cannot keep a home-screen app old;
  a worker told to take over that does not within 4 s is treated the same way. The restart bar's
  × is kept per version, or for a `reloadOwed` with none, per run (the snapshot's `epoch`). The
  *uninstalling* worker does skip, and it is not an exception: it serves nothing and claims
  nothing, so there is no swap — made to wait it would sit behind that button for as long as a tab
  stayed open, and the removal would never happen.
- **A worker served without its prelude does nothing** (`SHELL === null`): no cache, no
  interception, no removal. Treating it as *off* would let a server bug uninstall every phone,
  the one failure that cannot be undone from the machine. `addAll` is atomic, so one file that
  cannot be fetched fails the install and the old worker stays rather than a half-filled shell.
  Activating claims the pages (or the first visit would not be the one that works offline); the
  cache is read first and the network on a miss, which is never refilled behind anyone's back.
  A navigation is the shell whatever its path, as the machine itself serves it.
- **A notification is drawn from the payload and never fetched** (`sw.js`'s `push`): a worker
  asking the machine *what was that about* would be a credentialed request on a push service's
  schedule, and an offline phone would draw a hole. `showNotification` always runs — a browser
  handed a push and shown nothing revokes the subscription and draws its own sentence — so a
  payload that is missing or not JSON is Tade's own words; every field is read as a bounded
  string; `tag` makes a phone off for an hour hold one, not a column. It is not silent and does
  not require interaction. **No path is in the payload** (a project and task in what a push
  service keeps and a lock screen draws), so a tap focuses an open page of ours or opens `/`, and
  `preventDefault` stops a Declarative Web Push browser opening its own. The one message a page
  may send is `update`: only a waiting worker can decide to stop waiting.
- **A kept view is counts and a moment, and not a redacted snapshot.** `countsOf` builds a
  different value; `onlyKept` is applied on the way in *and* on the way out; every field is a
  number, which is the form of *no text at all* a test can check in one line. It is stamped with when it
  was true and drawn with that age, never as now; nothing can be done from it (no session, so no
  scopes to draw a control from); and it lives in Cache Storage under a URL the machine does not
  serve and the worker does not know, under the one prefix signing out clears (`offline.js`).
  *No text at all* is true of this view and not of the device: the Desk keeps unsent words.
- **A channel's box and a thread's are one maker** (`boxOf`, `threads-parts.js`) **out of the other
  boxes' parts**: `saidKeysOf`, `boxClipOf` (`at` keeps each place's files its own, `lift` takes them out
  with the words), `dropOn` (`drop.js`), and `unsentOf` under `box:<place>`. A file said there is asked for by its 24
  hex at `/api/talk/file/<id>` and over `tade/1`'s `attachment` read: a picture is drawn, anything else
  (`saidFile`) is only ever saved, as bytes and an attachment. Stop in a thread's head is `threadagent`
  `stop`, which stops an orchestrator answering there before it stops an agent.
- **Unsent words are the one text a page keeps** (`next/unsent.js`), on the person's yes: anyone who can
  open that browser could read them, so it is the least there can be. A message
  is deleted the moment it is sent or cleared, and all of them when the pairing is over — by both
  pages, so a new way out of a session calls `forgetUnsent` too. Each carries a `maybe`, written
  **before** it is asked: one Tade may have is shown as that when the page opens again and goes only
  on a press, with the same key. A picture or a file is never stored, so a message that had one
  waits for it. Each change reads what is there and writes its own part, or two tabs drop each other's.
- **An answer that is not Tade's own is not a no** (`unheard`, `trouble.js`): a proxy's page, a kind this
  page does not know or a yes cut short may have been done. A Desk press goes through `deliver`
  (`next/acts.js`), which says so and keeps its key; a press with a door of its own asks `unheard`.
- **A `200` is not a yes: `did: false` is Tade answering it itself** (`/settings`). The outbox shows
  the answer and calls the message unsent.
- **The two cache names are spelt in the page as well as in `installable.ts`**, held equal by
  `test/offline.test.ts` — `glyphs.js`'s treatment, for the same reason: the two moments they
  matter are a cold open with no answer and a session that has just been refused.
- **Installing needs a secure origin, which a LAN address is not.** `127.0.0.0/8`, `::1` and
  `localhost` are potentially trustworthy; `192.168.*` over plain HTTP is not, and the browser
  refuses without saying why. `OFFLINE_NEEDS_HTTPS` is the sentence, and it carries the other half
  people get wrong: an https name is a **new pairing**, because a session is bound to the host it
  was minted on.
- **`page.waitForFunction` cannot be used in the harness.** It polls by compiling a string in the
  page, and the content policy has no `unsafe-eval`. `page.evaluate` goes through the debugger
  protocol and needs none, so the waiting is a loop in `browser-until.ts`. That the policy
  refuses it is the point: a harness that loosened the header would be testing a page nobody is
  served.

## An agent's screen, which is nobody's words

An agent's screen is the one reading whose content Tade did not write and nobody chose to: whatever
an agent printed. Every paired device reads it, and everything about it is in the direction of
reading less: **the boundary is the scrubbing**, which holds for every device whoever paired it.

- **It is never on a snapshot.** It is its own answer (`/api/agent/...`), about one task, asked while
  that task's page is open and visible. A screen on every row would be forty rows paid for twice a
  second for every task.
- **Asking is looking, and only looking reads.** A device asking about a task makes `Lanes` watch that lane for `WATCH_MS`; the read is on the window's beat with a
  deadline, one in flight per lane, at most `MOST_PER_DEVICE` lanes per device. No watch, no read —
  `test/wire/web-lanes.test.ts` counts them — and a crafted name for no task watches nothing.
- **The device list is read at every request**, so a revoked device is gone at the next ask, not at
  the next beat. **A list that cannot be read is not an empty one** (`DevicesUnread`; only a missing
  file is nobody paired): the door answers `unread`, never `no_session`, streams end with nothing
  said (`endQuietly`), and what the window acts on is `trusted` or `mustKnow` (`wire/web.ts`).
- **What leaves is cleaned at the boundary** (`cleanScreen`): every machine path by `withoutPaths`'
  rule. A leading slash is a path only under a top-level folder read from `/` once when `webServer`
  is made (`machine-roots.ts`); tests inject the set, Windows drives need no read, and a failed read
  is warned about and uses `FALLBACK_ROOTS`. Worker jobs carry the same set. Every key Tade knows of
  by value (`knownKeys`: the config's, their variables, and every
  variable of the window's environment named like a credential — the environment agents inherit),
  anything shaped like a credential, a private key's whole block, and every character that reorders
  or hides text. **Rows that fill the screen's width are joined first**, because a terminal wraps a
  key onto two rows and neither row holds it. They are joined **as drawn**, before anything is taken
  out of them, and a key found is hidden wherever else a piece of it is drawn, because a shell that
  draws its line again may draw the key over its name (`markDrawn`, for the Desk's
  terminals too; words and commands are `withoutCredentials`, which joins no shape). The last `SCREEN.lines` rows, each cut at
  `SCREEN.width`, and the counts of what was left out. The other half has to be said too: anything
  else an agent printed is not taken out.
- **Nothing but a person types into a lane from away**: a shell, or an agent's own lane from its
  Screen tab (`carryShell`, the spike's piece 5), and **the journal counts the keys, never what they
  were** (`keysTyped`: `keys` and `pasted` on the `web_did`). What a person says to an agent in words
  still goes through `steer` or through Tade (the strip's box is `talk.js`'s `composerOf`).
- **The page stops asking when it is left** (`screen.leave()` from the router), and the harness
  counts the asks after leaving off the browser's own resource timeline.

## The app that started this Tade

`tade serve --parent` is a third way a device is let in, and it is no route: the Mac app holds the
child's standard input and output, and asks there with its public key (`packages/cli/src/parent.ts`,
which carries the argument; `Away.letInParent` → `AwayLink.letIn`). From then on it is a `local`
device like another, opening sessions at `/v1/sessions` by its signature, and listed and revoked
with the rest.

- **Never give it a route, a socket, a file or a token.** What keeps it the starter's alone is that
  another program has nothing to open and a page has nothing to post to. `serve-parent.test.ts`
  sends the same words to the listener and expects every one refused.
- **A device the person revoked stays revoked**: the same key asked again is refused as `revoked`.
- **Nothing Tade starts may be handed fd 0 or 1**, or an agent would hold the pipe.
- **Node's debugger is the way round it**, so the app starts Node with `--disable-sigusr1`, and it
  is signed without `get-task-allow`.

## Ten sentences that may never get more comfortable

In `@tade/core`'s `away.ts` (most re-exported from `src/surface.ts`), said once so no control, README
line or commit message can say the easy half. `packages/web/test/separation.test.ts` holds each of
them. **A sentence changes in the same commit as the code that makes it true**, never before: the
16 Dec rule below changed three of them, in the commit that built the two doors.

- `LAN_IS_PLAINTEXT` — on a LAN anybody on the wifi reads every page and the cookie, and
  `tailscale serve` is the way out. **Never** say a LAN is secure, encrypted, private or safe.
  `LAN_IS_PLAINTEXT_SHORT` is the clause the panel says under its status line.
- `COOKIES_IGNORE_PORTS` — RFC 6265 §8.5, and **no cookie prefix changes it**. `__Host-` gives real
  `Domain`/`Path` guarantees and nothing about ports; the honest mitigations are the session being
  bound to the exact host it was minted for, and TLS. The cookie *is* `__Host-tade_away` on https
  (a sibling on a shared domain cannot plant one), plain `tade_away` where it cannot be `Secure`; the
  old name is still read where no prefixed one came, and `renamed` moves it on its first https act.
  **The cookie slides; the login never does.** The cookie is the device, and slides with the
  once-a-day renewal (`renewedCookie`), under the name it came in under and never with `Secure`
  taken off — it is what a device logs in again *with*. Off this machine's door what it buys is
  only `LOGGING_IN` until a passkey ceremony writes a `proved` line, and nothing else moves that
  line, so a session there lasts `passkey_hours` from the login and is never renewed past it.
- `HTTPONLY_IS_NOT_XSS` — it stops a script reading the cookie, not injected script using it.
- `DEVICES_AND_AGENTS` — `0600` keeps the file from other people, and **an agent is not another
  person**: one on this machine can append a line and pair itself. Said with the way out in the same
  breath — the list shows every device, every act is journalled under its id, and "Disconnect
  everything" needs no network. It ends every phone and browser, and a machine link an older Tade
  made is in the list too, ended on its own with `tade web revoke <device>` (`revokeAll`,
  `disconnectedSaid`).
- `OFFLINE_NEEDS_HTTPS` — installing needs a secure origin, and a private address on your own wifi
  is **not** one however local it feels. The way out in the same breath, and with it: a new name is
  a new pairing.
- `INSTALLED_IS_NOT_REVOCABLE` — a shell on a phone is that phone's; a `404` does not remove one;
  what comes off, comes off when that device next reaches this machine. Never *erased*, never
  *wiped*, never a guarantee.
- `LAST_VIEW_IS_A_COPY` — the **list** of what is kept *of the work* for opening offline, because
  *minimal* and *redacted* are the words a comfortable version would keep while dropping what is
  actually on the disk. It is not everything a device keeps, so the next one is said beside it.
- `UNSENT_IS_KEPT` — what you typed on the Desk, to Tade or to an agent, and have not sent is kept
  as text anyone who can open that browser can read, whatever the setting says; and it goes at
  sign-out only when that device next reaches this machine. Never *private*, never *encrypted*.
- `PUBLIC_IS_THE_INTERNET` — anybody can load the page and ask to pair, said **before** what
  still stands (the code on this machine's screen; nothing that arrives that way is this machine;
  it logs in only with its passkey, and reads nothing before), and clearing the name is the way
  out. Held in `public.test.ts`, and among the never-private ones.
- `PASSKEY_BEFORE_ACTING` — the login: anywhere but this machine itself a device logs in with its
  passkey and is then the terminal for `passkey_hours`, and before that reads nothing and does
  nothing, so a copied session does neither; and the two halves the easy version drops: a synced
  passkey is the **keychain's, not the phone's**, and the login still rides on that device's own
  session. One missed in the minutes after pairing can do nothing from away until it pairs again.
  **An hour at least**: a nought written into the file reads as one hour, so no session ever acts
  unasked. Held in `passkey.test.ts`, and among the never-private ones.

**The 16 Dec rule, built ("Two doors", the spike's piece 2).** Amir decided two doors and nothing in
between. **Locally** — the loopback listener, a browser on the machine itself — the away view *is*
the terminal: nothing asked past what any `localhost` page must pass (`Host`, `Origin`,
`Sec-Fetch-Site`, CSRF), and every act at once. **Remotely** — any other listener, a phone or another
computer — **a passkey login, every time a session starts**: pairing enrols the passkey or pairs
nothing, a device with no proven session reads nothing and does nothing, and a proven one is the
terminal until `passkey_hours` ends it, with no sliding renewal past it. No per-press proof, no
`fresh`, nothing held at the machine (`heldAtMachine` is gone: every setting has its press), and
outside work is approved from away like any park (`parked.ts`'s `NotYours` refuses only what is not
the person). The doors are `proven` in `guard.ts`, all of every route in `test/proven.test.ts`.
Since piece 3, every https name offers one (`asks`), and the home network is on by default (below). **Kept, unchanged, because
they are then the whole of the security:** the `Host` allow-list and `localhost` only on loopback,
`Sec-Fetch-Site` plus exact `Origin` plus JSON plus CSRF (which matters most on the local door,
where nothing else asks), the session bound to its `Host`, paired-in-the-clear never acting, the
90-second single-use ticket and five tries in ten minutes, revoking ending sessions at once, `was`
and the idempotency receipts, and a narrowed turn reading only. None of these is a permission
check, so none of them is a gap to close.

## The config, and the controls over it

`surfaces.web` is read in exactly one place — `surfaceOf` — and it is in `reach.ts`'s `ASKED`,
on the person's own words naming it: each key either widens who can reach the control room (`enabled`, `bind`,
`trusted_hosts`, and `public`, which is the internet), decides where the pairing code sends a phone (`port`), lets a device change
something (`acting`), lets one talk to the model that holds the tools (`orchestrator`) — and an
agent here can pair itself, so those two widen what an agent may do — or goes through a stranger's push service (`push`, `push_details`,
`push_key`). **Two are carved out to `asked`** by name in `ALLOWED_UNDER`: `install`, which puts
Tade's own page on a phone already paired, and `offline`, which lets that phone keep counts it was
already shown — neither lets anybody in or a device do anything. A key you add is `never` until
somebody argues otherwise there. A tier is a property of the path, so
`packages/core/test/reach.test.ts` asserts it by path rather than through what Settings happens
to list.

**Every key is `live: true`, and the listener is what moves.** `enabled` brings it up or down
(`Away.follow`, from `Settings.use`). The rest of the surface — `bind`, `port`, `trusted_hosts` and
every capability — is what the route table and the epoch are made from when it comes up, so a change
to any of it while it listens closes it and brings it up again (`builtFrom`, `turnTo` in
`wire/web-follow.ts`). A phone with a page open is cut off and comes back on the new epoch with a
snapshot, which is what opening Tade again does to it; its session is a line in the device list and
outlives the listener. It used to say *on restart*, and the listener left as it was under a config
that had moved on was the panel drawing `lan` over a loopback bind and a code for an address nothing
listened on. `push_details` is the one part left out of `builtFrom`: it is read off the config on
the beat, so changing it cuts nobody off.

**A new key here is a visible change**, so it redraws the README's pictures in the same commit
(`redraw-the-pictures`): the Settings category list grew past the rows the panel has, which is
correct (it scrolls) and moved every settings golden.

## What is not built yet, and what is never the page's

**A gap is not a protection.** Under the 16 Dec rule a proven device is the person, so anything the
terminal can do and a device cannot is work nobody has done yet, not a line somebody drew. Build a
missing press as a verb, its window half and a test, in the shape above — never a route somebody
added to get past the verb table, the gate (`admit`), `was` or the receipts.

**What a device already reaches**, which older versions of this section said it did not: a new
agent in your own words (`agent`) and queued work (`add`); allowing what waits for approval
(`answer`) and approving a document (`decide`); turning a tool or an MCP server on (`enable`) and off (`tool`);
an account's key and sign-in (`/api/accounts`, a `MACHINE` route); retelling queued work and what it
waits for (`retell`, from the Queued page and from the agent menu's Wait on… and Retell…);
running, renaming and removing a schedule or a watch (`timer`) and pausing one (`clock`);
editing a file in a project's tree (`save`) and sending comments on a change's lines to its agent
(`review`, one message) or on a document's passages to the task that wrote it (`annotate`, one
message); and revoking a device or all of them (`/api/away revoke`). And the spike's piece 4,
**the presses a device was missing** — `@tade/web`'s `presses.ts` and `verbs-presses.ts` (the calls
and verbs; `WebActing` extends `PressActing`, so a fake that forgot one fails to compile), the
window's `wire/web-presses.ts` (each through the door its own press, CLI or tool goes through, the
table at its head) and `wire/web-plain-presses.ts` (the pages): an agent's harness (its menu,
`agent-doors.ts`), closing every finished agent (`finished`, the Finished agents screen), making a
schedule and hushing a watch (`schedule`, `hush`, on Schedules), deciding proposed work (`proposal`,
the Proposed work screen), deleting a document (`discard`, on its pane; triage is `decide`), where a
check runs (`where`, on each check), a tool server
written down off (`server`) and an extension's action run (`run`, both on Extensions), a task's
branch pushed, never forced (`push`, on Branches), a shell renamed (the shell act's `rename`), a
device asking at the door let in (`MACHINE`'s `away` `allow`, on Devices), and an update with no
screen run in a lane Shells shows (`laneForUpdates`), and a review approved as you at the head
that was read and a conversation on one resolved (`approve`, `resolve`, on a review, through
`review_approve`/`review_resolve` and the forge's own: a person's press, never Tade's verdict). Notes, keep-awake, intake approval and every
setting already had theirs (`note`, `set`, `park`).

Linking a Tade Server from a page is `MACHINE`'s `away` `link` (Devices › Link a Tade Server): the
window hands the address to `ServerSource.link` (`cli/src/linked-servers.ts`), which asks the
server for a code as `tade server link` does, answers with where to approve it at that server's desk
with the person's passkey, and keeps waiting on its own; once approved the key is kept and the
server opened like any other. The approval is the server's door, never this page's.

**Never the page's, whoever is proven**, because none of them limits the person:
- **the orchestrator's reach** (`core/src/reach.ts`) limits what a *model* can be talked
  into, from any door, the terminal included. A press is the person's own act and goes through
  `writeSetting` like the window's Settings page, which is not behind the reach;
- **a watch never force-pushes** (`review/src/branch.ts`): that is what Tade does unasked;
- **what arrives from outside is material** (`OUTSIDE_IS_MATERIAL`): approving a request never turns
  its words into an instruction, whoever presses;
- **the `ToolHost` is not this**: a Unix socket in `@tade/orchestrator` for the window's own
  children, undiscoverable and dead with it (`test/separation.test.ts`);
- **raw lane bytes never go in the journal**, only counts, when keys reach an agent's lane too;
- **`here` routes 404 off the machine without a session** (`guard.ts`): a channel check, kept.

## Talking to Tade is a third table, not a ninth verb

`surfaces.web.orchestrator` is a **fourth** decision and must never share a
switch with `acting`. Every verb is a target plus the state it expects, each
enumerable; this hands **free text to a model that holds tools**, which is the
difference between answering a question and being able to ask for anything.
So: its own setting, its own kind of route (`ask`), its own table (`ASKS`), its
own interface (`WebAsking`) and its own event type (`web_asked`).

- **Every paired device is the owner arm (`theirs`)**, answered as the keyboard at both gates, on
  any harness. The gates below are a **narrowed** arm's, which no device has.
- **What makes it safe is two gates and a closed list, not the sentence Tade
  prepends.** `cameFromAway` is kept because a person reading the transcript
  needs it and because it tells the model why a refusal is correct — it is
  **not** the enforcement, and anything that treats it as one is the bug.
  `packages/orchestrator/src/origin.ts` has both tables and the argument.
- **Omitting `said` was never enough, and that is the correction to DESIGN
  Phase 3.** `namedBy` reads the last forty lines the *person* said, so a
  remote turn naming a setting they happened to name last week is authorised by
  their line; and `settingReach`'s `open` tier needs no words at all. So the
  answer is not about what a remote turn writes — it is that `config/change` is
  not reachable from one.
- **The harness's own tools are the other half.** pi gives the orchestrator
  `bash`, `write` and `edit`, and those never touch Tade's code — so the gate
  is a `tool_call` hook **inside Tade's own tools extension** (`gateTools`),
  asking the host at the call (`origin/allow`). It needs no approval mode and
  no supervision channel, which is what keeps a local turn exactly as it was;
  and it had to be there rather than in the supervision extension for a
  mechanical reason too — both register this run's extension tools, and pi
  refuses to start on the collision. A narrowed turn is therefore only possible
  where the harness can hold its own tool calls (`permissionGate`) **and**
  loads Tade's code as its own modules (`nativeExtensions`): `canBeArmed` is
  the one reader, and a harness that lacks either answers no **narrowed**
  turn, saying why, rather than running one unrestricted.
- **A socket that cannot be answered means allow**, and the argument is not
  convenience: the thing that answers `origin/allow` is the window, and the
  window is also the only thing that can serve a message from away. No window,
  no remote turn, nobody to narrow — while failing closed there would break
  the orchestrator of a window that died, for no safety at all.
- **One turn at a time, and the lease is held from the prompt until `idle`.**
  A harness delivers a mid-turn prompt *into* that turn, so a message accepted
  while the person's question is being answered would put a stranger's words
  inside the person's arm. The window is deliberately narrowed wider than the
  remote turn's own calls: a call Tade cannot attribute is judged against the
  *narrower* arm, so the worst case is the person being refused for a few
  seconds — said out loud, with escape as the way out.
- **`status/read` under a remote arm answers that device's own projection.**
  Not `tade status`, which carries project roots, worktrees and the harness's
  summaries of waiting commands. That is why `worker/pending` is narrowed to a
  tool's **name** on the way out (`waiting`).
- **`memory/remember`'s `by` is rewritten from the arm.** The tool sends
  `orchestrator`, which is true of a local turn and false of a remote one.
- **The conversation is the one collection whose text is not shown as it was
  said**: every line is path-elided (`chatRows`), because a model quotes what
  its tools answered, and `transcript`, `args`, `payload` and `output` are all still names that fail
  `NEVER_A_FIELD`.

**There are twelve verbs and they are the whole of what a device may ever do**: `park`, `answer`,
`steer`, `queue` and `done` — `stop` and `close` — and the rest of an agent's own menu, `start`,
`remove`, `rename`, `model` and `account`: what a press on the window's row does. A note, an agent's context, approving a request from outside,
reopening a project, how hard an agent thinks and its harness are
the window's own, done at the machine, but for what the later verbs carry. Park went first because it is the smallest act that
proves the whole path; each is a line in `VERBS`, a method on `WebActing`, and a control in
`acts.js`.

**The agent menu's five are `agents`.** What a
phone may do to an agent is what a press on the window's row may (the person asked for it), and the
list a phone draws is that row's own `menuItems`, so a new item in the window arrives on the phone
off with *only at the machine* until somebody maps it in `away-menu.ts`. A model or an account is a
**name**, asked again of what the machine offers at the act (`agent-doors.ts`), never a credential
or a path. `remove` (it deletes a worktree and branch) takes two presses and a literal.

**The lifecycle is `stop` and `close`** — `agents` and `projects`, refused while acting is off.
What each adds to the shape:

- **A verb's target may be a whole project** (`Verb.on`). Its `task` is empty, the project is the
  target `boundTo` binds a key to, and the
  journal line carries `project` in its detail — never on the event, where every fold keyed by task
  would read a task by that name. A row's `can`/`cannot` cover exactly its own kind's verbs.
- **A toggle names its generation**, or a replay after the round trip is not refused: `taskRev`
  carries the agent's own lane (`lane`, never the `agents` count, which counts a stopped lane as a
  signal) and how many times one was started (`starts`, from `run_started`); `projectRev` carries
  whether the project is open and how many lines wrote where it lives (`changes`). Both folds come
  from the **whole** journal on both sides — `Live`'s 500-event window would count differently from
  the door that re-reads it at the act.
- **The door is the keyboard's**: `Agents.stopExactly` (marked stopped on purpose, so the window
  never reopens it behind anyone's back), and `reopenExactly` for `start`; `Projects.closeProject`. Lane truth is asked of the registry at the act, and
  one act per target runs at a time (`busy`), because the keyboard's doors await between check and
  write. The answers say what happens to the lane's spec and to the project's own settings, with no
  path in them.

**Two in the matrix are deliberately not verbs**, and `verbs.ts` carries the argument beside the
table: a whole project's queue (it names no task and `projectRev` says nothing about a queue, so no
replay could be told from a fresh ask), and a diff, a review's text or a lane's output (each ships
source or an agent's bytes to a phone — a *reading*, and a name `NEVER_A_FIELD` refuses on a row;
a task's change is `trees.ts`'s `changes` and `diff`, asked when its screen opens and `no-store`,
and an agent's screen is `screen.ts`). **What a person says about a diff's lines is a verb**,
`review`: where each comment is and the words, never source — the window reads git's hunk again
and says all of it with `comments.ts` (`verbs.ts` carries the argument). Stopping an agent used to be a third and is now half of a pair, for the reasons above.

**Every verb makes two checks and they answer different questions.** `onTask` compares the revision
the device echoed (`was`) against the one the projection would put on that row now — that one is
about *the screen*, it is exact because both sides are `taskRev` over the same facts, and it is **not
a lock**: the projection moves on a beat. What makes each act atomic at the moment of the write is
the door it goes through, and `web-acting.ts` has the table of which door and what it guarantees. A
verb whose answer to that column is "nothing" and whose effect is not idempotent does not ship.

**`taskRev` is one field per thing a verb assumes**, readable rather than hashed: a field no verb
depends on refuses perfectly current acts every time a figure moves, and a thing a verb assumes that
is *not* in it is a replay nothing refuses. Both failures are silent. What cannot fit in a field that
small is named in the act instead — `AnswerCall.approval` carries the approval's own id, because *an
approval is waiting* and *this* approval is waiting are different facts.

**The context verb appends and there is no replace.** A replace would mean sending the context's
current text to the phone first, and this package has no way to read one (`WebReading` is synchronous
and answers out of what the window already holds) — while for a task that came from outside the
machine the body is a stranger's words. So the act carries only what to add, and what falls out is
the property an If-Match was reaching for: **an append cannot overwrite a local edit**. The
containment is `workbench/src/context.ts`' and is owed *there*: the id is `TaskId`'s regex, the
task's folder is `realpath`'d and must come out inside the home, and the file is opened `O_NOFOLLOW`.
Only the last of those is atomic, Node has no `openat`, and that limit is written down rather than
implied away.

`ACTING_IS_NOT_YOU` is held to naming everything a device's buttons reach and what they never do
(`test/separation.test.ts`).

## `tade web`, and what it cannot do

`status`, `devices` and `revoke` read `config.yaml` and `web-devices.jsonl` **directly and never open
the workbench** — questions never need the window, and disconnecting a phone you have lost must not
depend on Tade being open. The file is append-only and keyed by device, so a line the terminal writes
and a line the window writes fold to the same answer whichever order they land in; nothing rewrites
it, which is what makes that true rather than lucky.

`off` is **two acts under one word**: the setting, and every credential. An "off" that leaves
credentials behind lets every phone that was ever paired straight back in when somebody turns it on
again next week.

`connect` **prints where the guided pages that connect a source are** (`connectWhere`,
`src/connect-where.ts`, which the Settings row beside a source draws too,
`panels/settings/connect.ts`) — GitHub's alone: this machine's own loopback door and the
`ssh -L` that reaches it, because they are `here` routes — never the public name, and for an off
surface or a `lan` bind a reason on standard error and exit 1 rather than a link to a refusal. It
reads the config and the lock, mints a connect ticket for the link's fragment (the one thing it
writes: a digest in `connect-tickets.jsonl`), opens nothing, and says nothing answers where no window
is open.

`pair` **writes a code, and needs no window to** (argued in
`src/pending.ts`). It used to only point at the panel: a ticket lived in the window's memory and the
person at its screen was the yes. A box with no screen has nobody to ask that way, and a shell on the
machine *is* the machine — over SSH, the SSH key. So the command is the yes: it writes the digest of a
one-time secret as a `pending` line with the host its link names, and prints the link — as a QR only where a phone could
follow it. The listener claims it through the same route, with nobody asked; the window says it in
the strip. Still **no channel from a shell into the window**: the file is the whole of what the two
share, as it is for `revoke`. Every new code revokes the unclaimed ones, as the panel's do, and
"Disconnect everything" and `tade web revoke <id>` end one.

There is no `pair --owner`: machine links are gone (design §8.4), and the one way to another Tade
is `tade server link` (below).

**`tade server link` has two doors and they never share an allowance** (`LinkDoor`, `admit` in
`server.ts`): asking for a code and the desk's challenge and approve are ten a minute per address,
refused ones counted; a poll with its unguessable `device_code` is apart, sixty a minute, only an
admitted one counted, and refused with `slow_down` and a `Retry-After`. Behind Caddy everybody is
one address, so when polls counted beside asks, the device polling every second as it was told
spent the window in ten seconds and locked its own person out. The device treats a 429 as RFC 8628's
`slow_down` (`waitToBeLinked`): it waits what it was told, or a minute, and polls five seconds further
apart, so a server with the old limit still links. Its tests run on a clock the test moves.

## The page, and what holds it

**The Inbox is grouped by the machine's fold.** `snapshot.inbox` (`inbox-out.ts`) carries core's
`waitingItems` and its trace, cleaned with the keys known here and replaced whole in a delta, as
`places` is. The page lays it over its rows (`foldedRows`, `answeredRows` in `inbox.js`): a row
takes the fold's group or none, a `tade_ask` question is a row of its own, and "With Tade" is drawn
and never counted. An older Tade sends none, and the page groups its own rows as it always did.
**An item leads with what it is decided by**: its document as one tile by title, the question alone,
its answers, then everything else behind More. `askWords` (`core/src/ask-words.ts`) divides the words
at the fold (`asks`, `more`; `says` stays whole for an older app) and never rewrites one, and
`askedDocument` ties a question to the document its words name. A path is never drawn. On `tade/1` the
parts go to a hello that says `waitingParts`.
**What waits is answered on its row** (`rowPressOf`'s `choices`, the Ledger restyle): a `tade_ask`
question by its options through the `question` verb (`verbs.ts`, the option read again by its
number, `was` `questionRev`, the device in the trace) or in a sheet (`question-sheet.js`) where they
do not fit, a form with one question by `reply`, and a proposed persona by `persona`
(`verbs-presses.ts`) — each through `Decisions` (`answerAsked`, `personaAs`), DECISIONS' own path.
**An act you cannot undo opens a confirm** (`sureButton` in `next/make.js`): a drawer, a sheet on a
phone, naming the machine; pressing the same button again does it too, for a key like `m`.

`test/desk-design.test.ts` and `test/wraps.test.ts` ask the files; `scripts/browser-desk*.ts` are
the other half and need a real browser:

```
cd packages/web
pnpm install && pnpm exec playwright install chromium
node scripts/browser-desk.ts --shots /tmp/desk
node scripts/browser-desk-door.ts   # pairing, this Mac and a phone at .local, old addresses, no connection
```

**A passkey on a certificate the browser does not trust, as real browsers did it (17 Dec).** Only
the interstitial's Proceed reproduces it — Playwright's `ignoreHTTPSErrors` and a CDP virtual
authenticator both hide it, and the headless shell draws no interstitial (`channel: 'chromium'`).
Chromium then refuses in ~150 ms with "WebAuthn is not supported on sites with TLS certificate
errors" (`UNTRUSTED`). WebKit names no cause: a bare `NotAllowedError`, "possibly because the user
denied permission", in under 10 ms — so `refusedBy` reads a refusal faster than `AT_ONCE_MS` as the
browser's own, never a cancel, and points at /ca only at a `.local` name. The door harness reaches
`studio.local` through a CONNECT proxy (`homeNetwork`), so a socket's peer is loopback as a Mac's is.

Eight of them, one per group of screens, over `desk-harness.ts`. Never in a shared checkout: from a
clone. `TADE_PLAYWRIGHT` and `TADE_AXE` name copies elsewhere.

**The versions are exact** (`AXE_CORE`, `PLAYWRIGHT_AT` in `test/browser-plan.ts` and `@tade/web`'s
dev dependencies, held together by `test/browser.test.ts`): an unpinned install would decide the
verdict — axe-core 4.14.0 turned one unchanged run into 93 failures — and under any other axe-core
the script refuses with the pinned install line and exits 2. Moving a pin is a deliberate act:
change it in both places and run the harness under the new one.

Each draws its screens at eight sizes (the Duo's among them), light and dark, and checks that nothing
is cut or off the side, that a finger can hit every control, that nothing is under a camera band, and axe.
Both are dev dependencies of `@tade/web` only, so neither ships in what Away serves. Chromium is a
separate install, with the command above. **With no browser it reports `unrun` with the reason and
the install command, and exits 2** — never a pass. That property is what
`test/browser.test.ts` holds, offline, and it is the one that matters: an a11y harness that silently
found nothing and went green is worse than none.

## What a test here cannot prove

A real phone's camera reading the QR at the module size a terminal draws — the window's, and the
one `tade web pair` prints into an SSH session; an installed iPhone page pairing from a written code
(it keeps its own cookies, so it has to claim one itself); a Let's Encrypt
certificate on a real name, and a phone's carrier address through Caddy (the public listener was
proved in a container, against Caddy's own CA and the container's own address); iOS Safari's local-network
prompt; whether `.local` resolves on the owner's devices, a name-constrained CA's profile installs
and is honoured on iOS, and a passkey's relying party may be a `.local` name there (Node and
OpenSSL hold the constraint, `test/certificates.test.ts`; no phone was asked); whether a Mac whose
Sharing name differs from its host name's first label answers `localNameOf`'s name; whether a real reverse proxy passes a
stream through unbuffered; **whether the page is beautiful or useful**, which is the owner's after a
week; and how it behaves in Safari and Firefox — the harness drives Chromium, and the other two are
named rather than claimed. Each is **named as outstanding** rather than ticked. `test/qr.test.ts`
proves the *encoding* by decoding it with `jsqr`, which is a different codebase — that is the most a
machine here can say.

**A passkey on a real phone** is the person's to try, and what is known instead: WebAuthn runs in an
iOS home-screen app (WebKit 291258 is a working Face ID flow from one, with the bug that follows a
burst of asks); since iOS 17.2 the app gets a copy of Safari's cookies **once, at install**, and the
two drift after (WebKit 181849, 325412), so a device paired in Safari and installed within its
minutes can make its passkey in either — not checked on a phone. What *was* checked, end to end:
Chromium's own virtual authenticator (CDP `WebAuthn.addVirtualAuthenticator`, ctap2, internal, user
verified) made an Ed25519 passkey through the real page on a public name — a TLS front over the
public socket, `--host-resolver-rules` and `--ignore-certificate-errors-spki-list` — and the page
made it, was refused an act, was asked again thirteen hours on (the server's clock), used it, and a
refused press on an open page brought the bar back. Safari, Firefox and a hardware key are named.

**A typed URL cannot pair.** The ticket is in the QR's fragment, so a person who types the address
reaches the pairing page with nothing to present and is told to scan the code in the window.
A six-digit code was once wanted as the typeable path; that is a second kind of credential with
its own threat model, and it is **not built** — outstanding, not decided against.

## `tade/1`: the server's protocol, which builds on all of the above

Tade Server speaks `tade/1` (`@tade/protocol`; design §8.4–§8.5): HTTPS to link a device and mint
a session, then one WebSocket per device at `/v1/link` — JSON frames, terminal bytes in binary
frames with the channel first. The port is `LinkBackend` (`serve.ts`); `ScriptedBackend` and the
server's `ServerBackend` (`packages/server/src/link.ts`) both pass `serverConformance`, and the one
client, `LinkClient`, passes `clientConformance`. **A change to a frame is a change to both suites
first.** What breaks quietly:

- **A field added to an answer goes only to a device whose hello reads it.** The answers are strict, so an
  older device refuses the whole of one with a field it does not know. Name a capability (`threadOwners`,
  `frames.ts`), say it in the client's hello, and take the field off for everybody else in one place
  (`threadsToldTo`) — a read somewhere that forgets is an empty screen on somebody's phone.
  To copy: `finishSaid` and `origin` (a glance's row, `glanceFor`), `inThread` (a stream's line,
  `toldOf`, which also withholds a line an older device never had), `earlier` (a field on `sub` and
  the frame `page`, which an older server reads as malformed, so `LinkClient` sends neither before a
  welcome says it: a conversation opened on its `newest` lines, `followOpened`, and read back from
  where `caught`'s `opened` and each `paged` say, `pageBack`) and `todoParts` (a read, where
  the Tade that answers is asked `parts=1` only if its own hello knows it, `todosAskOf`).
  `createdAt` and `taskWaits` (`waitsOn`, a started task's) are two more of a glance row's; `documentGallery` is both at once — a list field (`set`)
  asked for as `gallery=1` (`documentsAskOf`), and two reads (`DOCUMENT_GALLERY_READS`) refused in
  words to a device that did not say it. `documentFiles` is two reads and no field: `document file`
  (a film's or a PDF's own bytes from anywhere, `DOCUMENT_FILE_PIECE` at a time, of the writing
  `file` names) and `document captions`; a document with words is never sent as its bytes by
  these, which a device draws and nobody cleaned. `documentDownloads` is where it is: `document
  download`, any document's own bytes as the page's Download sends them, **to be saved and never
  drawn**, through the same `wholeOf`.
  `documentShares` is a read and an act: `document share` (its live links, never a link) and `share`
  (`share-act.ts`), which is `/api/shares`'s own press with a receipt, **held by Settings › Shares
  and a trusted origin and not by the acting switch**, as on the page. The link is on `acted.made`
  that once; the receipt, the journal and the read never carry it. `shareEdits` is that act's two
  presses on a link already made and a read's field: `set` (read-only or commenting) and `people` (the
  linked Tade Server's people on `acted.there`, or one of them handed it), with `picks`, that
  server's name, on a `document share` asked `picks=1` (`shareAskOf`), only where both sides say it.
  A repeat of a handing looks again and hands nothing. `linkAddress` is `you.link`
  (`link address`): the base a copied link goes in front of. A Tade Server says no to both. `documentVersions` is two reads and no field too: `document versions` (the versions
  kept of one, a page at a time) and `document version` (one's words, in `document piece`'s own
  answer, `version` always named), so `document piece` never takes a `version`.
  `handedOver` is a read and a field: `document files` (all a document's task handed
  over, with a film's poster and length, sources last) and `GlanceWaiting.about`, the document a
  waiting row is about, taken off for anybody else in `glanceFor`. `todoWork` is `todoParts` again with three fields at once
  (`work`, `followUps`, `until`), asked as `work=1`, and a lone row too big for its frame loses its
  follow-ups' words, then its work's, then half of each (`fitTodosSaid`).
  `todoKept` is one field inside that work (`kept`, what a removal kept), asked as `kept=1` beside
  `work=1` and offered only to a device that reads `todoWork` too. Bringing it back is no new verb:
  the page's `todochange` with `back`, which `linkAct` already carries.
- **A stream's epoch changes only when its history is lost** (`bumpEpoch`), never at a start: it is
  kept in `server.json`, so a restarted server's clients resume by cursor. Minting one per start
  makes every client read everything again, which looks like nothing is wrong.
- **The session is in the `hello` frame**, never a header or cookie, and is minted by the device
  signing `sessionProof` with its own key — a browser's is WebCrypto, never extractable. Sessions
  are memory-only; a restart is a re-mint, never a re-link.
- **Linking is RFC 8628's device code** — the code is *claimed* before the passkey is checked, so a
  code is one attempt; a poll is 428, then 200 once, then 410. A browser never links by code: it
  signs in with the passkey at the desk.
- **A passkey is held to the name it was made at, so moving a server's address needs a way back
  in** (`owner-link.ts`): `Desk.open` writes `setup-url` only while the owner has no passkey, and
  `tade server owner-link` asks the running server over its socket (`op: 'owner-link'` — its own
  Unix user or root, somebody on the machine) for a one-time link at its **current** name: held in
  memory as a digest, one at a time, for `OWNER_LINK_MS`, spent on the claim before the passkey is
  checked (a wrong secret spends nothing). The passkeys made before are **kept**, never deleted.
  `scripts/server-install.sh` prints one at its end when `install.env` says the server was at another
  origin (`moves`). Never a route or a file that mints one: whoever reaches the desk is not the owner.
- **Says and acts are once per key**: a say is idempotent by its key (with a digest, so a reused key
  with other words is refused), an act goes through the away view's own `verbFor`, `boundTo` and
  `Receipts`. While the user's own Tade holds the server (`ServerActs.hold`, from
  `cli/src/server-tade.ts`) every verb is its acting half's, the same as the away view's; until then
  only `park` and `connect` run — the server's own task files, and its own door for a tool server's
  browser sign-in (`mcp-oauth.ts`, the one the desk's Setup row presses, begun for the asking user) —
  and the rest is refused in words (`NOT_ON_THE_SERVER_YET`). **A refusal the acting
  half throws is an answer**, as `acted.ts` says it: `Moved` and `NotThere` are an outcome kept by its
  key, `NotOffered` and its kind are `refused` in their words, anything else leaves the key `unsure`.
- **Local Tade acts on a server as the away view's verbs, never a tool call**: a note about a project
  there is the `note` verb (`noteOnServer`), its queued work, schedules and checks are `retell`,
  `clock`, `timer` and `check` (`pressOnServer`), each with the `was` the server sent; **what a server
  sends nothing of is refused in words** (`notSentThere` — an agent's thinking or harness, its model
  or account list), never as "not linked".
- **An orchestrator's turn is a line on its conversation** (`TURN_TYPE`, `busy` true then false,
  written by `packages/server/src/turns.ts` as the server's Tade says it moved — `Heart.onTurn` —
  and ended in words if that Tade stops or the server restarts mid-turn) and stopped by `interrupt`
  naming the line it began with, so a stop pressed on one turn never stops the next. Its seq is
  `talk.rev` on the tab (`servers.ts` `talkOf`), and Escape there is `ServerTalks`' stop (`wire/server-talk.ts`).
- **Where a project stands past its tasks is asked, not streamed** (`look` → `looked`,
  `protocol/src/standing.ts`): its queued work, schedules and its checkout's checks, each with the
  revision its verb compares (`queuedRev`, `clockRev`/`timerRev`, the checks page's `rev`), read by
  the server's Tade (`app/src/wire/standing-said.ts` over `Away.standingDoors`) and held per user
  (`packages/server/src/looks.ts`), cut to a frame by `fitStanding`. The CLI's source asks when the
  link opens, on a line about the project, after a press on it and every `LOOK_EVERY_MS`, since a
  schedule's change is on no task's line; a project it no longer answers for is absent, never empty.
  Its checks are drawn on an agent's ACTIONS tab there (`RemoteProject.checks`, `side.ts`
  `checksPage`) with Run all, and its branch and commits said not sent (`ActionsView.unsaid`), never none.
- **What waits on the person and how each queue stands is asked too** (`glance` → `glanced`,
  `protocol/src/glance.ts`): the away view's own projection of the server's Tade (`Away.own`), mapped
  by `cli/src/server-glance.ts` — unfinished tasks most-wanted first, each with its `taskRev`, a
  command as `commandOut` cleaned it, the queue's own state — held per user (`server/src/glances.ts`)
  and cut to a frame by `fitGlance`, which counts what it cut. To a device whose hello says
  `documents` it carries the documents waiting on the person (`Glance.documents`), and to one that
  says `vitals` each task's model, thinking, context and tokens (`GlanceTask.vitals`, off
  `TaskRow.vitals`, `wire/away-glance.ts`); `fitGlance` drops vitals from the least-wanted rows
  first, then the oldest documents, each counted (`glance-fit.test.ts`). The server desk's Inbox, Projects
  and a project's screen draw it (`desk/for-you.js`, pure; `for-you-view.js`), asking again on a
  `tasks` line; the port's order is in the `the-server-desk-has-the-desk-s-look-but` document.
  **Agents tells live from finished by the same glance** (`agentsOf`): a task in it is live, one the
  stream said `task_done` of is finished and folded away, and one in neither stays live as *cannot
  tell* where the glance was cut — the sidebar's count is the glance's unfinished, never the stream's.
  **A group every surface has is headed in core's words** (`WAITING_GROUP_WORDS`, served as
  `/desk/waiting.js`; `FOR_YOU`'s `core`), never spelled again in the desk. The Inbox also holds what
  only a server has: blueprints waiting for an Apply (`/v1/setup`'s `blueprints`, only to owner and
  admin), lost nodes with a box that could not move (`/v1/nodes/lost`, `Nodes.lost`; Start it again
  is the task's own `start`, and a person's start of a task a lost node holds is `movedFrom` it, so
  `putRight` stops the old box), and asks from somebody linked to nobody.
- **What a project's checkout and notes hold is asked too** (`peek` → `peeked`,
  `protocol/src/peek.ts`): CHANGES, FILES, GIT and NOTES for the agent in front there, or the project's
  own checkout, read by the server's Tade with its own side's rule (`hereOf`, `app/src/wire/peek-said.ts`)
  and held per user beside its look (`Looks.holdPeek`), checked against the schema and cut to a frame
  by `fitPeek`. **A boxed agent's checkout is read in its box** — one line through `Workbench.inBox`,
  everything quoted, kept `BOX_LOOK_MS` — and its side is never asked about it, since git run on a
  box's tree here would run what its `.git` names. A box no node holds is `unread`, its lists null.
  The window asks only while it stands there (`wire/server-here.ts`, every `PEEK_EVERY_MS` and when
  the agent or the folders move), `seenThere` draws only an answer about what is in front of you, and
  a press on a file, change, branch, path or note there is `THERE_ONLY` (`side.ts`), said in words and
  never this machine's file of that name. Held frame against frame by `there-as-here.test.ts`.
- **`turns`, `looks`, `glances`, `peeks` and `documents` are capabilities in the welcome**, and a client sends none of
  those frames (nor a `documents` read of its own place) to a server that does not say it — an older one ends the socket on a frame it cannot parse.
- **A server's two doors** (as the away view's, decided 16 Dec): local Tade and a node come in by
  their device key, and that is the whole of it; **a browser comes in by its passkey login**, which
  lasts the server's `surfaces.web.passkey_hours` (`passkeyHoursOf`). `/v1/sessions` mints a browser
  nothing past its login (`loginUntil`) and refuses it `login_lapsed` after (`SESSION_REFUSED.login`,
  `LOGIN_LAPSED` in the link's `why`); the page's passkey then logs **that same device** in again
  (`/v1/desk/passkey` with `device`), kept in `logins.jsonl` so a restart signs nobody out. Inside a
  login no act asks for the passkey again — settings, Setup, people, devices — and one that cannot
  be undone gets the page's `confirm` sheet. Approving a link code still takes the passkey: it hands
  out a key that never runs out.
- **The server desk's People and You** (`desk-people.ts`, `desk/people-view.js`): a role segment, a
  revoke, an unlink and Start it again are offered by **trying the rule itself** (`setRole`,
  `mayChange` — `overrules`) and carry its words where it refuses, so the page never offers what the
  server would not take. **A link code is only ever made for its own person, signed in**: an admin's
  Send a link code makes none — it asks them (`LinkAsks`, on their You), and their own code answers
  it. A seat is read as **names** in the node's `keys.env`, never a value; a person's Tade is open
  while it holds their settings, and started again through `Server.holdTades` (`ServerTades.again`),
  never the owner's.
- **The server desk's Boxes & nodes** (`desk-nodes.ts`, `desk/nodes-view.js`): `/v1/nodes` is
  `Nodes.fleetNow` read when asked — each node's last report, its month from the ledger, each box with
  whose task it is **by the Tades that claim it** (`claim`), never guessed, and a lost node with where
  each box went, **one whose boxes all moved too**, which the Inbox leaves out. A member sees the nodes
  and their own boxes, another's counted and never named; the month's money and Drain
  (`/v1/nodes/drain`, `DrainAsk`, the socket's schema) are a manager's, and a drain is written as
  whoever pressed (`Nodes.drain`'s `by`). A viewer is placed on no node and is refused the read.
  Build again (`/v1/nodes/build`, `Environments.again`) is the owner's or an admin's, for a failed
  environment only, started and not waited for; anybody else is refused in the rule's words
  (`rebuildRefusal`). **Link a node leads into Setup's node step** — there is one way of linking.
- **The server desk's Setup** (`desk/setup-view.js`) is Server › Setup in the frame, never a page of
  its own: the checklist (`checklist`) is the list, the step chosen the pane, the sidebar row says
  `setupCount`'s "2 of 6" until all is done, and another machine links to the page's own origin
  (`linkAnother`), never to a plain http address `tade node link` would refuse.
- **The server updates and restarts itself** (`self-update.ts`, `desk-updates.ts`, Settings ›
  Updates in `desk/updates-view.js` over `updates.js`): one `SelfUpdate` per server, reached by the
  desk's `/v1/updates` and by each held Tade's `tade_updates_run`/`tade_reload`
  (`Heart.holdServerUpdates`, which `Updates` asks before refusing for want of a screen). **Only the
  command `lookAtTade` reads off the install**, at the press, never one handed in; owner and admin
  only (`settings`, and the role read off `people.yaml` in `server-tade.ts`); one run at a time and
  no restart beside it; output kept as `server_updated` with keys out. A restart says what it
  interrupts (`Server.interrupts`: turns, boxed agents' tool calls, a held Tade's own lanes via
  `holdInterrupts`), refuses a press made on another count, tells everyone, then the node and
  `restartSelf`. The install gives the server's user its Node (`own_node`) so npm needs no root.
- **The server desk's Records** (`desk-records.ts`, `desk/records-view.js`): the audit is the one
  journal read a page at a time, newest first (`Server.auditPage`, `AUDIT_KINDS`), never a second
  record, and the chain is its own read (`/v1/records/chain`) so the audit never waits on a walk.
  **Who pressed is written where the press arrives**: an intake act on the desk or the socket is an
  `intake_answered` line as that person (the held Tade's doors still say `you`), and Grants folds
  `grant_changed` into each row's since-and-by. Keeping is `transcripts.keep_days` through the
  owner's Tade's one write; an export is handed back as one file and nothing of it stays; erasure is
  the confirm sheet, and `erasable` decides whatever the page offered.
- **The journal holds pointers, never a message's text** — `said` keeps the person's words as it
  always has; a reply is a line in the conversation's file (`conversations.ts`) and a `said_back`
  naming it; a thread line is `thread_message`. A stream joins the two at read time. On a laptop,
  the reply file and its pointers compact together, the newest 256 kept, and the file goes when the
  journal is erased (`workbench/laptop-replies.ts`, `workbench/machine-file.ts`).
- **The desk is served its client, not a copy**: `/desk/client.js` is `client.ts` with its types
  stripped, which is why `client.ts` imports types only. Its page has no inline script (CSP).
- **Local Tade keeps a server in `servers/<name>/`** (`serverDir`): `device.json` at 0600 — said to
  be readable by agents (`DEVICE_KEY_HERE`) — and a copy of each stream read, which a `resync`
  throws away. A copy, never a second truth.

- **A node is a device that is asked** (`node.ts`): linked as kind `node` (`tade node link`), it says
  `node` in its hello and a server whose backend takes nodes (`capabilities.node`, `LinkBackend.node`)
  sends it `ask` (`start`, `launch`, `stop`, `boxes`, `run`, each body and answer a strict schema both ends
  read before believing) and `attach` for a lane's terminal, whose bytes run the other way. **One
  channel space per socket, handed out by the server**, reserved while a terminal is still opening,
  and what a lane shows before `opened` is held, not dropped: a second watcher sees the screen so far.
  The server's `Nodes` (`packages/server/src/nodes.ts`) asks where a lane is rather than keeping a
  table, and the terminals a device opens are the nodes' lanes; no node linked is said, not `NO_LANES`.
- **A node gives its own journal, and only its own** (`give` → `taken`, `FeedBatch`/`FeedTaken`):
  `Peer` refuses a batch from a device that is not a node, or one named for any node but the label
  it was linked under, before a backend sees it; the server holds it as a feed (`Server.take`), so
  the proxy's `usage` counts in its budgets. The node (`packages/node/src/push.ts`) gives on every
  connect and every line, a frame's worth at a time (`BATCH_BYTES`), never queues a batch while
  offline — its cursor moves only on what the server took — and says a failure in its own journal.
- **A node's agent calls its tools on the server, and says its lanes** (`call` → `called`, `doing`):
  a boxed agent's tool server calls through its node, and `Peer` refuses a `call` from a device that
  is not a node; the server runs it where the extensions and their keys are (`Nodes.answerCalls`)
  only for a run that node said is on that task's lane (`doing`, re-said on every link; `now: null`
  is the agent ended, which frees its room). No key is ever in a box. An answer too long for a frame
  is cut and says so (`fitCalled`), and what a box is told rides `launch` deflated (`packExtras`).
  `steer` and `answer` reach a boxed agent through its node; coming back to one is `launch` with no
  opening, in the box that keeps its conversation, and is journalled (`box_reopened`). A call its
  agent gives up is `uncall` of the call's id, which aborts the `signal` the server's Tade ran it
  with — only that socket's own calls — and the `called` still comes; a node's socket that drops
  aborts every call it had made the same way (`Peer.end`), since the node has already rejected them. Skills, native extensions and
  MCP configs ride `launch` as files (`BoxExtras`, `workbench/src/carried.ts`), each MCP server
  without its `env` and `headers`, written by the node where the box sees them read-only. Its
  branch is fetched back into the project's repository by the master after every turn it ends and
  before its box stops (`Workbench.bringBack`), fast-forward only. **Its checks run in its box**:
  `run` is a line run to its end by `sh -c` in its checkout, inside the box (`BoxRun`, a folder
  inside the checkout, a limit, a few variables), answered with its exit and the end of what it
  printed cut to fit a frame (`ranOutput`); `Nodes.run` → `Workbench.inBox` → the checks' `box`
  runner. Nothing of the box's tree is run or read on the master, not even git. A run stopped on the
  master is stopped in the box: `Nodes.run` names each line (`id`) and `run-stop` kills, inside the
  box, every process carrying its mark (`execStoppable`, sandboxes-core) — a process group would
  lose what it left in the background, and ending `runsc exec` out here ends nothing in there.
  **Pieces too big for the frame are carried first, by content** (`server/src/carry.ts`, `fitExtras`):
  where `packExtras` refuses, every skill and extension goes as a sha256 piece — `has`, then `carry`
  in base64 chunks of `CARRY_CHUNK` — and the launch names them (`BoxExtras.stored`); what is not a
  piece and still does not fit is refused in words. The node keeps a piece once.
- **Several nodes: placed by a pure rule over what they reported** (`core/src/router.ts` `place`,
  `server/src/fleet.ts`). A node reports every `REPORT_MS` (`report` frame, `NodeReport`); the
  server keeps the last one and nothing else, and `box_started` says why it chose that node
  (`placed`). **Lost is silence, never a dropped socket**: `LOST_MS` with no report →
  `node_lost`, and its tasks start again on another node from the branch last brought back, told so
  in their prompt (the session is not carried); its next report → `node_back`, and the moved box is
  stopped there. **Drained** is a file on the node (`DRAIN_FILE`), so it outlives the restart an
  upgrade is. **Hosted burst** is the owner's (`boxes.burst`, `never` for the orchestrator) and only
  when no own node fits and its month has money left. **Budgets are the master's**: each report is
  answered with `ledger`, what every *other* node spent (`egress/src/ledger.ts`), and the proxy adds
  it (`budgetFor`'s `elsewhere`). **A box whose checkout is on another machine** (`machine-id.ts`)
  is brought back as a `bundle` in pieces, sha256-checked, fast-forward only, and a repository that
  is a path on the master is `seed`ed into the node's mirror, never fetched there. A node set up by
  a script joins with a one-time token (`tade server node-token`, `POST /v1/devices/join`, held in
  memory). A box pushes only `refs/heads/tade/<name>` and under it — its own branch (`egress/src/git.ts`).
- **A project's environment is a blueprint a person applied** (`core/src/blueprint.ts`, the store
  `blueprint-store.ts`, the server's `Environments`, `server/src/environments.ts`). An agent or the
  orchestrator only *proposes* (`environment_propose`, `cli/src/server-environment.ts`; a
  repository's own `tade.env.yaml` becomes a proposal by `repository`, never applied); Apply and
  Dismiss are a row of the desk's Inbox (Setup's routes, shown and allowed to owner and admin only), and `was` (`blueprintRev`)
  must still hold. The journal says who and which (`blueprint_*`), **never the text**. Building is
  the node's `prepare` — after Apply, when a `keys` file changes the hash, weekly — and the ready
  environment is a **fold over `environment_built`** (`builtOf`), never a table; the last
  `KEPT_BUILDS` are kept and older ones `forget-environment`ed. A start names the ready one for its
  base (`readyFor`); a node that made a plain box anyway is recorded (`from: 'plain'`). A project is
  set up only when its environment is `ready` (the wizard's `projects`).
- **A box's dev server is previewed at its own origin, never the desk's** (`server/src/previews.ts`,
  design §14.3 #9): `https://<id>.<boxes.previews>/`, a host `LinkServer` hands to `aside` before
  any route or upgrade, so nothing of the desk's or the protocol's is served there. Entered from the
  desk's session (`/v1/previews/enter`) by a one-time code spent at the host for a host-only,
  `HttpOnly` cookie, taken out of what the box is sent; whether its person may still read the task
  (`Server.mayRead`, the API's rule) is asked on **every** request. Carried by `reach` — a channel
  like `attach`, the node running a dialer in the box through `program`, so every provider is
  reached the same way and the relay's port never — through a kept-alive pool per preview, since
  each connection is a process in the box. Open is a fold (`previewsOf`) over `preview_opened`,
  `preview_closed` and `box_stopped`. **A test's recording is linked, never uploaded**
  (`recordings.ts`): `take` carries the file out in pieces held to the node's hash, into the task's
  folder; `recording_kept` lists it; the desk plays it from a `blob:` fetched with its session.
  Both reach agents as `tade_preview` and `tade_record`, lent only where `BoxedAgents` offers them.
- **The Server as hub (R2) reverses one direction, and only this far** (`protocol/src/place.ts`):
  a local Tade that says `hub` in its hello is a place on its owner's rail — it `report`s itself up
  (`PlaceReport`, read off `Away.own` by `@tade/web`'s `hereReport`; fitted to a frame), and the
  server relays a verb whose body names it down as `act`, answered `acted`. **Only to a `local`
  device that offered itself, at a server whose welcome says `hub`** — neither end sends a frame
  the other would read as malformed. The laptop runs it by **its own** table, `was` and receipts
  (`web/src/relayed.ts`, `<home>/relayed/`), never carries it on, and writes `web_did` with `via`.
  The server claims the key bound to the place first (`ServerActs.carryThere`), relays and never
  widens; one sent and not answered (`RELAY_MS`, a dropped link) is `unsure`, one never sent
  (`NotRelayed`) is not done. `server/src/hub.ts` is the `hub` `PlaceSource`: per user, only their
  own unrevoked `local` devices, each drawn from its last report kept in `places.json` past the
  link and a restart (stale, with `asOf`). The desk's rail is `GET /v1/places` and
  `desk/rail.js`/`rail-view.js`, drawn only where there is more than one place.
  **Words go down too, as a third table and never a verb** (`tell` → `told`, both ways like
  `act`, under the `tells` capability): typed on the desk under a laptop's conversation, the
  server claims the key bound to the place and the words' digest (`ServerActs.tellThere`), the
  hub relays them only to a laptop whose hello said `tells` (`PlaceSession.tell`), and the laptop
  hands them over as its away view hands a paired phone's (`web-place.ts`, `Away.relayedAsking`:
  the owner arm with `theirs`, the device `<server>/<id>`, held only while that server's link is
  live), writing `web_asked` with `via` and never the words. Only to a server whose welcome says
  `tells` does a report carry what each agent waits on (`approval`, `asked`; `withoutWaiting`
  otherwise), so the desk answers it — Allow only a command shown whole, Deny, one press per
  option, `steer` — and the chosen laptop is `?m=` in the desk's address (`for-you.js`).
  **A look at one of its agents goes down too, as a read** (`view` → `viewed`, both ways, under
  `views`): no verb and no receipt — `ServerActs.viewThere` asks only that the place is on the
  asker's own rail, the hub relays it only to a laptop whose hello said `views`, and the laptop
  answers with its own away view's `AgentOut` (`relayedLook` in `wire/web.ts`, the lane watched
  under the relayed device), mapped by `@tade/web`'s `hereView` and cut to a frame by
  `fitPlaceView`. The desk opens it from a row (`rail-view.js`'s `drawAgent`), as text. Several
  questions or picks are answered in the desk's sheet (`sheetOf`, Away's `pickedWith`), and
  `/v1/places` (`deskPlaces`) carries what each agent waits on and every `…More` count.
- **A laptop's shares are kept on its server, and read through it** (`shares` up, `share` →
  `shared` down, under the `shares` capability, `protocol/src/place.ts`): the laptop puts its live
  shares up whole (`sharesPut`: what each opens and its token's **digest**, never the token) on
  every link and whenever its store moves, in `SHARES_PER_FRAME` pieces the last of which says no
  `more`; the hub keeps them in `places.json` and **holds them to the window's rules again**
  (`Hub.heldToRules`, `sharesPut`: none past `PLACE_SHARE_DAYS_MOST` days from when it was made,
  none over, at most `PLACE_SHARES_MOST` live per person across their laptops, the newest kept and
  the rest said). The server's reader's door (`server/src/desk-shares.ts`, `ShareDoor`) serves the
  away view's own `/s` page and its files by name, looks a token's digest up at **every** request,
  answers *what it is* from what it keeps and relays every other read (`SHARE_READS`, one of the
  reader's door's own routes) down to that laptop, whose own door answers for that share alone and
  never believes the server's copy (`carrySharedThere`; refusals in `SHARE_REFUSED`'s words, mapped
  to the page's statuses). **People on the server are picked, never linked** (`share-picks.ts`,
  `share-picks.jsonl` 0600): the laptop's owner hands one of their own laptop's shares to somebody
  using the server (`POST /v1/shares`, `SHARE_DAYS` unless said, `SHARE_DAYS_MOST` at the most, never
  past the share, `SHARES_MOST` live picks a person) and it shows in that person's **Shared with
  you** (`desk/shares-view.js`, its sidebar row shown only once something is shared), read through
  their own session (`POST /v1/shared/read`, their name on a comment, never one typed). **A
  laptop's own Share sheet picks too** (`pick` up, answered `people`, under `picks`): that server's
  people for one of the laptop's shares and whom it is handed to, or one picked — the desk's very
  pick as the device's person (`ShareDoor.placePicks`) — asked only once the sheet is up (the
  Desk's `shares.js` `people`, `{ press: 'people' }` on `/api/shares`; the window's `share-with`
  menu in `wire/links.ts`), and only of the server a link opens at (`pickAtOf`); with none linked,
  the sheet is links alone. **A share
  opens one thing and carries no agent's power**: no route there names a task, a document or a path,
  and none reaches a verb, a model, a terminal or a session, whatever the reader's role. A comment
  waits in the laptop's Inbox. Reads of one share are `SHARE_READS_A_MINUTE` at the most. Tests:
  both conformance suites, `server/test/desk-shares.test.ts`, `desk-shares-view.test.ts`.
- **Every machine says what it is labelled with, worked out on it and never typed**
  (`core/src/machine-labels.ts`): `os-macos`/`os-linux`, `arch-arm64`/`arch-x64`, and a tool only
  where a look answered yes (`TOOL_LABELS`: `xcode`, `docker`, `android-sdk`, `gpu`); one that could
  not be asked is said, never a no. Spelled with a dash, since a report has always refused a colon.
  Looked at every `LABELS_AGAIN_MS` (`OwnLabels`), never per report. A node puts its hand-set
  `--label`s first (`labelsTogether`); a laptop's place report carries `labels` **only to a server
  whose welcome says `machines`** (`withoutLabels` otherwise); and a server answers `machines` →
  `machined` (`protocol/src/machines.ts`, `Server.machinesFor`): itself, its nodes for whoever may
  start work, and the asker's own laptops. The CLI asks on every link and every
  `MACHINES_EVERY_MS`, and `tade_servers` says it (`Machine.detail.machines`); `tade_machines`
  says this machine's. A new tool is a row in `TOOL_LABELS`, nothing else.
- **The server's API and MCP server are the same verbs over HTTPS** (`packages/server/src/api.ts`,
  design §6.1, §14.2): `POST /api/v1/tasks` is the `add` verb through `ServerActs.act`, its
  `Idempotency-Key` the act's own key (so its receipts make the work once, and the task it made is
  read back off `task_created`'s `asked`); `GET /api/v1/tasks/<task>` is the task file, the state the
  user's Tade derived (`Server.holdTasks`, `unknown` while none runs — never its last state) and its
  review; `POST …/say` is a say into `agent:<task>`, marked `api`. `/mcp` is MCP's Streamable HTTP
  answered with plain JSON, one message a POST, **its tools those routes and nothing else** — a tool
  is added as a route first. **Who asks is a device's session as `Authorization: Bearer`** (the same
  hour-long session, `LinkServer.sessionOf`), never a cookie, a node never, and `/mcp` refuses a
  browser `Origin` that is not the desk's. **There is no long-lived token**: a client on a linked
  machine runs `tade server mcp` (`cli/src/server-mcp.ts`), which signs for sessions with that
  machine's key (`LinkClient.bearer`) and carries stdio lines to `/mcp`, so revoking the machine
  ends it. `knowledge_ask` is phase 3's, declared when it is built.
