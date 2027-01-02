import type { EventType, TadeEvent } from './events.ts'

// What a task produces that is not a change to the code.
//
// An agent sent to plan, audit or research writes a document, and a task
// finishing reached the orchestrator as one line — the summary its agent
// wrote — with nothing saying a document existed or where. So every time, a
// person had to say "the research agent is done, go and read it", which is the
// one step nobody should have to remember.
//
// A task may therefore name what it produces (`TaskFile.produces`), written
// when the task is made like `done` and `start`, and the line that says it
// finished carries that path and whether the file is actually there. It is on
// `task_done` rather than looked up afterwards because **the journal is the
// only thing that remembers**: a window that was shut when an agent finished
// still has to be able to say, when it opens, that there is a document waiting
// to be read — and who wrote it, when, and what its agent said it was.
//
// **The document outlives its task.** It goes in the project's documents
// folder in Tade's home, in a folder named for the task (`producesPath`) — not
// the repository's, never committed, and not the task's own folder either,
// which goes when the task is removed. It used to be that folder, and closing
// an agent deleted the folder, the document and the record of it together:
// thirteen of sixteen documents on the machine this was written for went that
// way, six of them inside two seconds of one cleanup, with nothing anywhere
// saying they had existed. Removing a task now removes its bookkeeping and
// leaves what it wrote, so closing an agent loses nothing anybody reads.
//
// **"The orchestrator is told the moment it finishes, and reads it then, which
// is the one moment anybody ever needed it for" was the belief the mechanism
// broke on next.** That moment is one in-memory line in a window that may be
// shut, in a list capped at forty, and the second telling — the briefing —
// forgot after three days and only ever spoke when a window opened. Meanwhile
// the only way to clear a document off that list was to queue work off it, so
// "I read it and nothing follows" could not be said at all.
//
// So a document is not handed off when somebody is told. It is handed off when
// somebody says what they decided (`document_triaged`), and until then it
// stays on the list however long that takes (`waitingDocuments`). What bounds
// the list is decisions, never a clock — and what bounds the folder is the
// same: only a document somebody decided about, whose follow-up has finished,
// is ever cleaned up unasked (`documentsToCompact`), and every one that goes is
// a line in the journal (`document_deleted`), so "what happened to it" always
// has an answer.
//
// **A document is handed over when it is ready, not only when its task ends**
// (`document_ready`). The commonest reason a plan goes back to somebody is a
// question — which of these, is this right — and an agent that asked one is
// not finished, so `task_done` could not carry it: work waiting on the task
// would have started on an answer nobody gave. Handed over, it is on the list
// at once, with what its agent asked (`asked`), and the window tells the
// orchestrator then rather than with the next thing somebody says.
//
// There is no research mode and no lifecycle of its own: a task is a task, and
// this is one optional field on it.
//
// Pure: the journal in, what is waiting out. Nothing here starts anything —
// what to do about an analysis is a judgement, and a rule that queued work off
// a document would fill the queue with somebody's guesses. What may wait on
// one is work somebody already planned, for the person's approval of it
// (`approvedFrom`), which only ever makes a start later.

/**
 * Why a name cannot be what a task produces, or null when it can.
 *
 * What a task names is a file in its own documents folder: a name, or a path
 * under it, and never a way out of it — so the one question the rule exists to
 * answer, what happens to the document, has one answer for every task: it is
 * kept in Tade's home until somebody decides it is not needed.
 *
 * It used to be a path in the repository, committed like any other change,
 * because a document only in a worktree is one nobody can read once the
 * worktree has gone. That bought a document outliving its task and charged for
 * it in every project Tade touched: somebody's oauth-scope audit in their
 * history for good, on a branch that exists to carry no code. What it was
 * really paying for is that somebody is told, which the line saying the task
 * finished already does — and the outliving is the documents folder's now,
 * which costs no project anything. A document that genuinely belongs to the repository —
 * a README, a skill, a changelog — is an ordinary change and never was this
 * field.
 */
export function producesProblem(path: string): string | null {
  const said = path.trim()
  if (!said) return "name the file it writes, as a name in the task's documents folder"
  if (said.startsWith('/') || said.startsWith('~') || /^[a-z]:[\\/]/i.test(said)) {
    return `${said} is a path of its own: give a name in the task's documents folder`
  }
  const parts = said.split(/[\\/]/)
  if (parts.includes('..')) {
    return `${said} climbs out of the task's documents folder: give a name inside it`
  }
  return null
}

