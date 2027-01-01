import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type CheckLog, writeRun } from '@tade/checks-core'
import { houseStyleOf, projectDir, recordsDir, taskFolder } from '@tade/core'
import { type Detected, detect, ENGINE } from '@tade/extension-impeccable'
import { type ExtensionContext, type FrozenTade, inTime } from '@tade/extensions-core'
import { askOf, askWords } from './ask.ts'
import { addedLines } from './changes.ts'
import { type Checked, check, type RunsAs, runsAs } from './checker.ts'
import { copyPoints } from './copy.ts'
import { type FrozenServer, serveFrozen } from './frozen.ts'
import { journalLines } from './journal.ts'
import { limitOf } from './plan.ts'
import { type Decider, type Finished, LOST_MS, readRecord, writeLine } from './record.ts'
import { PLAYWRIGHT_AT, previewOf, runnerDir, type Shots, shoot } from './shots.ts'
import { SIM_SIZES_SAID, shootSimulator, simulatorOf } from './simulator.ts'
import { begins, checkerHeard, endOf } from './steps.ts'
import { checkOf, noteFor, type Point, seenIn, wanting } from './verdict.ts'

// One run of the gate on one finished task, start to end: the ask out of the
// journal, the shots, the detector, the checker, Jev's copy questions, and
// then where it lands — the run's folder beside the task, a check row
// (`done-gate`), and the line in the gate's record. Long (minutes), so it is
// never run inside a watch's look, which has one: the look starts it and the
// next look reports it.
//
// Everything it does is a look. It writes nothing in the project, commits
// nothing, and the only state it can give a check row is failed, skipped or
// cancelled (`checkOf`).

/** The check's id, beside the project's own. */
export const CHECK = 'done-gate'

/** What a run needs that is not in the settings. */
export interface GateRun {
  task: string
  project: string
  /** The tree that has the task's work (`workOf`): its own, one its agent made, or the project's checkout. */
  root: string
  /** Whether that is anything but the task's own worktree. */
  shared: boolean
  uiFiles: readonly string[]
  /** The task's own commits, newest first. */
  commits: readonly string[]
  run: string
  /** Whose a red is to settle (`decide.ts`); unsaid, the person's. */
  decides?: Decider
  /**
   * This machine's Tade copied as a device reads it (`ExtensionWorkbench.frozen`),
   * where the window can copy it: what an app shot in the simulator is pointed at.
   */
  frozen?: () => Promise<FrozenTade>
  /** Say a few words to the task's agent, where one is there; false where none was. */
  tell?: (task: string, words: string) => Promise<boolean>
  /** Say what the run came to on the task's own lines (`ExtensionWorkbench.gate`), where it can be said. */
  judged?: (said: {
    state: string
    summary: string
    points: readonly string[]
    shots: string | null
  }) => Promise<void>
}

/**
 * The folder a run's evidence is kept in: in Tade's home, under its project
 * and beside its tasks' folders, never inside one. A task's folder goes when the
 * task is removed, and on 25 Dec one went — its shots with it — while the
 * verdict they were the evidence for still waited in the person's Inbox.
 */
export function runFolder(home: string, task: string, run: string): string {
  return join(projectDir(home, task.split('/')[0] ?? ''), 'done-gate', taskFolder(task), run)
}

/**
 * The most a run may take. A little inside `LOST_MS`, which is how long it
 * holds its task: a verdict is never written on one already let go as finished.
 */
const RUN_MS = LOST_MS - 2 * 60_000

