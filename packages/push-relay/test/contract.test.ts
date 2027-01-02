import { readFileSync } from 'node:fs'
import { AGENT_MARKS } from '@tade/core'
import * as contract from '@tade/protocol/push-relay'
import { noFacts, taskRev } from '@tade/web/acting'
import {
  APNS_HOST,
  APNS_PAYLOAD_BYTES,
  APNS_SANDBOX_HOST,
  apnsBackgroundHeadersFor,
  apnsBackgroundPayloadOf,
  apnsBadgeHeadersFor,
  apnsBadgePayloadOf,
  apnsHeadersFor,
} from '@tade/web/apns-out'
import { type LiveState, liveHeadersFor, livePayloadOf } from '@tade/web/live-out'
import { PUSH_TIMEOUT_MS } from '@tade/web/push-out'
import { describe, expect, it } from 'vitest'
import { APPLE_HOST, APPLE_TEST_HOST, pushOf } from '../src/apple.ts'
import { TOTALS_DAYS } from '../src/gate.ts'

// The relay beside the two things it must agree with: what `CONTRACT.md` says,
// and what Tade itself sends where a person set a key of their own.

const written = readFileSync(new URL('../CONTRACT.md', import.meta.url), 'utf8')
const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8')

/** The rows of the table under a heading, each cell as written. */
function tableUnder(heading: string): string[][] {
  const section = written.split(`## ${heading}\n`)[1]?.split('\n## ')[0] ?? ''
  return section
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((line) =>
      line
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim()),
    )
}

describe('CONTRACT.md', () => {
  it('lists every refusal there is, in the relay’s own words', () => {
    const rows = tableUnder('Every refusal').map(([code, status, kind, why]) => [
      code?.replaceAll('`', ''),
      Number(status),
      kind?.replaceAll('`', ''),
      why,
    ])
    expect(rows).toEqual(Object.entries(contract.REFUSALS).map(([code, no]) => [code, ...no]))
  })

  it('says every size and time as it is', () => {
    const rows = tableUnder('Sizes and times')
    expect(rows.length).toBeGreaterThan(8)
    for (const [name = '', value = ''] of rows) {
      const held = (contract as Record<string, unknown>)[name.replaceAll('`', '')]
      expect([name, value]).toEqual([name, Number(held).toLocaleString('en-US')])
    }
  })

  it('names every path', () => {
    for (const path of Object.values(contract.RELAY_PATHS)) expect(written).toContain(`\`${path}\``)
  })
})

describe('what is deployed', () => {
  it('logs nothing, has one address, and holds no secret', () => {
    const settings = JSON.parse(config.replace(/^\s*\/\/.*$/gm, '')) as {
      observability: unknown
      routes: unknown
      vars: Record<string, string>
      [key: string]: unknown
    }
    expect(settings.observability).toEqual({
      enabled: false,
      logs: { enabled: false },
      traces: { enabled: false },
    })
    expect(settings.routes).toEqual([
      { pattern: new URL(contract.RELAY_URL).host, custom_domain: true },
    ])
    expect(settings).toMatchObject({ workers_dev: false, preview_urls: false })
    expect(Object.keys(settings.vars).sort()).toEqual(['APPLE_TEAM', 'APP_ID', 'SENDS_A_DAY'])
    expect(Number(settings.vars.SENDS_A_DAY)).toBeGreaterThan(0)
    expect(TOTALS_DAYS).toBe(90)
  })
})

