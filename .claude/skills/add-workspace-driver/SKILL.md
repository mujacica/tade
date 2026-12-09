---
name: add-workspace-driver
description: Add a new WorkspaceDriver (tmux, ghostty, kitty, wezterm, zellij, container) or change the driver port, or add or change a RemoteLink (how this machine's Tade reaches another machine's — ssh, scripted), which is shaped the same way. Use when lanes should live somewhere other than Tade's own PTYs, or when another machine's Tade should be reached some other way or is linked wrongly.
---

# Adding a WorkspaceDriver

A driver decides **where a process physically lives**. It does not decide where you look at it.
The port is `packages/drivers/core/src/port.ts`; the reference implementation is
`packages/drivers/pty`.

## The job is: import the suite, run it, fix what's red

1. Create `packages/drivers/<name>` depending on `@tade/core` and `@tade/drivers-core` (plus
   whatever the backend needs), with `vitest` as a dev dependency.
2. `packages/drivers/<name>/test/conformance.test.ts`:
   ```ts
   import { testWorkspaceDriver } from '@tade/drivers-core/conformance'
   import { TmuxDriver } from '../src/index.ts'
   // The argument is a workspace name: two calls with the same one must look
   // at the same lanes, because that is what Tade being reopened is.
   testWorkspaceDriver('tmux', (workspace) => new TmuxDriver({ session: workspace }))
   ```
3. Implement until the suite passes. It covers the round-trip, output ordering, concurrent writes,
   resize, titles, replay, exit reporting, a quick command's first bytes, idempotent close, and
   typed errors.
4. Register it in `drivers` in `packages/workbench/src/registry.ts`. That map is the only place a
   driver name turns into an implementation.
5. Add the driver to the `workspace.driver` enum in `packages/core/src/config.ts`.

## Rules

- **Declare capabilities honestly.** `capabilities` says what the driver can do; call sites branch
  on those flags and never on `driver.id` (a lint plugin enforces it). A capability you declare
  must work; one you don't must throw `UnsupportedCapabilityError`, never fail silently.
- **Declare what it needs of the machine** (`programs`): each program it shells out to, what it is
  needed for in a clause, the arguments that make it print its version, and how to install it —
  `{ command: 'tmux', versionArgs: ['-V'], install: { brew: 'tmux', apt: 'tmux' } }`. That is what
  Settings › Updates, `tade update` and the setup wizard all fold together, so a driver that needs
  something of the machine is the only place that says so — and the exact command somebody is shown
  before it runs comes from here, never from a table in the wizard. Only declare an install you are
  sure of: a command that installs something else under the same name is worse than `instead`, which
  says where to get it. A driver that needs nothing declares nothing, which is an answer; the
  conformance suite refuses one nobody could look up or ask. A version floor is `oldest`, the same
  constant `available()` refuses below; and `available()`'s reason says what is wrong, never an
  install command — setup follows it with this machine's line out of `install`.
- **No implementation vocabulary in the port.** If you want to add `sendKeys`, `newWindow` or
  `selectPane` to the interface, the answer is no: find the neutral name, or it belongs in the
  driver's own module.
- **`capture` is the rendered screen, never the byte stream.** Plain text by default; with
  `styled: true`, the same rows with their colour and emphasis as SGR sequences and nothing else —
  no cursor moves, no clears — because the window draws them straight into a pane. A backend with a
  screen model (tmux `capture-pane -e`) gives this for free; one without has to build it from cells,
  as the pty driver does from its headless xterm.
- **`piece` reads a stretch of the lines, with the screen's numbers of the same moment.** It costs
  what it reads, however far back, and asking for one never counts as a lane being watched.
- **A capture is a whole frame, and where the newest one is half drawn it is the one before it.** A
  window draws what it is handed four times a second on a beat that has nothing to do with the
  program's, so a capture taken while a repaint is arriving is the top of the new frame over the
  bottom of the old — rows from two moments on one screen, which is tearing, and which nothing in
  the rows can be inspected for afterwards. **Where a frame begins is declared by a program that
  uses synchronized output (DEC 2026) and by no other, so both cases have to be answered**: for the
  declared one, wait for the end of the update; for the rest, the only boundary left is the write
  itself stopping (`QUIET_MS`, five milliseconds, measured off Claude Code — which emits no 2026 at
  all — repainting in three to six writes over two to seven milliseconds with twenty of quiet after
  them). Wait for quiet **only on the alternate screen**: a lane that prints and keeps what it
  printed cannot tear, because a part-written last line is what the terminal it is in shows too, and
  making it wait is latency bought for nothing. Both waits are bounded, and past the bound hand back
  the last capture known whole — **once**, and then draw what there is, because two frames of a lane
  nobody can catch settled is a pane that has stopped, which is worse than a torn one
  (`packages/app/test/wire/frame.probe.test.ts` is the argument). Held to it by
  `packages/drivers/pty/test/capture.test.ts`, which counts torn frames rather than looking at them:
  every row carries its frame number, so a capture whose rows disagree is proof. It was one capture
  in six, one in five with four lanes repainting under load, and one in twenty of the real program
  scrolled at forty notches a second; all three are none now, for two thirds of a millisecond more a
  capture. Not in the conformance suite, because a driver reading somebody else's screen (tmux's)
  cannot keep the promise.
