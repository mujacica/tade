import { describe, expect, it } from 'vitest'
import { briefOf, foldedRows, kindOf } from '../src/assets/next/inbox.js'
import { cardActsOf } from '../src/assets/next/inbox-press.js'
import { leftSaid, sharesPage } from '../src/assets/next/plain-own.js'
import { diffLines, refusalSaid, tokenOf } from '../src/assets/next/share.js'
import { guestPress, linkHere } from '../src/assets/next/shares.js'

// Shares on the Desk: a reader's page reads its token out of the fragment
// alone; Settings › Shares lists every live link with read-only one toggle
// and a revoke; a reader's comments are one Inbox item with Send to agent and
// Dismiss, each the machine's own press (`/api/shares`).

const NOW = Date.parse('2026-12-24T10:00:00Z')
const DAY = 86_400_000

describe('a reader’s page', () => {
  it('takes a token from the fragment alone, and nothing that is not one', () => {
    expect(tokenOf(`#${'a'.repeat(32)}`)).toBe('a'.repeat(32))
    expect(tokenOf('')).toBeNull()
    expect(tokenOf('#short')).toBeNull()
    expect(tokenOf(`#${'a'.repeat(32)}&x=1`)).toBeNull()
  })

  it('says a dead link plainly, never with a device’s words', () => {
    expect(refusalSaid(404)).toContain('expired, was revoked')
    expect(refusalSaid(403)).toContain('read-only')
    expect(refusalSaid(0)).toContain('did not answer')
  })

  it('marks a diff’s added and removed lines, and not its headers', () => {
    expect(diffLines('--- a\n+++ b\n+new\n-old\n same').map((one) => one.kind)).toEqual([
      '',
      '',
      'is-add',
      'is-del',
      '',
    ])
  })
})

describe('Settings › Shares', () => {
  const answer = {
    enabled: true,
    days: 7,
    comments: true,
    most: 200,
    made: null,
    cannot: null,
    shares: [
      {
        id: '0123456789abcdef',
        title: 'plan.md',
        project: 'app',
        task: 'app/plan',
        document: 'plan.md',
        changes: false,
        comments: true,
        at: new Date(NOW).toISOString(),
        until: new Date(NOW + 6.5 * DAY).toISOString(),
        by: 'you',
        waiting: [{ id: 'c', at: NOW, name: '', passage: '', words: 'hi' }],
      },
    ],
  }

  it('lists each live link with how long it lasts, read-only one toggle, and a revoke', () => {
    const page = sharesPage(answer, NOW)
    expect(page.said).toContain('1 of 200 live')
    const row = page.parts[0].rows[0]
    expect(row.name).toBe('plan.md')
    expect(row.said).toBe('6 days left')
    expect(row.facts.map((one: { words: string }) => one.words)).toEqual(['read and comment', '1'])
    expect(row.presses.map((one: { words: string }) => one.words)).toEqual([
      'Make it read-only',
      'Revoke',
    ])
    expect(row.presses[0].post).toEqual({
      path: '/api/shares',
      body: { press: 'set', id: '0123456789abcdef', comments: false },
    })
    // One press, as the window's Settings › Shares revokes one.
    expect(row.presses[1].sure).toBe('')
  })

  it('says when nothing is shared, and when links are off', () => {
    expect(sharesPage({ ...answer, shares: [] }, NOW).parts[0].said).toContain('Nothing is shared')
    expect(sharesPage({ ...answer, enabled: false }, NOW).said).toContain('off')
  })

  it('counts the days a link has left from the machine’s answer', () => {
    expect(leftSaid(new Date(NOW + 1.2 * DAY).toISOString(), NOW)).toBe('1 day left')
    expect(leftSaid(new Date(NOW + 0.5 * DAY).toISOString(), NOW)).toBe('under a day left')
    expect(leftSaid(new Date(NOW - 1).toISOString(), NOW)).toBe('expired')
  })

  it('puts the page’s own origin in front of a link the machine made without one', () => {
    expect(linkHere('/s#abc', 'https://a.example')).toBe('https://a.example/s#abc')
    expect(linkHere('https://b.example/s#abc', 'https://a.example')).toBe('https://b.example/s#abc')
  })
})

describe('a reader’s comments in the Inbox', () => {
  const waiting = {
    key: 'guest:0123456789abcdef',
    rev: 'c2',
    kind: 'guest',
    group: 'asks',
    owner: 'person',
    project: 'app',
    task: 'app/plan',
    doc: null,
    since: NOW,
    says: { words: '2 comments from a reader of plan.md' },
    options: ['Send to agent', 'Dismiss'],
    recommended: null,
    asked: null,
    brief: { words: 'Ana: “why?”' },
    seen: false,
  }
  const rows = () =>
    foldedRows([], { waiting: [waiting], answered: [] }, (id: string) => `\u001f${id}`)

  it('is one row of its own, in Tade’s words, with the reader’s as its brief', () => {
    const [row] = rows()
    expect(row?.kind).toBe('guest')
    expect(row?.name).toBe('2 comments from a reader of plan.md')
    expect(kindOf(row as never).said).toBe('a reader commented')
    expect(briefOf(row as never)).toBe('Ana: “why?”')
  })

  it('is answered on its card by Send to agent and Dismiss, up to what was drawn', async () => {
    const [row] = rows()
    const posted: unknown[] = []
    const ctx = {
      ask: async (_method: string, path: string, body: unknown) => {
        posted.push([path, body])
        return { status: 200, body: { cannot: null } }
      },
      session: () => ({ device: 'one', acts: { steer: true } }),
      store: () => ({ rows: { projects: new Map() } }),
      rows: () => [],
    }
    const acts = cardActsOf(ctx, row as never)
    expect(acts.answers.map((one) => one.word)).toEqual(['Send to agent', 'Dismiss'])
    expect(acts.answers[0]?.main).toBe(true)
    expect(await acts.answers[1]?.go()).toEqual({ ok: true, said: 'Dismissed.' })
    expect(posted).toEqual([
      ['/api/shares', { press: 'dismiss', id: '0123456789abcdef', upTo: 'c2' }],
    ])
    const refused = await guestPress(
      { ask: async () => ({ status: 200, body: { cannot: 'already sent' } }) },
      row as never,
      0,
    )
    expect(refused).toEqual({ ok: false, said: 'already sent' })
  })
})
