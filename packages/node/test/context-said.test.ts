import type { EventInput, TadeEvent } from '@tade/core'
import type { BoxRoute } from '@tade/egress'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import type { BoxedHarness } from '../src/harnesses.ts'
import { Supervision } from '../src/supervised.ts'

// A window that draws a server's agent hears only the lines its server says
// again, so how full a boxed agent's context is — a reading a local agent's
// header keeps in memory — is written on its node, for the server to say.

function journal() {
  const lines: TadeEvent[] = []
  return {
    lines,
    async append(input: EventInput): Promise<TadeEvent> {
      const line = { ts: new Date().toISOString(), ...input } as unknown as TadeEvent
      lines.push(line)
      return line
    },
    async read() {
      return lines
    },
    subscribe: () => () => {},
  }
}

async function boxOn(route: BoxRoute) {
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
    home: tmp('tade-context-said-'),
    box: 'b1',
    task: 'app/one',
    route,
    harness,
    approvals: 'bypass',
    base: 'http://127.0.0.1:1',
    journal: log,
    onWarning: () => {},
  })
  const launched = async () => (await supervision.launch({ cwd: '/work' })).run
  const run = await launched()
  const said = (on: string, percent: number | null, tokens: number | null = null) =>
    adapter.emit(on, { type: 'context', at: Date.now(), tokens, percent })
  const of = () => log.lines.filter((line) => line.type === 'context_said')
  return { run, said, of, launched }
}

describe('a boxed agent saying how full its context is', () => {
  for (const route of [
    { kind: 'anthropic' },
    { kind: 'subscription', vendor: 'anthropic', token: 'sk-ant-oat-x' },
  ] as BoxRoute[]) {
    it(`writes it as the agent's own line, on a ${route.kind} route`, async () => {
      const { run, said, of } = await boxOn(route)
      said(run, 41.6, 83_200)
      await expect.poll(of).toHaveLength(1)
      expect(of()[0]).toMatchObject({
        type: 'context_said',
        task: 'app/one',
        run,
        actor: 'agent:app/one',
        detail: { percent: 42, tokens: 83_200 },
      })
    })
  }

  it('writes again only when the whole percent moves, and never a figure it could not give', async () => {
    const { run, said, of } = await boxOn({ kind: 'anthropic' })
    said(run, 41.6)
    said(run, 42.2)
    said(run, null)
    said(run, Number.NaN)
    said(run, 57)
    await expect.poll(() => of().map((line) => line.detail.percent)).toEqual([42, 57])
    expect(of()[0]?.detail.tokens).toBeUndefined()
  })

  it('says a run begun again its first reading, whatever the last run said', async () => {
    const { run, said, of, launched } = await boxOn({ kind: 'anthropic' })
    said(run, 30)
    await expect.poll(of).toHaveLength(1)
    const next = await launched()
    said(next, 30)
    await expect.poll(of).toHaveLength(2)
    expect(of()[1]?.run).toBe(next)
  })
})
