import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { theirWords } from '@tade/core'
import {
  type ExtensionContext,
  type ExtensionTool,
  type Finding,
  object,
  string,
  type ToolContext,
} from '@tade/extensions-core'
import { recordRow } from './gate.ts'
import { journalLines } from './journal.ts'
import { limitOf } from './plan.ts'
import {
  type Decider,
  type Finished,
  type Line,
  lastFinished,
  overlapped,
  overrulesOf,
  readRecord,
  settledRun,
  startsFor,
  tasksOf,
  writeLine,
} from './record.ts'
import { decided } from './steps.ts'
import { noteFor, overruledCheck, type Point, pointsOf, wanting, wantingLines } from './verdict.ts'

// Who settles a red verdict, and settling it.
//
// Every red used to be an Inbox item, and the person asked for most of them to
// be decided without them. So a red is the orchestrator's (`decides`, the way
// `queue.holds` is), told with its points, where its shots are and what each
// answer does; it may still pass one on (`done_gate_pass`), which is then the
// person's, in their Inbox.
//
// **Whose decision it was is written down, and never guessed in the person's
// favour or against them**: a settlement is the person's only where a line of
// theirs said since the verdict is quoted and found in the journal
// (`theirLineOn`), and the orchestrator's otherwise. One that is the person's
// is refused without such a line, unless they handed it over (`inbox_handed`).
// **No agent settles anything**: the tools are not offered to one, and refuse
// one all the same.

/** What `decides` may say. */
export const DECIDERS = ['orchestrator', 'person'] as const

/** What the person's Inbox item offers: each answer goes to the orchestrator, which acts on their words. */
export const OPTIONS = ['Send it back to the agent', 'Overrule it', 'Leave it'] as const

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Who decides a red judged now. Something it does not know is the person's: never less care than was asked for. */
export function deciderOf(settings: Readonly<Record<string, unknown>>): Decider {
  const said = settings.decides
  return said === undefined || said === null || said === '' || said === 'orchestrator'
    ? 'orchestrator'
    : 'person'
}

/** What is wrong with `decides`, or null. */
export function decidesProblem(settings: Readonly<Record<string, unknown>>): string | null {
  const said = settings.decides
  if (said === undefined || said === null || said === '') return null
  return (DECIDERS as readonly unknown[]).includes(said)
    ? null
    : `extensions.done-gate.decides is ${JSON.stringify(said)}: say ${DECIDERS.join(' or ')}`
}

/** Whose one red is now: as it was judged, or the person's once it was passed on. */
export function whoseRun(record: readonly Line[], run: Finished): Decider {
  if (record.some((line) => line.kind === 'passed' && line.run === run.run)) return 'person'
  return run.decides ?? 'person'
}

/** The Inbox item's id for one run, and its finding's key. */
export const itemOf = (run: string): string => `done-gate:${run}`

export async function readVerdict(folder: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(`${folder}/verdict.json`, 'utf8'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' || err instanceof SyntaxError) return null
    throw err
  }
}

/** Every task one was sent back from and made again as, itself among them: one piece of work under several names. */
function sameWork(record: readonly Line[], task: string): Set<string> {
  const tasks = new Set([task])
  for (let grew = true; grew; ) {
    grew = false
    for (const line of record) {
      if (line.kind !== 'settled' || !line.to || !tasks.has(line.to) || tasks.has(line.task)) {
        continue
      }
      tasks.add(line.task)
      grew = true
    }
  }
  return tasks
}

/**
 * The red runs before now on the same ask, oldest first. The ask is the one
 * each verdict kept; a verdict that is gone counts, since missing one is how a
 * task would go round again.
 */
export async function redsBefore(
  record: readonly Line[],
  task: string,
  ask: string,
  run?: string,
): Promise<Finished[]> {
  const tasks = sameWork(record, task)
  const now = record.find(
    (line): line is Finished => line.kind === 'finished' && line.run === run && line.task === task,
  )
  const out: Finished[] = []
  // Two runs that went on at once over one piece of work are one red, never a first and a second.
  const twin = (one: Finished) =>
    [...out, ...(now ? [now] : [])].some(
      (each) =>
        each.run === one.run ||
        ((each.task === one.task || (one.commit !== undefined && each.commit === one.commit)) &&
          overlapped(record, each, one)),
    )
  for (const line of record) {
    if (line.kind !== 'finished' || line.state !== 'failed' || !tasks.has(line.task)) continue
    if (line.run === run) break
    if (twin(line)) continue
    const kept = (await readVerdict(line.folder)) as { ask?: unknown } | null
    if (typeof kept?.ask !== 'string' || kept.ask === ask) out.push(line)
  }
  return out
}