/**
 * What state a produced document is in, which is four facts and not a
 * lifecycle: the file is there, the task named one and wrote none, somebody
 * deleted it — by asking, or by a cleanup that may only take one somebody
 * decided about — or, from before documents outlived their tasks, the task was
 * removed and took it with it.
 *
 * `gone` is here rather than being an absence because **a document destroyed
 * before anybody read it is a fact**, and the version of this that deleted the
 * record on `task_removed` reported it as nothing at all. Twelve of thirteen
 * documents on the machine this was written for had been destroyed that way,
 * six of them inside two seconds of a cleanup, and no surface in Tade could
 * say they had ever existed.
 */
export type DocumentState = 'written' | 'missing' | 'deleted' | 'gone'

/**
 * A document a finished task produced, and what has come of it since.
 *
 * `Document` and not `Produced`, which this file's neighbour already uses for
 * what a task committed: one of them is lines of code and the other is the
 * thing somebody reads instead of the code.
 */
export interface Document {
  task: string
  /** Where it is: the path in Tade's home the journal recorded, ready to read. */
  path: string
  /** Whether the file is there, was never written, was deleted, or went with its task. */
  state: DocumentState
  /** What its agent said when it finished. */
  summary: string
  /** The document's opening Summary, as read at handoff rather than on a later frame. */
  documentSummary?: string
  /** Its `# title`, read with the Summary at handoff; absent where it opened with none. */
  documentTitle?: string
  /** When it finished, or was handed over, as the journal wrote it. */
  at: string
  /** What its agent asked the person to decide when it handed it over; empty when nothing. */
  asked: string
  /** Its task has finished since it was last handed over, rather than waiting on somebody. */
  finished: boolean
  /**
   * When the file went — deleted, or with its task — or null while it is there.
   *
   * Kept apart from `at` because a `gone` one is aged against *this* and never
   * against its finish: a document written last week and destroyed a minute
   * ago is a minute-old loss, and ageing it against the finish is how it would
   * be unrecoverable and unmentioned in the same breath.
   */
  removedAt: string | null
  /** The task named it and the file was not there when it finished. */
  missing: boolean
  /** How big it was when it finished; null where nothing could look. */
  bytes: number | null
  /** Work made since it finished that waits on it: what was queued off it. */
  followed: string[]
  /** Its own agent was started again after it finished, warm context and all. */
  reused: boolean
  /**
   * Its own agent was started again **and told something** after it handed
   * this over (`run_started` with `told`): somebody set it to carry on, which
   * is acting on it. A relaunch, a reopened window or a model changed under
   * it tells it nothing, and is only `reused`.
   */
  resumed?: boolean
  /**
   * Its file went without Tade deleting it (`document_gone`): deleted outside
   * Tade, or its project's whole folder in Tade's home removed. Absent while
   * nobody has looked and found it gone.
   */
  lost?: 'file' | 'project'
  /**
   * The person answered it in the Inbox and it was handed to the orchestrator
   * to act on (`document_answered`): their words, until somebody records the
   * decision. With Tade meanwhile, never waiting on the person again.
   */
  answered?: { words: string; by: string; at: string }
  /** Somebody read it and said what they decided; null while nobody has. */
  triaged: Triage | null
  /** Who deleted it and why; null while it has not been. */
  deleted: Deletion | null
}

/** A document deleted: whose call, their reason in their words, and when. */
export interface Deletion {
  by: string
  why: string
  at: string
}

/** Somebody's decision about a document: whose, what they said, and when. */
export interface Triage {
  by: string
  /** Their sentence. Never reworded, and never sent anywhere. */
  decided: string
  at: string
  /** The person approved it, in a line of theirs: what an approval wait waits for. */
  approved: boolean
}

/**
 * The kinds of line `documentsIn` and `documentsToCompact` read, and nothing
 * else: what they are asked of on every open goes to the index for these
 * rather than reading the whole journal before the window has drawn anything.
 */
export const DOCUMENT_EVENTS = [
  'task_created',
  'task_done',
  'document_ready',
  'task_removed',
  'run_started',
  'document_triaged',
  'person_answered',
  'document_moved',
  'document_deleted',
  'document_gone',
  'document_answered',
  // An agent's own question about what it wrote, and the person's answer to it.
  'question_asked',
  'question_answered',
] as const satisfies readonly EventType[]

