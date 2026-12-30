import { LABEL, LABELS_MOST, TaskId, TaskSize, THINKING_LEVELS } from '@tade/core'
import { z } from 'zod'
import {
  ANNOTATE_MOST,
  BOUNDS,
  DECISIONS,
  type From,
  NotOffered,
  type Outcome,
  OVERRULES,
  projectOf,
  QUEUE_ASKS,
  type QueueAsk,
  RAISE_USD,
  REVIEW_MOST,
  type WebActing,
} from './acting.ts'
import { FILE_ID, FILES_BOUND } from './asking.ts'
import type { Scope } from './surface.ts'
import { SOURCE_MOST, TreePath } from './trees.ts'
import { CARD_VERBS } from './verbs-cards.ts'
import { MACHINE_VERBS } from './verbs-machine.ts'
import { PRESS_VERBS } from './verbs-presses.ts'
import { THREAD_VERBS } from './verbs-threads.ts'

// Every verb a paired device may ask for, as a closed table.
//
// **Deny by default, and the table is the whole of it.** A name that is not
// here is not a verb: `verbFor` answers nothing, `routesFor` puts no path in
// the route table for it, and the request is the same `404` as a path nobody
// built. There is no handler that takes a name and dispatches on it, which is
// why there is no shape in this package that a generic "run this" could arrive
// in — the nearest thing to one would be a route taking a verb and a payload
// of `unknown`, and the table below is what it was replaced with.
//
// **Every verb is a target plus the state it expects.** The
// idempotency key is a fast path and never the guarantee. What makes a captured
// `POST` safe to replay — after the key has fallen out of memory, after a
// restart, after the receipts file was deleted — is that the act names what it
// assumed and the window re-checks it at the moment of the act. A verb that
// cannot be expressed that way does not ship, and `test/verbs.test.ts` asserts
// every entry's body schema carries its target — `task`, or `project` for the
// two that are about a whole project — and `was`.
//
// **Parsing ends in a closure.** `read` turns a body into an `Asked` that
// already knows how to do itself, so nothing downstream of this file ever
// switches on a verb's name. The payload a key is bound to is `canonical`,
// built here from the parsed fields and never from the bytes that arrived — two
// bodies that differ only in whitespace or key order are the same act, and two
// that differ in a field are not.
//
// Pure: a body in, an `Asked` or nothing out. What the `Asked` does when it is
// run belongs to whoever hands it a `WebActing`.

/**
 * The idempotency key, as the client mints one.
 *
 * Bounded and dull on purpose. The server never derives a key — a key the
 * server made would be a key the client cannot repeat, which is the one thing
 * a key is for — and it never trusts one either: what a key *means* is decided
 * by what it is bound to (`receipts.ts`), not by what it says.
 */
export const KEY = /^[A-Za-z0-9_-]{8,64}$/

/** The entity revision a caller echoes back. Opaque, short, and theirs. */
const Was = z.string().min(1).max(64)

/** What every verb's body carries, whatever else it carries. */
const Every = {
  task: TaskId,
  was: Was,
  key: z.string().regex(KEY),
  /**
   * The projection revision the caller's screen was of.
   *
   * The **global** clock, and it is deliberately not the only check: a
   * projection revision moves when anything anywhere moves, so on a busy
   * machine it is stale within seconds and would refuse acts that are
   * perfectly current. What it is good for is catching a screen that is
   * genuinely old — a tab left open overnight — before the entity check has to
   * explain itself. `was` is the one that decides.
   */
  rev: z.int().nonnegative(),
}

const ParkBody = z.strictObject({
  ...Every,
  /** What it should become. The verb does both directions, because a park is one toggle. */
  parked: z.boolean(),
})

/**
 * Free text somebody typed, bounded and **never trimmed into meaning**.
 *
 * `min(1)` after the trim, so a body of spaces is a `malformed` rather than a
 * note of nothing or an empty message delivered into a turn. What is *stored*
 * is what arrived: `trim` here decides whether there is anything to say, and
 * the verb carries the original. A silent truncation is the one thing this may
 * never do — over the bound is `too_big`, because half of what somebody
 * wrote, written down verbatim, is a lie about what they said.
 */
function authored(bound: number) {
  return z
    .string()
    .max(bound)
    .refine((text) => text.trim() !== '', { message: 'say something' })
}

const AnswerBody = z
  .strictObject({
    ...Every,
    /** The approval, by the harness's own id for it. Compared, never parsed. */
    approval: z.string().min(1).max(200),
    allow: z.boolean(),
    /**
     * Allow it for the rest of its task, rather than once (`ALWAYS_NOT_KEPT`):
     * read, so the press is refused in words rather than as malformed, and
     * only beside a yes.
     */
    always: z.literal('task').optional(),
    /**
     * Allow it, and always allow its tool on this machine: the change to
     * `approvals.auto_allow` the card drew (`WaitingRow.always`), by the
     * revision it was handed with it (`setsRev`). Written first, as the
     * person's, then the call allowed; refused where the list moved since.
     */
    keep: z.string().min(1).max(64).optional(),
  })
  .refine((call) => call.always === undefined || call.allow, { message: 'always is a yes' })
  .refine((call) => call.keep === undefined || call.allow, { message: 'keep is a yes' })

/**
 * Why an approval is not allowed for the rest of its task. **No machine keeps
 * a rule for one task**: the window and the Desk offer Allow once and Deny,
 * and the only standing yes is the machine's own `approvals.auto_allow` — a
 * tool's name in its config, which an approval's Always allow adds (`keep`).
 * So `always` is refused here, for
 * every machine alike, before anything is decided — never read as a yes once
 * — and `tade/1`'s welcome says `always` false, so a device draws no press.
 */
export const ALWAYS_NOT_KEPT =
  'this machine allows an approval once or denies it: it keeps no rule for one task'

const SteerBody = z.strictObject({
  ...Every,
  said: authored(BOUNDS.said),
  now: z.boolean().optional(),
  /**
   * What went with the words, by the ids `/api/ask/file` (or `tade/1`'s `hand`) gave: each kept
   * file is copied where its agent works from and named to it, a picture sent as one.
   */
  files: z.array(z.string().regex(FILE_ID)).min(1).max(FILES_BOUND).optional(),
})

const HurryBody = z.strictObject({ ...Every })

