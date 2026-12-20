import { mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, type Holding, recordsDir, type ToldPrint } from '@tade/core'
import * as status from '@tade/status'
import type { Workbench as WorkbenchType } from '@tade/workbench'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkrepo } from '../../../test/fixtures/mkrepo.ts'
import { countPrograms, type Programs } from '../../../test/fixtures/programs.ts'
import { countEveryRead, type EveryRead } from '../../../test/fixtures/reads.ts'
import type { Heart as HeartType } from '../src/heart.ts'
import type { Thinker } from '../src/wire/context.ts'

// A quiet machine: Tade open over a project, a task in a worktree of its own,
// a full record of check runs — and for ten minutes nothing changes. What it costs to watch nothing is what
// `what-else-tade-reads-again-and-again` measured on the live machine (45 GB
// read a day, 250,000 programs), and this holds it from coming back: every
// read Tade's own process makes, by file, and every program it starts.
//
// Ten minutes are simulated rather than waited: `Date` is the test's and moves
// two seconds a beat, and each beat is the look `Live` makes on its timer,
// asked by hand. Everything on a clock of its own here — the batch look every
// thirty seconds, the checks every minute, a gate's ceiling — goes by that
// clock and comes due as it would. A beat is over when what is counted holds
// still: no program running, and nothing more started or read across a few
// turns of the loop — never a fixed sleep.
//
// What a child reads is not counted as bytes — a `git` is a program, and
// counted as one. Nor is the orchestrator's own conversation record here: a
// start reads it only where the CLI starts an orchestrator. Nor is a
// journal of the live one's size (7.7 MB on 4 December), which is not yet
// counted against the second start.
//
// A budget a change still to land is what meets is **pending** on the task
// making it: named, and held as soon as the tree it runs on has that change —
// never a looser number in its place.

/** How often the window looks (`Live`'s beat). */
const BEAT_MS = 2_000
/** Ten minutes of beats. */
const BEATS = (10 * 60_000) / BEAT_MS
/** Bytes of the checks record: the live project's was 2.08 MB, two hundred runs. */
const CHECKS_BYTES = 2 * 1024 * 1024

/**
 * Programs a quiet minute may start, all told, for one project and one task.
 * The machine as it was measured on 4 December started about 175 a minute
 * (126 `git`, 46 `ps`, 6 `lsof`). What is left once nothing is asked again
 * before a stat says it moved, or a gate's minute is up: the project's eight
 * questions and the task's three once a minute (`project-gate.ts`, `gate.ts`),
 * the commits that landed and `HEAD` once a minute, and each harness asked
 * whether it is signed in every ten — 14.7 measured on 4 December, on a
 * machine with `/proc`. Where there is none (macOS) the beat's process sample
 * is a `ps` (`proc-table.ts`): one a beat, never more, held on its own
 * (`SAMPLES_PER_BEAT`) rather than in this number.
 */
const PROGRAMS_PER_MINUTE = 20

/** `ps` samples a beat where the machine has no `/proc`: the one, shared by everybody. */
const SAMPLES_PER_BEAT = process.platform === 'linux' ? 0 : 1

/**
 * How long the measuring may take, real time: a ceiling per beat rather than one for the whole.
 * Every beat is real git and `ps` — 331 of them, 54 s on a quiet laptop — so the suite's three
 * minutes was a measure of the machine, and at load 24 it ran out with nothing wrong. Two seconds a
 * beat, a minute for each start: still a ceiling, and `settled` still says which beat stuck.
 */
const SETUP_MS = (BEATS + 1 + 60_000 / BEAT_MS) * 2_000 + 2 * 60_000

/** What a start of Tade may read where everything it read last time is as it was. */
const SECOND_START_BYTES = 1024 * 1024

/**
 * The status look asks git only when a stat says something moved or a minute
 * is up, for the project and for each task — what `status-look-reads-once`
 * makes it do. Before it, a task's `status`, `log` and `rev-list` went every
 * third beat and the project's questions every beat: 33 programs a quiet
 * minute here, with the project's half already gated.
 */
const STATUS_GATED = 'PROJECT_MS' in status && status.REUSE_MS >= 60_000

/** Files that are the machine itself rather than something kept: read to look, and never unchanged. */
const LIVE = ['/proc/', '/sys/', '/dev/']

/** Where it is real time that is wanted: `Date` is the test's. */
const realNow = () => performance.timeOrigin + performance.now()

/**
 * Everything under a folder as it is the morning after: last changed a day
 * ago. A file read within `RACY_MS` of its last change is rightly read again
 * (`kept-read.ts`), and the live machine's record had not changed since the
 * night before — so a fixture written a moment ago would measure the rule,
 * not the cost.
 */
function aged(dir: string): void {
  const then = new Date(Date.now() - 24 * 60 * 60_000)
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) utimesSync(join(entry.parentPath, entry.name), then, then)
}

