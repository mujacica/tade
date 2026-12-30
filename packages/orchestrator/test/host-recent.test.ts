import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ConfigSchema, laptopRepliesFile } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, type Repo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { heldBackSays, RECENT_SAID, recentTalk, withRecent } from '../src/host-recent.ts'

// What led to an agent being started, carried into its first brief: the person's last few
// messages to the orchestrator and its last reply, less what names another company's work
// where the agent may not be told freely. Every project, company and account here is made up.

let repo: Repo
let events: { seq: number; type: string; detail: Record<string, unknown> }[]
let linked: boolean
let perCompany: boolean
let free: boolean

const tade = () =>
  ({
    home: repo.home,
    config: ConfigSchema.parse({
      ...(perCompany ? { orchestrator: { per_company: true } } : {}),
      ...(linked
        ? {
            groups: { northwind: { company: true }, bluefin: { company: true } },
            accounts: { northwind: { harness: 'durable', company: 'northwind' } },
          }
        : {}),
      projects: {
        ledger: {
          root: repo.root,
          ...(linked ? { group: 'northwind', links: [{ account: 'northwind' }] } : {}),
        },
        harbour: { root: tmp('tade-recent-harbour-'), ...(linked ? { group: 'bluefin' } : {}) },
      },
    }),
    log: { read: async () => events },
    freelyTold: async () => free,
  }) as unknown as Workbench

let seq = 0
const said = (text: string, detail: Record<string, unknown> = {}) =>
  events.push({ seq: ++seq, type: 'said', detail: { text, ...detail } })

/** A reply of the orchestrator's: its words in the copy, a pointer in the journal. */
function replied(text: string, id: string | null = null) {
  const file =
    id === null
      ? laptopRepliesFile(repo.home)
      : join(dirname(laptopRepliesFile(repo.home)), id, 'messages.jsonl')
  mkdirSync(dirname(file), { recursive: true })
  const n = seq + 1
  writeFileSync(file, `${JSON.stringify({ n, text, author: 'orchestrator:u_1' })}\n`, {
    flag: 'a',
  })
  events.push({
    seq: ++seq,
    type: 'said_back',
    detail: { conversation: id === null ? 'orchestrator:u_1' : `orchestrator:u_1~${id}`, n },
  })
}

beforeEach(() => {
  repo = mkrepo()
  events = []
  linked = false
  perCompany = false
  free = false
  seq = 0
})

describe('what goes with a first brief', () => {
  it('is the person’s last few messages and the orchestrator’s last reply, oldest first', async () => {
    said('an old message')
    for (let n = 1; n <= RECENT_SAID; n++) said(`message ${n}`)
    replied('Shall I swap the blanket rule for the narrower check?')
    said('Yes start that PR')
    const recent = await recentTalk(tade(), '@tade', 'ledger/fix', 'Yes start that PR')
    expect(recent.heldBack).toBe(0)
    // The brief is their last line, so it is not said twice.
    expect(recent.lines).toEqual([
      { who: 'person', text: 'message 2' },
      { who: 'person', text: 'message 3' },
      { who: 'orchestrator', text: 'Shall I swap the blanket rule for the narrower check?' },
    ])
  })

  it('is none of a thread’s, and none another orchestrator heard', async () => {
    perCompany = true
    linked = true
    said('to Tade', { with: '@tade' })
    said('to northwind', { with: 'northwind' })
    said('in a thread', { with: '@tade', thread: 'general:ledger' })
    replied('northwind’s reply', 'northwind')
    const recent = await recentTalk(tade(), '@tade', 'ledger/fix', 'x')
    expect(recent.lines).toEqual([{ who: 'person', text: 'to Tade' }])
  })

  it('leaves out a line naming another company’s work, and says how many, never what', async () => {
    linked = true
    said('Here is harbour’s write-up, pasted by mistake.')
    said('Fix the rounding in the totals.')
    const recent = await recentTalk(tade(), '@tade', 'ledger/fix', 'go')
    expect(recent.lines).toEqual([{ who: 'person', text: 'Fix the rounding in the totals.' }])
    expect(recent.heldBack).toBe(1)
    const says = heldBackSays(recent).context ?? ''
    expect(says).toContain('one line')
    expect(says).toContain('tade_ask')
    expect(says).not.toContain('harbour')
  })

  it('keeps everything where the agent may be told anything', async () => {
    linked = true
    free = true
    said('Here is harbour’s write-up.')
    const recent = await recentTalk(tade(), '@tade', 'ledger/fix', 'go')
    expect(recent.lines).toHaveLength(1)
    expect(heldBackSays(recent)).toEqual({})
  })

  it('goes under the brief, marked as what was said rather than what to do', () => {
    const brief = withRecent('Yes start that PR', {
      lines: [{ who: 'orchestrator', text: 'Shall I swap the rule?' }],
      heldBack: 0,
    })
    expect(brief.startsWith('Yes start that PR\n')).toBe(true)
    expect(brief).toContain('the brief is what to do')
    expect(brief).toContain('The orchestrator: Shall I swap the rule?')
    expect(withRecent('just this', { lines: [], heldBack: 0 })).toBe('just this')
  })
})