/**
 * One comment on a line of a change: the file as git names it inside the
 * task's tree (`TreePath` — read for its hunk at the act, never written), the
 * line and its side, the commit it was on or nothing, and the words. No hunk
 * and no line of source: the window reads git's again.
 */
const ReviewLineBody = z.strictObject({
  path: TreePath,
  line: z.int().positive().max(9_999_999),
  side: z.enum(['new', 'old']),
  commit: z.union([z.literal(''), z.string().regex(/^[0-9a-f]{7,40}$/)]),
  words: authored(BOUNDS.said),
})

const ReviewBody = z
  .strictObject({ ...Every, comments: z.array(ReviewLineBody).min(1).max(REVIEW_MOST) })
  .refine((body) => body.comments.reduce((all, one) => all + one.words.length, 0) <= BOUNDS.review)
  // One comment a line, as the window keeps them (`withComment`): two on one are one changed.
  .refine(
    (body) =>
      new Set(
        body.comments.map((one) => JSON.stringify([one.path, one.line, one.side, one.commit])),
      ).size === body.comments.length,
  )

/**
 * One comment on a passage of a document: what was selected, as the page drew
 * it, and the words. Nothing in it is a path or a line of a file: the document
 * is named once, beside them, and only compared with what the journal says.
 */
const PassageBody = z.strictObject({
  // No control character but a tab and a line's end, as a comment on a review:
  // a selection has none, and none can be seen on a screen.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused.
  passage: authored(BOUNDS.said).refine((text) => !/[\0-\x08\x0b-\x1f\x7f]/.test(text)),
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused.
  words: authored(BOUNDS.said).refine((text) => !/[\0-\x08\x0b-\x1f\x7f]/.test(text)),
})

const AnnotateBody = z
  .strictObject({
    ...Every,
    /** Compared with the documents the journal says this task wrote, and never opened by it. */
    name: z.string().min(1).max(300),
    /** The writing the page showed (`DocumentIn.at`), compared at the act. */
    written: z.int().nonnegative(),
    passages: z.array(PassageBody).min(1).max(REVIEW_MOST),
  })
  .refine(
    (body) =>
      body.passages.reduce((all, one) => all + one.passage.length + one.words.length, 0) <=
      ANNOTATE_MOST,
  )
  // One comment a passage, as the page keeps them: two on one are one changed.
  .refine((body) => new Set(body.passages.map((one) => one.passage)).size === body.passages.length)

const QueueBody = z
  .strictObject({ ...Every, change: z.enum(QUEUE_ASKS), size: TaskSize.optional() })
  .refine((body) => body.size === undefined || body.change === 'start')

const PlaceBody = z
  .strictObject({
    ...Every,
    from: z.int().nonnegative().max(99_999),
    before: z.union([z.literal(''), TaskId]),
  })
  // Another project's queue is another order, and one never reaches across.
  .refine((body) => body.before === '' || projectOf(body.before) === projectOf(body.task))
  .refine((body) => body.before !== body.task)

const DoneBody = z.strictObject({
  ...Every,
  /** `true` and nothing else: there is no shape of this body that means *do not*. */
  confirm: z.literal(true),
  /** What it finished as. Optional, because a person may have nothing to add. */
  summary: z.string().max(BOUNDS.summary).default(''),
})

const StopBody = z.strictObject({ ...Every, confirm: z.literal(true) })

const StartBody = z
  .strictObject({ ...Every, size: TaskSize.optional(), fresh: z.literal(true).optional() })
  // A fresh conversation is started on what its task already says: no size to choose again.
  .refine((body) => !(body.fresh && body.size))

const BudgetBody = z.strictObject({ ...Every, calls: z.literal(true).optional() })

const RemoveBody = z.strictObject({ ...Every, confirm: z.literal(true) })

const RenameBody = z.strictObject({ ...Every, title: authored(BOUNDS.title) })

/**
 * A name out of a list the machine itself offered, never free text: bounded,
 * and the characters a model id, an account name or a harness id are made of.
 * The window asks the list again at the act, so a name that is the right shape
 * and in no list is refused there.
 */
const Named = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/)

const ModelBody = z.strictObject({ ...Every, model: Named })

const ThinkingBody = z.strictObject({ ...Every, level: z.enum(THINKING_LEVELS) })

/** `''` is the harness's own sign-in, which has no name of Tade's. */
const AccountBody = z.strictObject({ ...Every, account: z.union([z.literal(''), Named]) })

/**
 * What a verb about a whole project carries: the project instead of a task.
 *
 * The name is the config's own rule for one (`projects.<name>`), so a body
 * cannot name a path, a task or a key path into the config — and it is the
 * per-project scope boundary itself, asked of the device's reading reach at
 * the gate exactly as a task's project half is.
 */
const OnProject = {
  project: z
    .string()
    .max(200)
    .regex(/^[a-z0-9][a-z0-9-]*$/),
  was: Was,
  key: z.string().regex(KEY),
  rev: z.int().nonnegative(),
}

const CloseBody = z.strictObject({ ...OnProject, confirm: z.literal(true) })

const AddBody = z.strictObject({
  ...OnProject,
  words: authored(BOUNDS.words),
  /**
   * The labels a machine must carry to run it (`@tade/core`'s `needs.ts`):
   * spelled as machines say them, with dashes. Sent only where there are any,
   * so an older Tade that reads none is never sent the field.
   */
  needs: z.array(z.string().regex(LABEL)).max(LABELS_MOST).optional(),
})

const Turned = z.enum(['pause', 'resume'])

const QueuesBody = z.strictObject({ ...OnProject, change: Turned })

const ClockBody = z.strictObject({
  ...OnProject,
  /** Compared with the ids this machine's own schedules have, and never parsed. */
  clock: z.string().min(1).max(200),
  change: Turned,
})

const DecideBody = z
  .strictObject({
    ...OnProject,
    task: TaskId,
    /** Compared with the documents the journal says were written, and never opened. */
    name: z.string().min(1).max(300),
    decision: z.enum(DECISIONS),
    said: z.string().max(BOUNDS.said).default(''),
  })
  .refine((body) => projectOf(body.task) === body.project)
  .refine((body) => body.decision !== 'answer' || body.said.trim() !== '')

