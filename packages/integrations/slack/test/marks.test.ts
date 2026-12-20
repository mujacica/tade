import { afterEach, describe, expect, it } from 'vitest'
import { DM, FakeSlack, PERSON, STRANGER, TEAM } from '../src/fake.ts'

// A person's message, marked as their request goes: one reaction at a time,
// the last taken off as the next goes on, each by the name the config gives
// it (`extensions.intake.slack.reactions.*`), and nothing for one turned off.
// And the person who connected the app, found by their address.

const fakes: FakeSlack[] = []
afterEach(async () => {
  for (const fake of fakes.splice(0)) await fake.stop()
})

async function fakeSlack(): Promise<FakeSlack> {
  const fake = await new FakeSlack().start()
  fakes.push(fake)
  return fake
}

describe('marking a person’s message', () => {
  it('goes through each state with Slack’s default reactions, one on at a time', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const message = fake.dm('fix the refund test')
    const at = { integration: 'slack', place: DM, thread: message.ts }
    const on = () => fake.messages.get(DM)?.find((one) => one.ts === message.ts)?.reactions
    await slack.mark(at, message.ts, 'seen', null)
    expect(on()).toEqual(['eyes'])
    await slack.mark(at, message.ts, 'working', 'seen')
    expect(on()).toEqual(['hourglass_flowing_sand'])
    await slack.mark(at, message.ts, 'needs_you', 'working')
    expect(on()).toEqual(['raising_hand'])
    await slack.mark(at, message.ts, 'done', 'needs_you')
    expect(on()).toEqual(['white_check_mark'])
    await slack.mark(at, message.ts, 'failed', 'done')
    expect(on()).toEqual(['x'])
    await slack.mark(at, message.ts, 'declined', 'failed')
    expect(on()).toEqual(['no_entry_sign'])
  })

  it('uses the reactions it is given, custom ones too, and draws nothing for one turned off', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration({
      reactions: { seen: 'tade-thinking', working: null, done: 'tade-done' },
    })
    const message = fake.dm('hello')
    const at = { integration: 'slack', place: DM, thread: message.ts }
    const on = () => fake.messages.get(DM)?.find((one) => one.ts === message.ts)?.reactions
    await slack.mark(at, message.ts, 'seen', null)
    expect(on()).toEqual(['tade-thinking'])
    // Working is off: the seen one is taken off and nothing is put on.
    await slack.mark(at, message.ts, 'working', 'seen')
    expect(on()).toEqual([])
    await slack.mark(at, message.ts, 'done', 'working')
    expect(on()).toEqual(['tade-done'])
  })

  it('takes a reaction already on, or already off, as done', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const message = fake.dm('hello')
    const at = { integration: 'slack', place: DM, thread: message.ts }
    await slack.mark(at, message.ts, 'seen', null)
    await slack.mark(at, message.ts, 'seen', null)
    // Somebody took it off by hand before Tade did.
    fake.messages.get(DM)!.find((one) => one.ts === message.ts)!.reactions.length = 0
    await slack.mark(at, message.ts, 'done', 'seen')
    expect(fake.messages.get(DM)?.find((one) => one.ts === message.ts)?.reactions).toEqual([
      'white_check_mark',
    ])
  })

  it('takes a message gone since as done, whether adding or removing', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    const message = fake.dm('hello')
    const at = { integration: 'slack', place: DM, thread: message.ts }
    fake.messages.set(DM, [])
    await expect(slack.mark(at, message.ts, 'seen', null)).resolves.toBeUndefined()
    await expect(slack.mark(at, message.ts, null, 'seen')).resolves.toBeUndefined()
  })
})

describe('who connected the app', () => {
  it('is found by the address Slack verified for them, and nobody is found for an unknown one', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    expect(await slack.lookup('amir@example.test')).toBe(`${TEAM}:${PERSON}`)
    expect(await slack.lookup('BEA@example.test')).toBe(`${TEAM}:${STRANGER}`)
    expect(await slack.lookup('nobody@example.test')).toBeNull()
  })

  it('says the workspace somebody is in, as auth.test names it', async () => {
    const fake = await fakeSlack()
    const slack = fake.integration()
    expect(await slack.who(`${TEAM}:${PERSON}`)).toMatchObject({ workspace: 'Fake workspace' })
  })
})

describe('where a press comes back', () => {
  it('is apart over HTTP, where Slack’s Interactivity URL is set on its own, and with the rest over the socket', async () => {
    const fake = await fakeSlack()
    expect(fake.integration().capabilities.presses).toBe('with-messages')
    fake.webhook = 'http://127.0.0.1:1/hooks/slack'
    expect(fake.integration().capabilities.presses).toBe('apart')
  })
})
