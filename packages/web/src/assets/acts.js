// What the page offers on one task, and what it sends — the decisions, pure.
//
// **Its own file, and the split is the point.** Everything here is a function
// of a row and what this device may ask for: which controls to draw, what each one
// sends, and what to do with the answer. `controls.js` turns these into nodes
// and listeners. That is what makes the page's own rules testable at all —
// there is no DOM in this repository's `lib` and no jsdom in its lockfile, so
// a rule that lived inside a listener could only be checked in a real browser
// (`scripts/browser-desk.ts`), and that harness is `unrun` on a machine with none.
//
// The three rules that break things quietly:
//
// - **A control nothing could carry out is absent, never disabled.** The row
//   says what may be asked of it and what may not with the reason (`can`,
//   `cannot`), so a harness that cannot take a message, an agent that is not
//   running and work that is already finished each turn a control off *and*
//   say why. A disabled button invites a tap and then says nothing.
// - **What was typed survives a refusal.** A `409` is the world having moved,
//   not a reason to throw somebody's paragraph away: only a `200` clears a
//   box. That is one line (`afterAnswer`) and it is the line somebody would
//   write the other way round.
// - **What this device may ask for is a drawing hint and never an authority.**
//   It is read off this device's own session (`actsOf`); the machine re-asks
//   the setting, the origin, the passkey and the state at the act. A page that lied here would get a
//   `403`, which is the right way round.

import { troubleOf } from './trouble.js'

/**
 * What kind of act each verb is (`SCOPES`), as the page's copy of `VERBS`.
 *
 * Two copies of one rule, for the reason `live.js` and `glyphs.js` have two:
 * a browser cannot import a `.ts` file and there is no build step.
 * `test/acts-client.test.ts` runs the verb table through both and asserts they
 * agree, so a verb filed under another kind makes the test fail rather than
 * making the page draw a button that is refused.
 */
export const NEEDS = {
  park: 'steer',
  answer: 'steer',
  steer: 'steer',
  hurry: 'steer',
  review: 'steer',
  annotate: 'steer',
  queue: 'steer',
  done: 'steer',
  // The lifecycle.
  stop: 'agents',
  close: 'projects',
  // The rest of an agent's own menu.
  start: 'agents',
  remove: 'agents',
  rename: 'agents',
  model: 'agents',
  thinking: 'agents',
  account: 'agents',
  budget: 'agents',
  // The Desk's project screen and Queue.
  place: 'steer',
  add: 'agents',
  queues: 'steer',
  clock: 'steer',
  decide: 'steer',
  check: 'agents',
  overrule: 'projects',
  merge: 'projects',
  comment: 'projects',
  save: 'projects',
  // The plain screens'.
  set: 'projects',
  note: 'steer',
  tool: 'projects',
  connect: 'projects',
  update: 'projects',
  reload: 'projects',
  chat: 'agents',
  open: 'projects',
  enable: 'projects',
  agent: 'agents',
  timer: 'agents',
  retell: 'agents',
  branch: 'agents',
  // The presses a device was missing.
  proposal: 'steer',
  finished: 'agents',
  quit: 'agents',
  schedule: 'agents',
  hush: 'steer',
  where: 'projects',
  discard: 'projects',
  server: 'projects',
  run: 'projects',
  push: 'projects',
  approve: 'projects',
  resolve: 'projects',
  // The Ledger's Inbox rows.
  question: 'steer',
  later: 'steer',
  seen: 'steer',
  dismiss: 'steer',
  todo: 'steer',
  todoadd: 'steer',
  todochange: 'steer',
  hand: 'steer',
  leftovers: 'steer',
  // The Threads place's (`verbs-threads.ts`).
  thread: 'steer',
  channel: 'steer',
  threadagent: 'agents',
  channelmodel: 'projects',
  channelanswers: 'projects',
  // Settings' Accounts, Projects and Groups from a device (`verbs-cards.ts`): the config's, as `set` is.
  accounts: 'projects',
  projects: 'projects',
}

/**
 * Which kinds of act this device's own session may ask for.
 *
 * Every paired device is the person's own and may ask for every one — except
 * one paired in the clear (`you.clear`), which reads and never acts, and the
 * page before it knows who it is. Out of `/api/devices`, which is the same
 * record the machine re-checks; a control nothing could carry out is
 * **absent** rather than present and refused.
 */