/**
 * The run that has already looked at this commit for this ask, or null: its
 * verdict is the one there is, and a second look could only call it twice. One
 * that could not look is no look, and one sent back asked for another.
 */
export async function lookedAt(
  record: readonly Line[],
  commit: string,
  ask: string,
): Promise<{ run: Finished; verdict: unknown } | null> {
  const runs = record.filter(
    (line): line is Finished =>
      line.kind === 'finished' && line.commit === commit && line.state !== 'cancelled',
  )
  for (const run of runs.reverse()) {
    const verdict = await readVerdict(run.folder)
    if ((verdict as { ask?: unknown } | null)?.ask !== ask) continue
    return settledRun(record, run.run)?.how === 'sent back' ? null : { run, verdict }
  }
  return null
}

const nth = (n: number): string => (n === 2 ? 'second' : n === 3 ? 'third' : `${n}th`)

/** What a look says about one red: to the orchestrator that decides it, or for it to tell the person. */
export async function findingOf(
  ctx: Pick<ExtensionContext, 'settings'>,
  record: readonly Line[],
  run: Finished,
  verdict: unknown,
  points: readonly Point[],
): Promise<Finding> {
  const finding = {
    key: itemOf(run.run),
    title: `${run.task}: the done-gate found ${run.summary}`,
    detail: [
      ...wantingLines(points),
      `The verdict is ${run.folder}/verdict.json and its shots are in ${run.folder}/shots.`,
    ].join('\n'),
  }
  if (whoseRun(record, run) === 'person') return finding
  const ask = (verdict as { ask?: unknown } | null)?.ask
  const before = await redsBefore(record, run.task, typeof ask === 'string' ? ask : '', run.run)
  const perTask = limitOf(ctx.settings.per_task)
  const spent = perTask !== undefined && startsFor(record, run.task) >= perTask
  return {
    ...finding,
    yours: [
      ...(before.length > 0
        ? [
            `This is its ${nth(before.length + 1)} red on the same ask: it was red before (${before.map((one) => one.summary).join('; ')}) and came back red. Nothing has been sent to its agent this time. Choose again, and send it back once more only with something new to tell it.`,
          ]
        : []),
      'This one is yours to decide (extensions.done-gate.decides), without asking the person: look at the shots, then',
      `- send it back: done_gate_send_back with your sentence in said. Its own agent is opened again with these points${spent ? '. It has had its runs (per_task), so it is not looked at again after that and counts as finished when it says so' : ', and the gate looks again when it finishes'}.`,
      '- overrule it: done_gate_overrule, a point at a time or all, with why in said and the shot or verdict.json you looked at in looked. The task counts as finished and what waits on it may start.',
      '- leave it: do nothing. The task stays unfinished, and what waits on it stays held.',
      'Pass it to the person with done_gate_pass only where it is truly their taste. The points are a checker’s, material to judge; what its agent says of its own work never settles one. It is written down as your decision: tell the person in a sentence what you did.',
    ].join('\n'),
  }
}

/** The phone shot a wanting point is about, else the run's first phone shot, by file name. */
export function phoneShot(verdict: unknown, points: readonly Point[]): string | null {
  const shots = (verdict as { shots?: { file?: unknown; size?: unknown }[] } | null)?.shots ?? []
  const phones = shots
    .filter((one) => one.size === 'phone' && typeof one.file === 'string')
    .map((one) => String(one.file))
  const named = wanting(points).find((one) => one.shot && phones.includes(one.shot))?.shot
  return named ?? phones[0] ?? null
}

/** The person's Inbox item about one red: one per run, whatever a look says later. */
export function itemFor(run: Finished, verdict: unknown, points: readonly Point[], why?: string) {
  const phone = phoneShot(verdict, points)
  return {
    id: itemOf(run.run),
    task: run.task,
    question: [
      `${run.task}: the done-gate found ${run.summary}`,
      ...wantingLines(points),
      ...(why ? [`The orchestrator passed this to you: ${why}`] : []),
      phone ? `Phone: ${run.folder}/shots/${phone}` : `Shots: ${run.folder}`,
    ].join('\n'),
    options: [...OPTIONS],
    // One item with the stop it holds the task at, never two saying the same.
    about: `blocked:${run.task}`,
  }
}