- **An emulator the driver owns never runs on the thread that draws.** Parsing every byte every
  lane prints, and holding thirty megabytes of screen per lane, was the window's largest cost. The
  pty driver's emulators run on a worker (`emulator.ts`, started by `thread.ts`, sharing only
  `protocol.ts`) and push a frame once it has settled, for a lane somebody is capturing; a capture is
  answered from that frame when it already holds everything the lane printed before the capture was
  asked, and from the next one otherwise — so an echo is never a frame behind. The process stays on
  the main thread: node-pty in a worker deadlocks on teardown (measured, in `thread.ts`). A thread
  that dies — or leaves a question unanswered for five seconds, which is stuck, not busy — is started
  again from each lane's replay, three times, and then every screen is the last one known — never an
  empty one — and both are said through `trouble`. A cached answer still goes
  round the event loop once, or a loop of captures starves the output it is waiting for. And
  whether a program wants the pointer is read off the newest numbers on the spot, never waited for:
  the window sends a turn's presses and typing in order without awaiting any (`wire/outbox.ts`),
  so a press that waited on the emulators would land after the typing that followed it.
- **`screen()` is what the text cannot say.** How many lines the lane holds — screen and
  scrollback together, which is the most `capture` can return — and where the cursor is, as a
  column and how many lines *back from the last line `capture` returns* it sits (negative when it is
  on the empty rows below that line, which is where a program that just printed a line leaves it).
  Measure both exactly the way your own `capture` measures, or the window draws a scrollbar and a
  block cursor in the wrong places. The suite checks that a capture asked for more lines than there
  are returns exactly `lines` of them. It also says **whose the scrolling is** (`scrolling`): a
  program on the alternate screen keeps no scrollback for the window to move, so it is `lane` when
  it also asked for the mouse and `nobody` when it did not, and `window` for everything that
  prints. Read it off the lane, never off what the lane was launched with — a shell becomes an
  editor the moment somebody types one.
  `screen()` also says **how much of the pointer the program asked for** (`pointing`): `nobody`
  where it never asked, `press` where it wants presses and releases, `drag` where it wants movement
  with a button held too. Apart from `scrolling`, because one lane answers the two differently — a
  program that prints its conversation keeps every line and may still want the click that opens
  one. A backend that reports "in any of the mouse modes" is not reporting "wants movement": tmux's
  `#{mouse_any_flag}` is the first, and `#{mouse_button_flag}`/`#{mouse_all_flag}` are the second.
- **`wheel()` hands a notch to a program that asked for the mouse, and `point()` hands it a press,
  a drag or a release**, both behind `capabilities.pointer`. Encode with `wheelBytes` and
  `pointerBytes` rather than by hand — `pointerBytes` is also where "only as much as it asked for"
  is decided, so a lane that wants presses and no movement is answered the same way by every driver
  instead of by whichever one remembered to check. Send nothing at all to a program that never
  asked: bytes it cannot read as a pointer are characters typed into it. Your backend has to be
  able to say which encoding was asked for (tmux `#{mouse_sgr_flag}`; the pty driver watches the
  mode go past in the output), because the two are not interchangeable.