/**
 * Every document a task produced, oldest first, with what has come of each.
 *
 * Three things can resolve one, and the split between them is the whole design.
 * **Two are observed**: work made afterwards that waits on it (`followed`) and
 * its own agent started again (`reused`) — both are real events, so neither can
 * be claimed by a sentence in the document itself. **One is told**: `triaged`,
 * because "I read it and nothing should follow" is the answer a document waits
 * on most often and it leaves no mark anywhere. Deriving the two that can be
 * derived and writing down only the one that cannot is why this is not the
 * flag that goes unset — there is nothing to set about the other two.
 *
 * Keyed by task *and* path: a task that finishes twice, or whose `produces` was
 * edited between finishes, has two documents and two things to read.
 *
 * Pure, and takes no `now`: which of these is worth showing is the caller's
 * (`waitingDocuments`), because "worth showing" is about a clock and this is
 * about what happened.
 */
export function documentsIn(events: readonly TadeEvent[]): Document[] {
  const out = new Map<string, Document>()
  /** Every document of one task, so `followed`, `reused` and removal reach all of them. */
  const byTask = new Map<string, Document[]>()
  const keep = (one: Document): void => {
    out.set(keyOf(one.task, one.path), one)
    byTask.set(one.task, [...(byTask.get(one.task) ?? []).filter((o) => o.path !== one.path), one])
  }
  /** Documents last handed over by their agent in a run that has not been started again since. */
  const handed = new Set<string>()
  /**
   * The last decision about each path, whether or not a line before it handed
   * the document over: its finish may be held by a gate, or not be among the
   * lines read, and what somebody decided is never asked of them again.
   */
  const verdicts = new Map<string, Triage>()
  /**
   * Each question a task's agent put with `tade_ask`, by its id, with the
   * person's answer once there is one. One whose words name the document it
   * wrote is that document's own question: an agent asks it, is answered, and
   * only then finishes, which is the first line to name the document.
   */
  const questions = new Map<
    string,
    { task: string; words: string; path: string; answer: Triage | null; told: boolean }
  >()
  /** Tied to it as it was asked, or its words name it. */
  const isOn = (one: { words: string; path: string }, path: string): boolean =>
    one.path === path || namesDocument(one.words, path)
  const forget = (task: string, path: string): void => {
    for (const [id, one] of questions)
      if (one.task === task && isOn(one, path)) questions.delete(id)
  }
  for (const event of events) {
    const task = event.task
    if (!task) continue
    const mine = byTask.get(task) ?? []
    if (event.type === 'question_asked') {
      // Passed on to the person is the same question again, in the orchestrator's words.
      const id = said(event.detail.id)
      if (id && event.detail.by === 'agent' && !questions.has(id))
        questions.set(id, {
          task,
          words: `${said(event.detail.question)}\n${said(event.detail.details)}`,
          path: said((event.detail.document as { path?: unknown } | undefined)?.path),
          answer: null,
          told: false,
        })
      continue
    }
    if (event.type === 'question_answered') {
      const one = questions.get(said(event.detail.id))
      const by = said(event.detail.by)
      const words = said(event.detail.answer)
      // The orchestrator answering for itself is nobody having seen the document.
      const person = by === 'you' || by === 'person' || by.startsWith('device ')
      if (!one || one.answer || one.task !== task || !person || !words) continue
      // Approved only where their words approve it, as an answer to a document's item is.
      one.answer = {
        by: 'person',
        decided: words,
        at: event.ts,
        approved: approvesDocument(words),
      }
      for (const doc of mine) {
        if (!doc.triaged && isOn(one, doc.path)) doc.triaged = one.answer
      }
      continue
    }
    if (event.type === 'task_removed') {
      // `kept` is what a removal says now: the documents folder is not the
      // task's, so nothing it wrote went with it. A removal from before that
      // says nothing, and then the document went with the folder — the record
      // stays, and says so.
      const kept = event.detail.kept === true
      if (!kept) {
        for (const one of mine) {
          if (one.state === 'deleted') continue
          one.state = 'gone'
          one.removedAt = event.ts
        }
      }
      // A task removed having never finished never got a receipt, so the
      // removal is the only thing that can say a document existed — which is
      // the whole of how an agent that crashed after writing is covered. Only
      // where one actually existed: a task that named a document, wrote none
      // and was removed has lost nothing and has nothing to decide about.
      const path = said(event.detail.produces)
      if (event.detail.written === true && path && !mine.some((one) => one.path === path)) {
        keep({
          ...fresh(task, path, event.ts),
          state: kept ? 'written' : 'gone',
          removedAt: kept ? null : event.ts,
          // A removal hands nothing over: what was decided before it stands.
          triaged: verdicts.get(keyOf(task, path)) ?? null,
        })
      }
      continue
    }
    if (event.type === 'document_moved') {
      // Where it is now, under the same task and with everything that has
      // come of it: a move changes the path somebody opens and nothing else.
      const from = said(event.detail.from)
      const to = said(event.detail.into)
      const one = mine.find((o) => o.path === from)
      const before = verdicts.get(keyOf(task, from))
      if (before && to) verdicts.set(keyOf(task, to), before)
      if (!one || !to) continue
      out.delete(keyOf(task, from))
      one.path = to
      out.set(keyOf(task, to), one)
      continue
    }
    if (event.type === 'document_deleted') {
      const path = said(event.detail.path)
      for (const one of mine) {
        if (one.path !== path || one.state === 'gone') continue
        one.state = 'deleted'
        one.removedAt = event.ts
        one.deleted = {
          by: said(event.detail.by) || 'unknown',
          why: said(event.detail.explained),
          at: event.ts,
        }
      }
      continue
    }
    if (event.type === 'document_answered') {
      // Handed to the orchestrator in the person's words: not a decision,
      // which whoever acts on them records (`document_triaged`).
      const path = said(event.detail.path)
      const words = said(event.detail.words)
      if (!path || !words) continue
      for (const one of mine) {
        if (one.path !== path || one.triaged || when(event.ts) < when(one.at)) continue
        one.answered = { words, by: said(event.detail.by) || 'person', at: event.ts }
      }
      continue
    }
    if (event.type === 'document_gone') {
      // Looked for and not there: a fact about the file, never a decision.
      const path = said(event.detail.path)
      for (const one of mine) {
        if (one.path !== path || one.state !== 'written') continue
        one.state = 'gone'
        one.removedAt = event.ts
        one.lost = event.detail.what === 'project' ? 'project' : 'file'
      }
      continue
    }
    if (event.type === 'run_started') {
      // The first start with words after an answer is how the answer reaches an agent that had
      // stopped; one after that is something new, which the answer was not about.
      if (event.detail.told === true)
        for (const [id, one] of questions) {
          if (one.task !== task) continue
          if (one.answer && !one.told) one.told = true
          else questions.delete(id)
        }
      for (const one of mine) {
        one.reused = true
        // Started again with words for it is somebody setting it to carry on;
        // a relaunch says nothing, and is only `reused`.
        if (event.detail.told === true) one.resumed = true
        handed.delete(keyOf(task, one.path))
      }
      continue
    }
    if (event.type === 'document_ready') {
      const path = said(event.detail.produces)
      if (!path) continue
      const was = mine.find((one) => one.path === path)
      const missing = event.detail.missing === true
      forget(task, path)
      // Handed over again is asked again: whatever was decided about what it
      // said before is not a decision about this, so the triage starts empty.
      // What was queued off it, and its agent having been started again, are
      // still true of the task.
      keep({
        ...fresh(task, path, event.ts),
        state: missing ? 'missing' : 'written',
        summary: was?.summary ?? '',
        ...(typeof event.detail.documentSummary === 'string'
          ? { documentSummary: event.detail.documentSummary }
          : {}),
        ...(typeof event.detail.documentTitle === 'string' && event.detail.documentTitle !== ''
          ? { documentTitle: event.detail.documentTitle }
          : {}),
        asked: said(event.detail.asked),
        finished: false,
        missing,
        bytes: typeof event.detail.bytes === 'number' ? event.detail.bytes : null,
        followed: was?.followed ?? [],
        reused: was?.reused ?? false,
      })
      handed.add(keyOf(task, path))
      continue
    }
    if (event.type === 'task_created') {
      const after = Array.isArray(event.detail.after) ? event.detail.after.map(String) : []
      // Work made to wait on the person approving it is not anybody acting on
      // it: it is the plan waiting for exactly the decision this list is for.
      const approval = Array.isArray(event.detail.approval) ? event.detail.approval.map(String) : []
      // Only work made *after* it finished: a plan written before the research
      // ran always names it, and that is the plan waiting, not somebody
      // deciding what the document turned out to say.
      // `follows` is the work saying which document it acts on, where it
      // waits on nothing: the document's task long finished, often removed,
      // and an `after` on it neither possible nor meant. Without it nine
      // documents whose follow-ups had landed sat "waiting" for weeks.
      const follows = Array.isArray(event.detail.follows) ? event.detail.follows.map(String) : []
      for (const waited of [...after.filter((one) => !approval.includes(one)), ...follows]) {
        for (const one of byTask.get(waited) ?? []) {
          if (!one.followed.includes(task)) one.followed.push(task)
        }
      }
      continue
    }
    if (event.type === 'document_triaged') {
      const path = said(event.detail.path)
      const decided = said(event.detail.decided)
      // Both named or the line does nothing: a decision with no sentence is
      // the flag that goes unset, and one with no path would clear every
      // document the task ever produced off the strength of its task id.
      if (!path || !decided) continue
      const triaged: Triage = {
        by: said(event.detail.by) || 'unknown',
        decided,
        at: event.ts,
        approved: event.detail.approved === true,
      }
      verdicts.set(keyOf(task, path), triaged)
      for (const one of mine) {
        if (one.path !== path) continue
        // **A triage is about the document as of the finish it was read
        // against.** A task reopened and finished again has written something
        // else, and a verdict on what it used to say is not a verdict on that.
        if (when(event.ts) < when(one.at)) continue
        one.triaged = triaged
      }
      continue
    }
    // **Answered in its agent's own lane is decided.** The person read what it
    // handed over and told it, there, what to do: a document still waiting on
    // that run is decided by their words, as a triage of theirs would be — but
    // never approved, which takes a line said to Tade (`triageDocument`).
    if (event.type === 'person_answered') {
      const words = said(event.detail.words)
      if (!words) continue
      for (const one of mine) {
        if (one.triaged || !handed.has(keyOf(task, one.path))) continue
        one.triaged = { by: 'person', decided: words, at: event.ts, approved: false }
      }
      continue
    }
    if (event.type !== 'task_done') continue
    const path = said(event.detail.produces)
    if (!path) continue
    const missing = event.detail.missing === true
    // **Finishing the run somebody decided about is not asking again.** An
    // agent that handed its document over, was answered and then finished
    // keeps that answer, so a plan approved before its agent said it was done
    // is not put back on the list as unread — but a task opened again since
    // (`run_started` clears `handed`) has written something else.
    const was = mine.find((one) => one.path === path)
    const carried = was && handed.has(keyOf(task, path)) ? was : null
    handed.delete(keyOf(task, path))
    // Decided while a gate held this finish: after its agent said it, before it was let go.
    const saidAt = said(event.detail.said_at)
    const before = verdicts.get(keyOf(task, path))
    const meanwhile = saidAt && before && when(before.at) >= when(saidAt) ? before : null
    // Its own question about it, answered by the person before it finished: one answer is enough.
    const asked = [...questions.values()].findLast(
      (one) => one.task === task && one.answer !== null && isOn(one, path),
    )
    const answer = asked?.answer ?? null
    if (answer) forget(task, path)
    const title = said(event.detail.documentTitle)
    keep({
      ...fresh(task, path, event.ts),
      ...(title ? { documentTitle: title } : {}),
      state: missing ? 'missing' : 'written',
      summary: said(event.detail.summary),
      asked: carried?.asked ?? '',
      missing,
      bytes: typeof event.detail.bytes === 'number' ? event.detail.bytes : null,
      followed: carried?.followed ?? [],
      reused: carried?.reused ?? false,
      triaged: carried?.triaged ?? meanwhile ?? answer,
      ...(carried?.answered ? { answered: carried.answered } : {}),
    })
  }
  return [...out.values()]
}

