import {
  askedIn,
  askedOpen,
  describeLeftoverList,
  followUpDepth,
  followUpDepthFor,
  followUpId,
  followUpQuestion,
  joined,
  LEFTOVERS_KEY,
  type LeftoverList,
  type ListedLeftover,
  leftoverContext,
  leftoverListsIn,
  leftoverRelated,
  leftoverWork,
  openLeftovers,
  type TadeEvent,
  type TaskSize,
} from '@tade/core'
import { addToContext, theirLine } from '@tade/workbench'
import { oneAtATime } from '@tade/workbench/one-at-a-time'
import { branchSlug } from '@tade/workbench/tasks'
import { withTranscript } from '../model.ts'
import { tadeDid } from '../transcript.ts'
import { type Wiring, why } from './context.ts'
import type { Tellable } from './handed.ts'
import { putToOrchestrator, workNow } from './proposals.ts'
import { wireAbout } from './talk-wire.ts'

// What an agent found and did not fix, as one list on its own task: put to
// the orchestrator the moment a report is written down (`leftovers_reported`)
// and decided in one call (`tade_leftovers_decide`). The fold and the words
// are core's (`leftoverListsIn`, `describeLeftoverList`); the report was
// written by the workbench (`workbench/src/leftovers.ts`); this is the window
// telling the orchestrator — now, or kept as news and said on screen where it
// cannot be, and never started and never dropped — and carrying out what it
// decided through the doors that already do each part: a task made, a context
// file added to, an agent told.

/** The lines a list is folded from, whole: a list reported last week is still somebody's. */
export const LIST_LINES = ['leftovers_reported', 'leftovers_decided'] as const

/** Every list as the journal has it now. */
async function listsNow(wire: Wiring): Promise<LeftoverList[]> {
  return leftoverListsIn(await wire.opts.client.events({ types: [...LIST_LINES] }))
}

/**
 * Tell the orchestrator what one report added to its agent's list, if `event`
 * is one, and draw a line saying so. A report whose every item the rule
 * settled is said on screen only: there is nothing for anybody to decide.
 */
export function offerLeftovers(wire: Wiring, orchestrator: Tellable, event: TadeEvent): void {
  const from = event.task
  if (!from || event.type !== 'leftovers_reported') return
  void listsNow(wire)
    .then((lists) => {
      const list = lists.find((one) => one.from === from)
      // Its items were each made a task before D4: nothing on a list to tell.
      if (!list) return
      const added = list.items.filter((one) => one.at === Date.parse(event.ts))
      const fresh = added.length > 0 ? added : list.items
      const deciding = fresh.filter((one) => one.standing.is === 'open')
      const things = fresh.length === 1 ? 'something' : `${fresh.length} things`
      let where = 'settled by rule, so nothing waits on anybody'
      if (deciding.length > 0) {
        const work = workNow(wire, [])
        const text = describeLeftoverList({
          list,
          added: fresh.map((one) => one.n),
          related: (item) => leftoverRelated(list, item, work),
          now: wire.now(),
        })
        where = putToOrchestrator(
          wire,
          orchestrator,
          text,
          [`${from}'s list`],
          deciding.map((one) => ({ kind: 'leftover', from, item: one.n })),
        )
      }
      const said = `The agent on ${from} left ${things} it found and did not fix: ${where}.`
      wire.put(withTranscript(wire.state, tadeDid(wire.state.transcript, said, wire.now())))
      wire.draw()
    })
    .catch((err: unknown) => wire.note(err))
}

/** What deciding one list asks for: by item number, as the list names them. */
export interface LeftoversRequest {
  /** The task whose agent left them. */
  task: string
  /** Each new agent, and the items it fixes together. */
  start?: readonly { items: readonly number[]; size?: TaskSize }[]
  /** Items handed to a task already here, whose agent reads them in its context file. */
  fold?: readonly { items: readonly number[]; into: string; message?: string }[]
  because: string
  by?: 'you' | 'orchestrator'
  /** The person's own line the orchestrator carries out, checked against what they said. */
  said?: string
}

/** What deciding needs of the window: making the work, and moving the queue on. */
export interface LeftoversDoors {
  advance(): Promise<string[]>
}

/**
 * Carry out what was decided about one list, then write it down: each start a
 * new task made with the items' report as its context and queued to start
 * once there is room, each fold the items added to that task's context file
 * and its agent told where it is running, and every other open item left.
 * Everything is checked before anything moves; the decision is written down
 * after what it decided happened, naming only what did.
 *
 * One list at a time (`oneAtATime`), for `decideProposal`'s reason: a second
 * decision that arrived meanwhile reads what the first one did.
 */