describe('the relay and a Tade with its own key', () => {
  const now = Date.UTC(2027, 0, 2, 12)
  const topic = 'net.mujacic.tade.mobile'
  const key = { topic } as Parameters<typeof liveHeadersFor>[0]
  const to = { token: 'ab'.repeat(32), sandbox: false } as Parameters<typeof liveHeadersFor>[1]
  /** Without what routes and signs it, which the relay sets when it asks. */
  const plain = (headers: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(headers).filter(([name]) => !name.startsWith(':') && name !== 'authorization'),
    )

  it('reach the same two hosts, in time for whoever is waiting', () => {
    expect([APPLE_HOST, APPLE_TEST_HOST]).toEqual([
      `https://${APNS_HOST}`,
      `https://${APNS_SANDBOX_HOST}`,
    ])
    expect(contract.APPLE_WAIT_MS).toBeLessThan(PUSH_TIMEOUT_MS)
    expect(contract.SEALED_MOST).toBeLessThan(APNS_PAYLOAD_BYTES)
  })

  it.each([
    { event: 'start' as const, badge: 2 },
    { event: 'update' as const, badge: 2, loud: true },
    { event: 'update' as const, badge: 2, loud: false },
    { event: 'end' as const, badge: 0 },
  ])('send the same Live Activity: %o', (what) => {
    const counts = { waiting: 2, working: 1, files: 4, added: 212, removed: 38 }
    const shared = { mark: 'needs-you' as const, rev: taskRev(noFacts()), ...counts }
    const state: LiveState = { ...shared, reason: '', since: now }
    const theirs = { ...what, state } as Parameters<typeof livePayloadOf>[0]
    const since = Math.floor(now / 1000) - 978_307_200
    const { event, ...rest } = what
    const ours = contract.RelayPush.parse({ kind: event, ...rest, state: { ...shared, since } })
    const made = pushOf(ours, topic, now)
    expect(made.payload).toEqual(livePayloadOf(theirs, now))
    expect(made.headers).toEqual(plain(liveHeadersFor(key, to, theirs, 't', now)))
  })

  it.each([0, 3])('send the same icon number alone: %i', (badge) => {
    const made = pushOf(contract.RelayPush.parse({ kind: 'badge', badge }), topic, now)
    expect(made.payload).toEqual(apnsBadgePayloadOf(badge))
    expect(made.payload).toEqual({ aps: { badge } })
    expect(made.headers).toEqual(plain(apnsBadgeHeadersFor(key, to, 't', now)))
  })

  it('send the same quiet refresh, and an alert the same way', () => {
    const quiet = pushOf({ kind: 'background' }, topic, now)
    expect(quiet.payload).toEqual(apnsBackgroundPayloadOf(3))
    expect(quiet.headers).toEqual(plain(apnsBackgroundHeadersFor(key, to, 't', now)))
    const notice = { title: '', body: '', tag: 'tade' } as Parameters<typeof apnsHeadersFor>[2]
    const alert = pushOf({ kind: 'alert', sealed: 'x', collapse: 'tade' }, topic, now)
    expect(alert.headers).toEqual(plain(apnsHeadersFor(key, to, notice, 't', now)))
  })

  it('have the same marks, and the same revision of a task', () => {
    const state = { waiting: 0, working: 0 }
    const takes = (more: object) => contract.RelayLiveState.safeParse({ ...state, ...more }).success
    for (const mark of AGENT_MARKS) expect([mark, takes({ mark })]).toEqual([mark, true])
    for (const queue of ['', 'waiting', 'held', 'paused', 'ready', 'scheduled'])
      for (const lane of ['none', 'running', 'stopped'] as const) {
        const rev = taskRev({ ...noFacts(), queue, lane, starts: 99_999, agents: 9 })
        expect([rev, takes({ mark: 'idle', rev })]).toEqual([rev, true])
      }
  })
})

describe('an answer', () => {
  const read = (status: number, text: string) =>
    contract.relayAnswer(contract.DoneAnswer, status, text)

  it('is read as the relay wrote it, a no from a newer one included', () => {
    expect(read(200, '{"ok":true}')).toEqual({ ok: true })
    const no = { ok: false, code: 'something-new', kind: 'gone', why: 'Because.' }
    expect(read(418, JSON.stringify(no))).toEqual(no)
  })

  it('from anybody else is never a pass that is gone', () => {
    for (const [status, text] of [
      [429, '<html>error code: 1027</html>'],
      [410, 'Gone'],
      [200, '<html>'],
      [200, '{"ok":"yes"}'],
      [500, ''],
    ] as const)
      expect(read(status, text)).toMatchObject({ code: 'trouble', kind: 'later', again: 300 })
  })
})
