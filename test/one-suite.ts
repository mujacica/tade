import { getPriority, setPriority } from 'node:os'
import { type Holders, holdersSaid, insideHeldSlot, waitForMachineSlot } from '@tade/checks-core'
import type { TestProject } from 'vitest/node'
import { GIVE_WAY_DEFAULT } from '../packages/core/src/give-way.ts'
import { MOST_FILES } from '../scripts/related-aside.ts'
import { endWhatItStarted, onEnding, ownTmp } from './own-tmp.ts'

// No full suite on somebody's machine unless they ask, and one at a time when
// they do, however it was started.
//
// CI runs the whole suite on every change offered. Agents ran it here as well,
// before every push, and with three sessions open the runs queued behind each
// other all evening and the person could not use their machine (29 December):
// 1,513 files, each full run minutes of every core. So a full suite typed into a
// shell is refused, saying what to run instead; `FULL_ENV` is the person's way
// to ask. CI is let through, and so is a run Tade started (below): a batch is the
// person's own setting (`checks.full`), and a push is held to its answer.
//
// The rest is why they take turns.
//
// Tade's own runs take a machine slot (`checks.suites`, `machine.ts`). That
// bounds what goes through Tade and nothing else, and what agents actually do
// is type `pnpm test`, `pnpm check` or `vitest run` into a shell — which is how
// six worktrees came to run sixty-seven vitest processes at once while every
// lock Tade had was free. A sentence in a prompt asking them not to is a
// sentence an agent can skip. This cannot be skipped: it is the suite's own
// `globalSetup`, so every way of starting vitest in this repository goes
// through it — a package script, `pnpm exec`, `npx`, `scripts/coverage.ts`, a
// `--reporter` of somebody's choosing — and a full suite waits here for the
// same turn a run of `checks_run` waits for.
//
// Three runs go straight through, and each is a decision:
//
// - **A narrow one** (`NARROW` files or fewer): one file while fixing one test,
//   one package, `pnpm test:smoke`. Cheap, and queueing them behind a
//   two-minute suite would make every quick look wait two minutes.
// - **One inside a run Tade started**, which already holds its slot and says
//   which (`SLOT_ENV`, checked to be held by somebody alive, so a variable left
//   in a shell is no pass).
// - **Watch mode**, which is a person at a terminal and never ends: holding the
//   machine for it would hold it all afternoon.

/**
 * The most files a run may have and still not wait, set by the two runs it is
 * for: `test:smoke`, and one package at a time while working on it. The
 * commit hook ran the smoke tests until it was cut to biome alone, because
 * several hooks at once running vitest on ~150 files was a large share of the
 * machine.
 *
 * It went to 200 because `core` is the domain and the bulk of the smoke
 * tests, so moving its tests out was the wrong half; and `web`, the largest package after the window's, had grown to 161
 * and no longer fitted the narrow run this is also for. The window's own
 * package, 366, and anything the size of the suite, 1,000-odd, take their
 * turn.
 */
export const NARROW = MOST_FILES

/** Set to 1 by a person who wants the whole suite on their machine. Never by an agent. */
export const FULL_ENV = 'TADE_FULL_SUITE'

/** What a full suite nobody asked for is refused with. */
export const NOT_HERE = `The full suite does not run on this machine unless the person asks for it: CI runs it on every pull request. Run the few closest test files by name (pnpm exec vitest run <file>), or pnpm check for what the change touches, then push.`

/** How long a suite waits for its turn before giving up and saying who has the machine. */
export const MOST_WAIT_MS = 60 * 60_000