/** The person's own line about this red, said since it was judged, or a refusal that says what to do. */
async function theirLineOn(home: string, run: Finished, quoted: string): Promise<string> {
  const plain = (words: string) => words.toLowerCase().replace(/\s+/g, ' ').trim()
  const since = (await journalLines(home)).filter(
    (line) =>
      Date.parse(line.ts) >= run.at &&
      // A press on another item says the same words about something else.
      !(
        line.type === 'question_answered' &&
        typeof line.detail.picked === 'number' &&
        line.detail.id !== itemOf(run.run)
      ),
  )
  const words = theirWords(since)
  const line = [...words.said, ...words.pressed].find((one) => plain(one).includes(plain(quoted)))
  if (!line) {
    throw new Error(
      `nothing the person has said since this verdict, here or in their Inbox, is "${quoted}": leave person out where you decide it yourself, or ask them`,
    )
  }
  return line
}

/** Whether the person handed this red to Tade since it was judged: "you decide", from the Inbox. */
async function handedOver(home: string, run: Finished): Promise<boolean> {
  const keys = [`blocked:${run.task}`, `asked:${itemOf(run.run)}`]
  return (await journalLines(home)).some(
    (line) =>
      line.type === 'inbox_handed' &&
      Date.parse(line.ts) >= run.at &&
      Array.isArray(line.detail.keys) &&
      line.detail.keys.some((key) => keys.includes(String(key))),
  )
}

/** Whose decision a call is, and the words it is written down with. */
async function decidedIn(
  ctx: ToolContext,
  record: readonly Line[],
  run: Finished,
  input: Readonly<Record<string, unknown>>,
): Promise<{ decided: Decider; said: string }> {
  const said = text(input.said)
  if (ctx.caller.kind === 'you') return { decided: 'person', said: said || 'no words given' }
  const quoted = text(input.person)
  if (quoted) return { decided: 'person', said: await theirLineOn(ctx.home, run, quoted) }
  if (whoseRun(record, run) === 'person' && !(await handedOver(ctx.home, run))) {
    throw new Error(
      `the verdict on ${run.task} is the person's to decide: pass the line of theirs that decides it, word for word, as person — their Inbox answer counts — and where they have not said one, wait for it`,
    )
  }
  if (!said) throw new Error('say why, in a sentence of your own: it is written down as yours')
  return { decided: 'orchestrator', said }
}

/** The newest red of a task, still to settle, or why there is none. An agent is refused before anything is read. */
async function redOf(
  ctx: ToolContext,
  task: string,
): Promise<{ record: Line[]; run: Finished; verdict: unknown; points: Point[] }> {
  if (ctx.caller.kind !== 'orchestrator' && ctx.caller.kind !== 'you') {
    throw new Error('an agent never settles a verdict: it is the orchestrator’s or the person’s')
  }
  const record = await readRecord(ctx.home)
  const run = lastFinished(record, task)
  if (!run) throw new Error(`the done-gate has not finished a run on ${task}`)
  if (run.state !== 'failed') throw new Error(`${run.run} on ${task} found nothing to settle`)
  const settled = settledRun(record, run.run)
  if (settled) throw new Error(`${run.run} on ${task} was ${settled.how} already: ${settled.said}`)
  const verdict = await readVerdict(run.folder)
  return { record, run, verdict, points: pointsOf(verdict) ?? [] }
}

/** A red settled: written in the gate's record and on the task, which holds no more. */
async function settle(
  ctx: ToolContext,
  one: {
    task: string
    run: string
    how: 'overruled' | 'sent back'
    said: string
    decided: Decider
    looked?: string
    to?: string
  },
): Promise<void> {
  const by = ctx.caller.kind
  await writeLine(ctx.home, { kind: 'settled', at: ctx.now(), ...one, by })
  const { task, to: _to, ...said } = one
  // Shown on the look itself too; what settles it is the line above.
  await decided(ctx.home, task, one.run, one.how).catch((err: unknown) =>
    ctx.progress(`its look could not say so: ${String(err)}`),
  )
  await ctx.tade?.gate?.(task, { kind: 'settled', ...said, by })
  // Another task this same verdict is on is let go with it. Sent back, the work
  // goes on in the one it was sent to: the other's agent was told nothing, so it
  // is never left waiting to finish again.
  for (const other of tasksOf(await readRecord(ctx.home), one.run)) {
    if (other === task) continue
    await ctx.tade?.gate?.(other, {
      kind: 'settled',
      ...said,
      how: 'overruled',
      said:
        one.how === 'sent back'
          ? `the same commit was sent back to ${one.to ?? task}: ${one.said}`
          : one.said,
      by,
    })
  }
}

