import type { ConnectionNews, Envelope } from '@tade/integrations-core'
import { until } from '@tade/integrations-core/conformance'
import { afterEach, describe, expect, it } from 'vitest'
import { FakeSlack } from '../src/fake.ts'

// What the phase-0 spike left unproven about Socket Mode (its §1.4), proved
// against the fake: a refresh loses nothing and repeats nothing, an envelope
// nobody acknowledged is sent again and heard once, a socket that drops is
// opened again, and Slack turning Socket Mode off is given up on in words.

const fakes: FakeSlack[] = []
const closes: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of closes.splice(0)) await close()
  for (const fake of fakes.splice(0)) await fake.stop()
})

async function connected(opts: ConstructorParameters<typeof FakeSlack>[0] = {}) {
  const fake = await new FakeSlack(opts).start()
  fakes.push(fake)
  const heard: Envelope[] = []
  const news: ConnectionNews[] = []
  const connection = await fake.integration().connect(
    (one) => heard.push(one),
    (one) => news.push(one),
  )
  closes.push(() => connection.close())
  const texts = () => heard.flatMap((one) => (one.kind === 'message' ? [one.text] : []))
  return { fake, heard, news, texts }
}

describe('Slack’s socket', () => {
  it('is refreshed without losing or repeating a message', async () => {
    const { fake, news, texts } = await connected({ drainMs: 30 })
    fake.dm('before')
    await until('the first message', () => texts().includes('before'))
    fake.refresh()
    // Sent while the old socket is going and the new one is coming.
    fake.dm('during')
    await until('the refresh', () => news.some((one) => one.kind === 'refreshed'))
    fake.dm('after')
    await until('every message', () => texts().includes('after') && texts().includes('during'))
    await until('the old socket closing', () => fake.open === 1)
    fake.dm('last')
    await until('the last message', () => texts().includes('last'))
    expect(texts()).toEqual(['before', 'during', 'after', 'last'])
    // Every envelope was acknowledged, and none sent on a socket that stayed had
    // to be sent again. The one sent while the old socket drained may be: its
    // acknowledgement races the fake closing that socket `drainMs` after the
    // new hello, and Slack sends it again on the new one — read once, above.
    expect(fake.envelopes.every((one) => one.ackedAt !== null)).toBe(true)
    const during = fake.envelopes.findIndex((one) => JSON.stringify(one.payload).includes('during'))
    expect(fake.envelopes.filter((_, i) => i !== during).every((one) => one.retries === 0)).toBe(
      true,
    )
  })

  it('hears once an envelope Slack sent again because its acknowledgement was lost', async () => {
    const { fake, texts } = await connected({ ackMs: 50 })
    fake.loseAcks = 1
    fake.dm('said once')
    await until('it sent again and acknowledged', () => {
      const one = fake.envelopes.at(-1)
      return one !== undefined && one.retries >= 1 && one.ackedAt !== null
    })
    fake.dm('and then')
    await until('the next message', () => texts().includes('and then'))
    expect(texts()).toEqual(['said once', 'and then'])
  })

  it('hears on the next socket what one that dropped took and never acknowledged', async () => {
    const { fake, news, texts } = await connected({ ackMs: 5_000 })
    fake.loseAcks = 1
    fake.dm('in flight')
    await until('it arriving', () => texts().includes('in flight'))
    // The socket dies before Slack heard the acknowledgement.
    for (const one of fake.envelopes) one.on?.terminate()
    await until('a new socket', () => news.filter((one) => one.kind === 'up').length >= 2)
    await until('it sent on the new socket', () => fake.envelopes.at(-1)?.ackedAt != null)
    expect(fake.envelopes.at(-1)?.retries).toBe(1)
    fake.dm('next')
    await until('the next message', () => texts().includes('next'))
    expect(texts()).toEqual(['in flight', 'next'])
    expect(news.some((one) => one.kind === 'down')).toBe(true)
  })

  it('gives up, in words, when Slack turns Socket Mode off', async () => {
    const { fake, news } = await connected()
    fake.disable()
    const gave = await until('giving up', () => news.find((one) => one.kind === 'gave_up'))
    expect(gave.said).toContain('link_disabled')
    await until('its socket closing', () => fake.open === 0)
  })

  it('refuses to hold a socket without an app-level token', async () => {
    const fake = await new FakeSlack().start()
    fakes.push(fake)
    const signed = fake.integration({ app: undefined })
    await expect(signed.connect(() => {})).rejects.toThrow('app-level token')
  })
})
