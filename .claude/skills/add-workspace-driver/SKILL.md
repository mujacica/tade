---
name: add-workspace-driver
description: Add a new WorkspaceDriver (ghostty, kitty, wezterm, zellij, container) or change the driver port and its conformance suite. Use when lanes should live somewhere other than Tade's own PTYs, or when a driver lists, adopts, attaches, resizes or detaches lanes wrongly.
---

# Adding a WorkspaceDriver

A driver decides **where a process physically lives**. It does not decide where you look at it.
The port is `packages/drivers/core/src/port.ts`; the one implementation is `packages/drivers/pty`.

**Where things stand (December 2026):** lanes hold the person's own shells, sign-in, setup and the
*views* onto agents — never an agent itself, which lives in its agent host and outlives Tade without
any driver's help. So the tmux driver, and the sandbox driver that was tmux inside a box, were
removed: what they existed for — agents surviving the window — is the agent host's now. A
`workspace.driver: tmux` reads as `pty` and is said (`gone.ts`). What follows about tmux is history
kept for the reasoning it carries; a new driver is for where a *terminal* lives, not an agent.

## The job is: import the suite, run it, fix what's red

1. Create `packages/drivers/<name>` depending on `@tade/core` and `@tade/drivers-core` (plus
   whatever the backend needs), with `vitest` as a dev dependency.
2. `packages/drivers/<name>/test/conformance.test.ts`:
   ```ts
   import { testWorkspaceDriver } from '@tade/drivers-core/conformance'
   import { KittyDriver } from '../src/index.ts'
   // The argument is a workspace name: two calls with the same one must look
   // at the same lanes, because that is what Tade being reopened is.
   testWorkspaceDriver('kitty', (workspace) => new KittyDriver({ session: workspace }))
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
- **`keyboard()` tells a lane whether it has the window's keyboard**, as a focus report (`ESC [ I`,
  `ESC [ O`), and only to a program that turned DECSET 1004 on (`focusAfter`, read off the output
  going past: tmux has no format for it and passes the report to a pane that never asked as keys).
  Told before it asked, it is told again the moment it does, as a terminal would.
- **`attachCommand` must always return something that works.** It is the escape hatch that lets a
  human see a lane whatever the backend is — and, with `remoteAttach`, from any terminal with no
  Tade in the picture, a person's ssh session included. (`AttachOptions.embedded` — nothing of the
  backend's own around the lane, no key kept back — was for another machine's window, and has no
  caller since machine links went.) **Two terminals on two lanes each show their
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
  port's). That line's environment may hold the box's secrets, so it is handed over as an
  environment and never written on a line — the scope's `systemd-run` names, with `env -u`, only
  what to take away; a person's terminal (`line`, gVisor's process file named by its contents) is
  given no secret at all. A lane's program is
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
