import { describe, expect, it } from 'vitest'
import { machinesSaid } from '../src/inbox.ts'
import { type Machine, type Machines, NO_DETAIL, type RemoteTalk } from '../src/machines.ts'
import {
  escapeMeans,
  initialState,
  notice,
  ORCHESTRATOR_TAB,
  onMachine,
  withTerminals,
} from '../src/model.ts'
import {
  isOrchestratorTab,
  isTalkTab,
  orchestratorTabOf,
  showTalk,
  talkingTo,
  talkSays,
  talkTab,
  talkTabsOf,
  talkTranscript,
} from '../src/talk-tab.ts'
import { saidHereSince } from '../src/wire/server-talk.ts'
import { NOW } from './screens/scenarios/fixtures.ts'

// A linked server's orchestrator, as this window draws it (`talk-tab.ts`):
// its conversation as a transcript, a tab per server wearing what it is doing,
// a line saying where a message typed there stands, and the one line the
// orchestrator here is told about every server with every message. What the
// server sent is read into `RemoteTalk` in `servers.ts`, held in
// `servers.test.ts`.

const TALK: RemoteTalk = {
  lines: [
    { id: 'l0001', at: NOW - 120_000, kind: 'asked', text: 'what is running?' },
    { id: 'l0002', at: NOW - 60_000, kind: 'reply', text: 'first line\nsecond line' },
    { id: 'l0004', at: NOW - 30_000, kind: 'tade', text: 'refunds is done' },
  ],
  rev: 'b0',
  busy: false,
  more: 0,
}

const vps = (over: Partial<Machine> = {}): Machine => ({
  name: 'vps',
  link: 'live',
  rev: 9,
  said: null,
  asOf: NOW,
  heard: true,
  projects: [],
  talk: TALK,
  detail: NO_DETAIL,
  ...over,
})

describe('its conversation', () => {
  it('is drawn as a conversation, oldest first, with what was said about it here among it', () => {
    const transcript = talkTranscript({ ...TALK, busy: true }, [
      { kind: 'problem', text: 'vps refused it', at: NOW - 90_000 },
    ])
    expect(transcript.entries.map((entry) => entry.kind)).toEqual([
      'you',
      'problem',
      'said',
      'tade',
    ])
    expect(transcript.entries[0]).toMatchObject({ kind: 'you', from: 'you' })
    // A turn in flight there is a turn on its tab, from when it was asked.
    expect(transcript.thinking).toBe(NOW - 120_000)
    expect(talkTranscript(TALK, []).thinking).toBeNull()
    expect(talkTranscript(null, []).entries).toEqual([])
  })
})

