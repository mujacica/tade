import { TaskId, TaskSize, TODO_MOST } from '@tade/core'
import { z } from 'zod'
import { BOUNDS, projectOf } from './acting.ts'
import {
  LATER_ASKS,
  LEFTOVERS_CHOICES,
  PROPOSAL_CHOICES,
  SCHEDULE_DOES,
  SERVER_TRANSPORTS,
} from './presses.ts'
import type { Scope } from './surface.ts'
import type { Asked, Reading, Verb } from './verbs.ts'

// The verbs of the presses a device was missing (`presses.ts`), in the shape
// every other verb has: a closed body, the target, the state it expects, and a
// closure that reaches one method. Pure, like `verbs.ts`.
//
// **What a body names is a name the machine offered, never a thing to run**: a
// check, a schedule, an extension's action and a lesson are each
// looked up again at the act among what the machine has. The one exception is
// the tool server a person writes down (`server`), which carries the program
// or address it is reached at, as `tade mcp add` does — and is written off,
// so nothing of it runs until somebody turns it on with `enable`, which shows
// all of it first.

const KEY = /^[A-Za-z0-9_-]{8,64}$/
const Was = z.string().min(1).max(64)
const Common = { was: Was, key: z.string().regex(KEY), rev: z.int().nonnegative() }
const OnProject = {
  project: z
    .string()
    .max(200)
    .regex(/^[a-z0-9][a-z0-9-]*$/),
  ...Common,
}
const OnMachine = { machine: z.literal('here'), ...Common }

/** Typed by a person, bounded, and something rather than spaces. */
const authored = (bound: number) =>
  z
    .string()
    .max(bound)
    .refine((text) => text.trim() !== '')

/** A name out of what the machine offered: an extension, an action, a lesson. */
const Named = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)

const ProposalBody = z
  .strictObject({
    ...OnProject,
    task: TaskId,
    decision: z.enum(PROPOSAL_CHOICES),
    size: TaskSize.optional(),
    because: authored(BOUNDS.reason),
    on: z.union([z.literal(''), TaskId]).default(''),
    message: z.string().max(BOUNDS.said).default(''),
  })
  .refine((body) => (body.decision === 'after' || body.decision === 'steer') === (body.on !== ''))
  .refine((body) => (body.decision === 'steer') === (body.message.trim() !== ''))
  .refine((body) => body.on !== body.task)
  .refine((body) => projectOf(body.task) === body.project)
  .refine((body) => body.size === undefined || body.decision === 'start')

const FinishedBody = z.strictObject({ ...OnMachine, confirm: z.literal(true) })

/** A background job, by the id the snapshot drew: compared with what runs, never parsed further. */
const QuitBody = z.strictObject({ ...OnMachine, job: z.string().regex(/^j-[0-9a-f]{6}$/) })

/** An Inbox item, by its key as the fold wrote it: compared with what waits, never parsed. */
const ItemKey = z
  .string()
  .min(1)
  .max(400)
  .refine((key) => !/\p{Cc}/u.test(key))

/** A to-do item, by its first task or one of theirs by its id: compared with the list, never parsed. */
const TodoItem = z.union([TaskId, z.string().regex(/^todo:[0-9a-f]{8}$/)])
const TodoBody = z.strictObject({ ...OnMachine, item: TodoItem, confirmed: z.boolean() })

/** A moment in milliseconds, or 0 for none. */
const Until = z.int().nonnegative().max(8.64e15)
const TodoAddBody = z.strictObject({
  ...OnMachine,
  words: authored(TODO_MOST),
  project: z.union([z.literal(''), OnProject.project]),
  whose: z
    .string()
    .max(120)
    .refine((id) => !/\p{Cc}/u.test(id)),
  until: Until,
})
const TodoChangeBody = z
  .strictObject({
    ...OnMachine,
    item: TodoItem,
    words: authored(TODO_MOST).optional(),
    until: Until.optional(),
    back: TaskId.optional(),
  })
  .refine((body) =>
    body.back === undefined
      ? body.words !== undefined || body.until !== undefined
      : body.words === undefined && body.until === undefined,
  )