/**
 * Whether an agent's words name this document by where it is: its whole path, or the end of it
 * from Tade's documents folder, as `~/…` leaves it. A file's name alone is not enough.
 */
export function namesDocument(words: string, path: string): boolean {
  const folder = Math.max(path.lastIndexOf('/documents/'), path.lastIndexOf('\\documents\\'))
  const end = folder < 0 ? path : path.slice(folder)
  for (let at = words.indexOf(end); at >= 0; at = words.indexOf(end, at + 1)) {
    // `plan.md` is not named by `plan.md.old`, nor by `plan.md/x`; a full stop ends a sentence.
    if (!/^(?:[\w\\/-]|\.\w)/.test(words.slice(at + end.length))) return true
  }
  return false
}

/** Words an answer that approves begins with. */
const APPROVING =
  /^(?:approve|approved|accept|accepted|yes|yep|yeah|go ahead|ship it|lgtm|sounds good|do it)\b/
/** Words that hold an approval back, or make it something else: never read as one. */
const HOLDING =
  /\b(?:not|no|don'?t|doesn'?t|wait|hold|later|yet|but|except|unless|change|first|before|reject|rejected|instead)\b/

/**
 * Whether the person's answer to a question about a document approves it: what
 * makes an Inbox answer start the work waiting on that approval with no second
 * step (`settleDocument`). The person said: "If I approve a thing in inbox you
 * are to accept it".
 *
 * Their answer, pressed or typed, by the words it is in: it begins with an
 * approving word ("Approve and start E1", "Yes", "Accept") and nothing in it
 * holds the approval back or turns it into something else ("Approve, but don't
 * start yet", "Yes, change the name first"). A rule and not a judge, and it may
 * only err towards not approving: an answer it does not read as one is still
 * recorded as their decision, and the orchestrator approves it on their line.
 */