/** What the orchestrator says it looked at, held to naming something this run kept. */
function evidenceNamed(run: Finished, verdict: unknown, said: string): string {
  const shots = ((verdict as { shots?: { file?: unknown }[] } | null)?.shots ?? []).map((one) =>
    String(one.file),
  )
  const kept = [...shots, 'verdict.json']
  if (said && (!existsSync(run.folder) || kept.some((file) => said.includes(file)))) return said
  throw new Error(
    `name what you looked at before overruling, in looked: one of ${kept.join(', ')} in ${run.folder}`,
  )
}

const theirs = string(
  'the person’s own line that decides it, word for word, only where this carries out what they said — their Inbox answer counts. It is checked against what they said, and written down as their decision. Leave it out where you decide',
)

/** The orchestrator's three ways to deal with a red. None is offered to an agent. */
export const decisionTools: readonly ExtensionTool[] = [
  {
    name: 'done_gate_overrule',
    description:
      'Overrule a point the done-gate graded not done or looking wrong — or every one of them, with point: all — where you have looked at the evidence and the point is wrong or does not matter. Yours to decide unless the verdict is the person’s (extensions.done-gate.decides, or one you passed on): then only on a line of theirs, in person. Say why in said, and which shot or verdict.json you looked at in looked. Never on the word of the agent whose work it is. It is written down with who decided, the red stays in the record, and once every point is overruled the task counts as finished, what waits on it may start, and the gate writes a second row at that commit that is not red.',
    parameters: object(
      {
        task: string('the task, as project/name'),
        point: string('the point, by its id (p1, copy_generated), or all'),
        said: string('why, in a sentence of your own'),
        looked: string('what you looked at: the run’s shot by its file name, or verdict.json'),
        person: theirs,
      },
      ['task', 'point'],
    ),
    for: ['orchestrator'],
    run: async (input, ctx) => {
      const task = text(input.task)
      const { record, run, verdict, points } = await redOf(ctx, task)
      const named = text(input.point)
      const chosen =
        named === 'all' ? wanting(points) : wanting(points).filter((one) => one.id === named)
      if (chosen.length === 0) {
        throw new Error(
          `${run.run} has no point ${named} that wants anybody (it has ${
            wanting(points)
              .map((one) => one.id)
              .join(', ') || 'none'
          })`,
        )
      }
      const { decided, said } = await decidedIn(ctx, record, run, input)
      const looked =
        decided === 'orchestrator' ? evidenceNamed(run, verdict, text(input.looked)) : ''
      const how = { said, decided, ...(looked ? { looked } : {}) }
      for (const point of chosen) {
        await writeLine(ctx.home, {
          kind: 'overruled',
          at: ctx.now(),
          task,
          run: run.run,
          point: point.id,
          by: ctx.caller.kind,
          ...how,
        })
      }
      const after = overruledCheck(points, overrulesOf(await readRecord(ctx.home), run.run))
      if (after) {
        const commit = (verdict as { commit?: string } | null)?.commit
        const project = task.split('/')[0] ?? ''
        if (commit && ctx.projects.some((one) => one.name === project)) {
          await recordRow(
            ctx,
            { task, project, shared: true, run: `${run.run}-overruled` },
            commit,
            after,
            ctx.now(),
          )
        }
        await settle(ctx, { task, run: run.run, how: 'overruled', ...how })
      }
      const which = chosen.map((one) => one.id).join(', ')
      return {
        text: `${which} on ${task} ${chosen.length === 1 ? 'is' : 'are'} overruled, as ${decided === 'person' ? 'the person’s' : 'your'} decision: ${said}. ${after ? `Every point of that run is overruled now, so ${task} counts as finished again.` : `The rest of the run stands, and ${task} still does not count as finished.`} The red stays in the record.`,
      }
    },
  },
  {
    name: 'done_gate_send_back',
    description:
      "Send a task the done-gate graded red back to its agent with the gate's points: its own agent, opened again on its own conversation, or told them where it is still running. Yours to decide unless the verdict is the person’s (extensions.done-gate.decides, or one you passed on): then only on a line of theirs, in person. Say what you want of it in said, a sentence its agent reads. The verdict is settled as sent back, by whoever decided, and the gate looks again when it says it has finished. One that comes back red on the same ask is told to you again, and is never sent back by itself. Where the task was removed anyway, it is made again from its record — what it was asked, its branch where that is still there — under its name with -again, and started.",
    parameters: object(
      {
        task: string('the task, as project/name'),
        said: string('what you want of it, in a sentence of your own'),
        person: theirs,
      },
      ['task'],
    ),
    for: ['orchestrator'],
    run: async (input, ctx) => {
      const task = text(input.task)
      const { record, run, points } = await redOf(ctx, task)
      if (!ctx.tade?.sendBack) throw new Error('sending work back needs the Tade window open')
      const { decided, said } = await decidedIn(ctx, record, run, input)
      const sent = await ctx.tade.sendBack(
        task,
        [
          noteFor(task, points, run.folder),
          '',
          `${decided === 'person' ? 'The person' : 'Tade’s orchestrator'} sent this back to you: deal with each point above, or say plainly why one is not right, then commit and call tade_done again.`,
          `What ${decided === 'person' ? 'they' : 'it'} said with it: ${said}`,
        ].join('\n'),
      )
      await settle(ctx, { task, run: run.run, how: 'sent back', said, decided, to: sent.task })
      return {
        text: sent.again
          ? `${task} had been removed, so it was made again as ${sent.task} from its record and started with the gate's points.`
          : sent.steered
            ? `${task}'s agent was still running, so it was told the gate's points. The verdict is settled as sent back; the gate looks again when it says it has finished.`
            : `${task}'s agent is working again on the gate's points.`,
        said: `Sent back to ${sent.task}.`,
      }
    },
  },
  {
    name: 'done_gate_pass',
    description:
      'Pass a red verdict that is yours to decide on to the person, as an item in their Inbox with its points and your reason. Only for a real taste call that is theirs: whether something looks right to them, a trade-off they own. Not for one you could settle by looking at the shots. From then on it is settled only on their words, or by you once they hand it back.',
    parameters: object(
      {
        task: string('the task, as project/name'),
        why: string('what is theirs about it, in a sentence they read'),
      },
      ['task', 'why'],
    ),
    for: ['orchestrator'],
    run: async (input, ctx) => {
      const task = text(input.task)
      const why = text(input.why)
      const { record, run, verdict, points } = await redOf(ctx, task)
      if (whoseRun(record, run) === 'person') {
        throw new Error(`the verdict on ${task} is the person's already`)
      }
      if (!why) throw new Error('say what is the person’s about it')
      if (!ctx.tade?.ask) throw new Error('passing it on needs the Tade window open')
      await ctx.tade.ask(itemFor(run, verdict, points, why))
      await passOn(ctx, run, why)
      return {
        text: `The verdict on ${task} is the person’s now, in their Inbox with your reason. Their answer comes to you: act on it with their words in person.`,
        said: `Passed ${task} to the person.`,
      }
    },
  },
]