/**
 * A question put with `tade_ask`, answered from the Inbox: about this machine,
 * since one the orchestrator put names no task. An option by its number, read
 * again at the machine (never the words the page drew), or the person's own
 * words — exactly one of the two.
 */
const QuestionBody = z
  .strictObject({
    machine: z.literal('here'),
    was: Was,
    key: z.string().regex(KEY),
    rev: z.int().nonnegative(),
    /** `question_asked`'s id: compared with the open ones, never parsed. */
    id: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9_.:-]+$/),
    picked: z.int().nonnegative().max(19).nullable(),
    words: z.string().max(BOUNDS.said).default(''),
  })
  .refine((body) => (body.picked === null) === (body.words.trim() !== ''))

/** Where the checks are: a task's own tree, or the project's checkout where it names none. */
const Tree = z.union([z.literal(''), TaskId])

const CheckBody = z
  .strictObject({ ...OnProject, task: Tree })
  .refine((body) => body.task === '' || projectOf(body.task) === body.project)

const OverruleBody = z
  .strictObject({
    ...OnProject,
    task: Tree,
    scope: z.enum(OVERRULES),
    /** How long it lasts. Nought for the next push alone. */
    hours: z.int().min(0).max(4),
    reason: authored(BOUNDS.reason),
  })
  .refine((body) => body.task === '' || projectOf(body.task) === body.project)
  // A push or a task is somebody's; what covers everybody's has an end.
  .refine((body) => (body.scope === 'this project') === (body.task === ''))
  .refine((body) => (body.scope === 'next push') === (body.hours === 0))

/** A conversation's id, as its forge wrote it. Compared with the review's own, never parsed. */
const ThreadId = z
  .string()
  .max(200)
  .regex(/^[\w:./+=-]*$/)

const CommentBody = z.strictObject({
  ...OnProject,
  review: z.int().positive(),
  thread: ThreadId,
  /** The account the screen showed. Compared with who the forge says it is. */
  as: z
    .string()
    .max(100)
    .regex(/^[\w.[\]-]+$/),
  // No control character but a tab and a line's end: none can be seen on a screen.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused.
  words: authored(BOUNDS.comment).refine((text) => !/[\0-\x08\x0b-\x1f\x7f]/.test(text)),
})

/**
 * All of a file, as the person left it: what was shown of it is `was`, its
 * blob's id (`blobOf`). Its lines end `\n`, as a page's text box gives them,
 * and the window writes them back as the file had them; no `\0`, which no text
 * has, and at most `SOURCE_MOST` bytes, which is what may be opened. Empty is a
 * file somebody emptied.
 */
const SaveBody = z
  .strictObject({
    ...OnProject,
    task: Tree,
    path: TreePath,
    text: z
      .string()
      .max(SOURCE_MOST)
      .refine((text) => !/[\0\r]/.test(text))
      .refine((text) => new TextEncoder().encode(text).length <= SOURCE_MOST),
  })
  .refine((body) => body.task === '' || projectOf(body.task) === body.project)
  .refine((body) => /^[0-9a-f]{40}$/.test(body.was))

/**
 * What a body carrying every comment on a change may come to on the wire: each
 * path as long as one may be, every word of them escaped, and the rest.
 */
export const REVIEW_BODY_MOST = REVIEW_MOST * 2_000 * 2 + BOUNDS.review * 6 + 16 * 1024

/** What a body carrying every comment on a document's passages may come to: all of it escaped, and the rest. */
export const ANNOTATE_BODY_MOST = ANNOTATE_MOST * 6 + 16 * 1024

/** What a body carrying all of a file may come to on the wire: every byte escaped, and the rest. */
export const SAVE_BODY_MOST = SOURCE_MOST * 6 + 16 * 1024

const MergeBody = z.strictObject({
  ...OnProject,
  /** Its number in the project's own repository, and never an address. */
  review: z.int().positive(),
  confirm: z.literal(true),
})

/**
 * One asked-for act, parsed, bound and ready.
 *
 * `payload` is the canonical form of the verb's own fields and is what the
 * idempotency key is bound to, together with the device, the verb and the
 * target. `run` is the only thing in this package that reaches a `WebActing`.
 */
export interface Asked {
  verb: string
  /** The task, or the empty string for a verb about a whole project. */
  task: string
  project: string
  /** It is about this machine, and names neither a task nor a project. */
  machine?: true
  /** This act is the owner's alone, never a paired guest's. */
  ownerOnly?: true
  was: string
  key: string
  rev: number
  /** The verb's own fields, in a fixed order. Never the bytes that arrived. */
  payload: string
  /** Tade's own words for what this asks for. The journal's and the receipt's. */
  said: string
  /**
   * What inside the task it was about, on the act's line (`Did.about`): a document's name for
   * `annotate`, so what was sent about one can be read back (`tade/1`'s `comments`). A name of
   * Tade's own making, never anybody's words.
   */
  about?: string
  /**
   * Do it. The only thing in this package that reaches a `WebActing`.
   *
   * `from` is a parameter rather than something the window infers, because
   * what a verb does with it is write it down — and a provenance that could be
   * forgotten is one that will be, in the commit that adds the second caller.
   */
  run(acting: WebActing, from: From): Promise<Outcome>
}

/** What reading a body came to. Nothing is an answer; it is a `malformed`. */
export type Reading = { ok: true; asked: Asked } | { ok: false }

/** One verb: what it is called, what it needs, and how a body becomes one. */
export interface Verb {
  /** The last segment of its path, and the word in the journal. */
  name: string
  /**
   * What kind of act it is (`SCOPES`): every paired device may do every one,
   * and the kind is what the guard asks an act of — a trusted origin and a
   * session not paired in the clear. No verb asks a passkey of its own: off
   * this machine's door the login already did (`proven`).
   */
  needs: Scope
  /** What it is, in a sentence, for anything that lists the verbs. */
  about: string
  /**
   * What it is about: one task, one whole project, or this machine.
   *
   * Declared rather than read off a body, so a row can say what may be asked
   * of it over exactly the verbs that are about it — a task's `can` and
   * `cannot` cover every `task` verb and a project's every `project` one, and
   * neither carries the other's.
   */
  on: 'task' | 'project' | 'machine'
  /** Whether the act gate requires an owner session, not a paired guest. */
  ownerOnly?: boolean
  /** How many bytes its body may be, where that is more than any other's (`BODY_MAX`). */
  most?: number
  read(body: unknown): Reading
}

