import { createHash } from 'node:crypto'
import {
  type Asker,
  asideByMove,
  calledHere,
  type Fleet,
  followWait,
  INTAKE_EVENTS,
  intakeFrom,
  movesUnsure,
  outsideStays,
  printable,
  type TadeEvent,
  type TaskFile,
  waitOn,
  waitsAcross,
} from '@tade/core'
import {
  AtMachine,
  type Block,
  byOf,
  type From,
  inTime,
  type MoveCall,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  type PlainPage,
  type PlainPart,
  type PlainWanted,
  partOf,
  plainNone,
  plainPaged,
  pressOf,
  rowOf,
  TAKE_CONTEXT_MOST,
  TAKE_WORDS_MOST,
  type TakeAnswer,
  Unsure,
} from '@tade/web'
import { why } from './context.ts'
import { projectOf, sentMark } from './hand-over.ts'
import { HAND_MS, type HandPlan, type Moves, type QueuedPlan } from './moves.ts'
import { movableQueued } from './project-moves.ts'
import { askWhether, NoAnswer } from './take-parts.ts'
import { same, type Whole, wholePart } from './web-plain-whole.ts'

// Work moved to another machine from a page: queued work put in that machine's
// queue, or a running task handed over. The moving is the window's own
// (`moves.ts`), asked as the device that pressed.
//
// **All of it is shown first**, on a page of its own: the person's words, what
// the agent is told, where it goes, and whether it would start there. The other
// machine is asked, changing nothing. The press sends back a digest of every
// word shown; all of it is read and asked again, and what goes is compared with
// it once more inside the move, where nothing is waited for in between.
//
// **Stricter than the window in what may leave**: work asked for from outside
// this machine, parked work, and work that waits or is waited for stay here.

/** How long the other machine has to say whether it would take it. */
const ASK_MS = 8_000

const AT_MACHINE = 'Do it at the machine.'

export interface MoveDoors {
  moves(): Pick<
    Moves,
    'planned' | 'asked' | 'running' | 'thereFor' | 'startThere' | 'handOver'
  > | null
  /** Every queued task here, as the last look saw it. */
  queued(): readonly {
    task: string
    project: string
    parked: boolean
    start: { after: readonly { task: string }[] }
  }[]
  /** Every task with an agent running here. */
  runs(): readonly string[]
  projects(): readonly string[]
  /** One task's own file, read now. */
  file(task: string): Promise<TaskFile | null>
  events(types: readonly TadeEvent['type'][]): Promise<readonly TadeEvent[]>
  /** The copies of the other machines' journals, read now. */
  fleet(): Promise<Fleet | undefined>
  /** Look again at the queue here, before a press is carried out. */
  look(): Promise<void>
  known(): readonly string[]
}

/** What a page is asked for: one task and one machine. */
export function moveAt(at: string): { machine: string; task: string } | null {
  const found = /^to\/([A-Za-z0-9._-][A-Za-z0-9 ._-]{0,119})\/([^/]+\/[^/]+)$/.exec(at)
  return found === null ? null : { machine: found[1] ?? '', task: found[2] ?? '' }
}

export const movePath = (machine: string, task: string): string => `to/${machine}/${task}`

const block = (name: string, words: string): Block => ({ name, words, code: false })

/** Every task here that a linked machine has the repository of. */
export function movesPage(doors: MoveDoors, wanted: PlainWanted): PlainPage {
  const moves = doors.moves()
  if (moves === null) return plainNone('move', 'off')
  const there = new Map(doors.projects().map((name) => [name, moves.thereFor(name)]))
  const row = (task: string, said: string) =>
    rowOf(task, task, {
      said,
      tone: 'quiet',
      presses: (there.get(projectOf(task)) ?? []).map(({ machine, live }) =>
        pressOf('move', `Move to ${machine}`, '', {
          to: live ? { page: 'move', at: movePath(machine, task) } : null,
          off: live ? '' : `${machine} is not linked now`,
        }),
      ),
    })
  const goes = (task: string) => (there.get(projectOf(task)) ?? []).length > 0
  const running = [...new Set(doors.runs())].filter(goes)
  const queued = doors.queued().filter((one) => goes(one.task))
  const parts = [
    partOf('running', 'Agents running here', {
      said: running.length === 0 ? 'None that another linked machine has the repository of.' : '',
      rows: running.map((task) => row(task, 'Running')),
    }),
    partOf('queued', 'Queued here', {
      said: queued.length === 0 ? 'None that another linked machine has the repository of.' : '',
      rows: queued.map((one) => row(one.task, one.parked ? 'Parked' : 'Queued')),
    }),
  ]
  return { ...plainNone('move', null), ...plainPaged(parts, wanted.from) }
}

