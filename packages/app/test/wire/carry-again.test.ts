import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CARRY_SCHEMA, ConfigSchema } from '@tade/core'
import { type Answer, type CarryAnswer, LinkError } from '@tade/remotes-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { againAfter, Carries, UNREACHED_AGAIN_MS } from '../../src/wire/carry.ts'

// A carry goes when a link comes up, when the config changes, and hourly. Its
// call is a connection of its own beside the one the link holds, so under load
// it can time out or drop while the link stays up — and then nothing brought
// the two machines back into step for an hour, and nothing was said: the
// rehearsal's "keeps settings in step both ways" waited 120 s on ubuntu CI
// with the link up and the strip empty. Here the call fails once, and the
// link never goes down.

/** Wait until a condition holds, a turn of the loop at a time. */
async function until(what: string, ok: () => boolean): Promise<void> {
  for (let i = 0; i < 2_000; i++) {
    if (ok()) return
    await new Promise((done) => setImmediate(done))
  }
  throw new Error(`never: ${what}`)
}

/** Some turns of the loop, for what should not happen to have had its chance to. */
async function turns(): Promise<void> {
  for (let i = 0; i < 200; i++) await new Promise((done) => setImmediate(done))
}

const ANSWER: CarryAnswer = {
  schema: CARRY_SCHEMA,
  machine: 'vps',
  settings: [],
  files: [],
  signIns: [],
}

/** Carries to one live remote whose calls answer as `answers` says, one by one, then 200. */
function carriesWith(answers: (() => Promise<Answer>)[]) {
  const home = tmp('tade-carry-again-')
  const configPath = join(home, 'config.yaml')
  writeFileSync(configPath, '')
  const config = ConfigSchema.parse({})
  let now = 0
  let calls = 0
  const said: string[] = []
  const carries = new Carries({
    home,
    configPath,
    config: () => config,
    reach: () => ({
      link: {
        call: async () => {
          calls++
          return (answers.shift() ?? (async () => ({ status: 200, body: ANSWER })))()
        },
      } as never,
      remote: { name: 'vps' } as never,
      live: true,
    }),
    secrets: () => new Set(),
    from: () => 'mac',
    log: async () => {},
    fold: async () => {},
    lines: async () => [],
    found: async () => {},
    take: async () => {},
    conflicted: async () => {},
    onScreenWith: async () => {},
    said: () => {},
    say: (one) => said.push(one),
    draw: () => {},
    now: () => now,
  })
  const idle = () => carries.shown([{ name: 'vps' } as never])[0]?.busy === false
  return {
    carries,
    said,
    calls: () => calls,
    at: (ms: number) => {
      now = ms
    },
    /** One beat, and whatever it started, answered. */
    beat: async () => {
      carries.beat(['vps'])
      await until('the carry to answer', idle)
      await turns()
    },
  }
}

const unreached = async (): Promise<Answer> => {
  throw new LinkError('timed out', 'vps did not answer in time')
}

describe('a carry that did not reach a remote whose link stayed up', () => {
  it('is carried again 15 s later, not an hour later, and not before', async () => {
    const one = carriesWith([unreached])
    await one.beat()
    expect(one.calls()).toBe(1)
    one.at(UNREACHED_AGAIN_MS - 1)
    await one.beat()
    expect(one.calls()).toBe(1)
    one.at(UNREACHED_AGAIN_MS)
    await one.beat()
    expect(one.calls()).toBe(2)
    // Reached now, it is back to the hour.
    one.at(UNREACHED_AGAIN_MS * 3)
    await one.beat()
    expect(one.calls()).toBe(2)
  })

  it('waits twice as long each time it misses again, and never longer than the hour', async () => {
    const one = carriesWith([unreached, unreached, unreached])
    await one.beat()
    one.at(15_000)
    await one.beat()
    expect(one.calls()).toBe(2)
    one.at(15_000 + 30_000 - 1)
    await one.beat()
    expect(one.calls()).toBe(2)
    one.at(15_000 + 30_000)
    await one.beat()
    expect(one.calls()).toBe(3)
    expect([0, 1, 2, 3, 9, 20].map(againAfter)).toEqual([
      3_600_000, 15_000, 30_000, 60_000, 3_600_000, 3_600_000,
    ])
  })

  it('that answered and refused it waits the hour, and says so once', async () => {
    const one = carriesWith([async () => ({ status: 500, body: { said: 'no' } })])
    await one.beat()
    expect(one.calls()).toBe(1)
    expect(one.said).toEqual(['Nothing could be carried to vps: vps would not take it (500): no'])
    one.at(UNREACHED_AGAIN_MS * 8)
    await one.beat()
    expect(one.calls()).toBe(1)
  })
})