export const PARK: Verb = {
  name: 'park',
  // `steer` and not `answer`: the scope matrix puts park/unpark at the steer tier,
  // because setting work aside changes what Tade will start by itself, and
  // answering a question that is already waiting does not.
  needs: 'steer',
  about: 'set a task aside, or pick it back up',
  on: 'task',
  read(body) {
    const got = ParkBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return {
      ok: true,
      asked: {
        verb: 'park',
        task: call.task,
        project: projectOf(call.task),
        was: call.was,
        key: call.key,
        rev: call.rev,
        payload: `parked=${call.parked}`,
        said: call.parked ? 'parked' : 'picked back up',
        run: (acting, from) =>
          acting.park({ task: call.task, was: call.was, parked: call.parked }, from),
      },
    }
  },
}

/**
 * Allow or deny what an agent is held on.
 *
 * **The approval's own id is in the payload**, so a key bound to allowing one
 * call is not a key that allows the next one.
 */
export const ANSWER: Verb = {
  name: 'answer',
  needs: 'steer',
  about: 'allow or deny what an agent is waiting on',
  on: 'task',
  read(body) {
    const got = AnswerBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return {
      ok: true,
      asked: {
        verb: 'answer',
        task: call.task,
        project: projectOf(call.task),
        was: call.was,
        key: call.key,
        rev: call.rev,
        payload: `approval=${call.approval}\nallow=${call.allow}${call.always ? `\nalways=${call.always}` : ''}${call.keep ? `\nkeep=${call.keep}` : ''}`,
        said: call.always
          ? 'allowed for its task'
          : call.keep
            ? 'allowed, and its tool always'
            : call.allow
              ? 'allowed'
              : 'denied',
        run: (acting, from) => {
          // Refused whole: a yes for the task is never carried out as a yes once.
          if (call.always !== undefined) return Promise.reject(new NotOffered(ALWAYS_NOT_KEPT))
          return acting.answer(
            {
              task: call.task,
              was: call.was,
              approval: call.approval,
              allow: call.allow,
              ...(call.keep ? { keep: call.keep } : {}),
            },
            from,
          )
        },
      },
    }
  },
}

/**
 * Say something to an agent that is running.
 *
 * `steer` — it is the tier's own verb. What it is **not** is a way to start
 * work: the window refuses it where no agent is on the task, and a harness
 * with no way to take a message is named on the row rather than having the
 * words typed at its terminal from away.
 *
 * The words are the payload, so two different messages are two acts and the
 * same message twice is one.
 */
export const STEER: Verb = {
  name: 'steer',
  needs: 'steer',
  about: 'say something to an agent that is running',
  on: 'task',
  read(body) {
    const got = SteerBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return {
      ok: true,
      asked: {
        verb: 'steer',
        task: call.task,
        project: projectOf(call.task),
        was: call.was,
        key: call.key,
        rev: call.rev,
        // Read now or at the turn's next boundary are two acts, never one; nor with other files.
        payload: `${call.now === true ? 'now\n' : ''}${call.files ? `files=${call.files.join(',')}\n` : ''}said=${call.said}`,
        // Tade's own word for what was asked for, and **never the message
        // itself**: this is what goes in the journal line and in the receipt,
        // and what somebody typed on a phone is not a record Tade writes
        // about them.
        said: 'told its agent something',
        run: (acting, from) =>
          acting.steer(
            {
              task: call.task,
              was: call.was,
              said: call.said,
              ...(call.now === true ? { now: true } : {}),
              ...(call.files === undefined ? {} : { files: call.files }),
            },
            from,
          ),
      },
    }
  },
}

/**
 * What an agent was told and has not read yet, read now: ctrl+enter, or
 * ctrl+s, in its empty box, as in its lane. `steer`'s tier, because it is
 * `steer`'s `now` over words already sent, and no words of its own.
 */
export const HURRY: Verb = {
  name: 'hurry',
  needs: 'steer',
  about: 'have an agent read what it was told and has not read yet, now',
  on: 'task',
  read(body) {
    const got = HurryBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return {
      ok: true,
      asked: {
        verb: 'hurry',
        task: call.task,
        project: projectOf(call.task),
        was: call.was,
        key: call.key,
        rev: call.rev,
        payload: 'hurry',
        said: 'had its agent read what it was told now',
        run: (acting, from) => acting.hurry({ task: call.task, was: call.was }, from),
      },
    }
  },
}

/**
 * Every comment written on the lines of a task's change, sent to its agent as
 * one message: the Desk's Send all.
 *
 * `steer`'s kind of act: a message into its agent's conversation — running, or
 * stopped and opened again where it left off with this as its message, where
 * it was told something before (`reopen` in its row's `can`). Never the first
 * thing an agent is told, so never one that starts work, and a share's reader
 * has no door to it. What it carries is **where** each comment is and the
 * person's words — no hunk and no source. The window reads git's answer for each file again at the act and
 * says it with `@tade/app`'s `comments.ts`, the very words its own Send uses,
 * so a hunk an agent is shown as its own work is git's and never a device's.
 *
 * The comments are the payload, as JSON so no words can read as another field;
 * the journal says how many, and never what.
 */
export const REVIEW: Verb = {
  name: 'review',
  needs: 'steer',
  about: 'send the comments written on the lines of a task’s change to its agent, as one message',
  on: 'task',
  most: REVIEW_BODY_MOST,
  read(body) {
    const got = ReviewBody.safeParse(body)
    if (!got.success) return { ok: false }
    const { task, was, comments } = got.data
    const lines = comments.map(({ path, line, side, commit, words }) => ({
      path,
      line,
      side,
      commit,
      words,
    }))
    const count = `${lines.length} comment${lines.length === 1 ? '' : 's'}`
    return onTaskOf(
      'review',
      got.data,
      `comments=${JSON.stringify(lines.map((one) => [one.path, one.line, one.side, one.commit, one.words]))}`,
      `sent its agent ${count} on its change`,
      (acting, from) => acting.review({ task, was, comments: lines }, from),
    )
  },
}

