import { parseConfig, settingsOf } from '@tade/core'
import type { FoundNow } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { type Machine, NO_DETAIL, type RemoteAgent } from '../../src/machines.ts'
import type { AgentPane } from '../../src/model.ts'
import {
  foundNotices,
  inboxRing,
  Notices,
  notifies,
  notifySequence,
  wanting,
  wantingThere,
} from '../../src/wire/notify.ts'
import { Repaint } from '../../src/wire/paint.ts'
import { FakeTerminal } from './harness.ts'

// A desktop notification (OSC 777) when an agent starts wanting you while the
// window is behind something else: once per agent per wait, only where the
// terminal is declared to show one, and only while the setting is on.

const pane = (over: Partial<AgentPane> = {}): AgentPane => ({
  task: 'tade/stripe-v15',
  project: 'checkout',
  name: 'stripe-v15',
  title: null,
  branch: '',
  lane: null,
  state: 'working',
  waiting: false,
  approval: null,
  lanes: [],
  ...over,
})

const asking = (over: Partial<AgentPane> = {}) =>
  pane({ approval: { tool: 'bash', summary: 'npm i stripe@15' }, ...over })

/** The notifications written, as `[title, body]`. */
function said(written: readonly string[]): string[][] {
  return written.map((one) => {
    expect(one.startsWith('\x1b]777;notify;')).toBe(true)
    expect(one.endsWith('\x07')).toBe(true)
    const [title = '', ...body] = one.slice('\x1b]777;notify;'.length, -1).split(';')
    return [title, body.join(';')]
  })
}

function watching(at: { away: boolean; wanted: boolean; macPosts?: boolean }) {
  const written: string[] = []
  const notices = new Notices({
    away: () => at.away,
    wanted: () => at.wanted,
    macPosts: () => at.macPosts === true,
    write: (sequence) => written.push(sequence),
  })
  return { notices, written }
}

describe('which terminals are told', () => {
  it('is Ghostty, and nothing guessed', () => {
    expect(notifies({ TERM_PROGRAM: 'ghostty' })).toBe(true)
    for (const program of ['Apple_Terminal', 'iTerm.app', 'WezTerm', 'vscode', undefined]) {
      expect(notifies({ TERM_PROGRAM: program })).toBe(false)
    }
  })
})

describe('the sequence', () => {
  it('is OSC 777 notify with a title and a body, ended by BEL', () => {
    expect(notifySequence('Tade · x wants you', 'approve: ls — app')).toBe(
      '\x1b]777;notify;Tade · x wants you;approve: ls — app\x07',
    )
  })

  it('carries no control and no separator from what an agent wrote', () => {
    // A command summary is an agent's words: an ESC or BEL in it would end the
    // sequence early and the rest would reach the screen as keys of its own.
    const written = notifySequence('a;b\x07c', 'rm -rf x; echo \x1b]0;owned\x07 done\nnext')
    // `printable` shows a control as a mark rather than hiding that there was one.
    expect(said([written])).toEqual([['a,b␛c', 'rm -rf x, echo ␛ done next']])
    for (const control of ['\x07', '\x1b', '\n']) {
      expect(written.slice(1, -1)).not.toContain(control)
    }
  })

  it('cuts a long one rather than handing the terminal all of it', () => {
    const [[title, body]] = said([notifySequence('t'.repeat(500), 'b'.repeat(500))]) as [string[]]
    expect(title).toHaveLength(80)
    expect(title?.endsWith('…')).toBe(true)
    expect(body).toHaveLength(160)
  })
})

