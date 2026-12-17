// What each package has to cover, and what this cannot see.
//
// The tables and the rules, with nothing under them: no clock, no filesystem,
// no child process. `scripts/coverage.ts` runs the suite and hands what it
// measured to `readCoverage` here, and `test/coverage-floors.test.ts` hands it made-up
// readings and checks that each rule fires — which is the whole reason the two
// are apart. A gate is exactly the sort of thing that fails by quietly doing
// nothing, and a gate that runs the suite on import is a gate nothing can test.
// It is the `notices.ts` / `notices-stamp.ts` split, for the same reason.
//
// **Why a floor per package and not one number for the repository.** A single
// percentage hides the thing worth knowing. `packages/core` is pure functions
// of what they are handed and is at 97%; what is left of `packages/cli` once
// the program itself is taken out is at 65%. Added together they are 88%,
// which is true of nothing and answers no question anybody has. Worse, one
// number can be held up by the cheap half of the repository while the
// expensive half falls, and nothing says so. So: a floor each, at what that
// package already does, and a package that slips is named.
//
// **What this cannot do.** It counts lines that ran. A test that executes a
// function and asserts nothing raises every number here, and is worse than no
// test at all, because it makes this file lie. Nothing mechanical can tell the
// two apart — so the rule is a rule for people: never write a test to move a
// number in this file. If a floor is in the way, the honest moves are to cover
// the thing properly, or to say in the commit message why it is not worth
// covering and lower it.
//
// The shape is one table, checked in, and a ratchet: a coverage floor may only
// go up.
//
// Nothing here can quietly stop working, which is the failure a gate is most
// likely to have: a package the report never reached is a named problem, an
// excluded file the report never mentioned is a named problem, and an excluded
// file that turns out to be measurable is a named problem too. There is no
// answer this returns that looked at nothing and called it fine.

const TABLE = 'scripts/coverage-floors.ts'

/**
 * What each package must cover, in percent of lines that ran.
 *
 * A number here may go UP in the commit that earns it, and never down without
 * a reason in the commit message. Each is set at or just under what that
 * package covers today — one to two points under, which is margin for a
 * machine that takes a different branch, not room to lose work in.
 *
 * Read the low end as a map of where the tests are not: the ones at the top
 * are the ones that spawn something real and are hardest to reach, and each of
 * them has a note saying what is uncovered inside it.
 */