/**
 * Every comment written on the passages of a document, sent to the task that
 * wrote it as one message: the document pane's Send all.
 *
 * `steer`'s kind of act, as `review` is: a message into its agent's
 * conversation, running or opened again where it left off, never the first
 * thing it is told and never one that starts work. What it carries
 * is the document's name, the writing the page showed, and each passage as the
 * person selected it with their words: the window finds the document in the
 * journal again, refuses one written since, and says all of it with
 * `@tade/app`'s `comments.ts` (`forDocument`), the window's own Send's words.
 *
 * The comments are the payload, as JSON so no words can read as another field.
 */
export const ANNOTATE: Verb = {
  name: 'annotate',
  needs: 'steer',
  about:
    'send the comments written on the passages of a document to the task that wrote it, as one message',
  on: 'task',
  most: ANNOTATE_BODY_MOST,
  read(body) {
    const got = AnnotateBody.safeParse(body)
    if (!got.success) return { ok: false }
    const { task, was, name, written } = got.data
    const passages = got.data.passages.map(({ passage, words }) => ({ passage, words }))
    const count = `${passages.length} comment${passages.length === 1 ? '' : 's'}`
    const reading = onTaskOf(
      'annotate',
      got.data,
      `name=${name}\nwritten=${written}\npassages=${JSON.stringify(passages.map((one) => [one.passage, one.words]))}`,
      `sent its agent ${count} on its document`,
      (acting, from) => acting.annotate({ task, was, name, written, passages }, from),
    )
    return reading.ok ? { ok: true, asked: { ...reading.asked, about: name } } : reading
  },
}

/**
 * Tade's own word for each queue choice, for the journal and the receipt.
 *
 * A switch rather than a table, so a sixth choice in `QUEUE_ASKS` fails to
 * compile here instead of reaching the journal as `undefined`.
 */
function saidQueue(change: QueueAsk): string {
  switch (change) {
    case 'pause':
      return 'paused in the queue'
    case 'resume':
      return 'back on in the queue'
    case 'start':
      return 'may start as soon as there is room'
    case 'wait':
      return 'waits again'
    case 'first':
      return 'put first among the ready'
  }
}

/**
 * One choice about queued work.
 *
 * `steer`, because every one of them changes what Tade will start by itself.
 * **It writes a choice down and starts nothing**: `readyToStart` is still the
 * rule, so `start` on work that is paused, parked or waiting on something is a
 * line in the journal and not an agent — which is the whole reason this is
 * the queue's own door rather than a start.
 */
export const QUEUE: Verb = {
  name: 'queue',
  needs: 'steer',
  about: 'pause, resume, reorder or let queued work start',
  on: 'task',
  read(body) {
    const got = QueueBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return {
      ok: true,
      asked: {
        verb: 'queue',
        task: call.task,
        project: projectOf(call.task),
        was: call.was,
        key: call.key,
        rev: call.rev,
        payload: `change=${call.change}${call.size ? `\nsize=${call.size}` : ''}`,
        said: saidQueue(call.change),
        run: (acting, from) =>
          acting.queue(
            {
              task: call.task,
              was: call.was,
              change: call.change,
              ...(call.size ? { size: call.size } : {}),
            },
            from,
          ),
      },
    }
  },
}

/**
 * Mark a task finished by hand.
 *
 * `steer`, because whatever waits on this task starts from it: a `task_done`
 * line is the thing the queue reads, so marking one finished can set four
 * other pieces of work going. That is the argument for the tier and the
 * argument for `confirm`.
 *
 * **It is the one rule nothing derives**, so this is a person saying so and is
 * recorded as a device having said so — never as `rule`, which is Tade
 * having seen a task's own rule met.
 */
export const DONE: Verb = {
  name: 'done',
  needs: 'steer',
  about: 'mark a task finished, which starts whatever waits on it',
  on: 'task',
  read(body) {
    const got = DoneBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return {
      ok: true,
      asked: {
        verb: 'done',
        task: call.task,
        project: projectOf(call.task),
        was: call.was,
        key: call.key,
        rev: call.rev,
        payload: `summary=${call.summary}`,
        said: 'marked finished',
        run: (acting, from) =>
          acting.done(
            { task: call.task, was: call.was, confirm: true, summary: call.summary },
            from,
          ),
      },
    }
  },
}

/**
 * Stop a task's agent. Its lane ends; the lane's spec, its conversation, its
 * branch and its worktree all stay, and `start` puts it back where it left off.
 *
 * **Two presses and a literal**, like `done`: what a turn was in the middle of
 * is not undone by opening the agent again.
 */
export const STOP: Verb = {
  name: 'stop',
  needs: 'agents',
  about: 'stop a task’s agent, keeping its lane’s spec so it can be opened again',
  on: 'task',
  read(body) {
    const got = StopBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return {
      ok: true,
      asked: {
        verb: 'stop',
        task: call.task,
        project: projectOf(call.task),
        was: call.was,
        key: call.key,
        rev: call.rev,
        payload: 'stop',
        said: 'stopped its agent',
        run: (acting, from) => acting.stop({ task: call.task, was: call.was, confirm: true }, from),
      },
    }
  },
}

/**
 * Take a project off Tade's list: the window's own close, which deletes
 * nothing and stops nothing.
 *
 * `projects`, implied by nothing: it changes what every surface here draws,
 * and the project's own settings go with its line. **Two presses and a
 * literal**, for that last reason.
 *
 * The first verb whose target is not a task, so `task` is empty and the
 * project is the target — the gate's per-project boundary asks the name
 * itself, and the journal line carries it in its detail rather than on the
 * event, where every fold keyed by task would read it as one.
 */
export const CLOSE: Verb = {
  name: 'close',
  needs: 'projects',
  about: 'close a project, which deletes nothing and stops none of its agents',
  on: 'project',
  read(body) {
    const got = CloseBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return {
      ok: true,
      asked: {
        verb: 'close',
        task: '',
        project: call.project,
        was: call.was,
        key: call.key,
        rev: call.rev,
        payload: 'close',
        said: 'closed the project',
        run: (acting, from) =>
          acting.close({ project: call.project, was: call.was, confirm: true }, from),
      },
    }
  },
}

/** One whole project's own act, built the same way for every verb about one below. */
function onProjectOf(
  verb: string,
  call: { project: string; was: string; key: string; rev: number },
  payload: string,
  said: string,
  run: Asked['run'],
): Reading {
  return {
    ok: true,
    asked: {
      verb,
      task: '',
      project: call.project,
      was: call.was,
      key: call.key,
      rev: call.rev,
      payload,
      said,
      run,
    },
  }
}

