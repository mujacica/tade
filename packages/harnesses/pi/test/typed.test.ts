import { describe, expect, it } from 'vitest'
import { typedHere } from '../src/tade.ts'

// Which of the words pi takes in a person typed in its own editor — what the
// supervision extension says as `typed_in_lane` — read off pi's own `source`.

describe('words pi took in', () => {
  const argv = ['node', 'pi', '--session', 's1', 'fix the refund flow']

  it('are the person’s when typed in its editor', () => {
    expect(typedHere('interactive', 'yes, option B', argv)).toBe(true)
  })

  it('are Tade’s when they came as a steer or over its protocol', () => {
    expect(typedHere('extension', 'yes, option B', argv)).toBe(false)
    expect(typedHere('rpc', 'yes, option B', argv)).toBe(false)
    expect(typedHere(undefined, 'yes, option B', argv)).toBe(false)
  })

  it('are Tade’s opening, which its command line hands over as typed', () => {
    expect(typedHere('interactive', 'fix the refund flow', argv)).toBe(false)
  })

  it('are nobody’s answer where they are a command or a shell line', () => {
    expect(typedHere('interactive', '/name refunds', argv)).toBe(false)
    expect(typedHere('interactive', '!ls', argv)).toBe(false)
    expect(typedHere('interactive', '', argv)).toBe(false)
  })
})