/** All of one move, and the press that makes it. */
export async function movePage(
  doors: MoveDoors,
  asked: { machine: string; task: string },
  wanted: PlainWanted,
  by: Asker,
): Promise<PlainPage> {
  const got = await moveWhole(doors, asked.task, asked.machine, by)
  if (got === null) return movesPage(doors, { ...wanted, at: '' })
  const running = got.plan?.kind === 'running'
  // Why it stays is the whole of the page: nothing to press, and nothing to read first.
  if (got.whole.off !== '') {
    const stays = partOf('whole', got.whole.title, { said: got.whole.off })
    return { ...plainNone('move', null), at: wanted.at, parts: [stays] }
  }
  const part: PlainPart = wholePart(got.whole, doors.known(), {
    verb: 'move',
    words: `${running ? 'Hand over' : 'Move'} to ${asked.machine}`,
    about: projectOf(asked.task),
    typed: { task: asked.task, to: asked.machine },
    done: '',
  })
  return { ...plainNone('move', null), at: wanted.at, parts: [part] }
}

/** All of a move as it would be now: what is shown, or why it may not go. Null: no such task. */
export async function moveWhole(
  doors: MoveDoors,
  task: string,
  machine: string,
  by: Asker,
): Promise<{ whole: Whole; plan: QueuedPlan | HandPlan | null } | null> {
  const moves = doors.moves()
  if (moves === null) return null
  const file = await doors.file(task)
  if (file === null) return null
  const title = `${task} to ${machine}`
  const off = (said: string) => ({
    whole: { title, done: false, blocks: [], off: said },
    plan: null,
  })
  try {
    const unsure = movesUnsure(
      await doors.events(['task_handing', 'task_moved', 'task_removed']),
    ).get(task)
    let again = false
    if (unsure !== undefined && (unsure.machine !== machine || unsure.id === '')) {
      return off(
        `It was sent to ${unsure.machine} and no answer came, so it is not known whether it is there. Look at ${unsure.machine} first. ${AT_MACHINE}`,
      )
    }
    if (unsure !== undefined) {
      const found = await lastTime(doors, unsure, task)
      if (found !== null) return off(found)
      // Set aside by that move and by nobody since, it is sent again as it is, by the same id.
      again = file.parked && asideByMove(await doors.events(['state_change']), task, unsure)
    }
    const aside = { ...file, parked: file.parked && !again }
    const stays = await staysHere(doors, task, aside, moves.running(task))
    if (stays !== null) {
      return off(
        unsure === undefined ? stays : `${machine} does not have it from the last time. ${stays}`,
      )
    }
    const plan = await moves.planned(task, machine, by, { again })
    const { take } = plan
    if (take.context.length > TAKE_CONTEXT_MOST || take.intent.length > TAKE_WORDS_MOST) {
      return off(`It is longer than one request to ${machine} carries. ${AT_MACHINE}`)
    }
    const answer = await asking(plan)
    if (answer === null) return off(`${machine} did not answer in time, so nothing can be moved.`)
    if (!answer.took) return off(`${machine} would not take it: ${printable(answer.said)}`)
    if (answer.already) {
      return off(`${machine} has it already, as ${printable(answer.task)}.`)
    }
    if (answer.waits === undefined) {
      return off(
        `${machine}'s Tade is older than this one and cannot say whether it would start there. Update it there.`,
      )
    }
    return {
      whole: { title, done: false, blocks: blocksOf(plan, answer), off: '' },
      plan,
    }
  } catch (err) {
    return off(why(err))
  }
}

/** Whether that machine would take it, and where it would stand there; null where it did not say. */
const asking = (plan: QueuedPlan | HandPlan): Promise<TakeAnswer | null> =>
  inTime(askWhether(plan.reach, plan.machine, plan.take), ASK_MS, null)