const DismissBody = z.strictObject({ ...OnMachine, item: ItemKey })

const LaterBody = z.strictObject({
  ...OnMachine,
  item: ItemKey,
  when: z.enum(LATER_ASKS),
})

/** An Inbox item handed to its orchestrator, by its key and the rev drawn. */
const HandBody = z.strictObject({
  ...OnMachine,
  item: z
    .string()
    .min(1)
    .max(400)
    .refine((key) => !/\p{Cc}/u.test(key)),
})

/** The items looked at, by key and the rev each was drawn at: compared with what waits, never parsed. */
const SeenBody = z.strictObject({
  ...OnMachine,
  items: z
    .array(
      z.strictObject({
        item: z
          .string()
          .min(1)
          .max(400)
          .refine((key) => !/\p{Cc}/u.test(key)),
        was: z.string().min(1).max(64),
      }),
    )
    .min(1)
    .max(50),
})

/** An agent's leftovers, by its task: compared with the lists that wait, never parsed further. */
const LeftoversBody = z.strictObject({
  ...OnMachine,
  task: TaskId,
  decision: z.enum(LEFTOVERS_CHOICES),
})

const ScheduleBody = z.strictObject({
  ...OnProject,
  name: authored(120).refine((name) => !/\p{Cc}/u.test(name)),
  does: z.enum(SCHEDULE_DOES),
  words: authored(BOUNDS.words),
  when: authored(200).refine((when) => !/\p{Cc}/u.test(when)),
})

/** A schedule's id, compared with the ids this machine's own have and never parsed. */
const Clock = z.string().min(1).max(200)

const HushBody = z.strictObject({ ...OnProject, clock: Clock })

const WhereBody = z
  .strictObject({
    ...OnProject,
    task: z.union([z.literal(''), TaskId]),
    /** A check's id is a step's name through `slug`: one segment, always. */
    check: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[a-z0-9-]+$/),
    here: z.boolean(),
  })
  .refine((body) => body.task === '' || projectOf(body.task) === body.project)

const DiscardBody = z
  .strictObject({
    ...OnProject,
    task: TaskId,
    /** Compared with the documents the journal says were written, and never opened. */
    name: z.string().min(1).max(300),
    why: authored(BOUNDS.reason),
    confirm: z.literal(true),
  })
  .refine((body) => projectOf(body.task) === body.project)

/** What `tade mcp add` takes, and the schema refuses what does not go with its transport. */
const ServerBody = z
  .strictObject({
    ...OnMachine,
    name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    transport: z.enum(SERVER_TRANSPORTS),
    command: z
      .string()
      .max(500)
      .regex(/^[^\p{Cc}]*$/u),
    args: z
      .string()
      .max(2_000)
      .regex(/^[^\p{Cc}]*$/u),
    url: z
      .string()
      .max(500)
      .regex(/^(|https?:\/\/[^\s\p{Cc}]+)$/u),
    about: z
      .string()
      .max(200)
      .regex(/^[^\p{Cc}]*$/u),
  })
  .refine((body) =>
    body.transport === 'stdio'
      ? body.command.trim() !== '' && body.url === ''
      : body.url !== '' && body.command === '' && body.args === '',
  )

const RunBody = z.strictObject({
  ...OnMachine,
  extension: Named,
  action: Named,
  project: z.union([z.literal(''), OnProject.project]),
})

const PushBody = z
  .strictObject({ ...OnProject, task: TaskId, confirm: z.literal(true) })
  .refine((body) => projectOf(body.task) === body.project)

/** A review by its number in the project's own repository, and never an address. */
const Review = z.int().positive()

const ApproveBody = z.strictObject({ ...OnProject, review: Review, confirm: z.literal(true) })