export const FLOOR: Record<string, number> = {
  // What is left of the CLI once the program itself is taken out (see UNSEEN):
  // `commands/voice.ts` and `telemetry.ts` are the two with real gaps. 70 -> 77
  // when the mark shown while the window opens came with its tests
  // (`splash.ts`, pure, and `opening.ts` under fake timers). 77 -> 80 with
  // `tade host caddy`, whose steps and look (`host-caddy.ts`) are tested whole.
  // 80 -> 83 with `tade remote add`'s guided half (`remote-guide.ts`), driven
  // in-process against a scripted link and a real far end; what is left of it
  // is the prompt at a real terminal. 83 -> 79 with `orchestrating.ts`, which
  // was in UNSEEN until `server-tade.ts` started the orchestrator in process
  // for `tade server` (`server-plan.test.ts`, `server-boxes.test.ts`): not
  // coverage lost but 211 lines counted for the first time, 87 of them run.
  // 79 -> 83 with `orchestrating.test.ts`, which holds it in process with a
  // scripted harness (every tool handed on, starting, starting again, going
  // fresh, its tools again, another machine owning it): about 183 of the 211.
  // What is left of it is following another machine fresh and the waits.
  // 79.1 after the server's phases 3-7 came in (efd05157), whose CLI was tested
  // only through the binary: `server-people.ts`, `server-govern.ts` and
  // `server-knowledge.ts` counted 222 lines, 41 of them run. 84.8 on both OSes
  // with their in-process tests (`server-people-in-process`,
  // `server-govern-in-process`, `server-knowledge`), against a real server on
  // its socket, real git and a stand-in `gh`.
  'packages/cli': 83,
  // 77 -> 85 with reviewing a pull request, whose policy half (`reviewing.ts`)
  // is pure and fully covered. What is left uncovered is what it always was:
  // the fixing, which starts an agent.
  // 85 -> 89 with ec87e9f4, which wrote a comment from the Desk and tested it (90.7% on Linux).
  'packages/extensions/review': 89,
  'packages/harnesses/claude': 77,
  // 67.4% with no `grok` on the PATH and 79.1% with one (MOVES). 67 -> 69
  // with `still.ts` tested as Claude Code's is (69.7% with no `grok`). What is
  // measured and untested is `sessions.ts`'s carrying a conversation across.
  'packages/harnesses/grok': 69,
  // 93% with no `opencode` on the PATH, its adapter driven against a stand-in
  // that answers as OpenCode 2.4.1 did; the live lane adds what only the real
  // one does (MOVES). Its plugin runs inside OpenCode and is measured here
  // through `plugin.test.ts`, which loads it as OpenCode does.
  'packages/harnesses/opencode': 91,
  'packages/orchestrator': 77,
  // `src/wire/` is the hole and everything else here is over 89%: the pure
  // layers (`view/` at 97%) are what the goldens hold, and the wiring is what
  // reaches lanes, files and the machine.
  'packages/app': 88,
  // 83 -> 87 at 88.7%, as the ratchet asked once agents running as a Unix
  // user of their own had taken 117 lines out of `src` (9b6725f6).
  'packages/harnesses/codex': 90,
  // 93.9 when it came in, every line of it driven against the scripted ACP
  // agent; 90 -> 93 when it read 94.0 and the ratchet asked.
  'packages/harnesses/acp': 93,
  // Not measured when it came in (its tests were written, not run, under the rule that agents
  // run none): the first full run sets it — at or just under what it reads.
  'packages/harnesses/durable': 75,
  'packages/extensions/sentry': 84,
  // Went up when `checks_propose` went: what a project checks is read from its
  // own CI and its own hook, so the tool that wrote it down had nothing left to
  // write, and the branchy half of this extension left with it. 89 -> 92 when
  // `checks_log` learnt to show a red bun run's kept failures and
  // bun-log.test.ts drove it: 96 of 103 lines, 93.2% on both OSes (54e67435).
  'packages/extensions/checks': 92,
  // Up with the tickets capability: the table answers about the things people
  // file as well as the branches they offer, and it is the second
  // implementation the conformance suite needs to stay honest about either.
  'packages/forges/scripted': 89,
  // 86 -> 89 with changing queued work once it is made (`queue-changes.ts`),
  // whose every refusal has a test: the slack it read was 4.2 points.
  // 89 -> 92 when the batch at f5a518fc read 93.1: 4.1 points of slack.
  'packages/workbench': 92,
  // Tade Server's core (design §6.3), measured on their own when they came in:
  // the index port's suite and its scripted index wholly, SQLite at 97.6, the
  // segmented journal at 94.4 and the server at 92.4 — whose gap is reading a
  // home whose files will not read. packages/journal 93 -> 95 at 97.2, when
  // recovery.test.ts drove a segment gone, an index of another journal or far
  // behind, a stale read, compacting what is sealed and a node's bad batch.
  'packages/journal-index/core': 99,
  'packages/journal-index/scripted': 99,
  'packages/journal-index/sqlite': 96,
  'packages/journal': 95,
  'packages/server': 91,
  // The knowledge layer (server phase 3): its mirrors, graph, pages, search,
  // `knowledge.git` and the two-way sync, each driven against real git and a
  // real SQLite. Measured 92 lines / 82 branches; the floor sits a little under.
  // 88 -> 93 when CI's merged reports read 94.8 on both OSes (49174718103).
  'packages/knowledge': 93,
  // Answers on it (server phase 3, design §5.4): the gathering, the citations,
  // the cascade with Jev's grounding check, proposed notes and the eval sets,
  // against two real indexed repositories, a scripted judge and a fake model.
  // Measured 95.5 lines; what is left is the Messages drafter's refusals that
  // carry no body. The server-held extension over it measured 98.6.
  // answers 92 -> 95 at 96.1, the extension 95 -> 98 at 99.2, on both OSes in
  // CI's merged reports (49174718103).
  'packages/answers': 95,
  'packages/extensions/knowledge': 98,
  // The node agent (server phase 1): 84.3 when it came in, with gVisor or
  // without, its boxes on the provider that contains nothing. What is not
  // reached is a master that answers a push with something unreadable.
  // 86.1 at da7be8b5, with telemetry's tests and the trace through a box: 85.
  'packages/node': 88,
  // The egress proxy (server phase 1): 95.2 when it came in, driven by the
  // three provider fakes, real git through git http-backend and a real TLS
  // client's hello. What is not reached is upstream sockets failing mid-stream.
  'packages/egress': 93,
  // The SandboxProvider port (server phase 1). Its suite's boxes run only where
  // a provider can make them, so core reads 97.4 with gVisor and 92.3 without,
  // and the gvisor provider 87.8 against 32.2 (`MOVES`). The floors are the
  // lower: CI's runners have no runsc, and macOS never will. 90.6 on Linux
  // once snapshots came in (phase 4), 91.9 with none's tests of a box named as
  // none can be and a snapshot that will not be taken or put back.
  'packages/sandboxes/core': 91,
  // firecracker (phase 4): 84.2 when it came in, against the fake Firecracker
  // in its tests (`fixtures/fake-firecracker.mjs`), which plays the guest with
  // the provider's own guest agent. Its conformance suite runs only on a
  // machine with KVM and Firecracker (`MOVES`); the guest's files run in other
  // processes and are plain JavaScript, which this does not count.
  'packages/sandboxes/firecracker': 83,
  'packages/sandboxes/gvisor': 31,
  // none: 89.7 when it came in (91 was mismeasured), 97.6 with its own tests,
  // where ending what a box left running is read from a /proc it is handed.
  // 97.1 once a box could be made from a snapshot, 98.6 with a box taken down
  // again where its snapshot will not go back in.
  'packages/sandboxes/none': 98,
  // The Integration port (server phase 2, design §6.2), measured when it came
  // in: the port and its suite at 97.6, the scripted platform wholly, Slack at
  // 95.8 against the fake Slack — whose gap is a socket that errors rather than
  // closes, and branches of the fake no case needs.
  'packages/integrations/core': 95,
  'packages/integrations/scripted': 98,
  'packages/integrations/slack': 93,
  // Linear (§8.2) at 96.1 when it came in, against the fake Linear through the
  // real door; the gap is the fake's refusals no case needs, and a token
  // endpoint that answers without JSON.
  'packages/integrations/linear': 94,
  // Jira (phase 7) at 96.7 when it came in, against the fake Jira through the
  // real door; the gap is the fake's answers no case needs and history paging.
  'packages/integrations/jira': 94,
  // Notion as a DocumentSource (§5.5) at 96.1 lines when it came in, against
  // the fake Notion; the gap is the fake's answers no case needs. Its
  // extension — the documents watch and the three tools over knowledge.db —
  // at 95.9, the gap a look the signal stopped part-way.
  'packages/integrations/notion': 94,
  'packages/extensions/notion': 93,
  // Confluence as the second DocumentSource (phase 7), against the fake
  // Confluence: 96.3 lines when it came in, the gap the converter's inline
  // macros and the fake's refusals no case needs; its extension at 99.1.
  'packages/integrations/confluence': 94,
  'packages/extensions/confluence': 97,
  // tade/1 (design §8.4), at 90.3 when it came in: its own conformance suite
  // run against the scripted server and the client both. The gap is the
  // client's reconnecting under a socket that errors rather than closes.
  // 89 -> 92 when CI's merged reports read 93.0 on Linux and 93.1 on macOS.
  'packages/protocol': 92,
  // 89 -> 92 at 93.3 once the conversation replication went with the machine
  // links (80a50ae3): its take/reload paths were the least-covered part.
  'packages/harnesses/pi': 92,
  // 89 -> 91 when macOS runners read 93.0. Not 92: `askCwds` reads `/proc` on
  // Linux and `lsof` everywhere else, so ubuntu covers three lines fewer.
  // 91 -> 93 when macOS runners read 95.2 and a laptop 94.7: 1.7 under the
  // lowest machine, rather than the 94 the runner asked for and 0.7 under it.
  'packages/status': 93,
  // Up with the issues half: the filtering GitHub's own documentation warns
  // about, who applied a label as against who wrote the words, and the
  // conditional request a poll lives on are each exercised against recorded
  // shapes, because the alternative is a test that spends a rate limit.
  'packages/forges/github': 93,
  'packages/mcp/http': 90,
  // The number is where its tests land rather than an aspiration. The local
  // door's spool, look, re-check and reply are covered end to end against a
  // real folder; the GitHub door's selector, provenance and five ways of
  // holding are covered against a real checkout and a scripted GitHub; the
  // Slack door's mention trigger, bounded sweep, revision rule and two-act
  // reply are covered against a scripted Slack, including the throttled tier
  // most apps actually get. What is left is the half a hand-edited spool file
  // reaches.
  'packages/extensions/intake': 95,
  'packages/extensions/deps': 94,
  'packages/mcp/stdio': 91,
  // 92 -> 95 when CI's own merged reports read 96.1 on Linux and 96.6 on macOS.
  'packages/drivers/tmux': 95,
  // 100 of its lines when it came in, under the driver suite in a `none` box
  // (and gVisor's where runsc is here, which covers nothing more of it): it is
  // the tmux driver given a place, and what is left of it is a box that
  // cannot hold tmux's folder, which its own test makes.
  'packages/drivers/sandbox': 96,
  'packages/voice/tts': 96,
  // 93 -> 94 when the emulators moved to a thread of their own and read
  // 96.4: what a frame promises is held in place by `emulator.test.ts`, and the
  // thread's three lines of wiring are named in UNSEEN.
  'packages/drivers/pty': 94,
  'packages/extensions/core': 93,
  'packages/extensions/resources': 93,
  'packages/extensions/jev': 94,
  // 94 -> 98 when 385daffd's tests of what Jev does took it from 93.9 to 99.5
  // and left the floor behind: 5.5 points of slack against the ratchet's 4.
  'packages/judges/jev': 98,
  'packages/mcp/broker': 94,
  'packages/voice/core': 94,
  'packages/core': 95,
  'packages/forges/core': 95,
  'packages/judges/core': 95,
  'packages/voice/stt': 95,
  'packages/checks/core': 96,
  'packages/harnesses/core': 96,
  'packages/checks/scripted': 97,
  'packages/drivers/core': 97,
  'packages/mcp/core': 97,
  // Pure functions of what they are handed and a schema: the away view's
  // projection, with no server in it yet. What the instrument cannot see is
  // `scripts/`, which is not under `src/` and does not ship.
  'packages/web': 97,
  'packages/telemetry': 98,
  'packages/checks/local': 99,
  // A runner over a box's shell, run against a real `none` box: every line,
  // where the floor leaves room for one the full run reads differently.
  'packages/checks/box': 99,
  'packages/judges/scripted': 99,
  'packages/mcp/scripted': 99,
}