/** Why this work stays on this machine, or null where it may go. */
async function staysHere(
  doors: MoveDoors,
  task: string,
  file: TaskFile,
  running: boolean,
): Promise<string | null> {
  const outside = outsideStays(task, file.by, intakeFrom(await doors.events(INTAKE_EVENTS)))
  if (outside !== null) return outside
  if (file.parked) return 'It is parked. Parked work stays here until somebody picks it up.'
  if (!running && !file.start) return 'It is not queued and its agent is not running.'
  const after = running ? [] : (file.start?.after ?? [])
  if (after.length > 0) {
    return `It waits for ${after.map((one) => one.task).join(', ')}, so it stays here.`
  }
  const queued = doors.queued()
  if (!movableQueued({ task, parked: false, start: { after: [] } }, queued)) {
    return 'Other work here waits for it, so it stays here.'
  }
  const there = await waitedThere(doors, task)
  return there === null ? null : `${there} waits for it, so it stays here.`
}

/** Work on another machine that waits for this, as the copies of their journals say; or null. */
async function waitedThere(doors: MoveDoors, task: string): Promise<string | null> {
  const fleet = await doors.fleet()
  if (fleet === undefined) return null
  // Come here from another machine, it is waited for there by the name it had.
  const was = (await doors.events(['task_taken'])).flatMap((line) =>
    line.task === task && typeof line.detail.was === 'string' ? [line.detail.was] : [],
  )
  const names = [task, ...was]
  const waits = waitsAcross(fleet, [], () => [])
  for (const machine of fleet.machines) {
    const naming = machine.lines.filter((line) => {
      const after = JSON.stringify(line.detail.after ?? null)
      return names.some((name) => after.includes(name))
    })
    for (const other of new Set(
      naming.flatMap((line) => (line.task === null ? [] : [line.task])),
    )) {
      const here = waits(waitOn(calledHere(machine), other)).some((dep) => {
        const at = followWait(dep, fleet, [])
        return at.kind === 'here' && at.task === task
      })
      if (here) return `${other} on ${calledHere(machine)}`
    }
  }
  return null
}

/** What became of an earlier one nobody answered, asked by its id; null where it never arrived. */
async function lastTime(
  doors: MoveDoors,
  last: { machine: string; id: string },
  task: string,
): Promise<string | null> {
  const { machine, id } = last
  const asked = doors.moves()?.asked(task, machine, id) ?? Promise.resolve(null)
  const answer = await inTime(asked, ASK_MS, null)
  if (answer === null) {
    return `It was sent to ${machine} and no answer came, so it is not known whether it is there. ${machine} cannot be asked now.`
  }
  if (!answer.took) {
    return `It was sent to ${machine} and no answer came, so it is not known whether it is there. Asked again, ${machine} said: ${printable(answer.said)}`
  }
  if (!answer.already) return null
  return `${machine} has it already, as ${printable(answer.task)}. The copy here is still here: remove it.`
}

/** Every word of a move, in the order somebody reads it. */
function blocksOf(plan: QueuedPlan | HandPlan, answer: TakeAnswer & { took: true }): Block[] {
  const { take, task, machine } = plan
  const as = printable(answer.task)
  const given = [
    ...(take.title === undefined ? [] : [`Title: ${take.title}`]),
    ...(take.effort === undefined ? [] : [`Part of: ${take.effort}`]),
    ...(take.produces === undefined ? [] : [`Writes the document: ${take.produces}`]),
    ...(take.done === undefined ? [] : [`Finished when: ${take.done}`]),
    ...((take.touches ?? []).length === 0 ? [] : [`Will change: ${take.touches?.join(', ')}`]),
    ...take.links.map((one) => `Link: ${one.title} ${one.url}`),
  ]
  const files = [
    ...(take.files ?? []).map(fileSaid),
    ...plan.left.map((name) => `${name}: too big to go, so it stays here`),
  ]
  const context = plan.kind === 'running' ? noteUnpushed(take.context, plan.head) : take.context
  return [
    block('Task', task),
    block('What you said', take.intent),
    ...(plan.kind === 'running' ? [block('What its agent here is told now', plan.says)] : []),
    block(`What its agent on ${machine} is told`, take.prompt),
    ...(context.trim() === '' ? [] : [block('Its context file', context)]),
    ...(given.length === 0 ? [] : [block('What else goes with it', given.join('\n'))]),
    ...(files.length === 0 ? [] : [block('Attached files', files.join('\n'))]),
    block('Goes to', `${machine}, as ${as}`),
    block('Will it start there', startsSaid(plan, answer)),
    block('What happens here', hereSaid(plan)),
  ]
}