function checksRecord(home: string, commit: string): void {
  const dir = recordsDir(home, 'app')
  mkdirSync(dir, { recursive: true })
  const lines: string[] = []
  const tail = 'x'.repeat(Math.floor(CHECKS_BYTES / 200) - 400)
  for (let n = 0; n < 200; n++) {
    const at = Date.parse('2026-12-03T00:00:00Z') + n * 60_000
    lines.push(
      JSON.stringify({
        id: `${commit.slice(0, 7)}:tests:here:${n}`,
        check: 'tests',
        commit,
        state: 'passed',
        where: { kind: 'here', runner: 'local', host: 'quiet' },
        required: true,
        startedAt: new Date(at).toISOString(),
        finishedAt: new Date(at + 30_000).toISOString(),
        code: 0,
        summary: null,
        by: 'app/quiet',
        tail,
      }),
    )
  }
  writeFileSync(join(dir, 'checks.jsonl'), `${lines.join('\n')}\n`, { mode: 0o600 })
}

/** An orchestrator that is only ever asked, and counts whatever would touch its process. */
function steadyThinker() {
  const told: ToldPrint = { tools: 't', instructions: 'i', notes: 'n' }
  const holding: Holding = { told, stale: [], known: true }
  const touched = { restarted: 0, compacted: 0, fresh: 0, interrupted: 0, toldNow: 0 }
  const thinker: Thinker = {
    ask: async () => 'ok',
    tell: async () => {},
    busy: () => false,
    interrupt: async () => {
      touched.interrupted++
    },
    compact: async () => {
      touched.compacted++
    },
    context: () => 10,
    told: () => holding,
  }
  return {
    thinker,
    touched,
    restartThinker: async () => {
      touched.restarted++
    },
    freshThinker: async () => {
      touched.fresh++
      return 'fresh'
    },
    toldNow: async () => {
      touched.toldNow++
      return told
    },
  }
}