/** A conversation's id, as its forge wrote it. Compared with the review's own, never parsed. */
const ResolveBody = z.strictObject({
  ...OnProject,
  review: Review,
  thread: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[\w:./+=-]+$/),
})

/** One verb whose body parses to a call, and whose closure reaches one method. */
function verbOf<T extends { was: string; key: string; rev: number }>(spec: {
  name: string
  needs: Scope
  about: string
  on: Verb['on']
  body: z.ZodType<T>
  target: (call: T) => { task: string; project: string }
  /** The verb's own fields, in a fixed order: what a key is bound to. */
  fields: (call: T) => Record<string, unknown>
  said: (call: T) => string
  run: (call: T) => Asked['run']
}): Verb {
  return {
    name: spec.name,
    needs: spec.needs,
    about: spec.about,
    on: spec.on,
    read(sent): Reading {
      const got = spec.body.safeParse(sent)
      if (!got.success) return { ok: false }
      const call = got.data
      return {
        ok: true,
        asked: {
          verb: spec.name,
          ...spec.target(call),
          ...(spec.on === 'machine' ? { machine: true as const } : {}),
          was: call.was,
          key: call.key,
          rev: call.rev,
          payload: JSON.stringify(spec.fields(call)),
          said: spec.said(call),
          run: spec.run(call),
        },
      }
    },
  }
}

const onProject = (call: { project: string }) => ({ task: '', project: call.project })
const onMachine = () => ({ task: '', project: '' })

const PROPOSAL_SAID = {
  start: 'started proposed work',
  after: 'made proposed work wait',
  steer: 'handed proposed work to an agent',
  leave: 'left proposed work',
}

/**
 * Decide about work a schedule, a watch or a check put to the person, as
 * `tade_proposal_decide` does: start it, make it wait on a task, hand it to a
 * running agent, or leave it. `steer` and not `agents`, as `decide` is: it
 * answers what is already waiting.
 */
export const PROPOSAL: Verb = verbOf({
  name: 'proposal',
  needs: 'steer',
  about: 'decide about proposed work: start it, make it wait, hand it to an agent, or leave it',
  on: 'project',
  body: ProposalBody,
  target: onProject,
  fields: ({ task, decision, because, on, message, size }) => ({
    task,
    decision,
    because,
    on,
    message,
    ...(size ? { size } : {}),
  }),
  said: ({ decision }) => PROPOSAL_SAID[decision],
  run:
    ({ project, task, was, decision, because, on, message, size }): Asked['run'] =>
    (acting, from) =>
      acting.proposal(
        { project, task, was, decision, because, on, message, ...(size ? { size } : {}) },
        from,
      ),
})

/**
 * Leave an Inbox item for later, or bring it back now, as DECISIONS' Later
 * does: `steer`, as `question` is — it is about what already waits on the
 * person, and changes nothing but when it is theirs again.
 */
export const LATER: Verb = verbOf({
  name: 'later',
  needs: 'steer',
  about: 'leave an Inbox item for later, or bring it back now',
  on: 'machine',
  body: LaterBody,
  target: onMachine,
  fields: ({ item, when }) => ({ item, when }),
  said: ({ when }) =>
    when === 'back' ? 'brought an item back from later' : 'left an item for later',
  run:
    ({ was, item, when }): Asked['run'] =>
    (acting, from) =>
      acting.later({ was, item, when }, from),
})

/**
 * Inbox items looked at on a paired device, written as DECISIONS writes what
 * is on its screen (`inbox_seen`): `steer`, as `later` is — it is about what
 * already waits on the person, and changes nothing but whether it reads as new.
 */
export const SEEN: Verb = verbOf({
  name: 'seen',
  needs: 'steer',
  about: 'say which Inbox items were looked at here, so they are not new in the window',
  on: 'machine',
  body: SeenBody,
  target: onMachine,
  fields: ({ items }) => ({ items }),
  said: () => 'looked at the Inbox',
  run:
    ({ was, items }): Asked['run'] =>
    (acting, from) =>
      acting.seen({ was, items }, from),
})