/** One task's own act, built the same way for every agent verb below. */
function onTaskOf(
  verb: string,
  call: { task: string; was: string; key: string; rev: number },
  payload: string,
  said: string,
  run: Asked['run'],
): Reading {
  return {
    ok: true,
    asked: {
      verb,
      task: call.task,
      project: projectOf(call.task),
      was: call.was,
      key: call.key,
      rev: call.rev,
      payload,
      said,
      run,
    },
  }
}

/**
 * Start a task's agent: the window's own Start agent, saying nothing to it.
 *
 * `agents`, beside `stop`, and the same decision from its other side. **There is no opening instruction in it** (`StartAgentCall`): where an
 * agent ran it comes back where it left off, and where none did one starts on
 * what its task already said at the machine — so the text an agent acts on is
 * never a device's. Refused where it is running, for work that is queued (the
 * queue's own Start now is its door) and for work that came from outside until
 * a person at the machine approves it.
 */
export const START: Verb = {
  name: 'start',
  needs: 'agents',
  about:
    'start a task’s agent, saying nothing to it: where it left off if it ran before, or in a fresh conversation (`fresh`) where its saved one cannot be resumed',
  on: 'task',
  read(body) {
    const got = StartBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onTaskOf(
      'start',
      call,
      call.fresh ? 'fresh' : call.size ? `size=${call.size}` : 'start',
      call.fresh ? 'started its agent in a fresh conversation' : 'started its agent',
      (acting, from) =>
        acting.start(
          {
            task: call.task,
            was: call.was,
            ...(call.size ? { size: call.size } : {}),
            ...(call.fresh ? { fresh: true as const } : {}),
          },
          from,
        ),
    )
  },
}

/**
 * Close a task's agent for good: stopped, off the list, its worktree and
 * branch removed — the window's Remove agent.
 *
 * Two presses and a literal: it deletes work that may not be merged anywhere.
 */
export const REMOVE: Verb = {
  name: 'remove',
  needs: 'agents',
  about: 'close a task’s agent for good, removing its worktree and branch',
  on: 'task',
  read(body) {
    const got = RemoveBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onTaskOf('remove', call, 'remove', 'removed its agent', (acting, from) =>
      acting.remove({ task: call.task, was: call.was, confirm: true }, from),
    )
  },
}

/** What an agent is called: the task file's title, told to its session where the harness can take it. */
export const RENAME: Verb = {
  name: 'rename',
  needs: 'agents',
  about: 'change what a task’s agent is called',
  on: 'task',
  read(body) {
    const got = RenameBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onTaskOf('rename', call, `title=${call.title}`, 'renamed its agent', (acting, from) =>
      acting.rename({ task: call.task, was: call.was, title: call.title }, from),
    )
  },
}

/** Switch a running agent's model, among what its own harness offers. */
export const MODEL: Verb = {
  name: 'model',
  needs: 'agents',
  about: 'switch a running agent to another model its harness offers',
  on: 'task',
  read(body) {
    const got = ModelBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onTaskOf('model', call, `model=${call.model}`, 'switched its model', (acting, from) =>
      acting.model({ task: call.task, was: call.was, model: call.model }, from),
    )
  },
}

/** How hard a running agent thinks, among the levels its harness offers. */
export const THINKING: Verb = {
  name: 'thinking',
  needs: 'agents',
  about: 'change how hard a running agent thinks',
  on: 'task',
  read(body) {
    const got = ThinkingBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onTaskOf(
      'thinking',
      call,
      `level=${call.level}`,
      'changed how hard it thinks',
      (acting, from) =>
        acting.thinking({ task: call.task, was: call.was, level: call.level }, from),
    )
  },
}

/**
 * Run an agent as another account of its harness, by name: it decides whose
 * sign-in and whose plan the work is paid from, and no credential crosses.
 */
export const ACCOUNT: Verb = {
  name: 'account',
  needs: 'agents',
  about: 'run an agent as another account of its harness, its conversation with it',
  on: 'task',
  read(body) {
    const got = AccountBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onTaskOf(
      'account',
      call,
      `account=${call.account}`,
      'moved it to another account',
      (acting, from) =>
        acting.account({ task: call.task, was: call.was, account: call.account }, from),
    )
  },
}

/**
 * A person's "+$10" (design §12.4): a task's budget raised one step, handed to
 * its running agent's box where one holds it.
 *
 * `agents`, beside `start`: both let an agent spend more. **The body names no
 * amount**, so a device can only ever ask for the one step, and two presses
 * are two steps while the same press sent again is one (its key).
 */
export const RAISE_BUDGET: Verb = {
  name: 'budget',
  needs: 'agents',
  about:
    'let a task’s agent spend $10 more in its whole life, or make more model calls past its cap (`calls`)',
  on: 'task',
  read(body) {
    const got = BudgetBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onTaskOf(
      'budget',
      call,
      call.calls ? 'calls' : `raise=${RAISE_USD}`,
      call.calls ? 'raised its model-call cap' : `raised its budget by $${RAISE_USD}`,
      (acting, from) =>
        acting.budget(
          { task: call.task, was: call.was, ...(call.calls ? { calls: true as const } : {}) },
          from,
        ),
    )
  },
}

/**
 * Move one piece of queued work in its project's queue.
 *
 * `steer`, as `queue` is: an order is only ever a preference among what is
 * ready, so this decides which starts first and never whether one may.
 */
export const PLACE: Verb = {
  name: 'place',
  needs: 'steer',
  about: 'move queued work up or down in its project’s queue',
  on: 'task',
  read(body) {
    const got = PlaceBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onTaskOf(
      'place',
      call,
      `from=${call.from}\nbefore=${call.before}`,
      'moved in the queue',
      (acting, from) =>
        acting.place(
          { task: call.task, was: call.was, from: call.from, before: call.before },
          from,
        ),
    )
  },
}

/**
 * Put work in a project's queue, in the person's own words.
 *
 * `agents`: an agent will be started on these words, by the queue's own rule
 * and not by this. **It carries words and nothing else** — no path, no branch,
 * no harness, no model, no done rule: the project's own answers are what it is
 * made with, as work planned at the machine with none said is.
 */
