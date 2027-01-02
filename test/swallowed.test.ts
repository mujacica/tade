import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path/posix'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { discardsIn } from './swallowed.ts'

// A caught error the program carries on without.
//
// Jev asks of every change whether it "catches an error and carries on
// without reporting it anywhere", and fourteen times a verdict said yes: a
// journal that fell back to no index without a word, a record that could not
// be read drawn as an empty conversation, a tell to the orchestrator dropped
// with `.catch(() => {})`, an unreadable run record turned into a tree where
// nothing ran with `.catch(() => [])`, a screen that could not be read said to
// have no agent behind it. Each was found after it was committed, by a judge
// reading the diff — and each time the next agent made it again, because a
// sentence about it is a sentence an agent can read past.
//
// What a machine can see is the shape every one of them had: a handler that
// never names what it caught. `catch {}` and `.catch(() => [])` have nothing
// to report with; `catch (err) {}` names it only to drop it. A handler that
// says anything about the failure, or looks at it before deciding, cannot help
// naming it, and every one of these handlers that has been fixed now does.
// `discardsIn` (`./swallowed.ts`) says exactly what is counted.
//
// There are over six hundred of these already, many deliberate and commented,
// a few still the finding they were made in. So this is a ratchet: one number
// per file, today's, which may go DOWN in the commit that earns it and never
// up. A new one is a line here
// argued for in review, which is the moment the fourteen never had.
//
// What it cannot see, and the two of the fourteen that showed it:
//
// - **An error that arrives as a value.** `tade web status` read
//   `loaded.ok ? … : defaults` and printed the defaults as what was set; no
//   catch anywhere. Choosing a default and falling back to one in silence are
//   the same code, and the fix — `read: loaded.ok`, carried to the lines —
//   reads no error either.
// - **A swallow rewritten in place.** `credentials?.().catch(() => ({}))`
//   became `.catch(() => null) ?? this.paid`: still silent, and the count did
//   not move. The ratchet would have refused the line when it was first
//   written (3c70d4e2), so it would never have been there to rewrite.
//
// It runs in `test:smoke`, which is what the commit hook runs.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const TABLE = 'test/swallowed.test.ts'

/** Where the counting is done: what ships, the away view's page included. */
const SOURCE = /^packages\/(.+\/)?src\/.*\.(ts|m?js)$/

/**
 * The mistakes as they were made, a line or two of each, so this test can
 * never pass by having stopped looking. Every one must be counted.
 */
const MADE: Record<string, string> = {
  '56694e7f packages/workbench/src/events.ts': `
    try {
      index?.rebuild(await readAll(opts.path))
    } catch {
      index?.close()
      index = null
    }`,
  '6ba1a03b packages/harnesses/core/src/history.ts': `
    const handle = await open(file, 'r').catch(() => null)`,
  '6ba1a03b packages/orchestrator/src/orchestrator.ts': `
    return adapter.history(ORCHESTRATOR_TASK, cwd, ask).catch(() => NO_HISTORY)`,
  '0079fb3f packages/app/src/app.ts': `
    if (told && this.orchestrator.started) void this.orchestrator.tell(told).catch(() => {})`,
  'b568d0eb packages/app/src/wire/forecast.ts': `
    void this.deps.tell(this.says(conflict, project.tasks, live.queued)).catch(() => {})`,
  '599c0919 packages/web/src/assets/install.js': `
    reg.update().catch(() => {})`,
  '5ff47534 packages/app/src/wire/findings.ts': `
    void host.findings().then(keep).catch(() => {}).finally(done)`,
  'be5bf20e packages/app/src/wire/web-checks.ts': `
    const runs = stamp === null ? [] : await this.deps.read(one.dir).catch(() => [])`,
  'b24f0e7d packages/app/src/wire/machine.ts': `
    this.paid = (await this.wire.opts.credentials?.().catch(() => null)) ?? this.paid`,
  'cc193f71 packages/app/src/wire/web-lanes.ts': `
    try {
      this.held.set(task, { kind: 'read', text: await capture(task) })
    } catch {
      if (this.watching.has(task)) this.held.set(task, { kind: 'none', why: 'no agent' })
    }`,
  'b89e0c21 packages/web/src/assets/push.js': `
    try {
      return (await reg.pushManager.getSubscription()) === null ? OFF : ON
    } catch {
      return OFF
    }`,
  'b1024b46 packages/app/src/wire/updates.ts': `
    await rememberUpdates(this.wire.opts.home, this.look).catch(() => {})`,
  'a name bound only to be dropped': `
    try { await rm(path) } catch (_err) {}`,
}

