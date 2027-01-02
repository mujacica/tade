import {
  markOf,
  namedDocuments,
  printable,
  REMINDER_KEY,
  type Waiting,
  type WaitingKind,
} from '@tade/core/pure'
import { type FoundNow, findingLoud } from '@tade/web/noticed'
import type { Machine } from '../machines.ts'
import { type AgentPane, shownName } from '../model.ts'

// A desktop notification when an agent wants you and the window is behind
// something else (OSC 777, rxvt-unicode's `notify`, which Ghostty turns into a
// macOS notice). The phone already gets a push for the same moment; this is
// the Mac you are sitting at, which used to get nothing but a title that
// changed in a tab you were not looking at.
//
// Once per agent per wait: an agent that goes on wanting you is not news a
// second time, and one that is answered and then asks again is. A wait that
// began while you had the window is not news either — you were in front of it
// — and nothing is said for one that was already waiting when the window
// opened, because nothing new happened.
//
// Every machine's agents, not only this one's, as the title counts them
// (`countedThere`): one asking for you on vps wants you as much as one here.
// A linked machine that had not been heard from at the last look only learns
// what is waiting there, as this one does at the first: a link coming up is
// not a wait beginning.
//
// **Steps aside for the Mac app.** Where the Mac app holds a socket on this
// machine's own link and posts its own notices (THREADS.md §6.3, its hello
// said `notices`), it is told the same moment as a notification it can answer
// in place; the terminal saying it too would be one wait said twice. So while
// one is there (`macPosts`), the window says nothing; the bell an Inbox ring
// rings with no notice stays, since it is the window's own sound.
//
// And what an automation found, **only where it is loud** — its automation was
// made loud, or it proposes work — by the one rule a phone's push reads too
// (`findingLoud`). A finding that only tells raises its thread's count and
// nothing else: no notice here, as no push there.

/**
 * Whether the terminal turns `OSC 777 ; notify` into a desktop notification.
 *
 * Declared, never guessed, like `progressShapes`: a terminal that does not
 * know the sequence is supposed to drop it, and not every one does. Ghostty
 * does, and shows it only while it is not the app in front. Others that may
 * (WezTerm, foot, kitty, VTE) are left out until somebody has seen them do it.
 */
export function notifies(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TERM_PROGRAM === 'ghostty'
}

/** Longer than these and a notification cuts it anyway, so the tail goes first. */
const TITLE_ROOM = 80
const BODY_ROOM = 160

/**
 * The text as one line the sequence can carry: what `printable` leaves of it,
 * with any control left over taken out, since this is a string command the
 * terminal reads, and `;` said as `,`, since `;` is what ends the title and a
 * terminal may end the body at one too. A summary is an agent's words, or a
 * command it wants to run, so none of it is trusted to be plain.
 */
function carried(text: string, room: number): string {
  let out = ''
  for (const one of printable(text)) {
    const point = one.codePointAt(0) ?? 0
    out += point < 0x20 || (point >= 0x7f && point < 0xa0) ? ' ' : one === ';' ? ',' : one
  }
  const line = out.replace(/\s+/g, ' ').trim()
  return line.length > room ? `${line.slice(0, room - 1)}…` : line
}

/** The sequence that asks the terminal for a notification, ended by BEL as `progressSequence` is. */
export function notifySequence(title: string, body: string): string {
  return `\x1b]777;notify;${carried(title, TITLE_ROOM)};${carried(body, BODY_ROOM)}\x07`
}

/**
 * The status a notification leads with, in square brackets, by what waits: the
 * same words the phone's, the browser's and the Mac app's lead with (`noticed.ts`).
 */
const STATUS: Readonly<Record<WaitingKind | 'reminder', string>> = {
  asked: 'Question',
  approval: 'Approve',
  document: 'Decide',
  held: 'Held',
  blocked: 'Stopped',
  stuck: 'Failed',
  red: 'Failed',
  proposal: 'Proposal',
  request: 'Request',
  guest: 'Comments',
  reminder: 'Reminder',
}

/** The line: its status, then its words, a document in them by its name and never where it is. */
const led = (kind: keyof typeof STATUS, words: string): string =>
  `[${STATUS[kind]}] ${namedDocuments(words)}`

/** What an agent's reason says it waits with, where that is all there is to go by. */
function kindOfReason(reason: string): WaitingKind {
  if (/^(wants approval|asking to run)/.test(reason)) return 'approval'
  return /\bquestion\b/.test(reason) ? 'asked' : 'blocked'
}

/** What one agent wanting you is said as. */
export interface Notice {
  /** Which agent, unique across machines: its task here, or its machine and its id there. */
  task: string
  title: string
  body: string
}

/** Why it wants you: the status, then the words the sidebar would use. */
function whyOf(pane: AgentPane): string {
  if (pane.approval)
    return led('approval', pane.approval.notSent ? pane.approval.tool : pane.approval.summary)
  if (pane.queued?.state.kind === 'held') return led('held', pane.queued.state.because)
  const reason = pane.reason ?? 'waiting for you'
  return led(kindOfReason(reason), reason)
}

/** Every agent that wants you now, as a notice would say it (`markOf`'s `needs-you`). */
export function wanting(panes: readonly AgentPane[]): Notice[] {
  return panes
    .filter((pane) => markOf(pane) === 'needs-you')
    .map((pane) => ({
      task: pane.task,
      title: `${shownName(pane)} · ${pane.project}`,
      body: whyOf(pane),
    }))
}