export const ADD: Verb = {
  name: 'add',
  needs: 'agents',
  about: 'put work in a project’s queue, in your own words',
  on: 'project',
  read(body) {
    const got = AddBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    // The words are the payload, so a key is bound to them; the journal's line
    // says only that work was put in, and the words are the task's.
    const needs = call.needs?.length ? call.needs : null
    return onProjectOf(
      'add',
      call,
      `words=${call.words}${needs ? `\nneeds=${needs.join(',')}` : ''}`,
      'put work in the queue',
      (acting, from) =>
        acting.add(
          {
            project: call.project,
            was: call.was,
            words: call.words,
            asked: call.key,
            ...(needs ? { needs } : {}),
          },
          from,
        ),
    )
  },
}

/** Pause a project's whole queue, or run it again. `steer`: it changes what Tade starts by itself. */
export const QUEUES: Verb = {
  name: 'queues',
  needs: 'steer',
  about: 'pause or resume a project’s whole queue, stopping no agent',
  on: 'project',
  read(body) {
    const got = QueuesBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onProjectOf(
      'queues',
      call,
      `change=${call.change}`,
      call.change === 'pause' ? 'paused its queue' : 'resumed its queue',
      (acting, from) =>
        acting.queues({ project: call.project, was: call.was, change: call.change }, from),
    )
  },
}

/**
 * Pause one schedule or watch, or turn it back on. Running one now, renaming
 * and removing one is `timer`'s (`verbs-machine.ts`); making one has no verb
 * yet, so from away it is asked of Tade in words.
 */
export const CLOCK: Verb = {
  name: 'clock',
  needs: 'steer',
  about: 'pause a schedule or a watch, or turn it back on',
  on: 'project',
  read(body) {
    const got = ClockBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onProjectOf(
      'clock',
      call,
      `clock=${call.clock}\nchange=${call.change}`,
      call.change === 'pause' ? 'paused a schedule' : 'turned a schedule back on',
      (acting, from) =>
        acting.clock(
          { project: call.project, was: call.was, clock: call.clock, change: call.change },
          from,
        ),
    )
  },
}

/**
 * Decide about a document. `steer`: it says words to an agent that is running,
 * or starts work somebody already planned to wait for exactly this.
 */
export const DECIDE: Verb = {
  name: 'decide',
  needs: 'steer',
  about: 'answer a document’s agent, approve it, or say that nothing follows',
  on: 'project',
  read(body) {
    const got = DecideBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onProjectOf(
      'decide',
      call,
      `task=${call.task}\nname=${call.name}\ndecision=${call.decision}\nsaid=${call.said}`,
      { answer: 'answered about', approve: 'approved', nothing: 'closed' }[call.decision] +
        ' a document',
      (acting, from) =>
        acting.decide(
          {
            project: call.project,
            was: call.was,
            task: call.task,
            name: call.name,
            decision: call.decision,
            said: call.said,
          },
          from,
        ),
    )
  },
}

/**
 * Answer a question put with `tade_ask`, as the window's DECISIONS does: the
 * answer is written down with who gave it — the device, in the trace — and
 * whoever asked is told. `steer`, as `answer` is: it answers what is already
 * waiting. **The question's id and the pick are the payload**, so a key bound
 * to one answer is never an answer to the next question.
 */
export const QUESTION: Verb = {
  name: 'question',
  needs: 'steer',
  about: 'answer a question put with tade_ask, by one of its options or in your own words',
  on: 'machine',
  read(body) {
    const got = QuestionBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return {
      ok: true,
      asked: {
        verb: 'question',
        task: '',
        project: '',
        machine: true,
        was: call.was,
        key: call.key,
        rev: call.rev,
        payload: `id=${call.id}\npicked=${call.picked ?? ''}\nwords=${call.words}`,
        said: 'answered a question',
        run: (acting, from) =>
          acting.question(
            { was: call.was, id: call.id, picked: call.picked, words: call.words },
            from,
          ),
      },
    }
  },
}

/**
 * Run a project's checks, in its checkout or one task's own tree. `agents`: it
 * puts the machine to work on the project's own commands, as it says them — the
 * body says which project, and nothing of what is run.
 */
export const CHECK: Verb = {
  name: 'check',
  needs: 'agents',
  about: 'run a project’s own checks, in their turn, and write down what they found',
  on: 'project',
  read(body) {
    const got = CheckBody.safeParse(body)
    if (!got.success) return { ok: false }
    const call = got.data
    return onProjectOf('check', call, `task=${call.task}`, 'ran the checks', (acting, from) =>
      acting.check({ project: call.project, was: call.was, task: call.task }, from),
    )
  },
}

/** Overrule a red check for a reason. `projects`: it lets a push past the project's own rule. */
export const OVERRULE: Verb = {
  name: 'overrule',
  needs: 'projects',
  about: 'overrule a red check for a reason, which is written down and leaves it red',
  on: 'project',
  read(body) {
    const got = OverruleBody.safeParse(body)
    if (!got.success) return { ok: false }
    const { project, was, task, scope, hours, reason } = got.data
    return onProjectOf(
      'overrule',
      got.data,
      `task=${task}\nscope=${scope}\nhours=${hours}\nreason=${reason}`,
      'overruled a red check',
      (acting, from) => acting.overrule({ project, was, task, scope, hours, reason }, from),
    )
  },
}

/** Merge a review, where the merge setting allows it. `projects`, and two presses. */
export const MERGE: Verb = {
  name: 'merge',
  needs: 'projects',
  about: 'merge a review that is green and approved, where the merge setting allows it',
  on: 'project',
  read(body) {
    const got = MergeBody.safeParse(body)
    if (!got.success) return { ok: false }
    const { project, was, review } = got.data
    return onProjectOf('merge', got.data, `review=${review}`, 'merged a review', (acting, from) =>
      acting.merge({ project, was, review }, from),
    )
  },
}

/**
 * Write a comment on a review, or a reply in one of its conversations: the
 * person's own words, as the account the screen showed. `projects`: other people
 * read it.
 */
export const COMMENT: Verb = {
  name: 'comment',
  needs: 'projects',
  about: 'write a comment on a review, or a reply in one of its conversations',
  on: 'project',
  read(body) {
    const got = CommentBody.safeParse(body)
    if (!got.success) return { ok: false }
    const { project, was, review, thread, as, words } = got.data
    return onProjectOf(
      'comment',
      got.data,
      // The words last, so nothing in them can read as another field.
      `review=${review}\nthread=${thread}\nas=${as}\nwords=${words}`,
      // Never the words: the journal says only that one was written.
      'wrote a comment on a review',
      (acting, from) => acting.comment({ project, was, review, thread, as, words }, from),
    )
  },
}