/** The same handlers as they were fixed, and the shapes that are not carrying on. None is counted. */
const FIXED: Record<string, string> = {
  '1daf4e01 says why, with the cause': `
    try {
      index?.rebuild(await readAll(opts.path))
    } catch (cause) {
      index = null
      unindexed = \`could not build the index of \${opts.path}: \${String(cause)}\`
    }`,
  'b568d0eb..4d8786f1 hands it to whoever says it': `
    void this.deps.tell(said).catch((err) => this.troubled(err))`,
  'f7f7e18b looks at it before deciding': `
    try {
      this.held.set(task, { kind: 'read', text: await capture(task) })
    } catch (problem) {
      const gone = problem instanceof LaneNotFoundError || problem instanceof LaneClosedError
      if (gone) this.held.set(task, { kind: 'none', why: 'no agent' })
      else this.couldNot(task)
    }`,
  '1e06743e narrows it, and throws the rest': `
    try {
      return await stat(recordsPath(dir))
    } catch (problem) {
      if ((problem as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw problem
    }`,
  'a handler handed by name is handed the error': `
    void this.orchestrator.tell(told).catch(report)`,
  'throwing is not carrying on': `
    try { return JSON.parse(text) } catch { throw new Error(\`\${path} is not JSON\`) }`,
}

/**
 * How many handlers in each file catch an error and carry on without it. A
 * number here may go DOWN in the commit that earns it, and never up; a file
 * that is not here is allowed none.
 */
