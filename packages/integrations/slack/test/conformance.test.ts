import type { Envelope } from '@tade/integrations-core'
import { testIntegration, until } from '@tade/integrations-core/conformance'
import { checkDelivery, SLASH_ACKNOWLEDGED } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { DM, PERSON, STRANGER, slackFarEnd } from '../src/fake.ts'

// Slack against the fake Slack (`fake.ts`), never a real workspace: over Socket
// Mode, and over the Events API, where every delivery is verified by the
// server's one door (`checkDelivery`) before the integration reads it — the
// events at `/hooks/slack`, a press as the form Slack posts to
// `/hooks/slack/interactive`, and the slash command to `/hooks/slack/commands`.
testIntegration('slack over Socket Mode', () => slackFarEnd({ ackMs: 200 }))
testIntegration('slack over the Events API', () =>
  slackFarEnd({ webhook: (delivery) => checkDelivery('slack', delivery) }),
)

const closes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closes.splice(0)) await close()
})

describe('the slash command over the Events API', () => {
  it('is verified at /hooks/slack/commands, heard as a command, and answered at its response_url', async () => {
    const far = await slackFarEnd({ webhook: (delivery) => checkDelivery('slack', delivery) })
    closes.push(() => far.close())
    const heard: Envelope[] = []
    await far.listen((one) => heard.push(one))
    far.fake.command('status', DM)
    const command = await until('the command', () => heard.find((one) => one.kind === 'command'))
    expect(far.fake.undelivered).toEqual([])
    if (command.kind !== 'command') throw new Error('a command')
    // The door answered at once where only its giver sees; the real answer follows at its response_url.
    await until('the door’s answer', () => far.fake.responses.length === 1)
    await far.integration.answer(command, { text: 'Nothing is running.' })
    expect(far.fake.responses).toEqual([
      {
        user: PERSON,
        text: SLASH_ACKNOWLEDGED.text,
        type: 'ephemeral',
        via: 'immediate',
      },
      { user: PERSON, text: 'Nothing is running.', type: 'ephemeral', via: 'response_url' },
    ])
    // Slack takes five answers at one response_url, and refuses a sixth.
    for (let more = 1; more < 5; more++)
      await far.integration.answer(command, { text: `Answer ${more + 1}.` })
    await expect(far.integration.answer(command, { text: 'One too many.' })).rejects.toMatchObject({
      said: 'used_url',
    })
    // A message after it is still heard: the command threw nothing on the way.
    await far.direct('after the command')
    await until('the message', () => heard.some((one) => one.kind === 'message'))
  })
})

describe('the slash command a far end plays', () => {
  it('is typed in its giver’s own DM, so a stranger’s never carries the person’s', async () => {
    const far = await slackFarEnd({ ackMs: 200 })
    closes.push(() => far.close())
    const heard: Envelope[] = []
    await far.listen((one) => heard.push(one))
    await far.command?.('status')
    await far.command?.('budget', 'stranger')
    const theirs = await until('the stranger’s command', () =>
      heard.find((one) => one.kind === 'command' && one.author.id === far.stranger),
    )
    const mine = heard.find((one) => one.kind === 'command' && one.author.id === far.person)
    expect(mine?.at.place).toBe(DM)
    expect(theirs.at.place).toBe(far.fake.dmWith(STRANGER))
    expect(theirs.at.place).not.toBe(DM)
  })
})