export function approvesDocument(answer: string): boolean {
  const words = answer.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim()
  return APPROVING.test(words) && !HOLDING.test(words)
}

/**
 * The tasks whose document the person has approved, and how: what queued work
 * that waits on an approval (`after` with `approved`) waits for.
 *
 * Read off `documentsIn`, its task's newest document, so the queue and the
 * list of what is waiting can never disagree about whether one was approved:
 * handed over again is asked again, and finishing the run that was answered
 * keeps the answer — so work that waits on the task finishing *and* on the
 * approval starts on whichever comes second. Only a triage that says
 * `approved` approves: a decision written as anything else — "asked them
 * which", "they want X changed" — is a decision that it is not, yet.
 */
export function approvedFrom(events: readonly TadeEvent[]): Map<string, Triage> {
  const newest = new Map<string, Document>()
  for (const one of documentsIn(events)) {
    const was = newest.get(one.task)
    if (!was || when(one.at) >= when(was.at)) newest.set(one.task, one)
  }
  const out = new Map<string, Triage>()
  for (const [task, one] of newest) if (one.triaged?.approved) out.set(task, one.triaged)
  return out
}

/** A document with nothing come of it yet, as a line about it first says. */
function fresh(task: string, path: string, at: string): Document {
  return {
    task,
    path,
    state: 'written',
    summary: '',
    at,
    asked: '',
    finished: true,
    removedAt: null,
    missing: false,
    bytes: null,
    followed: [],
    reused: false,
    triaged: null,
    deleted: null,
  }
}