- **`paste()` hands a lane pasted text as its program asked for one**: `pasteBytes(text, bracketed)`
  wraps it in `ESC[200~`/`ESC[201~` only while the program has DECSET 2004 on, and otherwise types
  it with each line break as Enter (`\r`; a bare `\n` is ctrl+j, nano's Justify). Read the mode at
  the moment of the paste, never off what was launched — a shell turns it on at its prompt and off for
  the editor it starts: tmux `#{bracket_paste_flag}`, the pty driver `bracketedAfter` on the output
  going past. Markers sent to a program that never asked are keys to it (`~text~` in nano).
- **`fullScreen()` says whether the program in a lane is on the alternate screen** (DECSET 1049,
  1047, 47), read at the moment of asking as `paste` reads its mode: tmux `#{alternate_on}` in the
  lane's turn, the pty driver `fullScreenAfter` on the output going past. The window asks it as
  ctrl+k arrives in a shell's lane, so it decides whether a key is Search or nano's cut — a stale or
  guessed answer types a key into a program that did not want it.
- **`attachCommand` must always return something that works.** It is the escape hatch that lets a
  human see a lane whatever the backend is — and, with `remoteAttach`, the far half of a lane on
  another machine drawn as a pane of this one's window (`embedded`: nothing of the backend's own
  around it, no key kept back, the pointer the lane's). **Two terminals on two lanes each show their
  own**, which `tmux attach` does not: a session has one current window for all its clients. **It
  reaches its lane however the lane is titled** — by the backend's own id, never by a name
  `setTitle` can change, or a retitled lane opens on whichever one is in front. The suite's cases
  are `conformance-attaching.ts` — a suite's part, which ships nowhere by its name; the tmux recipe
  is `drivers/tmux/src/attach.ts` — a session per terminal with only the lane's window linked into it
  (by its id, `@3`), so a lane closed ends its terminals rather than moving them to another window,
  ended by a `client-detached` hook and **never `destroy-unattached`**, which ended the whole tmux
  server three runs in eight on 3.4 (Ubuntu 24.04's), as does making a window follow its clients'
  size while that session ends. It needs `run-shell -C`, so **tmux 3.2 is the floor**, and
  `available()` says so (`OLDEST`, declared as tmux's `oldest` too), which is what setup shows. Check a tmux change on 3.2a, 3.3a
  and 3.4 built in a `node:22` container, not only on the laptop's newer one.
- **A lane is the size of the screen a person last used**, and when that screen goes, of the one used
  before it (the suite's cases, `conformance-attaching.ts`; tmux's rule is `drivers/tmux/src/screens.ts`).
  A terminal is used by attaching, by a key and by being resized. Tade's own window is used only where
  somebody typed or pointed in it (`ResizeOptions.used`), so `resize` alone never takes a lane from a
  terminal: a `tade serve` nobody sits at, started again, made an agent a small box in a laptop's pane.
  A phone draws at its own size and never sets a lane's.
- **`detach()` lets go, `shutdown()` ends it.** Closing Tade calls `detach`, and under a driver
  claiming `detach: true` that must leave every lane running. If lanes cannot outlive us and cannot
  be found again, `detach` ends them — leaving processes nobody can see, drive or stop is worse
  than either.
- **Lanes that outlive Tade must outlive Tade's service too.** A unit's default
  `KillMode=control-group` ends everything in its cgroup when it stops — whatever process group,
  session or `setsid` a child used — so a server a driver starts from inside `tade.service` dies
  with every restart of it. The tmux driver starts its server through `systemd-run --user --scope`
  when this process is a service of the user's manager (`scope.ts`: `userServiceOf` reads
  `/proc/self/cgroup`), names the scope after its socket and makes it unique, and where no scope
  can be made says so through `trouble` and starts plainly — agents a restart would end beat no
  agents. A driver of a separate server program does the same at the one command that can start
  it; `test/scope.test.ts` holds it with a `systemd-run` on PATH that records and then runs.
- **`adopt()` is what makes `detach: true` mean anything.** A fresh instance must be able to find
  the lanes a previous one left and return handles that can actually be written to, with the spec
  intact. Store whatever that needs on the backend's own objects, as the tmux driver stores the
  lane id and spec on the window.
- **Typed errors:** `LaneNotFoundError` for unknown lanes, `LaneClosedError` after close.
- **`open()` must not leave a phantom lane.** If the command can't launch, reject and register
  nothing (the PTY driver resolves the executable before spawning, because node-pty reports a
  failed exec asynchronously).
- Prefer capabilities the backend genuinely has: a mux server (tmux, wezterm, zellij) can offer
  `detach: true`; an emulator-driven driver (ghostty, kitty) usually cannot.

## What the second driver turned out to need

`packages/drivers/tmux` passed the suite once these were right. They are likely to matter for any
backend that is a separate program rather than a library:

- **Order writes yourself.** `pty.write` is synchronous, so call order survives for free. Every tmux
  write is a separate process, so concurrent writes land in whatever order they finish. A per-lane
  promise queue, appended to synchronously inside `write()`, is what makes the ordering test pass.
- **Send bytes, not text.** `send-keys -H` takes hex, so control characters and UTF-8 survive
  exactly instead of being interpreted as key names.
- **Ask the backend to keep dead processes.** `remain-on-exit on` leaves the pane holding its exit
  status, which is the only way to report an exit code. Set it before opening anything, or a
  fast-exiting command is gone before the option applies.
- **Start no program on a timer.** The poll that sees a lane end runs forty times a second, and
  starting a tmux for each held the thread that draws for a third of the time. It is asked through
  one client that stays (`control.ts`, tmux's control mode), and by starting a tmux only where that
  client cannot be had. A lane's screen goes the same way, but its rows never come down that client
  — a line a program printed can read as the end of an answer — so tmux saves them to a file
  (`askKept`).
- **A test or a script never says `-L tade`.** tmux drops a `TMUX_TMPDIR` it cannot resolve and uses
  `/tmp`, where the machine's own server is: one measuring script's `tmux -L tade kill-server` ended
  every agent on ipax. End a server you started by its path (`-S <dir>/tmux-<uid>/<label>`). The
  suite's PATH starts with a `tmux` that refuses any server outside the run's root (`test/own-tmux.ts`).
- **Address lanes by the backend's own id** (`@3`, from `new-window -P -F '#{window_id}'`), never by
  a name you chose: names get sanitised, truncated and renamed.
- **Keep the lane id where the backend keeps state** (tmux user options, `@tade-lane`), so `adopt`
  recovers lanes exactly rather than reverse-engineering window names.
- **Replay only what has already been delivered live.** If replay reads to the end of the buffer,
  the poller delivers the tail again and the subscriber sees it twice.
- **Start listening in the same breath as the process.** tmux runs one invocation's commands back
  to back before it next reads a pane, so `new-window … ; pipe-pane …` catches everything, and a
  `pipe-pane` of its own afterwards caught nothing from a `printf` and missed a `node -e` one time
  in six under load. That one invocation addresses the window by a unique name, the only exception
  to the rule above, because its id is not known until it returns. A pipe also makes tmux before
  3.8 read a dead pane to the end: it checks for unread bytes only on a pane with one.
- **A dead pane is not a written-down pipe.** tmux calls a pane dead once the last bytes are in
  the pipe, and `cat` may not have written them yet, so an exit reported then can arrive ahead of
  the bytes. From 3.8 tmux closes the pipe as the pane dies and `cat` says when it is done
  (`pipe.ts`). Before 3.8 the pipe stays open, and `pipe-pane` refuses a dead pane in every
  version, so there is nothing to wait for. Read which case you are in off `#{pane_pipe}`, never
  off a version number.
- **Anything the backend runs through a shell must be shell-quoted**, even though the backend itself
  is invoked with an argument array and no shell. **And whatever it reads itself must be read as
  given**: tmux ends a command at any argument that *ends* in `;`, so a lane's cwd or env value
  ending in one split `new-window` into `unknown command`. Everything a lane was given goes through
  `literal` (`pipe.ts`), which ends it in `\;`, tmux's own literal `;`, the same from 3.3a to 3.8.
- **Lanes open together, so what opening needs is made once.** A machine starts its agents at once,
  and every open that found no session made one: four opens on a fresh driver were one lane and
  three `duplicate session`. The first open makes it and the rest wait on that promise
  (`session.ts`); the conformance suite opens its eight quick lanes from cold to hold it.

## Lanes in a box: the sandbox driver

`packages/drivers/sandbox` is the tmux driver run somewhere else, and is what makes an agent in a
box outlive the node that started it (Tade Server design §6.2). Held by the suite in a `none` box,
and in gVisor where runsc can make one here (`test/conformance.test.ts`).

- **A place, not a second driver** (`TmuxPlace`, `drivers/tmux/src/place.ts`). Everything the tmux
  driver starts — each tmux, the kept client, the server in its scope — goes through
  `place.start`, which for a box is the line the box hands over (`Sandbox.program`, the sandbox
  port's; gVisor's terminal form is a process file named by its contents). A lane's program is
  found there (`find`), and its output is written by `cat` there into a folder the box shares with
  the node at the same path (`folder`). Whatever a box can write, the driver reads with
  `O_NOFOLLOW`, so a link in place of a pipe file reads nothing of the node's.
- **Its server by path, in the box's own home** (`socketPath`, `-S`), never by name: tmux falls
  back to `/tmp` for a `TMUX_TMPDIR` it cannot use, and a box with no boundary shares the machine's.
- **A box's process ids are not this machine's**, so a lane reports `pid: null` unless the box
  contains nothing (`sharesProcesses`, from `boundary: 'none'`), and the hang-up look and the
  `SIGCHLD` nudge stay off (`ownProcesses`). The suite proves a pid-less lane outlived a detach by
  driving it after adoption, kills one from inside (the echo child's `die`), and never signals a
  pid it was not given — `kill(0)` is the test runner's own group.
- **Made by the node for each box it holds** (`@tade/node`), never in the workbench's registry:
  no `config.yaml` could give it a box. `NodeAgent.close()` detaches each box's driver;
  `NodeAgent.open()` lists the provider's boxes and adopts their lanes, and a lane found again
  opens on a styled capture of its screen, because its replay was the node that stopped.

## Native dependencies

If the backend needs a native module, check it works under pnpm's layout before building on it, and
that it needs **no install script**: npm 12, pnpm and bun hold a dependency's scripts until somebody
approves them, so a module that compiles or fixes itself on install is a step `npx tade-sh` cannot
take. That is why the pty driver's node-pty is `@lydell/node-pty`, pinned exact — microsoft/node-pty's
own prebuilds in one optional package per platform, `spawn-helper` packed executable — and why
`helperAt` finds the helper through the wrapper, the only package that depends on the platform one.
Prove a swap of it with this suite on macOS and in a `node:22` container (linux arm64 and amd64).

## A RemoteLink is the same shape

`packages/remotes/core` is the other port this recipe covers: how this machine's Tade reaches
another machine's, as an owner device of its away view. One object holds any
number of remotes the way a driver holds any number of lanes; the registry is `REMOTE_LINKS` in
`@tade/workbench/remotes` (the lowest package both the window and the CLI depend on); capabilities
are declared (`pairs`, `identifies`, `terminals`, `fetches`); and `@tade/remotes-core/conformance` is the suite, run against **far ends
that are real away views** (`@tade/remotes-core/far`: `@tade/web`'s own listener in a home of its
own, owners minted into its device list), so a link is held to the protocol a VPS speaks and not to
a stand-in kinder than it. The two implementations are `scripted` (far ends by name out of a table,
over loopback) and `ssh`.

- **What an implementation brings is small**: how to pair and sign out, and how to reach one
  remote's loopback listener (`Reaching`). `linkOver` builds the rest — the stream follower, the
  cursor, the deadlines, the backoff, the presence — once (`follow.ts`), over rules that are pure
  (`held.ts`). An implementation may build its own; the suite holds it to the same things.
- **A link may sign in with a credential of its own** (`PairAt.ownCredentialFor`, `Paired.signsIn`):
  `ssh` mints a key per remote at pairing, installs and proves it there, uses it alone
  (`IdentitiesOnly`) wherever its file is, and takes it out at `unpair` (`remotes/ssh/src/own-key.ts`).
  Nothing about it may fail a pairing: one that cannot have it signs in as before, and says why.
- **Nothing a frame draws waits on it.** `open`, `beat`, `wake` and `present` return at once and
  **never throw** — a remote that cannot be reached at all is a link that is down with the reason,
  and `linkOver` turns a `reaching` that throws into exactly that. A dial overtaken by another (a
  wake, a redial) is told so by its number, so a late answer never overwrites the one that replaced
  it.
- **The cursor is `(epoch, rev)`** and nothing reads `seq` or a byte offset; another epoch, a
  revision past ours, a gap or a delta that will not apply is a snapshot. **A held projection is
  never emptied by trouble** — down keeps it and its age (`heardAt`, this machine's clock).
- **Read a frame for its shape, not field by field** (`readSnapshot`): the away protocol adds a
  field without moving its version, and two machines are two installs, so a strict parse is a link
  that breaks the morning one of them updated. Only another `v` is refused, with "update the older".
  **So a held projection is anything the remote wrote, escape sequences included**, and nothing
  draws or prints it as it came: the window reads it through `machines.ts` alone, which reads each
  field as what it should be or not at all and reduces every string to text (core's `printable`); a
  link's `said` and a carry's answer go through `printable` too, because a parser's error quotes what
  it was sent and a `notice` frame is the remote's own words.
- **Ended is not down.** A `204` or `401` on the stream, or a `revoked` frame, is the remote saying
  this machine's session is over, and nothing redials it; only pairing again changes that.
- **Presence goes as an age, never a moment**, because the two clocks are two clocks, and only
  when it is new, no oftener than `PRESENCE_EVERY_MS` (`@tade/web`'s `presence.ts` is the far half).
- **The window writes transitions, not tries** (`wire/remotes.ts`): `remote_linked` once it holds a
  cursor, `remote_unlinked` down or ended, nothing for a redial — and `tade remote status` folds those
  lines (`linksSeen`) rather than asking the window.
- **Every machine knows which ones are down** (`@tade/core`'s `machines-seen.ts`, the window's
  `wire/machines-seen.ts`): `machine_seen` transitions, `to` from a link's state (`closed` where the
  remote's `closing` notice left `Held.bye`, `lost` where it went without one, and a closed machine
  that still does not answer stays closed), `from` from what a machine that links here says at
  `/api/seen` — a beat every `SEEN_EVERY_MS` while its window is open (`Follower.carrySeen`), a
  `goodbye()` as it quits (the port's, with `GOODBYE_MS`; `shutdown` says none, because it lets go
  for any reason), and on waking how long ago it slept (`wake(now, went)`). Silent past
  `LOST_AFTER_MS` with no goodbye is `lost`, written by the machine that noticed. A lid closes
  faster than anything can say so, so a sleep is said when it is over. The list rides the
  projection whole (`Snapshot.machines`), so a phone on the VPS draws the Mac closed.
- **What a link held survives a restart** (`kept.ts`): each projection, its `heardAt` and cursor in
  `<home>/machines/<name>/projection.json`, `0600`, written no oftener than `KEEP_EVERY_MS` and
  once more as the link is let go of, read back for its shape and seeded only while nothing newer is
  held — so a window opened while a remote is down draws it `as of`. A write that fails is
  `Held.kept`, said once.
- **A call is not the stream** (`call`, `call.ts`): one owner's request, with a deadline on all of it
  and a bound on what is read, over a stream the implementation opens for that call alone
  (`Transport.connect`) — so the CLI with no window open can make one, and one made beside a held
  link never disturbs it. It is what the carry rides on (`add-config-key`'s *What a remote is
  given*); the far end answers it as the real away view does. **Sharing notes rides the held link
  instead** (`request`, `app/src/wire/notes-shared.ts`): it happens only while one is up, again and
  again, so it asks over the connection that is already there.
- **Every machine's journal is kept on every other** (`@tade/core`'s `feeds.ts` the rules,
  `@tade/workbench`'s `feeds.ts` the store and the exchange, `app/src/wire/feeds.ts` the cadence, the
  far half answered by the heart at `POST /api/feeds/share` so a screenless hub keeps and relays
  them). A copy lives apart from this machine's journal under `<home>/machines/<id>/`, keyed by the
  id in `machine.json` (never by a remote's name, which can change) and the journal's epoch, minted
  with the journal and again by `tade host restore`. **Only `FEED_TYPES` travel** — every type is in
  it or in `STAYS_HERE` with why (`core/test/feeds.test.ts`) — so the origin's compaction never moves
  a cursor. The cursor is `(machine, epoch, seq)` and integrity a hash chain over the served lines;
  **a fork is kept whole beside the new copy and said** (`feed_forked`), and between two relays that
  disagree neither is believed until the origin is heard. **Anything that compares `seq` reads only
  this machine's lines** (`ownLines`; the queue does it in `ownFacts`), and a fold across feeds labels
  each line (`FleetEvent.machine`) and never adds what each machine counted by its own clock
  (`tade stats --fleet` is a table per machine). Where two machines stand is the state hash over
  feeds, notes and kept settings (`syncStateOf`): `remote_synced` only when the word changes, and
  `sync.json` beside the copy for `tade machines`. A task name is checked against every copy
  (`namesElsewhere`); a take whose name the two made apart is renamed and said, one that came by a
  take before is refused. The property test and the 20,000-line ceilings are
  `workbench/test/feeds.test.ts`; two real `tade serve` over sshd are the rehearsal's last case.
- **What happens there is drawn here as it happens, never on a beat.** A journal line that moves how a
  task stands brings a look (`look-soon.ts`, `Live.soon`, 400 ms apart at the least), the look is the
  frame on the stream, and a held projection that moved is a frame here. A line a wait on another
  machine reads (`FLEET_WAIT_READS`) brings a *quick* exchange (`FleetFeeds.soon`, one a second at the
  most): one request, with what each is missing in it. **A new kind of line that changes a row goes in
  `LOOKS_AT`**, or it is two seconds late on every other screen. A press that starts work is drawn as
  `starting` until its machine answers (`starting.ts`) and as nothing more; on the Desk page the word
  goes beside that machine's copy (a `starting` frame, `web/copies.ts`), never in it. Work
  it has not reported has a row of its own there (`next/asked-rows.js`, read only once there is some),
  with the key the reported row will have, and what came of it in its place: `no`, or `unknown`. The limits are
  `app/test/wire/there-at-once.test.ts`, over a link with a 300 ms round trip (`slow-wire.ts`).
- **The orchestrator's conversation is one on every machine** where its harness can keep one
  (`add-worker-adapter`'s *Being the thing you talk to*). Each machine keeps its own record, which
  only ever grows, and a copy of each other machine's conversation entries beside its journal's copy
  (`conversationCopyPath`, built on `feedDir`). The hub is whatever `hubOf` names; the window asks it
  over the held link at `POST /api/conversation` (`app/src/wire/conversation.ts`, the far half the
  heart's), and the hub keeps the turn lease in memory, run out after 90 s unless renewed. **Before
  each turn** the gate (`one-conversation.ts`) takes the lease, exchanges in bounded rounds, takes in
  what came and has the harness read its record again; **after it** gives back and lets go. Where
  the hub cannot be reached it carries on and says so once. **Only a machine that dials the hub,
  holding the lease with both copies whole, ever merges a fork** — the hub only adopts, since it
  cannot tell whether what it was given is all there is — so one fork is never merged twice. A
  phone's turn is refused with who is answering rather than kept waiting.
- **Reload is every machine's** (`app/src/wire/fleet-reload.ts`, the rules pure in `fleet-due.ts`):
  the strip's reload, `/reload` and `tade_reload` start again each machine this one is an owner of
  — one behind first moved to this one's version by its own `tade host upgrade --yes --to`, in a
  terminal over the link — through its own `/api/restart` (a `tade serve` restarts its unit), then
  this window. Every step is said, a machine whose lanes would stop is not restarted, and the window
  that comes back reads `reload-check.json` and says whether the conversation is one across them,
  from both ends: its own exchange (`oneWith`) and each machine's `orchestrator` in `/api/machine`.
  **A reload due is said once per cause**, only where the two are apart and something moved there
  that a restart puts to use (a sign-in, a model, a Tade that now says how its orchestrator
  stands), and only after it stood `SETTLE_MS`, so what settles by itself is never said.
- **Quiet is not gone** (`Follower.look`). A live stream that says nothing for `QUIET_MS` gets one
  small request through its own door. Answered: only the stream is stale, and it is read again from
  the cursor with the link never called down. Taken and not answered: the Tade there is busy —
  `Held.busy`, drawn *busy · as of*, kept for `BUSY_MOST_MS`. Not taken: it is gone, and the link is
  down. Letting go of a busy one and dialling again every 25 s set off everything a link coming up
  starts, five times in two minutes.
- **A request says whether it is safe to ask twice** (`AskHow.again`): a read is, and so is anything
  with a key of its own. Such a one is asked again across a dropped connection, and waits for a link
  lost under `RELINK_MS` ago, all within its own time. `LinkError.sent` is false only where nothing
  can have arrived; "nothing was done" may be said on that and on nothing else.
- **One act is one key, safe to ask with again** (`acts.ts`, `act-receipts.ts`): `asked` is written
  before it runs and `came` after, kept a day, so a lost answer, a relink or a restart there is
  answered with what happened and never done twice. The answer says where it stands
  (`ActState`): `going` and `starting` are asked again, `unsure` is a Tade that closed half way. The
  near side keeps the key of an act nobody answered (`unresolved`), so the same thing asked for
  again is that act. Never mint a key from a model's call id.
- **Or the hub owns the conversation** (`machine.orchestrator: hub`, off by default; `hubOwns`). Then
  this machine starts no orchestrator and exchanges nothing. What stands in for it is a `Thinker`
  (`app/src/wire/hub-talk.ts`) that writes each message to disk (`hub-files.ts`), sends it in order
  under one key to `POST /api/hub/words`, and drops it only once the hub says it has it. The hub
  (`hub-words.ts`) writes it down **before** it says so, and writes that its turn began **before** a
  word reaches the model: a kill anywhere loses nothing and says nothing twice. What is drawn is the
  hub's own lines (`hub-transcript.ts`). Whether it has taken hold is `hub-owner.json`
  (`hub-owner.ts`), written only after the hub said it has everything said here
  (`OneConversation.handOver`). `test/wire/one-owner.test.ts` proves it with two Tades; run it with
  `TADE_BIG=600` after touching any of these.
- **Nothing waits in a turn for another machine's turn.** The two are one conversation under one
  lease, so `tade_remote_tell` answers at once and its reply comes as a message (`remote-talk.ts`),
  matched by the message's own reference. A line said from away behind another turn carries `waits`
  until its own turn begins, and is moved below it then (`deviceTurn`).
- **Every field of a task goes with it, or has a reason not to** (`take-fields.test.ts`). A field an
  older Tade refuses is left out and said; the answer says whether the work starts there
  (`TakeAnswer.waits`), and `start` is the person having asked for it to.
- **`two-tades.test.ts` is the end to end**: two windows, one lease, a connection stalled and cut,
  two hundred asks. Run it after changing any of this.
- **The orchestrator acts on any machine through that machine's own gate** (`tade_remote_act`):
  inside it every call the tool makes back to Tade goes there as `remote/act` under a key of its own,
  and the far side runs it by `ToolHost.act` under an owner's arm (`app/src/wire/acts.ts`), once per
  key. A machine that links here cannot be called, so its acts wait in this machine's outbox, asked
  for on that machine's beat (`POST /api/acts/outbox`) — the hub never holds a credential for the
  Mac. The person's `said` lines travel with an act and count there only while it runs
  (`@tade/workbench`'s `carried-words.ts`, read by `saidLately` and `theirLine` alike), and what it changes is written `orchestrator via <machine>`. **An act taken from an
  outbox is not an owner's**: it is schema-read (`readOutboxAnswer`), run under `outboxArm` (the
  tidy tier alone — stop, close, park, pause — never a steer or a note, judged by `allowMethod`)
  and its quoted lines are not read — anything that controls the hub, an injected agent there
  included, writes whatever it likes into its outbox. Its hub gets more than tidy by
  `machine.hub_may`, which is `everything` unless a person on that machine chose `tidy` — the phone
  talks to the hub, and a hub that can only tidy cannot start what is asked of it there; Settings
  says that whatever holds the hub then runs commands here. It counts for its hub whether the hub
  owns its conversation or keeps one with it; a refusal under `tidy` names that setting
  (`tidyOnly`, `OutOfReach`). **A project on one machine alone names it** for `tade_remote_act`
  (`remoteNamedBy`'s `homes`, as each machine last told this one): "install agewright" names the
  laptop where agewright is nowhere else; on two machines it names neither. **On the hub, a machine that links in is reached by `tade_remote_act` alone**, and
  everything that could read as "nothing reaches it" says so (`ACT_THERE`, `onlyActedOn`): its
  orchestrator once told the person on their phone that nothing could be done on the laptop.
- **A browser here reaches that machine's own `/connect` through `pages`** (`pages.ts`, `tade remote
  connect`): what a source's own page shows the person is pasted into that machine's page and never
  carried by an owner's ask, so a loopback port here passes `GET`/`POST` on `/connect` and below,
  a `Transport.connect` stream per request, with no cookie either way, and only while held open.
  Its `Host` and `Origin` are the browser's, which that machine answers as its own loopback door.
- **A terminal there is the one connection a person is at** (`terminal`, with `terminals`): what to
  run here for `tade <words>` there, each word checked — a harness's own sign-in, typed into by the
  person, so the token goes where that harness keeps it and never through Tade. **`attach` is the
  same for an agent's lane**: the line is the remote's own (`/api/attach`, its driver's
  `attachCommand` — only that machine knows its socket, session and window), handed back to it as
  one line of printable text or not at all; how it gets there (`ssh -t`, or mosh where both
  machines have it) is the implementation's, said in `by` and never branched on.
- **A terminal there says how it ends and whether it got there, never the window by guessing.**
  `lost` is the exit by which a way says its connection went (ssh's 255), so the window runs
  again, on the link coming back, only a terminal that ended by it — never one closed, or ended
  there (`wire/remote-terminals.ts`). `proving` is for a way that can wait without ending (mosh
  with its UDP closed): how long it is given and the words on its screen that say it is still
  waiting; past that the window tells the link (`attached`), which answers another way for that
  remote until a later try of it works.
- **`request` rides the held link** (its door, while live): what a window asks again and again — an
  agent's screen, a verb — so never a connection of its own, and never anything while the link is
  down. `call` is the one that makes its own, for the CLI with no window open.
- **Git rides the link too** (`repository`, with `fetches`): how git here fetches a repository there,
  as a URL and the environment git is run with — `ssh://<address><root>` with `GIT_SSH_COMMAND`
  made this link's own ssh (`BatchMode`, the window's master by `-S`, `ControlMaster=no` so a fetch
  never becomes one), a path for `scripted`. The root is the remote's own answer
  (`/api/repositories`, an owner's) and is refused unless `rootOk` — absolute, plain, no `..` —
  because a shell there reads it. It is what this home's mirror of another machine's branches is
  fetched by (`app/src/wire/mirrors.ts`); the conformance case runs `git ls-remote` through it.

What the ssh link turned out to need, each held by its tests:

- **One ControlMaster per remote, started with `-f`**, which exits 0 only once it has signed in and
  bound its forward (`ExitOnForwardFailure`) and lets go of its pipes, so `runProgram` can wait on it
  with a deadline. `-O check` finds one a crashed window left; `-O exit` lets one go.
- **The forward ends in a Unix socket made `0600`** (`StreamLocalBindMask=0177`, in the home's
  `runtimeDir`), not a loopback port every user of the machine can open — what goes through it is
  your keyboard on the other machine. `StreamLocalBindUnlink` clears the one a dead master left. The
  paths are hashes, because a socket path is capped near 104 bytes.
- **`BatchMode` always**: there is nobody at a terminal to answer, so a key with a passphrase fails at
  once with ssh's own words. The one connection that is not is `terminal`'s, which a person is at.
- **`ForwardAgent=no` and `StrictHostKeyChecking=yes` on every session** (`NO_AGENT`, `KNOWN_ONLY`),
  on the command line so a person's `~/.ssh/config` cannot loosen them; only `known.ts` names its
  own checking, for the first meeting (`test/known-only.test.ts`, `test/agent.test.ts`).
- **A machine never met is met on a press, by ssh's own verdict and ssh's own line** (`known.ts`).
  `identify` asks ssh under `StrictHostKeyChecking=yes` whether the host is known, new or changed,
  and for one that is not simply known lets ssh write what the host offers into a throwaway
  `known_hosts` (`accept-new`, nowhere real) — so a jump host, a `HostKeyAlias`, a hashed file and a
  second file are answered as for every other connection. `trust` looks again and appends exactly
  those lines to the first `UserKnownHostsFile` `ssh -G` names, only where the host offers exactly the
  fingerprints the person was shown, and **never past `changed`**: that is a machine in between or a
  machine rebuilt, so it is said with `ssh-keygen -R` and never done. `tade remote add` shows the
  fingerprints and asks, or takes `--accept-key` for each; a fresh `sshd` never met
  (`startSshd({ met: false })`) is what holds it.
- **The call goes over `ssh -S <control> -W 127.0.0.1:<port>`**: over the window's master where one is
  up, on its own where not, and never starts or ends one — a call from a shell must not leave a
  master nobody ends, nor end the one a window is reading.
- **One turn at a time per remote**: a wake that drops the master while a dial is signing in would
  start a second master over the first.
- **A command over SSH gets the system's PATH**, without the profile that put a version manager's
  `bin` on it — `tade` and the `node` it runs on are `command not found` there unless named whole
  (`--tade`, `remotes.<name>.tade`), and the destination and the command are refused at the schema
  for anything but their shape, because one becomes an argument to `ssh` and the other a word a
  remote shell reads.
- **mosh only where it can work**: `mosh` on this machine and `command -v mosh-server` answered there
  (over the master, kept ten minutes), never for an `ssh://…:port` destination mosh cannot take, and
  declared `optional` beside `ssh` (`MOSH_PROGRAM`) — remote links' programs are folded into what
  the machine needs (`workbench/src/programs.ts`), so a VPS lists it too. UDP 60000–61000 must be
  open there, which `tade remote add` and `tade setup` on a server name as an optional step
  (`moshPortsSaid`). Where it is not, mosh sits on `Nothing received from server on UDP port …`
  for fifteen seconds (mosh 1.4), so it is handed back with `proving` (`MOSH_WITHIN_MS`, read by
  `moshWaiting`), and a remote it did not get through to is written down beside the master's socket
  (`moshRefusedAt`) and goes over ssh for an hour (`MOSH_AGAIN_MS`), or until a try works.
- **Tested against a real `sshd`** run as the person running the suite (`test/sshd.ts`: keys made
  for the run, a client config, one real login before anything counts), and skipped with the reason
  where none will start — so its coverage moves with the machine (`MOVES`).