/**
 * Packages whose coverage is a fact about the machine as well as about the
 * tests, and so have no one reading a ratchet can hold them to.
 *
 * `harnesses/claude/test/live-lane.test.ts` and
 * `orchestrator/test/claude.test.ts` are `describe.runIf(claude)`: they drive
 * the real Claude Code binary where it is on the machine and are skipped where
 * it is not. That is the right test to have — a harness nobody proved can
 * drive the program it adapts is a harness nobody should ship — and it means
 * `harnesses/claude` reads about 79% on a runner with no Claude Code and about
 * 93% on the laptop of somebody who works on Tade. The floor is the lower one,
 * because a floor has to be true everywhere; the slack rule is skipped, because
 * on half the machines that run it the slack is fourteen points and is nobody's
 * to close.
 *
 * `orchestrator`'s spread is two points rather than fourteen, and it is here
 * for the same reason rather than a smaller one: a floor that has to sit inside
 * a two-point window between what a runner reads and what a laptop does is a
 * floor that goes red on somebody the first time either end moves.
 */
export const MOVES: Record<string, string> = {
  'packages/sandboxes/core':
    'its conformance cases make boxes only where a provider can, and gVisor runs only on Linux with runsc',
  'packages/sandboxes/firecracker':
    'its conformance suite runs only where Firecracker can make a microVM, with KVM',
  'packages/sandboxes/gvisor':
    'its conformance suite, limits and hang-up tests run only where rootless runsc can make a box',
  'packages/harnesses/claude': 'its live-lane tests run only where Claude Code is installed',
  'packages/harnesses/grok':
    'its live-lane and headless tests run only where Grok Build is installed',
  'packages/harnesses/opencode': 'its live-lane tests run only where OpenCode 2 is installed',
  'packages/orchestrator': 'claude.test.ts runs only where Claude Code is installed',
}