/** A document the cleanup may take, and the sentence it is taken with. */
export interface Compactable {
  document: Document
  because: string
  /** The copies kept of it at each handoff, which go with it; absent where none were counted. */
  versions?: { count: number; bytes: number }
}

/**
 * The documents a cleanup may delete unasked, oldest first, each with why.
 *
 * **Only ever one somebody decided about.** A document is deleted unasked only
 * where all of these hold, and each is a reason one is kept:
 *
 * - its file is there (`written`) — nothing else has anything to delete;
 * - somebody triaged it, `keep` or longer ago — **an undecided one is never
 *   cleaned up**, however old, because a document nobody has read is exactly
 *   the thing this folder exists to keep (and a person can still delete one,
 *   by asking: that is `deleteDocument`, not this);
 * - every task queued off it has finished or been removed — work still under
 *   way may be reading it;
 * - its own task has not been started again since it last finished — an agent
 *   picked back up may be rewriting it.
 *
 * Aged against the decision and never the writing, for the reason `removedAt`
 * is kept apart from `at`: a document read and settled yesterday has been
 * settled for a day, however long ago it was written.
 *
 * Pure, and takes `now`: the clock is the caller's.
 */
export function documentsToCompact(
  events: readonly TadeEvent[],
  now: number,
  keep: number,
): Compactable[] {
  /** The last thing that happened to each task's run: started, finished or removed. */
  const last = new Map<string, string>()
  for (const event of events) {
    if (!event.task) continue
    if (
      event.type === 'run_started' ||
      event.type === 'task_done' ||
      event.type === 'task_removed'
    ) {
      last.set(event.task, event.type)
    }
  }
  const finished = (task: string): boolean => {
    const was = last.get(task)
    return was === 'task_done' || was === 'task_removed'
  }
  const out: Compactable[] = []
  for (const one of documentsIn(events)) {
    if (one.state !== 'written' || !one.triaged) continue
    const age = now - when(one.triaged.at)
    if (age < keep) continue
    if (!one.followed.every(finished)) continue
    if (last.get(one.task) === 'run_started') continue
    const days = Math.floor(age / 86_400_000)
    out.push({
      document: one,
      because: `${one.triaged.by} decided about it ${days} day${days === 1 ? '' : 's'} ago (${one.triaged.decided})${
        one.followed.length > 0 ? ', and everything queued off it has finished' : ''
      }`,
    })
  }
  return out
}