describe('a quiet machine', () => {
  let repo: ReturnType<typeof mkrepo>
  let reads: EveryRead
  let programs: Programs
  let client: WorkbenchType | null = null
  let heart: HeartType | null = null
  const orchestrator = steadyThinker()

  /** What was measured, for the budgets below. */
  const measured = {
    firstStartBytes: 0,
    quietReads: new Map<string, number>() as ReadonlyMap<string, number>,
    quietBegan: 0,
    quietPrograms: [] as { program: string; args: readonly string[] }[],
    noteTouched: { ...orchestrator.touched },
    noteLines: 0,
    noted: false,
    secondStartBytes: 0,
    secondStartReads: new Map<string, number>() as ReadonlyMap<string, number>,
  }

  /** Until no program is running and nothing more is started or read across a few turns. */
  async function settled(): Promise<void> {
    const deadline = realNow() + 60_000
    let was = ''
    let still = 0
    while (still < 5) {
      if (realNow() > deadline) throw new Error('the beat never settled')
      await new Promise((resolve) => setTimeout(resolve, 10))
      const now = `${programs.started.length}:${reads.bytes}`
      still = programs.running === 0 && now === was ? still + 1 : 0
      was = now
    }
  }

  /** One beat of the window's: the clock on two seconds, the look it makes, and what that started. */
  async function beat(): Promise<void> {
    vi.setSystemTime(Date.now() + BEAT_MS)
    await heart?.live?.refresh(false)
    await settled()
  }

  /** A start of Tade: the workbench opened on the home, and the heart beating over it until its first look. */
  async function start(): Promise<void> {
    const { Workbench } = await import('@tade/workbench')
    const { Heart } = await import('../src/heart.ts')
    const config = ConfigSchema.parse({ projects: { app: { root: repo.root } } })
    client = await Workbench.open({ home: repo.home })
    heart = await Heart.alone(
      {
        client,
        config,
        home: repo.home,
        cwd: repo.root,
        // The beat is asked by hand (`beat`): the timer's never comes.
        beatMs: 2 ** 31 - 1,
        thinker: orchestrator.thinker,
        restartThinker: orchestrator.restartThinker,
        freshThinker: orchestrator.freshThinker,
        toldNow: orchestrator.toldNow,
      },
      () => {},
    )
    await heart.live?.looked
    await settled()
  }

  async function stop(): Promise<void> {
    const [was, workbench] = [heart, client]
    heart = null
    client = null
    await was?.stop().catch(() => {})
    await workbench?.close().catch(() => {})
  }

  beforeAll(async () => {
    repo = mkrepo()
    repo.commit('first')
    writeFileSync(join(repo.home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    // The task in a worktree of its own, made by a Tade that then closed.
    const { Workbench } = await import('@tade/workbench')
    const maker = await Workbench.open({ home: repo.home })
    await maker.createTask({
      project: 'app',
      slug: 'quiet',
      intent: 'nothing, quietly',
      workspace: 'worktree',
    })
    await maker.close()
    // Then what a first start reads whole, which that Tade never saw.
    checksRecord(repo.home, repo.head())
    aged(repo.home)

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(realNow())
    reads = countEveryRead()
    programs = countPrograms()

    // The first start, which reads the record whole once.
    await start()
    measured.firstStartBytes = reads.bytes

    // Ten quiet minutes, after the first beat.
    await beat()
    reads.from()
    programs.from()
    measured.quietBegan = realNow()
    for (let n = 0; n < BEATS; n++) await beat()
    measured.quietReads = reads.byPath()
    measured.quietPrograms = [...programs.started]

    // A note, and a minute of beats after it.
    const told = async () =>
      (await client?.events({ types: ['orchestrator_told', 'orchestrator_compacted'] }))?.length ??
      0
    const toldBefore = await told()
    const touchedBefore = { ...orchestrator.touched }
    const note = 'keep the quiet machine quiet'
    client?.remember(note, null, 'you')
    measured.noted = client?.recall(null).some((one) => one.text === note) ?? false
    for (let n = 0; n < 60_000 / BEAT_MS; n++) await beat()
    measured.noteLines = (await told()) - toldBefore
    measured.noteTouched = Object.fromEntries(
      Object.entries(orchestrator.touched).map(([key, n]) => [
        key,
        n - touchedBefore[key as keyof typeof touchedBefore],
      ]),
    ) as typeof measured.noteTouched

    // Closed, and started again a minute later on a home where nothing moved.
    // Every module is loaded afresh, as a new process would: what one start
    // kept in memory is not the next one's.
    await stop()
    vi.setSystemTime(Date.now() + 60_000)
    vi.resetModules()
    await import('@tade/workbench')
    await import('../src/heart.ts')
    reads.from()
    programs.from()
    await start()
    // What a start reads of the machine itself — a `cmdline` for every process
    // on the host (`proc-table.ts`) — is as big as whatever else is running
    // here, not anything Tade kept, so it is not this budget's.
    measured.secondStartReads = new Map(
      [...reads.byPath()].filter(([path]) => !LIVE.some((live) => path.startsWith(live))),
    )
    measured.secondStartBytes = [...measured.secondStartReads.values()].reduce((a, b) => a + b, 0)
  }, SETUP_MS)

  afterAll(async () => {
    await stop()
    reads?.stop()
    programs?.stop()
    vi.useRealTimers()
  })

  /** Bytes by file, largest first, for a failure to say where they went. */
  const largest = (paths: ReadonlyMap<string, number>) =>
    [...paths]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([path, n]) => `${n} ${path.replace(repo.home, '<home>').replace(repo.root, '<repo>')}`)

  it('reads the record whole at its first start, so the rest is measured against that', () => {
    expect(measured.firstStartBytes).toBeGreaterThan(CHECKS_BYTES)
  })

  it('reads nothing of a file that did not change, after the first beat', () => {
    const unchanged = new Map(
      [...measured.quietReads].filter(([path]) => {
        if (LIVE.some((live) => path.startsWith(live))) return false
        try {
          return statSync(path).ctimeMs < measured.quietBegan
        } catch {
          // Gone: it changed.
          return false
        }
      }),
    )
    expect(largest(unchanged)).toEqual([])
  })

  it.skipIf(!STATUS_GATED)(
    `starts at most ${PROGRAMS_PER_MINUTE} programs a quiet minute beside one process sample a beat (pending: tade/status-look-reads-once)`,
    () => {
      const minutes = (BEATS * BEAT_MS) / 60_000
      const isSample = (one: { program: string; args: readonly string[] }) =>
        one.program === 'ps' && one.args.join(' ') === status.PS_ARGS.join(' ')
      const samples = measured.quietPrograms.filter(isSample).length
      expect(samples, `${samples} process samples in ${BEATS} beats`).toBeLessThanOrEqual(
        BEATS * SAMPLES_PER_BEAT,
      )
      const rest = measured.quietPrograms.filter((one) => !isSample(one))
      const byProgram = new Map<string, number>()
      for (const one of rest) {
        const key = `${one.program} ${one.args.slice(0, 2).join(' ')}`
        byProgram.set(key, (byProgram.get(key) ?? 0) + 1)
      }
      const perMinute = rest.length / minutes
      expect(
        perMinute,
        `${rest.length} in ${minutes} minutes: ${[...byProgram]
          .sort((a, b) => b[1] - a[1])
          .map(([what, n]) => `${n}× ${what}`)
          .join(', ')}`,
      ).toBeLessThanOrEqual(PROGRAMS_PER_MINUTE)
    },
  )

  it('changes nothing about the orchestrator’s process for a note', () => {
    expect(measured.noted).toBe(true)
    expect(measured.noteTouched).toEqual({
      restarted: 0,
      compacted: 0,
      fresh: 0,
      interrupted: 0,
      toldNow: 0,
    })
    expect(measured.noteLines).toBe(0)
  })

  it('reads under a megabyte at a second start where nothing moved', () => {
    expect(measured.secondStartBytes, largest(measured.secondStartReads).join('\n')).toBeLessThan(
      SECOND_START_BYTES,
    )
  })
})