/**
 * Files this cannot see, and why. Each only ever runs in another process, so
 * the coverage collected here — which is of the vitest worker — reads zero
 * however well it is tested.
 *
 * Excluding one is not a claim that it is covered. It is a claim that the
 * number would say nothing, which is worse than no number: a floor computed
 * over a file the instrument cannot see is a floor that measures the
 * instrument. Where a file here has no test at all that is a hole, and it is
 * named as one in the commit that put it here, because this list is about what
 * can be measured and not about what was.
 *
 * The list cannot rot: an excluded file that shows a covered line fails the
 * gate, because something imports it now and its line here is what stops that
 * counting. The one kind of import that measures nothing is a worker loading
 * a file without running what it does, and those are named in LOADED.
 *
 * What would change it: run the children under `NODE_V8_COVERAGE` and merge
 * what they write into the report. That is real work and it is worth doing —
 * it is 1,536 lines of the CLI, driven by twenty test files, currently
 * invisible.
 */
export const UNSEEN: Record<string, string> = {
  // The `tade` program. Its tests drive it the way a person does — sixteen of
  // the twenty files in `packages/cli/test` spawn `bin.ts` and read what it
  // printed and what it exited with — which is the right test for a program
  // whose exit codes and stdio are the thing under test, and is invisible from
  // inside a worker. What stays measured is the CLI's modules: `native.ts`,
  // `node.ts`, `io.ts`, `version.ts`, `telemetry.ts`, `program.ts`,
  // `commands/voice.ts` and `commands/setup-machine.ts` are all imported
  // directly by a test.
  'packages/cli/src/bin.ts': 'the binary',
  'packages/cli/src/attach.ts': 'puts a real terminal in raw mode',
  'packages/cli/src/format.ts': 'prints for `tade status`, which its test runs as a process',
  'packages/cli/src/with-workbench.ts': 'wraps a command in an open workbench',
  'packages/cli/src/commands/app.ts': 'a command of the binary',
  'packages/cli/src/commands/brief.ts': 'a command of the binary',
  'packages/cli/src/commands/chat.ts': 'a command of the binary',
  'packages/cli/src/commands/check.ts': 'a command of the binary',
  'packages/cli/src/commands/checks.ts': 'a command of the binary',
  'packages/cli/src/commands/config.ts': 'a command of the binary',
  'packages/cli/src/commands/documents.ts': 'a command of the binary',
  'packages/cli/src/commands/eval.ts': 'a command of the binary',
  'packages/cli/src/commands/host.ts': 'a command of the binary',
  'packages/cli/src/commands/lanes.ts': 'a command of the binary',
  'packages/cli/src/commands/mcp.ts': 'a command of the binary',
  'packages/cli/src/commands/notes.ts': 'a command of the binary',
  'packages/cli/src/commands/proposals.ts': 'a command of the binary',
  'packages/cli/src/commands/queue.ts': 'a command of the binary',
  'packages/cli/src/commands/schedules.ts': 'a command of the binary',
  'packages/cli/src/commands/serve.ts': 'a command of the binary',
  'packages/cli/src/commands/node.ts': 'a command of the binary',
  'packages/cli/src/commands/server.ts': 'a command of the binary',
  'packages/cli/src/commands/setup.ts': 'a command of the binary',
  'packages/cli/src/commands/spend.ts': 'a command of the binary',
  'packages/cli/src/commands/stats.ts': 'a command of the binary',
  'packages/cli/src/commands/status.ts': 'a command of the binary',
  'packages/cli/src/commands/summary.ts': 'a command of the binary',
  'packages/cli/src/commands/tasks.ts': 'a command of the binary',
  'packages/cli/src/commands/templates.ts': 'a command of the binary',
  'packages/cli/src/commands/web.ts': 'a command of the binary',

  // Programs somebody else starts. Each is a path handed to a spawn —
  // `REAPER_PATH`, `HOOK_PATH`, `MCP_PATH`, `TOOLS_MCP`, `secretCommand` — and
  // importing one runs it, which is why no test can hold one in its own
  // process. Two of them are driven for real by a test that spawns them
  // (`tools-mcp.test.ts`, and `print-secret` through `accounts.test.ts`); the
  // five that Claude Code and Codex run have no test at all, which is a hole
  // and not something this list closes.
  'packages/core/src/print-secret.ts': 'run by a program asking for its key',
  'packages/orchestrator/src/tools-mcp.ts': "Tade's tools, served to a harness over stdio",
  'packages/harnesses/claude/src/hook.ts': 'run by Claude Code, once per hook',
  'packages/harnesses/claude/src/mcp.ts': 'run by Claude Code for the life of a session',
  'packages/harnesses/claude/src/statusline.ts': 'run by Claude Code after every reply',
  'packages/harnesses/codex/src/hook.ts': 'run by Codex, once per hook',
  'packages/harnesses/codex/src/mcp.ts': 'run by Codex for the life of a session',
  'packages/harnesses/grok/src/hook.ts': 'run by Grok Build, once per hook',
  'packages/harnesses/grok/src/mcp.ts': 'run by Grok Build for the life of a session',
  'packages/harnesses/grok/src/statusline.ts': 'run by Grok Build after every reply',
  'packages/harnesses/core/src/reaper.ts': 'runs between Tade and a headless harness',
  // Both driven for real by `acp/test/lane.test.ts`, which starts the lane the
  // way a driver would and the tools server the way an agent would; what the
  // lane does is `client.ts` and `draw.ts`, which are measured in place.
  'packages/harnesses/acp/src/lane.ts': 'the program in an ACP agent’s lane',
  'packages/harnesses/acp/src/tools.ts': 'run by an ACP agent for the life of a session',
  // What it does is `signals.ts`, `gate.ts` and `tools.ts`, held against a real Harness in
  // `durable/test/harness.test.ts`; the lane itself has no test that starts it yet.
  'packages/harnesses/durable/src/lane.ts': 'the program in a durable agent’s lane',
  // Started for real by `durable/test/host.test.ts` (one per home, a lane gone, an agent ended,
  // SIGTERM) and `calls.test.ts` (a command outliving the process holding it); what they hold is
  // `agent.ts`, `calls.ts` and `lane-view.ts`, which are measured in place.
  'packages/harnesses/durable/src/host.ts': 'the agent host: one detached process per home',
  'packages/harnesses/durable/src/view.ts':
    'the program in a durable agent’s lane, a view onto the host',
  'packages/harnesses/durable/src/keeper.ts': 'what holds one command a durable agent runs',
  // Driven for real by `forked.test.ts`, which forks it and kills it; what it
  // does with its channel is `serve.ts`, which is measured.
  'packages/status/src/child.ts': 'the process a window looks at status in',
  // Driven for real by every pty test, on the thread the driver starts it on;
  // what it does with an order is `emulator.ts`, which is measured in place.
  'packages/drivers/pty/src/emulator-thread.ts': 'the thread the terminal emulators run on',
  // Started for real by `cleaning.test.ts`, which holds what it says back to
  // `cleanText` run in place; its three lines are that call.
  'packages/web/src/cleaning-thread.ts': 'the thread a long answer is cleaned on',
  // Started for real by `cli/test/record-search.test.ts`, which searches a record
  // on disk through it; what it answers with is `record-serve.ts`, in `app`.
  'packages/cli/src/record-thread.ts': "the thread the orchestrator's record is searched on",
  // Started for real by `cli/test/agents-work.test.ts`, which reads and follows
  // records on disk through it; what it answers with is `work-serve.ts`, in `app`.
  'packages/cli/src/work-thread.ts': "the thread agents' own records are read on",
}