const ALLOWED: Record<string, number> = {
  // A queue (warm, and seeded): each step waits for the one before and carries on whatever it
  // threw, because that error is handed to the step's own caller, who awaits it.
  'packages/node/src/checkout.ts': 2,
  'packages/workbench/src/thread-words.ts': 1,
  'packages/node/src/pieces.ts': 1,
  // A warning that could not be written about a build that could not be made:
  // the journal is where it would be said, so there is nowhere left to say it.
  'packages/server/src/environments.ts': 1,
  // A start that failed is raced against the box answering; this only keeps
  // it from being unhandled while nothing races it yet.
  'packages/sandboxes/firecracker/src/index.ts': 1,
  'packages/app/src/checkout-look.ts': 1,
  'packages/app/src/editor.ts': 1,
  'packages/app/src/highlight.ts': 1,
  // One is whether a path can be attached: one that cannot be read cannot, and the box says so.
  'packages/app/src/images.ts': 7,
  'packages/app/src/live.ts': 9,
  'packages/app/src/projects.ts': 5,
  'packages/app/src/screen.ts': 4,
  'packages/app/src/wire/agents.ts': 2,
  // `letIn`'s queue: each ask waits for the one before, whose error its own caller has.
  'packages/app/src/wire/away-link.ts': 1,
  'packages/app/src/wire/awake.ts': 1,
  'packages/app/src/wire/context.ts': 1,
  'packages/app/src/wire/earlier.ts': 1,
  'packages/app/src/wire/extensions.ts': 5,
  'packages/app/src/wire/files.ts': 3,
  'packages/app/src/wire/finding.ts': 1,
  'packages/app/src/wire/fitting.ts': 1,
  'packages/app/src/wire/highlighter.ts': 1,
  'packages/app/src/wire/keeping.ts': 2,
  'packages/app/src/wire/keyboard.ts': 5,
  'packages/app/src/wire/lanes.ts': 1,
  'packages/app/src/wire/machine.ts': 3,
  'packages/app/src/wire/network.ts': 2,
  'packages/app/src/wire/orchestrator.ts': 3,
  'packages/app/src/wire/outbox.ts': 2,
  'packages/app/src/wire/projects.ts': 1,
  'packages/app/src/wire/proposals.ts': 3,
  'packages/app/src/wire/queue.ts': 6,
  'packages/app/src/wire/routes.ts': 5,
  'packages/app/src/wire/schedules.ts': 2,
  'packages/app/src/wire/search.ts': 3,
  'packages/app/src/wire/settings.ts': 2,
  // One of these is still the finding on tade/updates-chip-and-reload: a cache
  // that could not be written, `rememberUpdates(…).catch(() => {})`.
  'packages/app/src/wire/updates.ts': 2,
  'packages/app/src/wire/web-asking.ts': 1,
  'packages/app/src/wire/web-beat.ts': 1,
  'packages/app/src/wire/web-checks.ts': 1,
  // A file a phone or the window attached to a thread that cannot be read by the time it goes
  // is left out, as `handOffFiles` leaves out a gone one: the box shows what was kept.
  'packages/app/src/wire/web-files.ts': 1,
  'packages/app/src/wire/web-push.ts': 2,
  'packages/app/src/wire/window.ts': 2,
  'packages/checks/core/src/ci.ts': 2,
  'packages/checks/core/src/coverage.ts': 1,
  'packages/checks/core/src/hooks.ts': 1,
  'packages/checks/core/src/lock.ts': 1,
  'packages/checks/core/src/machine.ts': 1,
  // A line that will not parse, and the copy of a record's runs kept for the
  // next process (`readRunsWithoutTails`): one that cannot be read or written
  // is the record read whole, as before there was a copy, and the answer is
  // still the record's.
  'packages/checks/core/src/records.ts': 2,
  'packages/checks/core/src/run.ts': 1,
  'packages/checks/core/src/running.ts': 5,
  'packages/checks/local/src/index.ts': 1,
  'packages/checks/local/src/stop.ts': 2,
  'packages/cli/src/attach.ts': 4,
  'packages/cli/src/commands/app.ts': 2,
  'packages/cli/src/commands/chat.ts': 3,
  'packages/cli/src/commands/documents.ts': 1,
  'packages/cli/src/commands/lanes.ts': 1,
  'packages/cli/src/commands/mcp.ts': 1,
  'packages/cli/src/commands/proposals.ts': 1,
  // `heldHere`: which version the other Tade is, null where its journal cannot say. That it has the
  // home, and its pid, are told all the same.
  'packages/cli/src/commands/serve.ts': 1,
  // `ownUnit`: a cgroup that cannot be read is no unit, so no restart is
  // offered, and the bar says nobody would start it again. Off Linux there is
  // no /proc to read at all, and that is the ordinary answer, not a failure.
  'packages/cli/src/commands/serve-restart.ts': 1,
  'packages/cli/src/commands/setup-facts.ts': 5,
  'packages/cli/src/commands/setup-watches.ts': 1,
  'packages/cli/src/commands/setup.ts': 2,
  'packages/cli/src/commands/update.ts': 1,
  // Moved out of `commands/app.ts` with the orchestrator's start, the same seven.
  'packages/cli/src/orchestrating.ts': 7,
  // A stream that is closed is not the app's pipe, which is the refusal said; and a line that is no
  // JSON is refused in words to the app that sent it.
  'packages/cli/src/parent.ts': 2,
  'packages/cli/src/telemetry.ts': 3,
  'packages/cli/src/version.ts': 1,
  'packages/cli/src/with-workbench.ts': 1,
  'packages/core/src/config-file.ts': 2,
  'packages/core/src/config.ts': 1,
  // Moved unchanged from `templates-store.ts`, whose allowance included this handler.
  'packages/core/src/persona-store.ts': 1,
  'packages/core/src/policy.ts': 1,
  'packages/core/src/prepare.ts': 1,
  // Text that is not JSON answers null, and `projectEnvAt` says so to whoever asked, by its path.
  'packages/core/src/project-env.ts': 1,
  'packages/core/src/run.ts': 2,
  'packages/core/src/schedule.ts': 1,
  'packages/core/src/task-file-read.ts': 1,
  'packages/core/src/which.ts': 1,
  'packages/drivers/core/src/waiting.ts': 1,
  'packages/drivers/pty/src/emulator.ts': 1,
  'packages/drivers/pty/src/helper.ts': 2,
  'packages/drivers/pty/src/index.ts': 1,
  'packages/extensions/checks/src/extension.ts': 1,
  'packages/extensions/core/src/conformance.ts': 2,
  // Two more: a folder that cannot be read whole is not shown whole, and the page says so.
  'packages/extensions/core/src/folders.ts': 4,
  'packages/extensions/core/src/host.ts': 4,
  'packages/extensions/deps/src/extension.ts': 1,
  'packages/extensions/deps/src/manifests.ts': 2,
  'packages/extensions/deps/src/registries.ts': 1,
  'packages/extensions/deps/src/updates.ts': 4,
  'packages/extensions/jev/src/changes.ts': 2,
  'packages/extensions/jev/src/record.ts': 1,
  'packages/extensions/jev/src/review.ts': 1,
  'packages/extensions/jev/src/reviews.ts': 3,
  // A start's record that will not write is not a reason to hold or not hold
  // it — throwing from a hold drops the hold — and a bad line is skipped.
  'packages/extensions/jev/src/starts.ts': 2,
  'packages/extensions/resources/src/extension.ts': 1,
  // `MachineEye`: a reading that throws is null, "this machine cannot say",
  // drawn as a dash and never as nought (`UNRECORDED`) — the memory, a disk
  // left out of the tightest, a kernel call. Asked every few seconds, so a
  // reason would be the same line again and again with nobody to act on it.
  'packages/extensions/resources/src/machine.ts': 3,
  'packages/extensions/review/src/branch.ts': 1,
  'packages/extensions/review/src/extension.ts': 6,
  'packages/extensions/review/src/record.ts': 3,
  'packages/extensions/sentry/src/api.ts': 2,
  'packages/extensions/sentry/src/auth.ts': 4,
  'packages/extensions/sentry/src/extension.ts': 3,
  'packages/forges/core/src/credentials.ts': 1,
  'packages/forges/core/src/port.ts': 2,
  'packages/forges/github/src/index.ts': 2,
  'packages/harnesses/core/src/channel.ts': 2,
  'packages/harnesses/core/src/headless.ts': 1,
  'packages/harnesses/core/src/history.ts': 2,
  'packages/harnesses/core/src/port.ts': 1,
  'packages/harnesses/core/src/reaper.ts': 1,
  // Pi Durable (c07a1875, 1286321a). The adapter has Grok's listener that
  // throws, Claude Code's probe asked about but never required (its own
  // probe answers in values; a throw is only its version left unsaid), and a
  // plan reading not there yet or half-written, which the next answer brings
  // again. Its lane: the same reading not kept, the store and Claude Code
  // closed on the way out, and a sign-in check that could not answer keeping
  // the model, as Ultimate does. The prompt leaves out a guide or a skill it
  // cannot read — never a failed start — and a folder of skills that is not
  // there; the lent tools are none when Tade's file of them is unreadable.
  'packages/harnesses/durable/src/adapter.ts': 3,
  'packages/harnesses/durable/src/lane.ts': 4,
  // A picture gone before it went is named back to the agent (`Also attached, but gone`), and
  // one refused says why in words; a clipboard that cannot be read (no osascript, no
  // wl-paste or xclip, a timeout) has no picture and no text on it, and ctrl+v pastes nothing.
  'packages/harnesses/durable/src/lane-pictures.ts': 5,
  // A host that does not answer is null, which every caller asks for, and a Tade
  // that does not is dialled again: what `connect`'s own `error` did before both
  // dialled through `connectLocal`.
  'packages/harnesses/durable/src/lane-view.ts': 1,
  'packages/harnesses/durable/src/link.ts': 2,
  'packages/harnesses/durable/src/pi-models.ts': 1,
  'packages/harnesses/durable/src/prompt.ts': 3,
  'packages/harnesses/durable/src/tools.ts': 1,
  // Grok Build's adapter came from Claude Code's (709dc306), and so did these: the
  // `/rename` typed before a prompt, `inTurn`'s chain, a listener that throws,
  // the channel closed on the way out, `skillIn`'s fallback, an answer that is
  // not JSON read from the record instead. The rest are a line of somebody
  // else's format read as null (`ask`, `channel`, `headless`, `record`), and
  // `realpath` falling back to the name it was given. A failed usage count and
  // what `mcp.ts` could not read are said.
  // OpenCode's adapter has Grok's two: a listener that throws, and the channel
  // closed on the way out. The rest are OpenCode's own output read as nothing
  // when it is not the shape it printed (`record`'s export, `plan`'s `auth
  // list` and usage limits), as a parser of another program's format is asked to.
  // Its plugin, inside OpenCode: a session not made yet read twice as none
  // (it is made, or its model is said when a step names it), a line from Tade
  // that is not JSON, and the shell's folders from an unreadable note left as
  // they are.
  // A server's journal (`@tade/journal`). The queue that orders a node's
  // batches, and the chain one compaction or erasure waits on: what one threw
  // is its caller's, on the promise `take`, `compact` or `redact` handed back. A follower's
  // listener that throws is its own trouble and must never stall the one
  // writer. And a line that is not JSON is null, never a throw, which is the
  // rule for every parser of what is on disk (`eventOf`).
  'packages/journal/src/held.ts': 1,
  'packages/journal/src/journal.ts': 3,
  'packages/journal/src/segments.ts': 1,
  // The one queue every call to the index waits its turn on: what a call threw
  // is its caller's, on the promise it was handed.
  'packages/journal-index/sqlite/src/index.ts': 1,
  'packages/judges/jev/src/index.ts': 3,
  'packages/mcp/broker/src/broker.ts': 3,
  // One line, kept in `parseJson`: a grant file that will not parse is no
  // grant, because a parser of what is on disk returns null on a shape it does
  // not know rather than throwing (`parseCache`, `eventOf`). A broken grant is
  // a server that needs signing in again, not a window that will not open, and
  // nobody reads the parse error that said so.
  'packages/mcp/broker/src/stores.ts': 1,
  'packages/mcp/core/src/cache.ts': 3,
  'packages/mcp/core/src/conformance.ts': 2,
  'packages/mcp/core/src/protocol.ts': 1,
  'packages/mcp/http/src/index.ts': 8,
  'packages/mcp/stdio/src/index.ts': 6,
  'packages/orchestrator/src/extensions.ts': 7,
  'packages/orchestrator/src/orchestrator.ts': 3,
  'packages/orchestrator/src/told.ts': 1,
  'packages/orchestrator/src/tool-host.ts': 3,
  // Moved with the reader of the extension tools' list, unchanged.
  'packages/orchestrator/src/tools-listed.ts': 1,
  'packages/orchestrator/src/tools-gate.ts': 1,
  'packages/orchestrator/src/tools-machine.ts': 1,
  'packages/orchestrator/src/tools-mcp.ts': 1,
  'packages/protocol/src/client.ts': 2,
  'packages/protocol/src/conformance.ts': 1,
  'packages/protocol/src/keys.ts': 2,
  'packages/protocol/src/linked.ts': 1,
  'packages/protocol/src/linking.ts': 1,
  'packages/protocol/src/serve.ts': 2,
  'packages/server/src/conversations.ts': 2,
  'packages/server/src/desk.ts': 1,
  'packages/server/src/desk/desk.js': 2,
  // Erasure leaves a thread line that is not JSON as it is: nobody's words it
  // knows how to find. Retention skips a task id no folder could have, so
  // nothing of it is on the disk. Every other failure in both throws.
  'packages/server/src/erasure.ts': 1,
  'packages/server/src/link.ts': 1,
  'packages/server/src/nodes.ts': 1,
  'packages/server/src/retention.ts': 1,
  'packages/server/src/team.ts': 1,
  'packages/status/src/adoption.ts': 5,
  'packages/status/src/forges.ts': 2,
  'packages/status/src/forked.ts': 3,
  'packages/status/src/gate.ts': 2,
  'packages/status/src/processes.ts': 1,
  'packages/status/src/serve.ts': 1,
  'packages/status/src/status.ts': 1,
  'packages/status/src/tests.ts': 1,
  'packages/telemetry/src/later.ts': 1,
  'packages/telemetry/src/open.ts': 2,
  'packages/telemetry/src/sentry.ts': 3,
  'packages/telemetry/src/shape.ts': 1,
  'packages/web/src/acted.ts': 1,
  'packages/web/src/asked.ts': 1,
  'packages/web/src/assets.ts': 1,
  // The number on the app's icon, where a browser refuses it: the title and the list say it too.
  'packages/web/src/assets/attention.js': 2,
  'packages/web/src/assets/dom.js': 1,
  // Three of these are still the finding on tade/away-pwa-shell: `reg.update()`'s
  // catch, which says nothing whatever the update failed on, and both of
  // `forget()`'s, which cannot know that what they failed to delete is gone.
  'packages/web/src/assets/install.js': 4,
  // `asker`: a machine that cannot be reached is the answer `status: 0`, and a
  // body that is not JSON is no body; `sentence` says both. `toldIn`: a closing
  // message with no words is drawn as the sentence for it.
  'packages/web/src/assets/next/ask.js': 3,
  // The attach strip's few rules, read with the first box: a sheet that did not come only
  // looks plainer, and every file it holds still goes.
  'packages/web/src/assets/next/box-files.js': 1,
  // The ⇄'s few rules, read with the first row that wears one: a sheet that did not come only
  // looks plainer, and the mark, its title and its line are drawn all the same.
  'packages/web/src/assets/next/clash.js': 1,
  // A browser that keeps nothing (a private window) keeps the restart bar put
  // away for the page alone: it is said again on the next load, nothing lost.
  'packages/web/src/assets/next/restart-hidden.js': 2,
  // The same for the bar about the page's copy: put away for the page alone.
  'packages/web/src/assets/next/copy-hidden.js': 2,
  // A browser that keeps nothing (a private window): each pane starts at its own
  // size, and a size dragged holds until the page closes — nothing of anybody's work.
  'packages/web/src/assets/next/sizes.js': 2,
  // A browser that keeps nothing: the page follows the system's light or dark,
  // and a theme chosen holds until the page closes — nothing of anybody's work.
  'packages/web/src/assets/next/theme.js': 2,
  // A browser that keeps nothing: the answer says so, and closing the page asks first.
  'packages/web/src/assets/next/unsent.js': 2,
  // A browser that keeps nothing: Agents opens on the first project, and where the
  // agents were left holds until the page closes — an address, nothing of anybody's work.
  'packages/web/src/assets/next/agents-at.js': 2,
  // Where each machine was left, as agents-at.js keeps this machine's agents: a
  // private window refuses localStorage, and then it is kept for the page alone.
  'packages/web/src/assets/next/machine-at.js': 2,
  // A browser that keeps nothing: each Threads channel sorts by recent activity, no group is
  // folded and the sidebar is out, and what is chosen holds until the page closes.
  'packages/web/src/assets/next/threads.js': 2,
  // A browser that keeps nothing: finished agents beside a conversation leave after the ten
  // minutes they start at, and another time chosen holds until the page closes.
  'packages/web/src/assets/next/team-kept.js': 2,
  'packages/web/src/assets/offline.js': 3,
  // Two of these are still the finding on tade/away-push-notifications:
  // `pushState` and the `registered()` it reads both turn a browser that would
  // not answer into `off`, which is not knowing drawn as an answer.
  // The seventh is `clearRead`: a browser that will not list its notifications has
  // none taken away by this page, which is what it did before and says nothing untrue.
  'packages/web/src/assets/push.js': 7,
  // The second is the Desk's page with the machine away: the shell is drawn,
  // and it is what says the machine could not be reached.
  'packages/web/src/assets/sw.js': 2,
  // A browser that will not delete what is kept lets nobody write it either.
  'packages/web/src/assets/unsent.js': 1,
  // `held`: a line that is not JSON is skipped, as a journal's bad line is —
  // a ticket lost to it is refused like a run-out one, and a new link mints another.
  'packages/web/src/connect-tickets.ts': 1,
  // Whether a document's scripts run, asked and not answered: then none do, and the page says so.
  'packages/web/src/assets/next/docs-pane.js': 1,
  'packages/web/src/devices.ts': 2,
  // Code that does not parse is not run, which is what null says to whoever asked.
  'packages/web/src/document-run.ts': 1,
  'packages/web/src/endpoint.ts': 1,
  'packages/web/src/factory.ts': 1,
  'packages/web/src/files.ts': 2,
  'packages/web/src/peers.ts': 2,
  'packages/web/src/pushes.ts': 3,
  'packages/web/src/qr.ts': 1,
  'packages/web/src/receipts.ts': 4,
  'packages/web/src/reloading.ts': 1,
  // A repeat that waited on a first press which broke: the first says why, and this one says it cannot tell.
  'packages/web/src/share-act.ts': 1,
  // `lineOf`: a line of shares.jsonl that is not JSON is a torn write or a hand
  // edit, skipped as a journal's bad line is; what it was about opens nothing.
  'packages/web/src/share-store.ts': 1,
  'packages/web/src/request.ts': 2,
  'packages/web/src/server.ts': 2,
  'packages/workbench/src/authored.ts': 3,
  'packages/workbench/src/checks.ts': 1,
  'packages/workbench/src/compact.ts': 8,
  'packages/workbench/src/documents.ts': 6,
  'packages/workbench/src/driver-choice.ts': 1,
  'packages/workbench/src/event-index.ts': 1,
  'packages/workbench/src/events.ts': 14,
  'packages/workbench/src/ignore.ts': 1,
  'packages/workbench/src/intake-acts.ts': 3,
  'packages/workbench/src/intake.ts': 2,
  'packages/workbench/src/lane-liveness.ts': 2,
  'packages/workbench/src/lock.ts': 1,
  'packages/workbench/src/machine.ts': 2,
  'packages/workbench/src/memory.ts': 2,
  'packages/workbench/src/notes.ts': 2,
  'packages/workbench/src/packages.ts': 2,
  'packages/workbench/src/plans.ts': 1,
  'packages/workbench/src/prepare.ts': 4,
  'packages/workbench/src/programs.ts': 6,
  'packages/workbench/src/prove.ts': 3,
  'packages/workbench/src/queue-changes.ts': 1,
  'packages/workbench/src/registry.ts': 6,
  'packages/workbench/src/schedules.ts': 4,
  // Moved unchanged from `templates.ts`.
  'packages/workbench/src/start-reads.ts': 1,
  'packages/workbench/src/task-said.ts': 1,
  'packages/workbench/src/tasks.ts': 3,
  'packages/workbench/src/workbench.ts': 30,
  // One is the answer to `tade_done` on its way to an agent that has gone: the finish is in the
  // journal by then, and an agent still there stops waiting for it (`DONE_MS`).
  'packages/workbench/src/workers.ts': 5,
}