/**
 * How long a document whose file is gone stays worth mentioning.
 *
 * The same three days the briefing calls stale, and applied to **nothing
 * else** — see `waitingDocuments`.
 */
const GONE_STALE = 3 * 86_400_000

/**
 * The documents still waiting on somebody, oldest first.
 *
 * **Time may only ever retire what cannot be acted on.** A document whose file
 * is there can still be read, so it never ages out — not after three days, not
 * after three weeks, and a window left open for a fortnight is not a window
 * that forgot. One whose task was removed cannot be read by anybody ever
 * again, so there is nothing to do about it but note it, and that may age out.
 *
 * What bounds this list is therefore **decisions and not the clock**: anything
 * resolved — queued off, picked back up, or triaged — leaves it at once. The
 * version of this that bounded it by three days lost a document nobody had
 * read on the fourth morning, without a word.
 */
export function waitingDocuments(documents: readonly Document[], now: number): Document[] {
  return documents.filter((one) => {
    // **`reused` is said beside one and never clears it.** Work made that
    // waits on it is somebody acting; a decision written down is somebody
    // deciding. Its agent being started again is neither — `run_started` also
    // fires for a window reopening what it left running, a harness changed
    // under it and a model picked, and a list whose whole purpose is that a
    // document is not lost may not be emptied by a relaunch. Started again
    // *and told something* (`resumed`) is somebody acting, and clears it.
    if (one.triaged || one.followed.length > 0 || one.resumed) return false
    // Somebody deleted it, which is a decision about it too.
    if (one.state === 'deleted') return false
    if (one.state !== 'gone') return true
    return when(one.removedAt ?? one.at) >= now - GONE_STALE
  })
}

/**
 * What a task produced and what has come of it, as a clause after its own
 * name: "produced …/tasks/audit/scope.md, and nothing has been done about it
 * yet".
 *
 * One wording, said by the news the moment a task finishes and by the briefing
 * a window later, because two descriptions of one fact drift apart.
 */
export function producedClause(one: {
  path: string
  state?: DocumentState
  missing?: boolean
  bytes?: number | null
  followed?: readonly string[]
  reused?: boolean
  resumed?: boolean
  lost?: 'file' | 'project'
  answered?: { words: string } | undefined
  triaged?: Triage | null
  deleted?: Deletion | null
  /** What its agent asked the person when it handed it over. */
  asked?: string
}): string {
  if (one.state === 'deleted') {
    const by = one.deleted?.by ?? 'somebody'
    const why = one.deleted?.why ? `: ${one.deleted.why}` : ''
    return `produced ${one.path}, and ${by} deleted it${why}`
  }
  if (one.state === 'gone' && one.lost) {
    const how =
      one.lost === 'project'
        ? "its project's folder in Tade's home was removed"
        : 'its file was deleted outside Tade'
    return `produced ${one.path}, and ${how}, so it cannot be read — ${actedOnSays(one)}`
  }
  if (one.state === 'gone') {
    return one.missing
      ? `said it would produce ${one.path}, and the task was removed`
      : `produced ${one.path}, and it was removed with its task — ${actedOnSays(one)}`
  }
  if (one.missing) return `said it would produce ${one.path} and did not write it`
  // What it asked is said until somebody has answered it, in its agent's own
  // words: the question is the thing the person is being asked to decide.
  const asked = one.asked?.trim() && !one.triaged ? `; its agent asks: ${one.asked.trim()}` : ''
  // Their answer, until whoever acts on it records the decision.
  const answered =
    one.answered && !one.triaged
      ? `; the person answered it in the Inbox: "${one.answered.words}" — act on that and record it with tade_document_triage`
      : ''
  return `produced ${one.path}${documentSize(one.bytes)}, and ${actedOnSays(one)}${asked}${answered}`
}

/**
 * How big it was, as a clause, or nothing where nothing could look.
 *
 * Exported because the window says it too, in front of somebody about to
 * destroy one: two wordings of the same number would disagree about when a
 * document is big enough to mention.
 */
export function documentSize(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || bytes < 0) return ''
  if (bytes === 0) return ' (empty)'
  return bytes < 10_240 ? ` (${bytes} bytes)` : ` (${Math.round(bytes / 1024)} KB)`
}