/**
 * Files UNSEEN names that a worker loads anyway, and how many of their
 * functions loading them runs.
 *
 * `packages/cli/test/program.test.ts` loads every command to hold `COMMANDS`
 * to what each module registers. That runs a command's top level and its
 * `register…` function, and whatever that calls while it registers — `queue`'s
 * little builders — but never a handler, which runs when its
 * command is typed, in the binary. So a covered line in one says only that it
 * was loaded: counting them would put 2,028 lines in `packages/cli`'s figure,
 * 115 of them covered, and read it at 16.8% rather than 72.5% — a floor that
 * measures the instrument.
 *
 * The count is what keeps this from being a hole in UNSEEN's rule. A handler
 * can only run once its command has registered, so a worker that runs one runs
 * more functions than this says, and that fails the gate the way a covered line
 * in any other excluded file does. A count rather than names, because the
 * builders are arrow functions the report cannot name; and held exactly, both
 * ways, because a count above what loading runs is room for a handler to run
 * unseen.
 */
export const LOADED: Record<string, number> = {
  // Imported by `commands/lanes.ts` and `commands/setup.ts`: their top level.
  'packages/cli/src/attach.ts': 0,
  // Its handler too, as far as its first statement: `program.test.ts` runs
  // `tade app` with the window's module made to fail as it loads, to hold that
  // failure to `bin.ts`'s sentence, and nothing past that import runs.
  'packages/cli/src/commands/app.ts': 2,
  'packages/cli/src/commands/brief.ts': 1,
  'packages/cli/src/commands/chat.ts': 1,
  'packages/cli/src/commands/check.ts': 1,
  'packages/cli/src/commands/checks.ts': 1,
  'packages/cli/src/commands/config.ts': 1,
  'packages/cli/src/commands/documents.ts': 1,
  'packages/cli/src/commands/eval.ts': 1,
  'packages/cli/src/commands/host.ts': 1,
  'packages/cli/src/commands/lanes.ts': 1,
  'packages/cli/src/commands/mcp.ts': 1,
  'packages/cli/src/commands/node.ts': 1,
  'packages/cli/src/commands/notes.ts': 1,
  'packages/cli/src/commands/proposals.ts': 2,
  'packages/cli/src/commands/queue.ts': 3,
  'packages/cli/src/commands/schedules.ts': 1,
  'packages/cli/src/commands/serve.ts': 1,
  'packages/cli/src/commands/server.ts': 2,
  'packages/cli/src/commands/setup.ts': 1,
  'packages/cli/src/commands/spend.ts': 1,
  'packages/cli/src/commands/stats.ts': 2,
  'packages/cli/src/commands/status.ts': 1,
  'packages/cli/src/commands/summary.ts': 1,
  'packages/cli/src/commands/tasks.ts': 1,
  'packages/cli/src/commands/templates.ts': 2,
  // Two: registering it runs the arrow that names the connect pages in its help.
  'packages/cli/src/commands/web.ts': 2,
}