/** Repo-relative paths of every source file git tracks under `packages/`. */
function tracked(): string[] {
  return execFileSync('git', ['ls-files', '-z', '--', 'packages'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter((path) => SOURCE.test(path))
}

/**
 * A file's source, or `null` when it is not on disk: four agents share this
 * checkout, and a file git tracks that nobody has is a deletion somebody has
 * not committed yet.
 */
function sourceOf(path: string): string | null {
  try {
    return readFileSync(join(ROOT, path), 'utf8')
  } catch (problem) {
    // Only absence is a deletion; a file that could not be read is not one
    // that has nothing in it.
    if ((problem as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw problem
  }
}

/** The probes are parsed as the file they came from would be. */
const counted = (name: string, source: string): number =>
  discardsIn(name.endsWith('.js') ? 'probe.js' : 'probe.ts', source).length

const times = (n: number): string => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

/** Thrown rather than expected, so the message arrives as it was written, saying what to do. */
function report(problems: string[]): void {
  if (problems.length > 0) throw new Error(`\n\n${problems.join('\n\n')}\n`)
}

describe('a caught error is not carried on without', () => {
  it('counts every one of the mistakes it was written against', () => {
    const missed = Object.entries(MADE).filter(([name, source]) => counted(name, source) !== 1)
    expect(missed.map(([name]) => name)).toEqual([])
  })

  it('counts none of the handlers that say, look, pass it on or throw', () => {
    const counts = Object.entries(FIXED).filter(([name, source]) => counted(name, source) !== 0)
    expect(counts.map(([name]) => name)).toEqual([])
  })

  it('holds each file to the handlers it already had', () => {
    const problems: string[] = []
    for (const path of tracked()) {
      const source = sourceOf(path)
      if (source === null) continue
      const found = discardsIn(path, source)
      const allowed = ALLOWED[path] ?? 0
      if (found.length <= allowed) continue
      const where = found.map((one) => `  ${path}:${one.line}  ${one.kind}`).join('\n')
      problems.push(
        `${path} catches an error and carries on without it ${times(found.length)}, where it is allowed ${allowed}:\n${where}`,
      )
    }
    if (problems.length > 0)
      problems.push(
        'Name what was caught: say it where somebody will read it (a warning in the journal, the\n' +
          'transcript, `wire.note(err)`), look at it before deciding (`if (isMissing(err)) return null`,\n' +
          'then `throw err`), or let it throw. A failed look passed off as "nothing there" is the mistake.\n' +
          `If losing it really is the answer, raise the file's number in ALLOWED (${TABLE}) and say\n` +
          'in the commit message why nobody needs to know — that line is the conversation. Moving code\n' +
          'moves its number with it.',
      )
    report(problems)
  })

  it('keeps the numbers following the files down', () => {
    const problems: string[] = []
    for (const [path, allowed] of Object.entries(ALLOWED)) {
      const source = sourceOf(path)
      if (source === null) continue
      const found = discardsIn(path, source).length
      if (found < allowed)
        problems.push(
          `${path} carries on without ${found} caught errors, and ALLOWED (${TABLE}) still says ${allowed}.\n` +
            (found === 0 ? 'Delete its line' : `Lower it to ${found}`) +
            ' in the same commit: a number left above its file is room for the next one.',
        )
    }
    report(problems)
  })
})