/**
 * Put a failed, stuck or blocked Inbox item away, as DECISIONS' Dismiss does: `steer`, as `later`
 * is — it changes nothing but whether the item is in the Inbox, and nothing of the task's.
 */
export const DISMISS: Verb = verbOf({
  name: 'dismiss',
  needs: 'steer',
  about:
    'dismiss a failed, stuck or blocked Inbox item, leaving its agent and its files as they are',
  on: 'machine',
  body: DismissBody,
  target: onMachine,
  fields: ({ item }) => ({ item }),
  said: () => 'dismissed an Inbox item',
  run:
    ({ was, item }): Asked['run'] =>
    (acting, from) =>
      acting.dismiss({ was, item }, from),
})

/**
 * Tick an item on the to-do list, or take the tick back, as the window's `/todos` does: `steer`,
 * as `dismiss` is — it says the person looked, and changes nothing of the work.
 */
export const TODO: Verb = verbOf({
  name: 'todo',
  needs: 'steer',
  about: 'tick an item on the to-do list, or take the tick back',
  on: 'machine',
  body: TodoBody,
  target: onMachine,
  fields: ({ item, confirmed }) => ({ item, confirmed }),
  said: ({ confirmed }) => (confirmed ? 'ticked a to-do item' : 'took a to-do tick back'),
  run:
    ({ was, item, confirmed }): Asked['run'] =>
    (acting, from) =>
      acting.todo({ was, item, confirmed }, from),
})

/**
 * Put a to-do or a reminder of the person's own on the list, as the window's `/todos` does. It
 * starts nothing, so `steer`, as its tick is.
 */
export const TODO_ADD: Verb = verbOf({
  name: 'todoadd',
  needs: 'steer',
  about: 'put a to-do or a reminder of your own on the to-do list, starting nothing',
  on: 'machine',
  body: TodoAddBody,
  target: onMachine,
  fields: ({ words, project, whose, until }) => ({ words, project, whose, until }),
  said: ({ until }) => (until === 0 ? 'added a to-do' : 'added a reminder'),
  run:
    ({ was, words, project, whose, until }): Asked['run'] =>
    (acting, from) =>
      acting.todoadd({ was, words, project, whose, until }, from),
})

/** Reword one of their own, leave any item until a time, or bring back what a removal kept, which starts no agent: `steer`, as `later` is. */
export const TODO_CHANGE: Verb = verbOf({
  name: 'todochange',
  needs: 'steer',
  about: 'reword a to-do of your own, leave one until a time, or bring back a removed one’s work',
  on: 'machine',
  body: TodoChangeBody,
  target: onMachine,
  fields: ({ item, words, until, back }) => ({
    item,
    words: words ?? null,
    until: until ?? null,
    ...(back === undefined ? {} : { back }),
  }),
  said: ({ until, back }) =>
    back !== undefined
      ? 'brought a removed agent’s work back'
      : until === undefined
        ? 'reworded a to-do'
        : until === 0
          ? 'brought a to-do back'
          : 'left a to-do until later',
  run:
    ({ was, item, words, until, back }): Asked['run'] =>
    (acting, from) =>
      acting.todochange(
        {
          was,
          item,
          ...(words === undefined ? {} : { words }),
          ...(until === undefined ? {} : { until }),
          ...(back === undefined ? {} : { back }),
        },
        from,
      ),
})

/**
 * Hand an Inbox item to its orchestrator at once. This is a bounded press on
 * an item the machine offered, not a free message: the window makes the
 * person's line from the fold, so an app's unsent composer never crosses.
 */
