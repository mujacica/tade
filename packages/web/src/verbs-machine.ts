import { MACHINE_NAMED, TaskId } from '@tade/core'
import { z } from 'zod'
import {
  type AgentCall,
  type BranchCall,
  type ChatCall,
  type MoveCall,
  type NoteCall,
  type OpenCall,
  type PickCall,
  type PublishCall,
  type RetellCall,
  type SetCall,
  TEMPLATE_ASKS,
  type TemplateCall,
  type TimerCall,
  type ToolCall,
  type UpdateCall,
} from './acting.ts'
import type { Scope } from './surface.ts'
import type { Asked, Reading, Verb } from './verbs.ts'

// The verbs about this machine rather than one task or project: a setting, a
// note, an extension, an update, a chat, a project opened, a template.
//
// And two more about a project: a new agent, and a race picked.
//
// Every one is a **person's alone** (`person`), so another machine's link is
// refused it, and every one names what it expects in `was`, as the others do.
// Each goes through the one door the window goes through, which is the only
// place a value is checked and the only place a key is ever held.
//
// Pure, like `verbs.ts`: a body in, a reading out.

const Rest = {
  machine: z.literal('here'),
  was: z.string().min(1).max(64),
  key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  rev: z.int().nonnegative(),
}
const Name = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}]+$/u)

/** Long enough for a paragraph and no longer than one act may carry. */
const WORDS = 8_000
const VALUE = 8_192

const SetBody = z.strictObject({
  ...Rest,
  setting: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9_.@/-]+$/),
  value: z.string().max(VALUE),
})
const NoteBody = z
  .strictObject({
    ...Rest,
    change: z.enum(['add', 'words', 'headline', 'forget']),
    note: z.string().max(40),
    words: z.string().max(WORDS),
    scope: z.string().max(200),
  })
  .refine((body) => (body.change === 'add') === (body.note === ''))
  .refine((body) => body.change !== 'forget' || body.words === '')
  .refine((body) => body.change === 'forget' || body.words.trim() !== '')
const ToolBody = z.strictObject({
  ...Rest,
  kind: z.enum(['extension', 'server']),
  name: Name.regex(/^[A-Za-z0-9_-]+$/),
  on: z.literal(false),
})
const EnableBody = z.strictObject({
  ...Rest,
  kind: z.enum(['extension', 'server']),
  name: Name.regex(/^[A-Za-z0-9_-]+$/),
})
const UpdateBody = z.strictObject({ ...Rest, what: z.string().regex(/^[A-Za-z0-9_.@/ -]{1,80}$/) })
const ChatBody = z.strictObject({
  ...Rest,
  change: z.enum(['open', 'bring', 'close']),
  chat: z.string().max(1_000),
})
const OpenBody = z.strictObject({
  ...Rest,
  path: z
    .string()
    .min(1)
    .max(1_000)
    .regex(/^[^\p{Cc}]+$/u),
  name: z.string().max(80),
  create: z.boolean(),
})
const TemplateBody = z.strictObject({
  ...Rest,
  name: Name.regex(/^[A-Za-z0-9_-]+$/),
  change: z.enum(TEMPLATE_ASKS),
  step: z.int().min(-1).max(99),
  field: z.string().max(80),
  value: z.string().max(WORDS),
})

/** A template's own name has dots in it too (`templateNameProblem`). */
const PublishBody = z.strictObject({
  ...Rest,
  name: Name.regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
})

const OnProject = {
  project: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[A-Za-z0-9_.-]+$/),
  was: Rest.was,
  key: Rest.key,
  rev: Rest.rev,
}
/** Empty is an agent to look around with, as it is at the machine. */
const AgentBody = z.strictObject({ ...OnProject, words: z.string().max(WORDS) })
const PickBody = z.strictObject({ ...OnProject, task: TaskId })

const TimerBody = z
  .strictObject({
    ...OnProject,
    /** Compared with the ids this machine's own schedules have. */
    clock: z.string().min(1).max(200),
    change: z.enum(['run', 'rename', 'remove']),
    name: z.string().max(120),
  })
  .refine((body) => (body.change === 'rename') === (body.name.trim() !== ''))