describe('what it says', () => {
  it('names the agent, why it wants you and where', () => {
    expect(wanting([asking()])).toEqual([
      {
        task: 'tade/stripe-v15',
        title: 'stripe-v15 · checkout',
        body: '[Approve] npm i stripe@15',
      },
    ])
  })

  it('says only the tool where another machine did not send the command', () => {
    const [one] = wanting([
      pane({ approval: { tool: 'bash', summary: 'bash', notSent: true }, title: 'Stripe v15' }),
    ])
    expect(one?.title).toBe('Stripe v15 · checkout')
    expect(one?.body).toBe('[Approve] bash')
  })

  it('says why queued work is held, and a question as status says it', () => {
    const held = pane({
      queued: {
        state: { kind: 'held', on: null, because: 'what it waits on failed' },
        after: [],
        prompt: '',
        touches: [],
        at: null,
      },
    })
    const asked = pane({ task: 'tade/q', state: 'blocked', reason: 'asked a question' })
    expect(wanting([held, asked]).map((one) => one.body)).toEqual([
      '[Held] what it waits on failed',
      '[Question] asked a question',
    ])
  })

  it('puts a real approval before a lane question, and does not read a command as one', () => {
    const lane = 'wants approval: a question in its lane: Which plan?'
    const approval = pane({
      task: 'tade/approval',
      state: 'blocked',
      reason: lane,
      approval: { tool: 'bash', summary: 'npm i' },
    })
    const asked = pane({ task: 'tade/q', state: 'blocked', reason: lane })
    const grep = pane({
      task: 'tade/grep',
      state: 'blocked',
      reason: 'wants approval: grep question notes.md',
    })
    expect(wanting([approval, asked, grep]).map((one) => one.body)).toEqual([
      '[Approve] npm i',
      `[Question] ${lane}`,
      '[Approve] wants approval: grep question notes.md',
    ])
  })

  it('leaves out every agent that does not want you', () => {
    const states: AgentPane['state'][] = ['working', 'failed', 'parked', 'merged']
    expect(wanting(states.map((state) => pane({ state })))).toEqual([])
  })
})

describe('once per agent per wait', () => {
  it('says a wait that begins while the window is behind something', () => {
    const at = { away: true, wanted: true }
    const { notices, written } = watching(at)
    notices.look([pane()])
    notices.look([asking()])
    expect(said(written)).toEqual([['stripe-v15 · checkout', '[Approve] npm i stripe@15']])
  })

  it('says it once however long the agent goes on waiting', () => {
    const { notices, written } = watching({ away: true, wanted: true })
    notices.look([pane()])
    for (let look = 0; look < 10; look += 1) notices.look([asking()])
    expect(written).toHaveLength(1)
  })

  it('says it again when the agent was answered and then waits again', () => {
    const { notices, written } = watching({ away: true, wanted: true })
    notices.look([pane()])
    notices.look([asking()])
    notices.look([pane()])
    notices.look([asking({ approval: { tool: 'bash', summary: 'pnpm test' } })])
    expect(said(written).map(([, body]) => body)).toEqual([
      '[Approve] npm i stripe@15',
      '[Approve] pnpm test',
    ])
  })

  it('says each agent that starts waiting, and none that already was', () => {
    const { notices, written } = watching({ away: true, wanted: true })
    const other = (over: Partial<AgentPane> = {}) =>
      pane({ task: 'tade/docs', name: 'docs', ...over })
    notices.look([asking(), other(), pane({ task: 'tade/third', name: 'third' })])
    notices.look([
      asking(),
      other({ waiting: true, reason: 'asked a question' }),
      pane({ task: 'tade/third', name: 'third', state: 'blocked', reason: 'needs input' }),
    ])
    expect(said(written).map(([title]) => title)).toEqual(['docs · checkout', 'third · checkout'])
  })

  it('says nothing for what was already waiting when the window opened', () => {
    const { notices, written } = watching({ away: true, wanted: true })
    notices.look([asking()])
    notices.look([asking()])
    expect(written).toEqual([])
  })

  it('says nothing while you have the window, and nothing late when you leave it', () => {
    const at = { away: false, wanted: true }
    const { notices, written } = watching(at)
    notices.look([pane()])
    notices.look([asking()])
    at.away = true
    notices.look([asking()])
    expect(written).toEqual([])
  })

  it('says nothing while the setting is off, and nothing late when it is turned on', () => {
    const at = { away: true, wanted: false }
    const { notices, written } = watching(at)
    notices.look([pane()])
    notices.look([asking()])
    at.wanted = true
    notices.look([asking()])
    expect(written).toEqual([])
  })
})

