import { testIntegration, until } from '@tade/integrations-core/conformance'
import { checkDelivery } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { DM, slackFarEnd } from '../src/fake.ts'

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
  it('is verified at /hooks/slack/commands and heard as Socket Mode hears it: not at all', async () => {
    const far = await slackFarEnd({ webhook: (delivery) => checkDelivery('slack', delivery) })
    closes.push(() => far.close())
    const heard: string[] = []
    await far.listen((one) => heard.push(one.kind))
    far.fake.command('status', DM)
    await until('the door’s answer', () => far.fake.answered.length === 1)
    expect(far.fake.undelivered).toEqual([])
    // A message after it is still heard: the command threw nothing on the way.
    await far.direct('after the command')
    await until('the message', () => heard.length === 1)
    expect(heard).toEqual(['message'])
  })
})