const RetellBody = z
  .strictObject({
    ...OnProject,
    task: TaskId,
    change: z.enum(['told', 'waits']),
    words: z.string().max(WORDS),
  })
  .refine((body) => body.change === 'waits' || body.words.trim() !== '')
  .refine((body) => body.task.startsWith(`${body.project}/`))
/** Where it goes, by the name this machine has for it. Compared with the linked ones. */
const MoveBody = z
  .strictObject({ ...OnProject, task: TaskId, to: z.string().regex(MACHINE_NAMED) })
  .refine((body) => body.task.startsWith(`${body.project}/`))
/** A branch's name as git takes one, and never one git would read as an option. */
const BranchBody = z
  .strictObject({
    ...OnProject,
    /** An agent that has a folder of its own, where it is its branch. */
    task: z.union([z.literal(''), TaskId]).default(''),
    change: z.enum(['switch', 'new', 'rename', 'pull']),
    branch: z.union([
      z.literal(''),
      z
        .string()
        .max(200)
        .regex(/^[A-Za-z0-9_][A-Za-z0-9_./#@+-]*$/)
        .refine((name) => !/\.\.|@\{|\/\/|\/$|\.$|\.lock$/.test(name)),
    ]),
  })
  .refine((body) => (body.change === 'pull') === (body.branch === ''))
  // An agent's folder stays on its branch: only what that is called changes.
  .refine(
    (body) =>
      body.task === '' || (body.change === 'rename' && body.task.startsWith(`${body.project}/`)),
  )

/** One verb about the machine: what a key is bound to is every field it declared, in order. */
function verb<T extends { was: string; key: string; rev: number }>(
  name: string,
  needs: Scope,
  about: string,
  body: z.ZodType<T>,
  fields: (call: T) => Record<string, unknown>,
  said: (call: T) => string,
  run: (call: T) => Asked['run'],
): Verb {
  return {
    name,
    needs,
    about,
    on: 'machine',
    person: true,
    read(sent): Reading {
      const got = body.safeParse(sent)
      if (!got.success) return { ok: false }
      const call = got.data
      return {
        ok: true,
        asked: {
          verb: name,
          task: '',
          project: '',
          machine: true,
          was: call.was,
          key: call.key,
          rev: call.rev,
          payload: JSON.stringify(fields(call)),
          said: said(call),
          run: run(call),
        },
      }
    },
  }
}

/** Change one setting. A page's passkey is asked to be fresh for it (`FRESH_MS`). */
export const SET: Verb = {
  ...verb(
    'set',
    'projects',
    'change one setting, through the one path settings are written by',
    SetBody,
    ({ setting, value }) => ({ setting, value }),
    () => 'changed a setting',
    ({ was, setting, value }): Asked['run'] => {
      const call: SetCall = { was, setting, value }
      return (acting, from) => acting.set(call, from)
    },
  ),
  fresh: true,
}

const NOTE_SAID = {
  add: 'wrote a note',
  words: 'changed a note',
  headline: 'gave a note a headline',
  forget: 'forgot a note',
}

export const NOTE: Verb = verb(
  'note',
  'steer',
  'add a note, say one again, give one a headline or take one back',
  NoteBody,
  ({ change, note, words, scope }) => ({ change, note, words, scope }),
  ({ change }) => NOTE_SAID[change],
  ({ was, change, note, words, scope }): Asked['run'] => {
    const call: NoteCall = { was, change, note, words, scope }
    return (acting, from) => acting.note(call, from)
  },
)

/** Turn an extension or a tool server off. No body of this one means on: that is `ENABLE`. */
export const TOOL: Verb = {
  ...verb(
    'tool',
    'projects',
    'turn an extension or a tool server off',
    ToolBody,
    ({ kind, name, on }) => ({ kind, name, on }),
    () => 'turned one off',
    ({ was, kind, name }): Asked['run'] => {
      const call: ToolCall = { was, kind, name }
      return (acting, from) => acting.tool(call, from)
    },
  ),
  proof: 'public',
}

/**
 * Turn one of this machine's own extensions or tool servers on. It names one and
 * carries nothing of it: `was` is a digest of all that was shown, which the
 * machine makes again at the press, and a digest is handed out only where the
 * whole of it could be shown (`wholeOf`).
 */
export const ENABLE: Verb = {
  ...verb(
    'enable',
    'projects',
    'turn on an extension or a tool server this machine has, after all of it was shown',
    EnableBody,
    ({ kind, name }) => ({ kind, name }),
    () => 'turned one on',
    ({ was, kind, name }): Asked['run'] => {
      const call: ToolCall = { was, kind, name }
      return (acting, from) => acting.enable(call, from)
    },
  ),
  proof: 'always',
}

/** Ask what is current, or type an update into a terminal at the machine. */
export const UPDATE: Verb = {
  ...verb(
    'update',
    'projects',
    'ask what is current, or update what Tade runs, in a terminal at the machine',
    UpdateBody,
    ({ what }) => ({ what }),
    ({ what }) => (what === 'check' ? 'asked what is current' : 'ran an update'),
    ({ was, what }): Asked['run'] => {
      const call: UpdateCall = { was, what }
      return (acting, from) => acting.update(call, from)
    },
  ),
  fresh: true,
}

const CHAT_SAID = { open: 'opened a chat', bring: 'brought back a chat', close: 'closed a chat' }

export const CHAT: Verb = verb(
  'chat',
  'agents',
  'open a chat, bring one back, or close one',
  ChatBody,
  ({ change, chat }) => ({ change, chat }),
  ({ change }) => CHAT_SAID[change],
  ({ was, change, chat }): Asked['run'] => {
    const call: ChatCall = { was, change, chat }
    return (acting, from) => acting.chat(call, from)
  },
)

/** Open a folder as a project: the one verb that takes a path, which the window checks. */
export const OPEN: Verb = verb(
  'open',
  'projects',
  'open a folder of this machine as a project',
  OpenBody,
  ({ path, name, create }) => ({ path, name, create }),
  () => 'opened a project',
  ({ was, path, name, create }): Asked['run'] => {
    const call: OpenCall = { was, path, name, create }
    return (acting, from) => acting.open(call, from)
  },
)

export const TEMPLATE: Verb = verb(
  'template',
  'projects',
  'change a draft template',
  TemplateBody,
  ({ name, change, step, field, value }) => ({ name, change, step, field, value }),
  () => 'changed a draft template',
  ({ was, name, change, step, field, value }): Asked['run'] => {
    const call: TemplateCall = { was, name, change, step, field, value }
    return (acting, from) => acting.template(call, from)
  },
)

/** Publish a draft as it was shown, its version with it. See `ENABLE` for what `was` is. */
export const PUBLISH: Verb = {
  ...verb(
    'publish',
    'projects',
    'publish a draft template, after all of it was shown',
    PublishBody,
    ({ name }) => ({ name }),
    () => 'published a template',
    ({ was, name }): Asked['run'] => {
      const call: PublishCall = { was, name }
      return (acting, from) => acting.publish(call, from)
    },
  ),
  proof: 'always',
}

/** One project's act among these, whose target is the project. */
function onProject<T extends { project: string; was: string; key: string; rev: number }>(
  name: string,
  about: string,
  body: z.ZodType<T>,
  payload: (call: T) => Record<string, unknown>,
  said: (call: T) => string,
  run: (call: T) => Asked['run'],
): Verb {
  return {
    name,
    needs: 'agents',
    about,
    on: 'project',
    person: true,
    read(sent): Reading {
      const got = body.safeParse(sent)
      if (!got.success) return { ok: false }
      const call = got.data
      return {
        ok: true,
        asked: {
          verb: name,
          task: '',
          project: call.project,
          was: call.was,
          key: call.key,
          rev: call.rev,
          payload: JSON.stringify(payload(call)),
          said: said(call),
          run: run(call),
        },
      }
    },
  }
}

/** Start a new agent in a person's own words, as `+ New agent` does. */
export const NEW_AGENT: Verb = onProject(
  'agent',
  'start a new agent in a project, asked in a person’s own words',
  AgentBody,
  ({ words }) => ({ words }),
  () => 'started a new agent',
  ({ project, was, words, key }): Asked['run'] => {
    const call: AgentCall = { project, was, words, key }
    return (acting, from) => acting.agent(call, from)
  },
)

/** Pick a race's entrant: the others are stopped and marked finished, their branches kept. */
export const PICK: Verb = onProject(
  'pick',
  'pick one entrant of a race, which stops the others and keeps their branches',
  PickBody,
  ({ task }) => ({ task }),
  () => 'picked one of a race',
  ({ project, was, task }): Asked['run'] => {
    const call: PickCall = { project, was, task }
    return (acting, from) => acting.pick(call, from)
  },
)

const TIMER_SAID = {
  run: 'ran a schedule',
  rename: 'renamed a schedule',
  remove: 'removed a schedule',
}

/** Run a schedule or a watch now, call it something else, or remove it. */
export const TIMER: Verb = onProject(
  'timer',
  'run a schedule or a watch now, rename one, or remove one',
  TimerBody,
  ({ clock, change, name }) => ({ clock, change, name }),
  ({ change }) => TIMER_SAID[change],
  ({ project, was, clock, change, name }): Asked['run'] => {
    const call: TimerCall = { project, was, clock, change, name }
    return (acting, from) => acting.timer(call, from)
  },
)

/** Change what queued work is told when it starts, or what it waits for. */
export const RETELL: Verb = onProject(
  'retell',
  'change what queued work is told when it starts, or what it waits for',
  RetellBody,
  ({ task, change, words }) => ({ task, change, words }),
  ({ change }) => (change === 'told' ? 'retold queued work' : 'changed what queued work waits for'),
  ({ project, was, task, change, words }): Asked['run'] => {
    const call: RetellCall = { project, was, task, change, words }
    return (acting, from) => acting.retell(call, from)
  },
)

const BRANCH_SAID = {
  switch: 'switched a branch',
  new: 'made a branch',
  rename: 'renamed a branch',
  pull: 'pulled a branch',
}

/**
 * Change which branch a project's own folder is on, or rename the one of an
 * agent that has a folder of its own. Nothing is pushed and nothing is forced.
 */
export const BRANCH: Verb = onProject(
  'branch',
  'switch, make, rename or pull the branch a project’s folder is on, or rename an agent’s own',
  BranchBody,
  ({ task, change, branch }) => ({ change, branch, ...(task === '' ? {} : { task }) }),
  ({ change }) => BRANCH_SAID[change],
  ({ project, was, task, change, branch }): Asked['run'] => {
    const call: BranchCall = { project, task, was, change, branch }
    return (acting, from) => acting.branch(call, from)
  },
)

/**
 * Move queued work to a machine this one links to, or hand a running task over.
 * It names the two and carries nothing of the work: `was` is a digest of all
 * that was shown, made again at the press (see `ENABLE`).
 */
export const MOVE: Verb = {
  ...onProject(
    'move',
    'move queued work to a machine this one links to, or hand a running task over, after all of it was shown',
    MoveBody,
    ({ task, to }) => ({ task, to }),
    () => 'moved work to another machine',
    ({ project, was, task, to }): Asked['run'] => {
      const call: MoveCall = { project, was, task, to }
      return (acting, from) => acting.move(call, from)
    },
  ),
  needs: 'projects',
  proof: 'always',
}

export const MACHINE_VERBS: readonly Verb[] = [
  SET,
  NOTE,
  TOOL,
  UPDATE,
  CHAT,
  OPEN,
  TEMPLATE,
  ENABLE,
  PUBLISH,
  NEW_AGENT,
  PICK,
  TIMER,
  RETELL,
  BRANCH,
  MOVE,
]