describe('the Mac app paired here', () => {
  it('says nothing while the Mac app posts its own, and says again once it is gone', () => {
    // The Mac app holds a socket that said `notices`: it is told the same moment, and answers in place.
    const at = { away: true, wanted: true, macPosts: true }
    const { notices, written } = watching(at)
    notices.look([pane()])
    notices.look([asking()])
    expect(written).toEqual([])
    // Gone: the next wait is the terminal's to say again, and the one the Mac app had is not said late.
    at.macPosts = false
    notices.look([asking()])
    expect(written).toEqual([])
    notices.look([pane()])
    notices.look([asking()])
    expect(said(written)).toEqual([['stripe-v15 · checkout', '[Approve] npm i stripe@15']])
  })

  it('leaves the Inbox ring its bell, and no notice', () => {
    const one = {
      key: 'asked:q1',
      kind: 'asked',
      says: 'Which route?',
      project: 'app',
      task: null,
      asked: 'q1',
    } as never
    expect(inboxRing([one], { away: true, notifies: true, macPosts: true })).toEqual(['\x07'])
    expect(inboxRing([one], { away: true, notifies: true, macPosts: false })[0]).toContain(
      '777;notify',
    )
  })

  it('rings with the question alone, and a document by its name and never where it is', () => {
    const at = '/Users/me/.tade/projects/app/documents/mock/mock.html'
    const one = {
      key: 'asked:q1',
      kind: 'asked',
      says: `Ready: ${at}. Which?`,
      project: 'app',
      task: 'app/mock',
      asked: 'q1',
    }
    const rung = (over: object) =>
      inboxRing([{ ...one, ...over } as never], { away: true, notifies: true, macPosts: false })[0]
    expect(rung({ asks: 'Which?' })).toContain('notify;mock · app;[Question] Which?\x07')
    expect(rung({ asks: 'Which?' })).not.toContain('Ready')
    expect(rung({})).toContain('[Question] Ready: mock.html. Which?')
  })
})

describe('every linked machine', () => {
  const agent = (id: string, mark: RemoteAgent['mark'], reason = ''): RemoteAgent => ({
    id,
    name: id,
    title: null,
    mark,
    counts: mark,
    queued: false,
    reason,
    movedAt: 0,
    rev: 'r1',
    parked: false,
    can: [],
    cannot: [],
  })
  const vps = (agents: RemoteAgent[], over: Partial<Machine> = {}): Machine => ({
    name: 'vps',
    link: 'live',
    rev: 1,
    said: null,
    asOf: 0,
    heard: true,
    projects: [{ name: 'tade', title: null, more: 0, rev: 'p1', can: [], cannot: [], agents }],
    talk: null,
    detail: NO_DETAIL,
    ...over,
  })

  it('says an agent there that starts wanting you, named with its machine', () => {
    const { notices, written } = watching({ away: true, wanted: true })
    notices.look([pane()], [vps([agent('door', 'working')])])
    notices.look([pane()], [vps([agent('door', 'needs-you', 'asked a question')])])
    expect(said(written)).toEqual([['door · tade on vps', '[Question] asked a question']])
  })

  it('says it once, and never mistakes it for an agent here', () => {
    const { notices, written } = watching({ away: true, wanted: true })
    // An agent here and one there by the same name are two agents.
    const here = pane({ task: 'door', name: 'door' })
    notices.look([here], [vps([agent('door', 'working')])])
    for (let look = 0; look < 5; look += 1)
      notices.look([here], [vps([agent('door', 'needs-you')])])
    notices.look([asking({ task: 'door', name: 'door' })], [vps([agent('door', 'needs-you')])])
    expect(said(written).map(([title]) => title)).toEqual(['door · tade on vps', 'door · checkout'])
  })

  it('says nothing for what was waiting there when the link first said anything', () => {
    const { notices, written } = watching({ away: true, wanted: true })
    notices.look([pane()], [vps([], { heard: false })])
    notices.look([pane()], [vps([agent('door', 'needs-you')])])
    notices.look([pane()], [vps([agent('door', 'needs-you')])])
    expect(written).toEqual([])
    expect(wantingThere([vps([agent('door', 'needs-you')], { heard: false })])).toEqual(new Map())
  })

  it('leaves out every agent there that does not want you', () => {
    const marks: RemoteAgent['mark'][] = ['working', 'failed', 'idle', 'stopped', 'done']
    const there = wantingThere([vps(marks.map((mark) => agent(mark, mark)))])
    expect(there.get('vps')).toEqual([])
  })
})