/**
 * Write all of one file in a project's checkout or a task's own tree, where it
 * still is what the screen showed (`was`, its blob's id): the editor's Save.
 * `projects`: a project's files are what everybody's work is made of. Never a
 * new file, a folder, a link or anything of git's own (`TreePath`), and the
 * window asks again where the path leads at the act (`web-save.ts`).
 */
export const SAVE: Verb = {
  name: 'save',
  needs: 'projects',
  about: 'write all of a file in a project’s tree, where it is still what was opened',
  on: 'project',
  most: SAVE_BODY_MOST,
  read(body) {
    const got = SaveBody.safeParse(body)
    if (!got.success) return { ok: false }
    const { project, was, task, path, text } = got.data
    return onProjectOf(
      'save',
      got.data,
      // The words last, so nothing in them can read as another field.
      `task=${task}\npath=${path}\ntext=${text}`,
      // Never the words: the journal says which file, and nothing of what is in it.
      `saved ${path}`,
      (acting, from) => acting.save({ project, was, task, path, text }, from),
    )
  },
}

/**
 * The verbs there are, and the whole of what a paired device may ever do.
 *
 * The order is the order they arrived in rather than a ranking:
 * park went first because it was the smallest act that proved the path, the
 * next four are the scope matrix filled in, then an agent stopped and a
 * project closed, the next five are the rest of the window's own agent
 * menu that another machine's window presses there (`remote-agent.ts`,
 * `remote-project.ts`) and the overview's cards press here, and the next four
 * are the Desk's project screen and Queue: work put in and moved, a whole queue
 * and a schedule paused, then what is decided of a document, and the last four
 * are how work is finished: its checks run, a red one overruled for a reason that
 * is written down, a review merged where the merge setting allows it, and a
 * comment written on one; then a file saved, and the comments on a change's
 * lines sent to its agent (`review`), and the comments on a document's
 * passages to the task that wrote it (`annotate`). What they have in common is
 * the shape the first one established — a target, the state it expects, and a
 * method on `WebActing` — and what they have in common is also the limit:
 * **none of them takes a command, a credential or a setting**, two take a
 * path — `save`, a file inside a project's tree, all of whose bytes the page
 * was shown and whose blob is its `was`, and `review`, the files inside a
 * task's tree its comments are on, which are read for git's hunk and never
 * written — and
 * none starts an agent on words a device sent: `add` makes queued work of them,
 * which the queue's own rule starts. A model or an account is a *name* out of
 * what the machine itself offered, asked again at the act. There is no push and no
 * grant, because there is no method here one could be called through. What a
 * check runs is what the project says, and none of it is in a body.
 *
 * **A diff is a reading and stays one; what a person says about its lines is
 * a verb.** A diff, a review's text and a lane's output each ship source or an
 * agent's bytes to a phone and to a browser cache, so each is a *reading* with
 * its own threat model (`fields.ts`'s `NEVER_A_FIELD`): a task's change is
 * `trees.ts`'s `changes` and `diff`, asked when its screen is opened, sent
 * `no-store`, kept by no service worker, and never a row's field; a lane's is
 * `screen.ts`. This used to be argued as the reason there was no verb for
 * comments on a diff, and the page sent them as one `steer` it had written
 * itself — words about a hunk with no hunk, formatted by a page instead of by
 * the rule the window's own Send follows. The argument never covered that:
 * what crosses *to* the machine is where each comment is and the person's
 * words, which is no source at all. So `review` carries exactly that, and the
 * window reads git's hunk again at the act and says all of it with
 * `comments.ts` as one message, the hunk as git's drawing and the words as
 * theirs. A file is still written from away only as all of it, by `save`. What
 * a person says to an agent goes through `steer`, `review` or Tade, and the
 * keys they type into an agent's own screen go the way a terminal's do: the
 * shells' route (`shells.ts`), never a verb.
 *
 * **Stopping an agent used to be another**, because it was not a hold and
 * not undoable by the same verb. It is here now beside `start`, which
 * undoes it, and the act names *which* run it stops (`TaskFacts.starts`) so a
 * replay cannot stop the agent somebody opened since, it takes two presses,
 * and it is a scope of its own that nothing implies.
 */
export const VERBS: readonly Verb[] = [
  PARK,
  ANSWER,
  STEER,
  HURRY,
  QUEUE,
  DONE,
  STOP,
  CLOSE,
  START,
  REMOVE,
  RENAME,
  MODEL,
  THINKING,
  ACCOUNT,
  RAISE_BUDGET,
  PLACE,
  ADD,
  QUEUES,
  CLOCK,
  DECIDE,
  QUESTION,
  CHECK,
  OVERRULE,
  MERGE,
  COMMENT,
  SAVE,
  REVIEW,
  ANNOTATE,
  ...MACHINE_VERBS,
  ...PRESS_VERBS,
  ...THREAD_VERBS,
  ...CARD_VERBS,
]

/** The verb of that name, or null. The one lookup, and it is closed. */
export function verbFor(name: string): Verb | null {
  return VERBS.find((verb) => verb.name === name) ?? null
}

/**
 * The canonical thing a key is bound to: the device, the verb, the target and
 * the payload, in that order.
 *
 * **Written out rather than hashed here**, so that what is compared is
 * readable in a test and in the receipts file. A digest of it is what
 * `receipts.ts` keeps, and the point of this function is that the four things
 * are joined by a separator none of them can contain: a device id is 16 hex
 * characters, a verb is a name out of the table above, a task id is `TaskId`'s
 * own regex, and a payload is built field by field above.
 *
 * The target is the project for a verb about a whole project, which cannot be
 * mistaken for a task: a project's name has no `/` in it and a task's id
 * always has one.
 */
export function boundTo(device: string, asked: Asked): string {
  return [device, asked.verb, targetOf(asked), asked.payload].join('\n')
}

/** What an act is about: its task, or its project where it is about a whole one. */
export function targetOf(asked: Pick<Asked, 'task' | 'project'>): string {
  return asked.task === '' ? asked.project : asked.task
}