/**
 * How far above a floor a package's coverage may sit before the floor is asked
 * to follow it up. The half that makes the ratchet work: without it the
 * numbers stay at the day they were written and the table becomes decoration.
 *
 * Four points rather than one, because a floor is set one to two points under
 * to begin with, and because a package of a hundred lines moves a point at a
 * time.
 */
export const SLACK = 4

/**
 * One file as the v8 provider reports it: where each statement is, and its
 * hits, and the hits of each function.
 */
export interface FileCoverage {
  statementMap: Record<string, { start: { line: number } }>
  s: Record<string, number>
  f: Record<string, number>
}

/** One file's lines, counted, and how many of its functions ran. */
export interface Measured {
  /** Repo-relative, the way both tables spell a path. */
  path: string
  lines: number
  covered: number
  called: number
}

/** One package's row. */
export interface Row {
  pkg: string
  lines: number
  covered: number
  files: number
  coverage: number
}

/** What the gate found: the rows to draw, and everything wrong with them. */
export interface Read {
  rows: Row[]
  problems: string[]
  lines: number
  covered: number
  coverage: number
}

/**
 * Which package a source file belongs to: `packages/<a>` or `packages/<a>/<b>`,
 * whichever holds the `src/` it is under. Null for anything else.
 */
export function packageOf(path: string): string | null {
  const nested = /^(packages\/[^/]+\/[^/]+)\/src\//.exec(path)
  if (nested) return nested[1] ?? null
  const flat = /^(packages\/[^/]+)\/src\//.exec(path)
  return flat?.[1] ?? null
}