export const HAND: Verb = verbOf({
  name: 'hand',
  needs: 'steer',
  about: 'hand an Inbox item to its orchestrator now, as the person’s own line',
  on: 'machine',
  body: HandBody,
  target: onMachine,
  fields: ({ item }) => ({ item }),
  said: () => 'handed an Inbox item to Tade',
  run:
    ({ was, item }): Asked['run'] =>
    (acting, from) =>
      acting.hand({ was, item }, from),
})

/**
 * One agent's leftovers decided from the Inbox, as DECISIONS' Start each and Leave all are:
 * `steer`, as `proposal` is — it answers what already waits on the person. Starting each makes
 * new agents, queued by the queue's own rule, from what that agent left.
 */
export const LEFTOVERS: Verb = verbOf({
  name: 'leftovers',
  needs: 'steer',
  about: 'start an agent for each thing an agent left, or leave them all',
  on: 'machine',
  body: LeftoversBody,
  target: onMachine,
  fields: ({ task, decision }) => ({ task, decision }),
  said: ({ decision }) =>
    decision === 'start' ? 'started what an agent left' : 'left what an agent left',
  run:
    ({ was, task, decision }): Asked['run'] =>
    (acting, from) =>
      acting.leftovers({ was, task, decision }, from),
})

/** Close every finished agent, as the window's Close finished does. Two presses and a literal. */
export const FINISHED: Verb = verbOf({
  name: 'finished',
  needs: 'agents',
  about: 'close every agent that has finished, as the window’s Close finished does',
  on: 'machine',
  body: FinishedBody,
  target: onMachine,
  fields: () => ({ confirm: true }),
  said: () => 'closed the finished agents',
  run:
    ({ was }): Asked['run'] =>
    (acting, from) =>
      acting.finished({ was }, from),
})

/** Stop one of the orchestrator's background jobs, as the window's footer list does. */
export const QUIT: Verb = verbOf({
  name: 'quit',
  needs: 'agents',
  about: 'stop a command or a helper the orchestrator left running in the background',
  on: 'machine',
  body: QuitBody,
  target: onMachine,
  fields: ({ job }) => ({ job }),
  said: () => 'stopped a background job',
  run:
    ({ job, was }): Asked['run'] =>
    (acting, from) =>
      acting.quit({ job, was }, from),
})

/** Put work on a clock in a project: a new schedule, or the one of that name changed. */
export const SCHEDULE: Verb = verbOf({
  name: 'schedule',
  needs: 'agents',
  about: 'make a schedule in a project: an agent, a question or a watch, on a clock',
  on: 'project',
  body: ScheduleBody,
  target: onProject,
  fields: ({ name, does, words, when }) => ({ name, does, words, when }),
  said: () => 'made a schedule',
  run:
    ({ project, was, name, does, words, when }): Asked['run'] =>
    (acting, from) =>
      acting.schedule({ project, was, name, does, words, when }, from),
})

/** Quiet a watch's trouble on its row for as long as it is the same trouble. */
export const HUSH: Verb = verbOf({
  name: 'hush',
  needs: 'steer',
  about: 'quiet a watch’s trouble on its row, for as long as it is the same trouble',
  on: 'project',
  body: HushBody,
  target: onProject,
  fields: ({ clock }) => ({ clock }),
  said: () => 'hushed a watch',
  run:
    ({ project, was, clock }): Asked['run'] =>
    (acting, from) =>
      acting.hush({ project, was, clock }, from),
})

/** Whether one check runs on this machine or is left to CI, as the window's ACTIONS tab says. */
export const WHERE: Verb = verbOf({
  name: 'where',
  needs: 'projects',
  about: 'choose whether one of a project’s checks runs on this machine or is left to CI',
  on: 'project',
  body: WhereBody,
  target: onProject,
  fields: ({ task, check, here }) => ({ task, check, here }),
  said: ({ here }) => (here ? 'ran a check here' : 'left a check to CI'),
  run:
    ({ project, task, was, check, here }): Asked['run'] =>
    (acting, from) =>
      acting.where({ project, task, was, check, here }, from),
})