/** A file by its name, its size and what it holds, so another under its name is another. */
function fileSaid(one: { name: string; data: string }): string {
  const bytes = Buffer.from(one.data, 'base64')
  const mark = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
  return `${one.name}, ${bytes.length} bytes (${mark})`
}

/** Its agent has not pushed yet, so where it begins there is not a commit anybody can name. */
const noteUnpushed = (context: string, head: string): string =>
  context.replace(` at \`${head.slice(0, 12)}\` and was stopped`, ' and was stopped')

function startsSaid(plan: QueuedPlan | HandPlan, answer: TakeAnswer & { took: true }): string {
  const { machine, take } = plan
  const when = plan.kind === 'running' ? 'Once its work is there. ' : ''
  if (answer.waits === 'paused') return `No. The queue on ${machine} is paused, so it waits there.`
  if (answer.waits === 'full') {
    return `Not at once. ${machine} runs as many agents there as it may, so it waits for room.`
  }
  if (take.at !== undefined) return `Not before ${take.at}. It waits on ${machine} until then.`
  return `Yes. ${when}The queue on ${machine} starts it by its own rule, with that machine's own agent and account.`
}

function hereSaid(plan: QueuedPlan | HandPlan): string {
  const { machine } = plan
  if (plan.kind === 'queued') {
    const aside = plan.again ? 'It is set aside here already' : 'It is set aside here first'
    return `${aside}. Once ${machine} has it, it is removed from this queue.`
  }
  return [
    `Its agent here is told to commit and push. Once its work is pushed to ${plan.from.branch}, ${machine} begins there, the agent here is stopped and its task is parked.`,
    'Its conversation does not move.',
    `If that has not happened within ${HAND_MS / 60_000} minutes, nothing changes.`,
    'If anything shown here changes before it goes, it is not handed over.',
  ].join('\n')
}

/** Move it, where all of it was shown and is still that. */
export async function move(
  doors: MoveDoors,
  call: MoveCall,
  from: From,
  said: (words: string) => string,
): Promise<Outcome> {
  const moves = doors.moves()
  if (moves === null) throw new NotOffered('this window moves no work')
  const by = byOf(from)
  await doors.look()
  const got = await moveWhole(doors, call.task, call.to, by)
  if (got === null) throw new NotThere(`there is no task called ${call.task} here`)
  same(got.whole, call.was, doors.known())
  const plan = got.plan
  if (plan === null) throw new AtMachine(got.whole.off)
  const agreed = (now: QueuedPlan | HandPlan): void => {
    if (sent(now) !== sent(plan)) {
      throw new Moved(`${call.task} has changed since it was shown`, call.was)
    }
  }
  try {
    const words =
      plan.kind === 'running'
        ? await moves.handOver(call.task, call.to, by, agreed)
        : await moves.startThere(call.task, call.to, by, { agreed })
    return { did: true, rev: call.was, said: said(words) }
  } catch (err) {
    if (err instanceof Moved) throw err
    if (err instanceof NoAnswer) {
      // A hand-over asks first and makes nothing, so a silence there is a no.
      if (plan.kind === 'running') {
        return {
          did: false,
          rev: call.was,
          said: said(`${call.to} did not answer, so nothing was moved.`),
        }
      }
      throw new Unsure(`whether ${call.task} went to ${call.to} is not known`)
    }
    return { did: false, rev: call.was, said: said(why(err)) }
  }
}

/** What goes, in a word: the very request, and for a hand-over what its agent here is told. */
const sent = (plan: QueuedPlan | HandPlan): string =>
  plan.kind === 'queued'
    ? JSON.stringify([plan.kind, plan.task, plan.machine, plan.take])
    : JSON.stringify([plan.kind, plan.task, plan.machine, plan.says, sentMark(plan.take)])