/**
 * Lines that ran, out of lines there are, the way istanbul counts them: a
 * statement lands on the line it starts at, and a line ran if anything on it
 * did. Not the count of statements — two statements on one line is one line,
 * and a percentage per statement reads differently for no reason anybody asked
 * about.
 *
 * `root` is stripped off the absolute paths the report holds, so everything
 * downstream spells a path the way the tables do.
 */
export function measure(report: Record<string, FileCoverage>, root: string): Measured[] {
  return Object.entries(report).map(([absolute, file]) => {
    const hits = new Map<number, number>()
    for (const [id, where] of Object.entries(file.statementMap)) {
      const line = where.start.line
      hits.set(line, Math.max(hits.get(line) ?? 0, file.s[id] ?? 0))
    }
    return {
      path: absolute.startsWith(root) ? absolute.slice(root.length) : absolute,
      lines: hits.size,
      covered: [...hits.values()].filter((count) => count > 0).length,
      called: Object.values(file.f).filter((count) => count > 0).length,
    }
  })
}

const pct = (covered: number, lines: number): number =>
  lines === 0 ? 100 : (100 * covered) / lines

/** `81.0`, always one place, because two is noise and none is a rounded lie. */
export const said = (n: number): string => n.toFixed(1)

/**
 * What is wrong with what ran in a file UNSEEN names, or null: nothing at all,
 * or for one LOADED counts, exactly the functions loading it runs.
 */
function unseenProblem(file: Measured): string | null {
  const loads = LOADED[file.path]
  if (loads === undefined)
    return file.covered === 0
      ? null
      : `${file.path} is excluded as unmeasurable, and ${file.covered} of its ${file.lines} lines ran.\n` +
          'Something imports it now, so it can be measured: delete its line from UNSEEN\n' +
          `(${TABLE}) and let its package's floor account for it. If a worker only\n` +
          `loads it and nothing it does runs — a new command — give it a line in LOADED at ${file.called}.`
  if (file.covered === 0)
    return (
      `LOADED says a worker loads ${file.path}, and none of its lines ran.\n` +
      `Nothing loads it in process any more: delete its line from LOADED (${TABLE}).`
    )
  if (file.called > loads)
    return (
      `${file.path} is excluded as unmeasurable, and ${file.called} of its functions ran where loading it runs ${loads}.\n` +
      'Something runs what it does in process now, so it can be measured: delete its lines from\n' +
      `UNSEEN and LOADED (${TABLE}) and let its package's floor account for it. If what ran\n` +
      `is still only what loading it runs, its count in LOADED is ${file.called}.`
    )
  if (file.called < loads)
    return (
      `${file.path} runs ${file.called} of its functions when a worker loads it, and LOADED says ${loads}.\n` +
      `Lower it to ${file.called} (${TABLE}): a count above what loading runs is room for a\n` +
      'handler to run unseen.'
    )
  return null
}

