import type { EventInput, TadeEvent } from '@tade/core'
import { refusedFrom } from '@tade/core/refused'
import type { BoxRoute } from '@tade/egress'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import type { BoxedHarness } from '../src/harnesses.ts'
import { Supervision } from '../src/supervised.ts'

// A box on a subscription whose binary holds its own token tunnels past the
// proxy, so a token expired or revoked is a 401 the proxy never sees. Its
// harness says so (`signedOut`), and the supervision writes it as the proxy
// writes a credential wanted: once, `again` after, mended by a turn that
// goes through — which is what blocks the task and tells the orchestrator.

function journal() {
  const lines: TadeEvent[] = []
  return {
    lines,
    async append(input: EventInput): Promise<TadeEvent> {
      const line = {
        ts: new Date(Date.UTC(2026, 11, 12, 9, 0, lines.length)).toISOString(),
        ...input,
      } as unknown as TadeEvent
      lines.push(line)
      return line
    },
    async read() {
      return lines
    },
    subscribe: () => () => {},
  }
}

async function boxOn(route: BoxRoute, person: string | null = 'ana') {
  const adapter = new FakeAdapter()
  const harness: BoxedHarness = {
    routes: ['subscription', 'anthropic'],
    why: '',
    env: () => ({}),
    files: () => ({}),
    adapter: () => adapter,
  }
  const log = journal()
  const supervision = await Supervision.open({
    home: tmp('tade-refused-token-'),
    box: 'b1',
    task: 'app/one',
    person,
    route,
    harness,
    approvals: 'bypass',
    base: 'http://127.0.0.1:1',
    journal: log,
    onWarning: () => {},
  })
  const { run } = await supervision.launch({ cwd: '/work' })
  const ended = (signal: Record<string, unknown>) =>
    adapter.emit(run, { type: 'turn_done', ...signal })
  const of = (type: string) => log.lines.filter((line) => line.type === type)
  return { supervision, run, ended, of, log }
}

const TOKEN: BoxRoute = { kind: 'subscription', vendor: 'anthropic', token: 'sk-ant-oat-x' }

describe('a box on a subscription token its vendor refused', () => {
  it('writes the refusal once, as the proxy writes one, and the task reads refused', async () => {
    const { ended, of, log } = await boxOn(TOKEN)
    ended({ status: 'error', reason: 'authentication_failed: 401', signedOut: true })
    await expect.poll(() => of('egress_refused')).toHaveLength(1)
    const [line] = of('egress_refused')
    expect(line).toMatchObject({ task: 'app/one', for: 'ana' })
    expect(line?.detail).toMatchObject({ why: 'subscription unusable' })
    expect(String(line?.detail.says)).toContain('expired or been revoked')
    expect(String(line?.detail.fix)).toContain('claude setup-token')
    expect(String(line?.detail.fix)).toContain('subscription:ana')
    expect(String(line?.detail.fix)).toContain('start the task again')
    expect(line?.detail.again).toBeUndefined()
    expect(refusedFrom(log.lines).get('app/one')?.says).toBe(line?.detail.says)

    ended({ status: 'error', signedOut: true })
    await expect.poll(() => of('egress_refused')).toHaveLength(2)
    expect(of('egress_refused')[1]?.detail.again).toBe(true)
  })

  it('is mended by a turn that goes through, and the next refusal is news again', async () => {
    const { ended, of, log } = await boxOn(TOKEN)
    ended({ status: 'ok' })
    ended({ status: 'error', signedOut: true })
    await expect.poll(() => of('egress_refused')).toHaveLength(1)
    // An ok turn before any refusal mended nothing.
    expect(of('egress_mended')).toHaveLength(0)
    ended({ status: 'ok' })
    await expect.poll(() => of('egress_mended')).toHaveLength(1)
    expect(of('egress_mended')[0]?.detail).toMatchObject({ was: 'subscription unusable' })
    expect(refusedFrom(log.lines).has('app/one')).toBe(false)
    ended({ status: 'error', signedOut: true })
    await expect.poll(() => of('egress_refused')).toHaveLength(2)
    expect(of('egress_refused')[1]?.detail.again).toBeUndefined()
  })

  it('writes nothing for a turn that failed for any other reason', async () => {
    const { ended, of } = await boxOn(TOKEN)
    ended({ status: 'error', reason: 'overloaded' })
    ended({ status: 'aborted' })
    await new Promise((resolve) => setImmediate(resolve))
    expect(of('egress_refused')).toHaveLength(0)
  })

  it('leaves a route the proxy sees to the proxy', async () => {
    const { ended, of } = await boxOn({ kind: 'anthropic' })
    ended({ status: 'error', signedOut: true })
    await expect.poll(() => of('turn_done')).toHaveLength(1)
    expect(of('egress_refused')).toHaveLength(0)
  })

  it('stops listening to a run that is gone', async () => {
    const { supervision, run, ended, of } = await boxOn(TOKEN)
    await supervision.gone(run, 0)
    ended({ status: 'error', signedOut: true })
    await new Promise((resolve) => setImmediate(resolve))
    expect(of('egress_refused')).toHaveLength(0)
  })
})
