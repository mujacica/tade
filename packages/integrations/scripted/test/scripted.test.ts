import { testIntegration } from '@tade/integrations-core/conformance'
import { describe, expect, it } from 'vitest'
import { ScriptedIntegration, scriptedFarEnd } from '../src/index.ts'

testIntegration('scripted', async () => scriptedFarEnd())

describe('the scripted platform', () => {
  it('reads a delivery once, and nothing of one that is not its shape', () => {
    const one = new ScriptedIntegration()
    const body = JSON.stringify({
      kind: 'stop',
      id: 'ev-1',
      at: { integration: 'scripted', place: 'D-P1', thread: 'm1' },
      author: { id: 'P1' },
    })
    expect(one.read(body).envelopes).toHaveLength(1)
    expect(one.read(body).envelopes).toHaveLength(0)
    expect(() => one.read('not json')).toThrow()
  })

  it('refuses an edit of a message that is not there, or is in another conversation', async () => {
    const one = new ScriptedIntegration()
    const at = one.direct('hi')
    const elsewhere = one.direct('there')
    const first = await one.say(at, { text: 'a' }, 'k1')
    await expect(one.say(elsewhere, { text: 'b', replaces: first }, 'k2')).rejects.toThrow(
      'not_in_this_conversation',
    )
    await expect(
      one.say(at, { text: 'b', replaces: { ...first, external: 'm999' } }, 'k3'),
    ).rejects.toThrow('message_not_found')
    expect(() => one.press(first, 'nothing')).toThrow('no button')
  })
})