/** Delete a document a task wrote, for a reason the journal keeps. Two presses and a literal. */
export const DISCARD: Verb = verbOf({
  name: 'discard',
  needs: 'projects',
  about: 'delete a document a task wrote, for a reason the journal keeps',
  on: 'project',
  body: DiscardBody,
  target: onProject,
  fields: ({ task, name, why }) => ({ task, name, why }),
  said: () => 'deleted a document',
  run:
    ({ project, task, was, name, why }): Asked['run'] =>
    (acting, from) =>
      acting.discard({ project, task, was, name, why }, from),
})

/** Write down a tool server of the person's own, off: turning it on is `enable`. */
export const SERVER: Verb = verbOf({
  name: 'server',
  needs: 'projects',
  about: 'write down a tool server of your own, off until it is turned on',
  on: 'machine',
  body: ServerBody,
  target: onMachine,
  fields: ({ name, transport, command, args, url, about }) => ({
    name,
    transport,
    command,
    args,
    url,
    about,
  }),
  said: () => 'wrote down a tool server',
  run:
    ({ was, name, transport, command, args, url, about }): Asked['run'] =>
    (acting, from) =>
      acting.server({ was, name, transport, command, args, url, about }, from),
})

/** Run one of an extension's own actions, as its button in the window does. */
export const RUN: Verb = verbOf({
  name: 'run',
  needs: 'projects',
  about: 'run one of an extension’s own actions, as its button in the window does',
  on: 'machine',
  body: RunBody,
  target: onMachine,
  fields: ({ extension, action, project }) => ({ extension, action, project }),
  said: () => 'ran an extension’s action',
  run:
    ({ was, extension, action, project }): Asked['run'] =>
    (acting, from) =>
      acting.run({ was, extension, action, project }, from),
})

/** Push a task's branch to its remote, never forced. Two presses and a literal. */
export const PUSH: Verb = verbOf({
  name: 'push',
  needs: 'projects',
  about: 'push a task’s branch to its remote, never forced',
  on: 'project',
  body: PushBody,
  target: onProject,
  fields: ({ task }) => ({ task }),
  said: () => 'pushed a branch',
  run:
    ({ project, task, was }): Asked['run'] =>
    (acting, from) =>
      acting.push({ project, task, was }, from),
})

/**
 * Approve a review as whoever Tade is signed in as there, at the head the
 * screen read (`was`): the person's own verdict, never Tade's. Two presses and a literal.
 */
export const APPROVE: Verb = verbOf({
  name: 'approve',
  needs: 'projects',
  about: 'approve a review as you, at the commit the screen showed',
  on: 'project',
  body: ApproveBody,
  target: onProject,
  fields: ({ review }) => ({ review }),
  said: () => 'approved a review',
  run:
    ({ project, was, review }): Asked['run'] =>
    (acting, from) =>
      acting.approve({ project, was, review }, from),
})

/** Mark one conversation on a review settled, where it is still as the screen showed it. */
export const RESOLVE: Verb = verbOf({
  name: 'resolve',
  needs: 'projects',
  about: 'mark one conversation on a review settled',
  on: 'project',
  body: ResolveBody,
  target: onProject,
  fields: ({ review, thread }) => ({ review, thread }),
  said: () => 'resolved a conversation',
  run:
    ({ project, was, review, thread }): Asked['run'] =>
    (acting, from) =>
      acting.resolve({ project, was, review, thread }, from),
})

/** The presses' verbs, after the rest in `VERBS`. */
export const PRESS_VERBS: readonly Verb[] = [
  PROPOSAL,
  LATER,
  SEEN,
  DISMISS,
  TODO,
  TODO_ADD,
  TODO_CHANGE,
  HAND,
  LEFTOVERS,
  FINISHED,
  QUIT,
  SCHEDULE,
  HUSH,
  WHERE,
  DISCARD,
  SERVER,
  RUN,
  PUSH,
  APPROVE,
  RESOLVE,
]