describe('whether the window is behind something', () => {
  function watched() {
    const terminal = new FakeTerminal()
    const repaint = new Repaint()
    repaint.watch(terminal)
    terminal.start(
      () => {},
      () => {},
    )
    return { terminal, repaint }
  }

  it('is never read from silence: a terminal that reports no focus is in front', () => {
    expect(watched().repaint.away()).toBe(false)
  })

  it('is what the terminal last reported, and starting again puts it in front', () => {
    const { terminal, repaint } = watched()
    terminal.press('\x1b[O')
    expect(repaint.away()).toBe(true)
    terminal.press('\x1b[I')
    expect(repaint.away()).toBe(false)
    terminal.press('\x1b[O')
    terminal.start(
      () => {},
      () => {},
    )
    expect(repaint.away()).toBe(false)
  })
})

describe('the setting', () => {
  it('is on unless somebody turned it off, and is a flag', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.surfaces.window.notify).toBe(true)
    const off = parseConfig('surfaces:\n  window:\n    notify: false\n')
    expect(off.ok && off.config.surfaces.window.notify).toBe(false)
    const bad = parseConfig('surfaces:\n  window:\n    notify: sometimes\n')
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.issues[0]?.path).toBe('surfaces.window.notify')
  })

  it('is a row in Settings › Window that applies at once', () => {
    const parsed = parseConfig('surfaces:\n  window:\n    notify: false\n')
    if (!parsed.ok) throw new Error('the config did not parse')
    const row = settingsOf(parsed.config)
      .find((group) => group.id === 'window')
      ?.settings.find((one) => one.path === 'surfaces.window.notify')
    expect(row).toMatchObject({ value: 'off', fallback: 'on', type: { kind: 'flag' }, live: true })
  })
})

describe('what an automation found (THREADS.md §3.8)', () => {
  const finding = (over: Partial<FoundNow> = {}): FoundNow => ({
    key: 'sentry-errors\nSHOP-1A',
    project: 'checkout',
    title: 'TypeError; in checkout',
    proposed: false,
    loud: false,
    ...over,
  })

  it('says nothing of a finding that only tells: its thread counts it, and nothing else', () => {
    const { notices, written } = watching({ away: true, wanted: true })
    notices.look([], [], [])
    notices.look([], [], [finding()])
    expect(written).toEqual([])
    expect(foundNotices([finding()])).toEqual([])
  })

  it('says a finding whose automation is loud, or that proposes work, once each', () => {
    const { notices, written } = watching({ away: true, wanted: true })
    notices.look([], [], [])
    const loud = finding({ loud: true })
    const proposes = finding({ key: 'sentry-errors\nSHOP-1B', proposed: true })
    notices.look([], [], [loud, proposes])
    notices.look([], [], [loud, proposes])
    expect(said(written)).toEqual([
      ['An automation · checkout', '[Proposal] TypeError, in checkout'],
      ['An automation · checkout', '[Proposal] TypeError, in checkout'],
    ])
  })

  it('says nothing found before the first look, or while you are in front of the window', () => {
    const { notices, written } = watching({ away: true, wanted: true })
    notices.look([], [], [finding({ loud: true })])
    expect(written).toEqual([])
    const front = watching({ away: false, wanted: true })
    front.notices.look([], [], [])
    front.notices.look([], [], [finding({ loud: true })])
    expect(front.written).toEqual([])
  })
})