export function actsOf(session) {
  const acts = session !== null && session !== undefined && session.clear !== true
  return {
    steer: acts,
    ask: acts,
    agents: acts,
    projects: acts,
  }
}

/** Whether this session may draw the owner-only Reload control. */
export function reloadAllowed(session) {
  const acts = session !== null && session !== undefined && session.clear !== true
  // A server names its owner; a member, admin or viewer is a guest for this
  // verb. Local sessions name no role because every paired device is owner there.
  const owner =
    session?.owner === true ||
    (session?.owner === undefined && (session?.role === undefined || session.role === 'owner'))
  return acts && owner
}

/** What stopping the turn sends: the same four fields, minus the words. */
export function stopBody(talk, key, rev) {
  return { was: talk?.rev ?? '', key, rev }
}

/**
 * One verb's standing on one row: whether to draw it, and what to say.
 *
 * Three answers and not two, because the third is the one a person acts on:
 *
 * - `off` — this device cannot act at all (paired in the clear, or not known
 *   yet). **Nothing is drawn**, not even a reason.
 * - `no` — it may, and the thing is not possible. The control is
 *   absent and the row's own `why` is drawn, because *this harness has no way
 *   to take a message mid-turn* is a sentence somebody wrote and an absence is
 *   not.
 * - `yes` — drawn, with `how` beside it where it would not happen now.
 */
export function standingOf(verb, row, acts) {
  const needs = NEEDS[verb]
  if (needs === undefined || acts[needs] !== true) return { kind: 'off', why: '' }
  const can = (row?.can ?? []).find((one) => one.verb === verb)
  if (can !== undefined) return { kind: 'yes', how: can.how ?? 'now', why: '' }
  const cannot = (row?.cannot ?? []).find((one) => one.verb === verb)
  return { kind: 'no', why: cannot?.why ?? '' }
}

/** What is said where a command cannot be allowed from here (`NOT_WHOLE`, `errors.ts`). */
export const NOT_WHOLE = 'Not all of it is shown here. Allow it at the machine.'

/** Whether the whole of what a task wants to run is here to be read (`sentWhole`, `whole.ts`). */
export function shownWhole(task) {
  const command = task?.approval?.command ?? null
  return command !== null && command.text.trim() !== '' && command.notShown === 0
}

/**
 * What one act sends: the four fields every verb carries, plus its own.
 *
 * `was` is the row's own revision — **what the screen said, echoed back** — so
 * an act against a world that has moved is a `409` that redraws the truth
 * rather than a button that undoes somebody's decision. The key is the
 * caller's, minted once per press and kept across a retry.
 */