/**
 * The documents waiting on somebody, as lines to read and act on.
 *
 * **Paths and never contents**, which is the whole of why this is a wording and
 * not a payload: what a document says is read from the file by whoever will act
 * on it, so it arrives as material under the rule about what an agent reads,
 * and never as the answer to a Tade tool — the one voice there is no reason to
 * doubt. The size is said so a huge one can be declined before it is opened.
 *
 * Here beside `producedClause` for the reason that clause is here: one wording,
 * said by the briefing, the window and the tool alike.
 */
export function documentsWaitingSays(documents: readonly Document[], now: number): string {
  const waiting = waitingDocuments(documents, now)
  if (waiting.length === 0) {
    return 'No documents are waiting: every one a task produced has been decided about.'
  }
  return [
    'Documents tasks produced that nobody has decided about yet. Read each file before you say anything about it — you have a path, not a summary — then say what follows and record it with tade_document_triage. Deciding that nothing should follow is an answer, and one whose file is gone is closed the same way. Work you queue from one names its task in follows.',
    ...waiting.map((one) => `  ${one.task} ${producedClause(one)}`),
  ].join('\n')
}

/**
 * Every document tasks produced, oldest first, as lines: the waiting ones and
 * the decided, the kept and the deleted, each with what has come of it.
 */
export function everyDocumentSays(documents: readonly Document[]): string {
  if (documents.length === 0) return 'No task has produced a document yet.'
  return [
    'Every document tasks produced, oldest first. They are kept in Tade’s home after their tasks are removed, until somebody deletes one or a cleanup takes one that was decided about:',
    ...documents.map((one) => `  ${one.task} ${producedClause(one)}`),
  ].join('\n')
}

/** What a cleanup would take, or took, as lines: each one and why. */
export function compactedSays(taken: readonly Compactable[], done: boolean): string {
  if (taken.length === 0) {
    return 'Nothing to clean up: every document is either undecided, still recent, or still being worked from.'
  }
  return [
    done
      ? `Deleted ${taken.length} document${taken.length === 1 ? '' : 's'}, each written down in the journal:`
      : `A cleanup would delete ${taken.length} document${taken.length === 1 ? '' : 's'} — nothing has been deleted yet:`,
    ...taken.map(
      ({ document, because, versions }) =>
        `  ${document.task} ${document.path}${versionsSaid(versions)} — ${because}`,
    ),
  ].join('\n')
}

/** The versions that go with one, as a clause, or nothing where there are none. */
function versionsSaid(versions: Compactable['versions']): string {
  if (versions === undefined || versions.count === 0) return ''
  return ` and ${versions.count} kept version${versions.count === 1 ? '' : 's'} of it${documentSize(versions.bytes)}`
}

/** What was written down about one, as the answer to having written it. */
export function triagedSays(one: Document): string {
  if (one.triaged?.approved) {
    return `Written down: the person approved what ${one.task} produced — ${one.triaged.decided}. It is no longer listed as waiting, and queued work waiting on that approval starts by itself once ${one.task} has finished.`
  }
  return `Written down: ${one.task} — ${one.triaged?.decided ?? ''}. It is no longer listed as waiting.`
}

/** What has been done about a document since its task finished, in one clause. */
export function actedOnSays(one: {
  followed?: readonly string[]
  reused?: boolean
  resumed?: boolean
  triaged?: Triage | null
}): string {
  const followed = one.followed ?? []
  const parts: string[] = []
  if (followed.length > 0) {
    parts.push(`${followed.join(', ')} ${followed.length === 1 ? 'was' : 'were'} queued off it`)
  }
  if (one.resumed) parts.push('its own agent was told to carry on')
  else if (one.reused) parts.push('its own agent was started again')
  // Last, and in their own words: whatever else happened, what somebody
  // decided is the thing worth reading, and it is never reworded.
  if (one.triaged) {
    const how = one.triaged.approved ? 'approved it' : 'decided'
    parts.push(`${one.triaged.by} read it and ${how}: ${one.triaged.decided}`)
  }
  return parts.length === 0 ? 'nothing has been done about it yet' : parts.join(', and ')
}

/**
 * What identifies one document: its task and its path, together.
 *
 * A separator that cannot occur in either, written as an escape rather than
 * typed, because a literal NUL in a source file makes the file binary — `file`
 * reports it as data and `grep` goes silently blind on it.
 */
function keyOf(task: string, path: string): string {
  return `${task}\u0000${path}`
}

/** A detail value as the string it is meant to be, trimmed; empty for anything else. */
function said(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** A journal timestamp as a moment; an unreadable one counts as the epoch rather than NaN. */
function when(ts: string): number {
  const at = Date.parse(ts)
  return Number.isNaN(at) ? 0 : at
}