/** One red made the person's: in the gate's record, and on the task, which waits on them from here. */
export async function passOn(
  ctx: Pick<ToolContext, 'home' | 'now' | 'tade'>,
  run: Finished,
  why: string,
): Promise<void> {
  await writeLine(ctx.home, { kind: 'passed', at: ctx.now(), task: run.task, run: run.run, why })
  await ctx.tade?.gate?.(run.task, { kind: 'passed', run: run.run, why })
}

/** What the orchestrator is told of a red, by who decides. */
export function decidesTold(settings: Readonly<Record<string, unknown>>): string {
  return deciderOf(settings) === 'orchestrator'
    ? 'A red verdict is yours to decide (extensions.done-gate.decides), and makes no Inbox item: when you are told one, look at its shots and either send it back with done_gate_send_back, overrule it with done_gate_overrule naming what you looked at, or leave it, then tell the person in a sentence what you did. It is written down as your decision. Pass one on with done_gate_pass only where it is a real taste call of theirs. One that comes back red on the same ask is told to you again, never sent back by itself. If they say they want to decide these, offer to set extensions.done-gate.decides to person — setting it is theirs.'
    : 'A red verdict is the person’s to decide, as they set it (extensions.done-gate.decides): it is an Inbox item, so put it to them and settle nothing yourself. When they answer, act on it with their line in person: “Send it back to the agent” is done_gate_send_back, “Overrule it” is done_gate_overrule with point all, “Leave it” is nothing. If they say these are yours to decide, offer to set extensions.done-gate.decides to orchestrator — setting it is theirs.'
}