export function bodyFor(verb, row, key, rev, typed) {
  // A project verb's target is the project, and its revision the project's own.
  if (verb === 'close') return { project: row.name, was: row.rev, key, rev, confirm: true }
  const whole = { project: row.name, key, rev }
  if (verb === 'add') return { ...whole, was: row.rev, words: typed.words ?? '' }
  if (verb === 'queues') return { ...whole, was: row.desk?.queue?.rev ?? '', change: typed.change }
  if (verb === 'clock') {
    return { ...whole, was: typed.clock.rev, clock: typed.clock.id, change: typed.change }
  }
  if (verb === 'timer') {
    const { clock, change, name } = typed
    return { ...whole, was: clock.timer ?? '', clock: clock.id, change, name: name ?? '' }
  }
  if (verb === 'decide') {
    const { doc, decision, said } = typed
    return { ...whole, was: doc.rev, task: doc.task, name: doc.name, decision, said: said ?? '' }
  }
  if (verb === 'check') return { ...whole, was: typed.tree.rev, task: typed.tree.task }
  if (verb === 'approve') {
    return { ...whole, was: typed.review.rev, review: typed.review.number, confirm: true }
  }
  if (verb === 'resolve') {
    const { review, thread } = typed
    return { ...whole, was: thread.rev, review, thread: thread.id }
  }
  if (verb === 'where') {
    const { tree, check, here } = typed
    return { ...whole, was: tree.rev, task: tree.task, check, here: here === true }
  }
  if (verb === 'discard') {
    const { doc, why } = typed
    const asked = { was: doc.rev, task: doc.task, name: doc.name, why: why ?? '' }
    return { ...whole, ...asked, confirm: true }
  }
  if (verb === 'overrule') {
    const { tree, scope, hours, reason } = typed
    return { ...whole, was: tree.rev, task: tree.task, scope, hours, reason }
  }
  if (verb === 'merge') {
    return { ...whole, was: typed.review.rev, review: typed.review.number, confirm: true }
  }
  const every = { task: row.id, was: row.rev, key, rev }
  // Queued work, retold from its menu: about its project, and its revision is
  // the queued work's own (`queuedRev`), which the menu item carries.
  if (verb === 'retell') {
    const project = row.id.slice(0, row.id.indexOf('/'))
    const { was, change, words } = typed
    return { project, was: was ?? '', key, rev, task: row.id, change, words: words ?? '' }
  }
  switch (verb) {
    case 'park':
      return { ...every, parked: !row.parked }
    case 'answer':
      return {
        ...every,
        approval: row.approval?.id ?? '',
        allow: typed.allow === true,
        ...(typed.keep ? { keep: typed.keep } : {}),
      }
    case 'steer':
      return {
        ...every,
        said: typed.said ?? '',
        ...(typed.now === true ? { now: true } : {}),
        ...(typed.files?.length > 0 ? { files: typed.files } : {}),
      }
    case 'review':
      return { ...every, comments: typed.comments ?? [] }
    case 'annotate':
      return { ...every, name: typed.name, written: typed.written, passages: typed.passages }
    case 'start':
      // A fresh conversation starts on what its task already says: no size with it.
      if (typed.fresh === 'true') return { ...every, fresh: true }
      return typed.size === undefined ? every : { ...every, size: typed.size }
    case 'budget':
      return typed.calls === 'true' ? { ...every, calls: true } : every
    case 'queue':
      return {
        ...every,
        change: typed.change ?? 'pause',
        ...(typed.size === undefined ? {} : { size: typed.size }),
      }
    case 'place':
      return { ...every, from: typed.from, before: typed.before }
    case 'done':
      return { ...every, confirm: true, summary: typed.summary ?? '' }
    case 'stop':
    case 'remove':
      return { ...every, confirm: true }
    case 'rename':
      return { ...every, title: typed.title ?? '' }
    case 'model':
      return { ...every, model: typed.choice ?? '' }
    case 'thinking':
      return { ...every, level: typed.choice ?? '' }
    case 'account':
      return { ...every, account: typed.choice ?? '' }
    default:
      return every
  }
}

/**
 * What to do with an answer: what to say, and whether to clear the box.
 *
 * **Only a `200` clears it**, which is the whole of this function and the line
 * somebody would write the other way round. A `409` means the world moved
 * under the screen — the next frame already carries what is true — and
 * throwing away the paragraph somebody typed on a phone because of it is the
 * one failure they cannot undo. `said` is Tade's own sentence either way: the
 * server's for a success, the refusal's for everything else.
 */
export function afterAnswer(answer, sentence) {
  const ok = answer?.status === 200
  return {
    ok,
    clear: ok,
    said: ok ? (answer.body?.said ?? 'done') : sentence,
    // A refusal the page cannot do anything about but say. `gone` and `stale`
    // are the two it should not apologise for, so they are named rather than
    // lumped in with a failure.
    moved: answer?.body?.error === 'gone' || answer?.body?.error === 'stale',
    // What went wrong and what to do, for a refusal that is trouble (`trouble.js`);
    // null for a success and for the world having moved, which is news, not trouble.
    trouble:
      ok || ['gone', 'stale', 'there'].includes(answer?.body?.error) ? null : troubleOf(answer),
  }
}

/**
 * Whether a press may need asking again before it happens: only where the
 * window asks. It stops an agent, marks one finished and closes a project in
 * one keypress, so the page does in one press; removing an agent asks there
 * only where it would lose something (`removeAsks`), and the page by the same
 * rule (`agent-menu.js`). The schema's own `confirm` literal is the other half
 * and neither stands in for the other: this is what stops a mis-tap, and the
 * literal is what stops a body that means *do not*.
 */
export function confirms(verb) {
  return verb === 'remove'
}