describe('its tab', () => {
  it('is the orchestrator, wearing what it is doing, and named by its machine for where it is not', () => {
    const machines = (machine: Machine): Machines => ({ here: 'this Mac', remotes: [machine] })
    expect(talkTabsOf(machines(vps()), [], NOW)).toEqual([
      { tab: 'talk:vps', label: 'orchestrator', named: 'vps', mark: '' },
    ])
    expect(talkTabsOf(machines(vps()), ['vps'], NOW)[0]?.label).toBe('orchestrator •')
    expect(talkTabsOf(machines(vps()), ['vps'], NOW)[0]?.named).toBe('vps •')
    expect(talkTabsOf(machines(vps()), ['vps'], NOW)[0]?.mark).toBe('•')
    const busy = vps({ talk: { ...TALK, busy: true } })
    expect(talkTabsOf(machines(busy), ['vps'], NOW)[0]?.label).toMatch(
      /^orchestrator [⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]$/,
    )
    expect(talkTabsOf(machines(vps({ link: 'down' })), [], NOW)[0]?.label).toBe('○ orchestrator')
    expect(talkTabsOf(machines(vps({ link: 'down' })), [], NOW)[0]?.named).toBe('○ vps')
    expect(talkTabsOf(undefined, [], NOW)).toEqual([])
  })

  it('is one of every machine’s orchestrators, this one’s among them', () => {
    expect(orchestratorTabOf(null)).toBe(ORCHESTRATOR_TAB)
    expect(orchestratorTabOf('vps')).toBe(talkTab('vps'))
    expect(isOrchestratorTab(ORCHESTRATOR_TAB)).toBe(true)
    expect(isOrchestratorTab(talkTab('vps'))).toBe(true)
    expect(isOrchestratorTab('checkout/term-1')).toBe(false)
  })

  it('carries what Tade says here into the conversation in front while standing there', () => {
    const before = notice(initialState(), 'said before going', 1_000)
    const there = onMachine(before, 'vps')
    expect(there.standingSince).toBe(1_000)
    expect(saidHereSince(there)).toEqual([])
    const after = notice(there, 'that is vps’s', 2_000)
    expect(saidHereSince(after).map((entry) => ('text' in entry ? entry.text : ''))).toEqual([
      'that is vps’s',
    ])
    // Back here, it is this machine's conversation in front, and nothing is carried.
    expect(onMachine(after, null).standingSince).toBeNull()
    expect(saidHereSince(onMachine(after, null))).toEqual([])
  })

  it('is the orchestrator of the machine a face stands on, changed with the machine', () => {
    const here = initialState()
    const there = onMachine(here, 'vps')
    expect(there.machine).toBe('vps')
    expect(there.bottom).toBe(talkTab('vps'))
    expect(onMachine(there, null).bottom).toBe(ORCHESTRATOR_TAB)
    // Staying is nothing, and a terminal in front stays in front.
    expect(onMachine(there, 'vps')).toBe(there)
    const terminal = { ...here, bottom: 'checkout/term-1' }
    expect(onMachine(terminal, 'vps').bottom).toBe('checkout/term-1')
  })

  it('is in front with the line open, and survives the terminals moving under it', () => {
    const state = showTalk(initialState(), talkTab('vps'))
    expect(talkingTo(state)).toBe('vps')
    expect(state.dictation).toBe('')
    expect(isTalkTab(ORCHESTRATOR_TAB)).toBe(false)
    expect(withTerminals(state, []).bottom).toBe('talk:vps')
  })

  it('stops what is thinking on it, and never this machine’s turn from there', () => {
    const state = showTalk(initialState(), talkTab('vps'))
    expect(escapeMeans({ ...state, dictation: 'half a thought', talkBusy: ['vps'] })).toBe(
      'interrupt',
    )
    expect(escapeMeans({ ...state, dictation: 'half a thought', talkBusy: ['lab'] })).toBe(
      'nothing',
    )
    expect(escapeMeans({ ...state, dictation: '', talkBusy: [] })).toBe('leave')
  })

  it('says where a message typed on it stands, every way it can', () => {
    const said = (machine: Machine, sending = false) => talkSays(machine, sending).said
    expect(said(vps())).toBe('what you type here goes to the orchestrator on vps')
    expect(said(vps(), true)).toBe('sending to vps…')
    expect(said(vps({ link: 'down' }))).toContain('vps is not linked')
    expect(said(vps({ talk: null }))).toBe('vps has not said whose conversation is yours yet')
    expect(said(vps({ talk: null, heard: false }))).toBe('nothing heard from vps yet')
    expect(said(vps({ talk: { ...TALK, busy: true } }))).toBe(
      "vps's orchestrator is answering you · esc stops it",
    )
  })
})

describe('what the orchestrator here is told of every machine, with every message', () => {
  const agent = (mark: string, queued = false) => ({
    id: `tade/${mark}`,
    name: mark,
    title: null,
    mark,
    counts: mark,
    queued,
    reason: '',
    movedAt: null,
    rev: null,
    parked: false,
    can: [],
    cannot: [],
  })
  const busy = (over: Partial<Machine> = {}): Machine =>
    vps({
      projects: [
        {
          name: 'tade',
          title: null,
          more: 0,
          rev: null,
          can: [],
          cannot: [],
          agents: [agent('working'), agent('working'), agent('working'), agent('needs-you')],
        },
      ] as unknown as Machine['projects'],
      ...over,
    })

  it('is one line, as each machine last said', () => {
    const lab = vps({ name: 'lab', projects: [] })
    expect(machinesSaid({ here: 'this Mac', remotes: [busy(), lab] }, () => '14:02')).toBe(
      'Other machines, as each last said: vps: 3 working, 1 wants you; lab: nothing running.',
    )
  })

  it('says a machine that is down as down, as of when, and never as nothing running', () => {
    expect(
      machinesSaid(
        { here: 'this Mac', remotes: [busy({ link: 'down', asOf: NOW })] },
        () => '13:52',
      ),
    ).toBe(
      'Other machines, as each last said: vps: not linked since 13:52 — then, 3 working, 1 wants you.',
    )
    expect(machinesSaid({ here: 'this Mac', remotes: [busy({ link: 'ended' })] }, () => '')).toBe(
      'Other machines, as each last said: vps: signed this machine out.',
    )
    expect(machinesSaid({ here: 'this Mac', remotes: [busy({ heard: false })] }, () => '')).toBe(
      'Other machines, as each last said: vps: not heard from yet.',
    )
    expect(machinesSaid({ here: 'this Mac', remotes: [] }, () => '')).toBeNull()
    expect(machinesSaid(undefined, () => '')).toBeNull()
  })
})