/**
 * The whole gate: the rows, and every problem already saying what to do about
 * it. A coverage gate that says only that a number moved teaches nobody.
 *
 * `tracked` is what git has, and is used for one thing: telling a file that
 * moved from a file that is gone, so the two get different advice.
 */
export function readCoverage(measured: readonly Measured[], tracked: ReadonlySet<string>): Read {
  const problems: string[] = []
  const by = new Map<string, Row>()
  const seen = new Set<string>()

  for (const file of measured) {
    seen.add(file.path)
    if (file.path in UNSEEN) {
      const problem = unseenProblem(file)
      if (problem !== null) problems.push(problem)
      continue
    }
    const pkg = packageOf(file.path)
    if (pkg === null) continue
    const row = by.get(pkg) ?? { pkg, lines: 0, covered: 0, files: 0, coverage: 0 }
    row.lines += file.lines
    row.covered += file.covered
    row.files += 1
    by.set(pkg, row)
  }
  for (const row of by.values()) row.coverage = pct(row.covered, row.lines)

  // A file the report never mentioned is one `coverage.include` no longer
  // reaches — a rule that quietly stopped applying, which is the thing this
  // whole file is against. A count for a file UNSEEN does not name is the same.
  for (const path of Object.keys(LOADED)) {
    if (path in UNSEEN) continue
    problems.push(
      `LOADED counts ${path}, which UNSEEN does not name, so nothing reads the count.\n` +
        `Delete its line from LOADED (${TABLE}), or give it its line in UNSEEN.`,
    )
  }
  for (const path of Object.keys(UNSEEN)) {
    if (seen.has(path)) continue
    problems.push(
      tracked.has(path)
        ? `UNSEEN names ${path}, which the coverage report does not mention.\n` +
            'Either `coverage.include` in vitest.config.ts no longer reaches it, or it moved.\n' +
            `Point its line in ${TABLE} at where it went.`
        : `UNSEEN names ${path}, which this repository does not have.\n` +
            `Delete its line from ${TABLE}.`,
    )
  }

  const rows = [...by.values()].sort((a, b) => a.coverage - b.coverage)
  for (const row of rows) {
    const floor = FLOOR[row.pkg]
    if (floor === undefined) {
      problems.push(
        `${row.pkg} covers ${said(row.coverage)}% of its lines and FLOOR does not name it.\n` +
          `Give it a line in FLOOR (${TABLE}) at ${Math.floor(row.coverage - 1)} — at or just\n` +
          'under what it does today. Every package has a floor; that is what makes a new one\n' +
          'a decision rather than a gap.',
      )
      continue
    }
    if (row.coverage < floor) {
      problems.push(
        `${row.pkg} covers ${said(row.coverage)}% of its lines, under its floor of ${floor}.\n` +
          'Cover what this change left behind — and cover it with a test that asserts\n' +
          'something, because a test written to move this number is worse than none.\n' +
          `If the floor is wrong, lower it in FLOOR (${TABLE}) and say why in the commit\n` +
          'message: a floor may go UP in the commit that earns it, and going down is an\n' +
          'argument somebody has to make.',
      )
      continue
    }
    if (row.pkg in MOVES) continue
    if (row.coverage - floor > SLACK)
      problems.push(
        `${row.pkg} covers ${said(row.coverage)}% of its lines and its floor says ${floor} — ` +
          `${said(row.coverage - floor)} points of slack.\n` +
          `Raise it to ${Math.floor(row.coverage - 1)} in this commit (FLOOR, ${TABLE}). This is the ratchet:\n` +
          'the table only holds while the floors follow the coverage up.',
      )
  }

  for (const pkg of Object.keys(FLOOR)) {
    if (by.has(pkg)) continue
    problems.push(
      `FLOOR names ${pkg}, which has no source the coverage report reached.\n` +
        `Delete its line from ${TABLE}, or point it at where that package went.`,
    )
  }

  const lines = rows.reduce((sum, row) => sum + row.lines, 0)
  const covered = rows.reduce((sum, row) => sum + row.covered, 0)
  return { rows, problems, lines, covered, coverage: pct(covered, lines) }
}