/**
 * The loud findings (`findingLoud`) as a notice would say them: what the
 * source called it is outside text, so it goes through `carried` like an
 * agent's words, and the project says where.
 */
export function foundNotices(found: readonly FoundNow[]): Notice[] {
  return found.filter(findingLoud).map((one) => ({
    task: one.key,
    title: `An automation · ${one.project}`,
    body: led('proposal', one.title),
  }))
}

/**
 * Every agent on the linked machines that wants you now, as its project's tab
 * counts it (`remoteStanding`), keyed by machine so each machine's first look
 * is its own. Only machines that have said anything: one never heard from has
 * nothing to say yet.
 */
export function wantingThere(remotes: readonly Machine[]): Map<string, Notice[]> {
  const there = new Map<string, Notice[]>()
  for (const machine of remotes) {
    if (!machine.heard) continue
    const notices: Notice[] = []
    for (const project of machine.projects)
      for (const agent of project.agents)
        if (agent.counts === 'needs-you')
          notices.push({
            // A space is never in a task name, so this is never one of this machine's.
            task: `${machine.name} ${agent.id}`,
            title: `${shownName(agent)} · ${project.title ?? project.name} on ${machine.name}`,
            body: led(kindOfReason(agent.reason), agent.reason || 'waiting for you'),
          })
    there.set(machine.name, notices)
  }
  return there
}

/** What `Notices` needs from the window. */
export interface NoticesDeps {
  /** Whether the terminal has said it lost the keyboard (`Repaint.away`). */
  away(): boolean
  /** Whether the person wants them: `surfaces.window.notify`, read at the moment. */
  wanted(): boolean
  /** Whether the Mac app is told it already, down its open socket (`Away.macPosts`); absent, never. */
  macPosts?(): boolean
  /** Write to the terminal. */
  write(sequence: string): void
}

/**
 * Which waits have been seen, so each is said at most once.
 *
 * Each machine's first look only learns what is already waiting there. After
 * it, an agent that wants you and did not on the look before is a new wait,
 * said if the window is behind something and the setting is on; either way it
 * is then seen, so leaving the window afterwards does not say it late.
 */
export class Notices {
  private readonly deps: NoticesDeps
  /** The agents that wanted you at the last look, by machine (`HERE` for this one); empty before the first. */
  private seen: ReadonlyMap<string, ReadonlySet<string>> = new Map()
  /** Every finding the last look saw, loud or not, by key; null before the first. */
  private foundSeen: ReadonlySet<string> | null = null

  constructor(deps: NoticesDeps) {
    this.deps = deps
  }

  /**
   * Look at this machine's panes and every linked machine's agents (the
   * projects hidden here left out), and what the automations here have found.
   */
  look(
    panes: readonly AgentPane[],
    remotes: readonly Machine[] = [],
    found: readonly FoundNow[] = [],
  ): void {
    const now = new Map<string, Notice[]>([[HERE, wanting(panes)], ...wantingThere(remotes)])
    const before = this.seen
    this.seen = new Map(
      [...now].map(([machine, them]) => [machine, new Set(them.map((one) => one.task))]),
    )
    const foundBefore = this.foundSeen
    this.foundSeen = new Set(found.map((one) => one.key))
    if (!this.deps.away() || !this.deps.wanted() || this.deps.macPosts?.() === true) return
    if (foundBefore !== null) {
      for (const one of foundNotices(found)) {
        if (!foundBefore.has(one.task)) this.deps.write(notifySequence(one.title, one.body))
      }
    }
    for (const [machine, them] of now) {
      const was = before.get(machine)
      if (was === undefined) continue
      for (const one of them) {
        if (!was.has(one.task)) this.deps.write(notifySequence(one.title, one.body))
      }
    }
  }
}

/** This machine's key among the machines seen: no linked machine's name is empty. */
const HERE = ''

/**
 * The kinds an agent's own notice already says (`wanting`: an approval, a
 * hold, an agent stopped for you), so the Inbox does not ring for them twice.
 */
const SAID_BY_NOTICES: ReadonlySet<Waiting['kind']> = new Set(['approval', 'held', 'blocked'])

/**
 * What the terminal is written when something arrives in the Inbox and the
 * level rings (`inboxAttention`'s `ring`), with the window behind something
 * else: a desktop notification for each where the terminal shows one and the
 * person wants them — what an agent's own notice has not said already — and
 * otherwise the terminal's bell, once, which Ghostty, iTerm and Terminal turn
 * into a mark on the tab or a bounce in the dock. Nothing while you are in
 * front of the window: the tile's pulse is there for that.
 */
export function inboxRing(
  ring: readonly Waiting[],
  at: { away: boolean; notifies: boolean; macPosts?: boolean },
): string[] {
  if (ring.length === 0 || !at.away) return []
  // The Mac app says it as a notification it answers in place: the window rings its bell only.
  if (!at.notifies || at.macPosts === true) return ['\x07']
  return ring
    .filter((one) => !SAID_BY_NOTICES.has(one.kind))
    .map((one) => {
      // Who and where, then the status and the question alone, as its card leads with it.
      const who = one.task === null ? 'Tade' : one.task.slice(one.task.indexOf('/') + 1)
      return notifySequence(
        one.project ? `${who} · ${one.project}` : who,
        led(
          one.key.startsWith(REMINDER_KEY) ? 'reminder' : one.asked === null ? one.kind : 'asked',
          one.asks ?? one.says,
        ),
      )
    })
}