/** The run, from the ask to the record. Never throws: a run that could not look says why in its row. */
export async function runGate(
  ctx: Pick<
    ExtensionContext,
    | 'home'
    | 'settings'
    | 'beside'
    | 'routing'
    | 'exec'
    | 'env'
    | 'now'
    | 'fetch'
    | 'outside'
    | 'holds'
  > & {
    secret?: ExtensionContext['secret']
  },
  gate: GateRun,
): Promise<Finished> {
  const startedAt = ctx.now()
  const folder = runFolder(ctx.home, gate.task, gate.run)
  let points: Point[] | null = null
  let why: string | null = null
  let usd: number | null = null
  let detected: Detected | null = null
  let words = ''
  let ranAs = null as RunsAs | null
  let shots: Shots = { shots: [], why: null }
  let sizes: string | null = null
  let frozen: { origin: string | null; why: string | null; unread: readonly string[] } | null = null
  const late = new AbortController()
  const steps = begins(ctx.home, gate.task, gate.run, ctx.now)
  // Files as they are written; the ones it is handed once they are chosen.
  const taken = (files: string[], of?: number) =>
    steps.say({
      step: 'pictures',
      shots: files,
      ...(files.length > 0 ? { count: files.length, ...(of ? { of } : {}) } : {}),
    })
  const looking = async (): Promise<Point[]> => {
    await mkdir(folder, { recursive: true })
    const ask = askOf(gate.task, await journalLines(ctx.home))
    words = askWords(ask)
    if (words.trim() === '') throw new Error(`the journal holds no words ${gate.task} was asked in`)
    steps.say({ asked: words })
    const app = simulatorOf(ctx.settings, gate.project)
    if (app === null) {
      steps.say({ step: 'pictures' })
      shots = await shoot(ctx, {
        project: gate.project,
        root: gate.root,
        out: join(folder, 'shots'),
        changed: gate.uiFiles,
        taken,
      })
    } else if (typeof app === 'string') shots = { shots: [], why: app }
    else {
      // A phone app, shot in the simulator against a frozen copy of this machine's Tade.
      sizes = SIM_SIZES_SAID
      const served = await serveCopy(gate)
      frozen = {
        origin: 'server' in served ? served.server.origin : null,
        why: 'why' in served ? served.why : null,
        unread: 'server' in served ? served.server.unread : [],
      }
      try {
        const server = 'server' in served ? served.server : null
        shots = await shootSimulator(ctx, {
          project: gate.project,
          root: gate.root,
          out: join(folder, 'shots'),
          app,
          tade: server?.origin ?? null,
          building: () => steps.say({ step: 'building' }),
          taken,
          ...(server ? { askedAt: () => server.backend.askedAt } : {}),
        })
        if (server && server.troubles.length > 0) {
          frozen = { ...frozen, why: server.troubles.join('; ') }
        }
      } finally {
        if ('server' in served) await served.server.close()
      }
      const against = frozen.origin
        ? `against a frozen copy of this machine’s Tade, copied as the run began${frozen.unread.length > 0 ? ` (left out because it did not read: ${frozen.unread.join(', ')})` : ''}`
        : `against no copy of this machine’s Tade (${frozen.why}), so it shows what the app draws with nothing to read`
      shots = { ...shots, picked: `${shots.picked ? `${shots.picked} ` : ''}Shot ${against}.` }
    }
    const files = shots.shots.map((one) => one.file)
    steps.say({ step: 'design', shots: files })
    const held = await houseStyleOf(ctx.home, gate.project)
    detected = await detect(ctx, gate.root, gate.uiFiles, { house: held.own ? held.style : null })
    // Given up on already: it spends nothing.
    late.signal.throwIfAborted()
    const as = await runsAs(ctx, gate.project, await readRecord(ctx.home))
    if ('why' in as) throw new Error(as.why)
    ranAs = as
    steps.say({ step: 'reading' })
    const checked: Checked = await check(
      ctx,
      {
        task: gate.task,
        ask: words,
        folder,
        shots: shots.shots,
        noShots: shots.why,
        picked: shots.picked ?? null,
        sizes,
        preview: previewOf(ctx.settings, gate.project),
        tells: detected.ran ? detected.tells : null,
        noTells: detected.ran ? null : detected.why,
        uiFiles: gate.uiFiles,
      },
      {
        runner: runnerDir(ctx),
        budgetUsd: limitOf(ctx.settings.budget_usd),
        project: gate.project,
        model: as.ask,
        heard: checkerHeard(files, {
          read: (count) => steps.say({ step: 'reading', count, of: files.length }),
          verdict: () => steps.say({ step: 'verdict' }),
        }),
      },
    )
    usd = checked.usd
    if (!checked.ok) throw new Error(checked.why)
    // Jev's copy questions, where Jev can be asked: kept in the verdict, and
    // never what holds the task.
    return [
      ...seenIn(checked.points, files, previewOf(ctx.settings, gate.project)),
      ...(await wordsPoints(ctx, gate)),
    ]
  }
  try {
    const minutes = Math.round(RUN_MS / 60_000)
    points = await inTime(looking(), RUN_MS, `it took longer than ${minutes} minutes`, late)
  } catch (err) {
    why = err instanceof Error ? err.message : String(err)
  }
  const said = checkOf(points, why)
  const commit = await headOf(ctx, gate.root)
  await writeFile(
    join(folder, 'verdict.json'),
    `${JSON.stringify(
      {
        task: gate.task,
        run: gate.run,
        commit,
        ask: words,
        points,
        why,
        shots: shots.shots,
        noShots: shots.why,
        picked: shots.picked ?? null,
        ...(frozen ? { frozen } : {}),
        impeccable: detected,
        usd,
        account: ranAs?.account ?? null,
        model: ranAs?.model ?? null,
        versions: { impeccable: ENGINE, playwright: PLAYWRIGHT_AT },
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  ).catch((err: unknown) => {
    why = `${why ? `${why}; ` : ''}its verdict could not be kept: ${String(err)}`
  })
  if (commit) await recordRow(ctx, gate, commit, said, startedAt)
  const finished: Finished = {
    kind: 'finished',
    at: ctx.now(),
    task: gate.task,
    run: gate.run,
    state: said.state,
    summary: said.summary,
    usd,
    folder,
    ...(ranAs ? { account: ranAs.account, model: ranAs.model } : {}),
    ...(ranAs?.unchosen ? { unchosen: true as const } : {}),
    ...(gate.decides && said.state === 'failed' ? { decides: gate.decides } : {}),
    ...(gate.commits[0] ? { commit: gate.commits[0] } : {}),
  }
  await writeLine(ctx.home, finished)
  await steps.end(endOf(finished, points))
  const unshown = steps.trouble()
  if (unshown)
    await writeLine(ctx.home, {
      kind: 'skipped',
      at: ctx.now(),
      task: gate.task,
      why: unshown,
      final: true,
    })
  // On the task itself, after the record: what holds it, and what its thread says.
  await gate
    .judged?.({
      state: said.state,
      summary: said.summary,
      points: pointLines(points ?? []),
      shots: phoneOrFolder(folder, shots.shots),
    })
    .catch((err: unknown) =>
      writeLine(ctx.home, {
        kind: 'skipped',
        at: ctx.now(),
        task: gate.task,
        why: `its verdict could not be said on the task: ${String(err)}`,
        final: true,
      }),
    )
  if (points && gate.tell && ctx.settings.tell !== false && said.state === 'failed') {
    await gate.tell(gate.task, noteFor(gate.task, points, folder)).catch((err: unknown) => {
      // Not told is not lost: whoever decides it has it either way. Said in the record.
      return writeLine(ctx.home, {
        kind: 'skipped',
        at: ctx.now(),
        task: gate.task,
        why: `its agent could not be told: ${String(err)}`,
        final: true,
      })
    })
  }
  return finished
}

/**
 * The frozen copy, served on loopback for this run, or why there is none: a
 * window that cannot copy itself, or a copy that could not be made. Never
 * throws — an app shot against nothing is said, never a run thrown away.
 */
export async function serveCopy(
  gate: Pick<GateRun, 'frozen'>,
): Promise<{ server: FrozenServer } | { why: string }> {
  if (!gate.frozen) return { why: 'the window that ran it holds no Away to copy' }
  try {
    return { server: await serveFrozen(await gate.frozen()) }
  } catch (err) {
    return {
      why: `the copy could not be made: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
}

/** Each point that wants somebody, as a short line for the task's thread. */
export function pointLines(points: readonly Point[]): string[] {
  return wanting(points).map((one) => `${one.grade}: ${one.point || one.id} — ${one.evidence}`)
}

/** The phone shot where there is one, else the run's folder: what the thread links. */
export function phoneOrFolder(
  folder: string,
  shots: readonly { file: string; size: string }[],
): string {
  const phone = shots.find((one) => one.size === 'phone')
  return phone ? join(folder, 'shots', phone.file) : folder
}

/**
 * Jev's points about the words the task added. A look at the words that could
 * not be read is a point that could not be told, never a run thrown away: the
 * checker's points stand whatever happens here.
 */
async function wordsPoints(
  ctx: Pick<ExtensionContext, 'env' | 'home' | 'fetch' | 'settings' | 'exec' | 'outside'>,
  gate: GateRun,
): Promise<Point[]> {
  if (ctx.settings.copy === false) return []
  let added: string
  try {
    added = await addedLines(ctx, gate.root, gate.task, gate.commits, gate.uiFiles)
  } catch (err) {
    return [
      {
        id: 'copy',
        point: 'the words on the screen',
        grade: "can't tell",
        evidence:
          `what it added could not be read: ${err instanceof Error ? err.message : String(err)}`.slice(
            0,
            200,
          ),
      },
    ]
  }
  return copyPoints(ctx, gate.project, added)
}

/** The commit the work is at, or null where git could not say. */
async function headOf(ctx: Pick<ExtensionContext, 'exec'>, root: string): Promise<string | null> {
  const ran = await ctx.exec('git', ['rev-parse', 'HEAD'], { cwd: root, timeoutMs: 10_000 })
  const sha = ran.stdout.trim()
  return ran.code === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : null
}

/** The run's row beside the project's own checks: never required, never passed. */
export async function recordRow(
  ctx: Pick<ExtensionContext, 'home'>,
  gate: Pick<GateRun, 'task' | 'project' | 'shared' | 'run'>,
  commit: string,
  said: { state: CheckLog['state']; summary: string },
  startedAt: number,
  now = Date.now(),
): Promise<void> {
  const records = recordsDir(ctx.home, gate.project, gate.shared ? null : gate.task)
  await writeRun(
    records,
    {
      id: `${commit}:${CHECK}:here:${gate.run}`,
      check: CHECK,
      commit,
      state: said.state,
      where: { kind: 'here', runner: CHECK, host: '' },
      required: false,
      startedAt: new Date(startedAt).toISOString(),
      finishedAt: new Date(now).toISOString(),
      code: null,
      // Whose it is, in a checkout every task shares, is said in its words.
      summary: `${gate.task}: ${said.summary}`,
      by: `${CHECK}:${gate.task}`,
      tail: '',
    },
    { home: ctx.home },
  )
}