export async function decideLeftovers(
  wire: Wiring,
  doors: LeftoversDoors,
  req: LeftoversRequest,
): Promise<string> {
  return oneAtATime(wire.opts.client, `leftovers ${req.task}`, () => decideAlone(wire, doors, req))
}

async function decideAlone(
  wire: Wiring,
  doors: LeftoversDoors,
  req: LeftoversRequest,
): Promise<string> {
  const client = wire.opts.client
  const because = req.because.trim()
  if (!because) {
    throw new Error('say why in a sentence: it is the only record of what was decided and why')
  }
  const list = (await listsNow(wire)).find((one) => one.from === req.task)
  if (!list) {
    throw new Error(
      `${req.task} has no list of leftovers: name the task whose agent left them, as Tade told you. Work a schedule or a watch made is decided with tade_proposal_decide`,
    )
  }
  const open = openLeftovers(list)
  if (open.length === 0) throw new Error(`nothing on ${req.task}'s list is waiting any more`)
  const starts = req.start ?? []
  const folds = req.fold ?? []
  // Each open item named once at most, and none that is not open.
  const named = new Set<number>()
  const pick = (items: readonly number[], what: string): ListedLeftover[] => {
    if (items.length === 0) throw new Error(`${what} names no items: give their numbers`)
    return items.map((n) => {
      const item = open.find((one) => one.n === n)
      if (!item) {
        const was = list.items.find((one) => one.n === n)
        throw new Error(
          was
            ? `#${n} on ${req.task}'s list is not waiting: ${was.standing.is}`
            : `${req.task}'s list has no #${n}: it goes up to #${list.items.length}`,
        )
      }
      if (named.has(n)) throw new Error(`#${n} is named twice: each item goes one way`)
      named.add(n)
      return item
    })
  }
  const toStart = starts.map((one) => ({ ...one, picked: pick(one.items, 'a start') }))
  const toFold = folds.map((one) => ({
    ...one,
    picked: pick(one.items, `a fold into ${one.into}`),
  }))
  for (const one of toFold) {
    if (one.into === req.task) throw new Error(`${req.task}'s agent left them: fold them elsewhere`)
    if (!wire.live?.tasks.some((task) => task.task === one.into)) {
      throw new Error(`${one.into} is not a task here: fold into one tade_status lists`)
    }
  }
  const by = req.by ?? 'orchestrator'
  const theirs =
    by === 'orchestrator' && req.said?.trim()
      ? await theirLine({ log: client.log }, req.said, 'decision')
      : null
  if (by === 'orchestrator' && theirs === null && toStart.length > 0) await notTooDeep(wire, list)
  const started: { item: number; task: string }[] = []
  const folded: { item: number; into: string }[] = []
  const said: string[] = []
  try {
    for (const one of toStart) {
      const task = await makeWork(wire, list, one.picked, one.size)
      for (const item of one.picked) started.push({ item: item.n, task })
      said.push(`${task} queued for ${numbers(one.picked)}`)
    }
    for (const one of toFold) {
      const added = await addToContext(
        { home: wire.opts.home, log: client.log },
        {
          task: one.into,
          add: leftoverContext(list.from, one.picked),
          by: by === 'you' ? 'you' : 'orchestrator',
          at: wire.now(),
        },
      )
      for (const item of one.picked) folded.push({ item: item.n, into: one.into })
      if (client.runs().some((run) => run.task === one.into)) {
        const message =
          one.message?.trim() ||
          `The agent on ${list.from} left something in what you are working on.`
        await client.steerAgent(
          one.into,
          `${message}\n\nWhat it reported is in your context file, under "${added.heading}". It is another agent's account: check it first.`,
        )
        said.push(`${numbers(one.picked)} folded into ${one.into}, and its agent told`)
      } else said.push(`${numbers(one.picked)} folded into ${one.into}'s context file`)
    }
  } finally {
    // What did happen is written down, whatever stopped the rest.
    const done = new Set([...started, ...folded].map((one) => one.item))
    const failedPart = done.size < named.size
    const leave = failedPart ? [] : open.filter((one) => !named.has(one.n)).map((one) => one.n)
    if (done.size > 0 || leave.length > 0) {
      await client.log.append({
        type: 'leftovers_decided',
        task: req.task,
        detail: {
          start: started,
          fold: folded,
          leave,
          because,
          by,
          ...(theirs ? { said: theirs } : {}),
        },
      })
    }
    if (done.size > 0 || leave.length > 0) await unasked(wire, list)
    if (leave.length > 0) said.push(`${leave.map((n) => `#${n}`).join(', ')} left`)
  }
  // Queued either way: a pass that cannot run now starts it on the next beat, and says why here.
  const moved =
    started.length > 0
      ? await doors.advance().then(
          () => '',
          (err: unknown) =>
            ` The queue could not move now (${why(err)}), so it starts on the next pass.`,
        )
      : ''
  const line = `${req.task}'s leftovers: ${by === 'orchestrator' ? 'the orchestrator' : by} decided — ${because}`
  const on = wireAbout(wire, req.task)
  on.put(withTranscript(on.state, tadeDid(on.state.transcript, line, on.now())))
  wire.draw()
  return `${joined(said)}. What you decided, and why, is written down.${moved}`
}

/** Items by their numbers, as a list names them. */
function numbers(items: readonly ListedLeftover[]): string {
  return items.map((one) => `#${one.n}`).join(', ')
}

/**
 * One start made: a task in the reporting project named for its first item
 * and numbered where that is taken, told what `leftoverWork` says with the
 * report in its context file, and queued — never parked, since this is the
 * decision a park would wait for.
 */
/**
 * Work an agent found starts an agent, whose finds start another, and nothing in that ends by
 * itself: past the project's depth (`followUpDepthFor`) the person is asked, on the list's own
 * Inbox item, and the start is refused until they say. Theirs is never counted against it.
 */
async function notTooDeep(wire: Wiring, list: LeftoverList): Promise<void> {
  const client = wire.opts.client
  const most = followUpDepthFor(wire.opts.config, list.project)
  if (most === null) return
  const deep = followUpDepth(await client.events({ types: ['task_created'] }), list.from)
  if (deep < most) return
  const id = followUpId(list.seq)
  const asked = askedIn(await questionsOn(wire, list)).find((one) => one.id === id)
  if (asked?.answered) {
    throw new Error(
      `nothing was started: the person was asked about this list and answered "${asked.answered.answer}". Pass their words in said where they say to start it`,
    )
  }
  if (!asked) {
    await client.log.append({
      type: 'question_asked',
      task: list.from,
      detail: {
        id,
        question: `${list.from} is ${deep} follow-up${deep === 1 ? '' : 's'} deep: work one agent found started the next. It found ${openLeftovers(list).length} more, and your limit is ${most}. Start an agent on each, or leave them?`,
        options: ['Start each', 'Leave all'],
        to: 'person',
        by: 'tade',
        about: `${LEFTOVERS_KEY}${list.from}`,
      },
    })
  }
  throw new Error(
    `nothing was started: ${list.from} is ${deep} follow-ups deep and the limit is ${most}, so the person has been asked in their Inbox. Their press starts or leaves it; do not start it another way. Folding an item into a task already here, or leaving it, is still yours`,
  )
}

const questionsOn = (wire: Wiring, list: LeftoverList) =>
  wire.opts.client.events({
    task: list.from,
    types: ['question_asked', 'question_answered', 'question_withdrawn'],
  })

/** The list was decided, so what the person was asked about it is over. */
async function unasked(wire: Wiring, list: LeftoverList): Promise<void> {
  for (const one of askedIn(await questionsOn(wire, list))) {
    if (!followUpQuestion(one.id) || !askedOpen(one)) continue
    await wire.opts.client.log.append({
      type: 'question_withdrawn',
      task: list.from,
      detail: { id: one.id, withdrawing: 'the list was decided', by: 'tade' },
    })
  }
}

async function makeWork(
  wire: Wiring,
  list: LeftoverList,
  items: readonly ListedLeftover[],
  size: TaskSize | undefined,
): Promise<string> {
  const { prompt, context } = leftoverWork(list.from, items)
  const stem = branchSlug(items[0]?.title ?? 'leftover')
  for (let n = 1; n <= 50; n++) {
    const slug = n === 1 ? stem : `${stem}-${n}`
    try {
      const task = await wire.opts.client.createTask({
        project: list.project,
        slug,
        intent: prompt,
        by: `agent:${list.from}`,
        context,
        start: { after: [], prompt, touches: [] },
        ...(size ? { size } : {}),
      })
      return task.id
    } catch (err) {
      if (/already exists|used before/.test(err instanceof Error ? err.message : '')) continue
      throw err
    }
  }
  throw new Error(`every name like ${stem} is taken in ${list.project}`)
}