/** What a suite does about the machine, given what this run is. */
export async function takeTurn(opts: {
  /** How many test files this run has. */
  files: number
  watch: boolean
  /** Where the suite is running, so whoever waits behind it is told. */
  root: string
  env: NodeJS.ProcessEnv
  say: (line: string) => void
  waitMs?: number
  everyMs?: number
}): Promise<() => Promise<void>> {
  const free = async () => {}
  if (opts.watch || opts.files <= NARROW) return free
  // On CI the machine is the step's own.
  if (opts.env.CI) return free
  // Only once it is decided to matter: a one-file run should not pay for
  // reading the config.
  const { defaultConfigPath, tadeHome } = await import('../packages/core/src/home.ts')
  const { loadConfig } = await import('../packages/core/src/config-file.ts')
  const home = tadeHome(opts.env)
  if (await insideHeldSlot(home, opts.env)) return free
  if (opts.env[FULL_ENV] !== '1') throw new Error(NOT_HERE)
  const loaded = await loadConfig(defaultConfigPath(opts.env))
  const most = loaded.ok ? loaded.config.checks.suites : 1
  const what = `vitest, ${opts.files} files`
  const turns = most === 1 ? 'one suite' : `${most} suites`
  // A guard may only ever add a wait. Where Tade's home cannot be written —
  // a read-only one, a sandbox — there is no turn to take, and that is said
  // rather than made the reason the suite cannot run at all.
  const got = await waitForMachineSlot(
    home,
    most,
    { what, where: opts.root },
    {
      waitMs: opts.waitMs ?? MOST_WAIT_MS,
      ...(opts.everyMs ? { everyMs: opts.everyMs } : {}),
      onWait: (ahead: Holders) =>
        opts.say(
          `\nWaiting for this machine: it runs ${turns} at a time (checks.suites), and ${holdersSaid(ahead, opts.env.HOME)} ${ahead.length === 1 ? 'has' : 'have'} it. ` +
            `This starts when that finishes. One file does not wait — vitest run <file> — and checks_run takes the same turn and records what it found.\n`,
        ),
    },
  ).catch((err: unknown) => {
    opts.say(
      `\nCould not take this machine's turn (${err instanceof Error ? err.message : String(err)}), so this suite runs without waiting for one.\n`,
    )
    return null
  })
  if (got === null) return free
  if ('held' in got) {
    throw new Error(
      `This machine runs ${turns} at a time (checks.suites), and ${holdersSaid(got.held, opts.env.HOME)} still had it when this stopped waiting. Run one file, or try again when it is done.`,
    )
  }
  return () => got.release()
}

/**
 * Put this run, and every worker and program it starts from here on, below
 * whoever is at the machine: what `scripts/gently.ts` does to the runs that go
 * through a script, for `vitest run` typed bare. Never raised, and a machine
 * that refuses is told rather than failed.
 */
function giveWay(env: NodeJS.ProcessEnv, say: (line: string) => void): void {
  if (env.CI) return
  try {
    if (getPriority() < GIVE_WAY_DEFAULT) setPriority(GIVE_WAY_DEFAULT)
  } catch (err) {
    say(`\nThis run could not be put below the rest of the machine: ${String(err)}\n`)
  }
}

/**
 * The suite's `globalSetup`: wait for the machine, give the run a temp root of
 * its own (`own-tmp.ts`), and at teardown hand both back — and fail a full run
 * that left anything in the machine's temp folder. A run ended by a signal
 * takes its root away as it goes.
 */
export default async function oneSuite(project: TestProject): Promise<() => Promise<void>> {
  const { vitest } = project
  const files = vitest.state.getPaths().length
  const watch = vitest.config.watch
  const say = (line: string) => process.stderr.write(line)
  if (!watch) giveWay(process.env, say)
  const release = await takeTurn({ files, watch, root: vitest.config.root, env: process.env, say })
  // After the turn, so what the guard remembers of the temp folder is from
  // when this run starts and not from before the one it waited behind.
  const tmp = await ownTmp({ env: process.env, guard: !watch && files > NARROW, say }).catch(
    async (err: unknown) => {
      await release()
      throw err
    },
  )
  // A run ended by a signal never reaches the teardown below.
  const listening = onEnding(() => {
    try {
      endWhatItStarted()
    } catch (err) {
      say(
        `\nCould not end what this suite started, so its temp root goes with it running: ${String(err)}\n`,
      )
    }
    tmp.abandon()
  })
  return async () => {
    listening()
    await release()
    // Last: vitest runs no teardown after one that throws, and this one
    // throws when a full run left something behind.
    await tmp.done()
  }
}
