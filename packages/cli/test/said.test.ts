import { join } from 'node:path'
import type { AroundOut, SaidOut } from '@tade/app/wire/work'
import { storePath } from '@tade/harnesses-durable'
import type { WorkSource } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { aTurn, type Stored, stored } from '../../harnesses/durable/test/stored.ts'
import { agentsWork } from '../src/agents-work.ts'

// What agents said and did, found across their records on the real thread agents' records are
// read on, as the window starts it (`said` and `around`), over Pi Durable stores a real Harness
// wrote: cleaned as everything sent out is, and never what a command printed.

const open: { close(): void | Promise<void> }[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

const KEY = 'zz-secret-value-7713'
const never = new AbortController().signal

async function here() {
  const root = tmp('tade-said-')
  const cwd = tmp('tade-said-cwd-')
  const runDir = join(root, 'runs')
  const door = agentsWork()
  open.push(door)
  const write = async (task: string, steps: Parameters<typeof stored>[2], told: string) => {
    const one: Stored = await stored(storePath(runDir, task), cwd, steps)
    open.push(one)
    await one.turn(told)
  }
  await write(
    'shop/refunds',
    aTurn('refresh', `The refresh token expires hourly; ${KEY}.`),
    'look at the refresh token',
  )
  await write('shop/cart', aTurn('basket', 'The basket is fine.'), 'look at the basket')
  await write('blog/posts', aTurn('other', 'The refresh token is not ours.'), 'tokens?')
  const on = (task: string) => ({
    source: {
      harness: 'durable',
      task,
      cwd,
      options: { runDir, socketDir: join(root, 'sockets'), approvals: 'bypass' },
      everyMs: 500,
      can: {} as WorkSource['can'],
    } as WorkSource,
    cleaning: { known: [KEY], places: { work: cwd, tade: null, home: null } },
  })
  return {
    said: async (tasks: string[], words: string[], limit = 20) =>
      JSON.parse(
        (await door.ask({ kind: 'said', sources: tasks.map(on), words, limit }, never)) as string,
      ) as SaidOut,
    around: async (task: string, n: number) =>
      JSON.parse(
        (await door.ask({ kind: 'around', ...on(task), n, limit: 12 }, never)) as string,
      ) as AroundOut,
  }
}

describe('what agents said and did, searched across their records', () => {
  it('finds each agent that said every word, cleaned, and never what a command printed', async () => {
    const it = await here()
    const out = await it.said(['shop/refunds', 'shop/cart', 'blog/posts'], ['refresh', 'token'])
    expect(new Set(out.found.map((one) => one.task))).toEqual(
      new Set(['shop/refunds', 'blog/posts']),
    )
    expect(out.found.map((one) => one.kind)).not.toContain('result')
    const refunds = out.found.filter((one) => one.task === 'shop/refunds')
    expect(refunds.map((one) => one.kind).sort()).toEqual(['reply', 'sent'])
    expect(JSON.stringify(out)).not.toContain(KEY)
    expect(out.unread).toEqual([])
  })

  it('finds a command an agent ran by its words, and not what it printed', async () => {
    const it = await here()
    const out = await it.said(['shop/cart'], ['echo', 'basket'])
    expect(out.found.map((one) => one.kind)).toEqual(['call'])
  })

  it('reads one in place, with what came either side of it, cleaned', async () => {
    const it = await here()
    const n = (await it.said(['shop/refunds'], ['expires'])).found[0]?.n ?? -1
    const around = await it.around('shop/refunds', n)
    expect(around.at).not.toBeNull()
    expect(around.events[around.at ?? 0]).toMatchObject({ n, kind: 'reply' })
    expect(around.events.map((one) => one.kind)).toContain('sent')
    expect(JSON.stringify(around)).not.toContain(KEY)
  })
})
