import { describe, expect, it } from 'vitest'
import {
  COULD_NOT_ANSWER,
  failedAnswer,
  failedTurnOf,
  failedTurnWarning,
} from '../src/failed-answer.ts'

// A turn that could not answer, said to somebody on Slack: a sentence, never a provider's code.

describe('a failed answer said where somebody asked', () => {
  // 26 Dec, ipax: Amir's first "hello" came back as the raw error below.
  it('names no provider code or model id', () => {
    const said = failedAnswer('no_model: Model claude-code/claude-opus-5-6 is not available', true)
    expect(said).toBe(
      'I could not answer that: the model it is set to run on is not one its sign-in can use. The owner of this Tade has been told.',
    )
    expect(said).not.toMatch(/no_model|claude-code|opus/)
  })

  it('says a busy model, a refused sign-in and an unreachable one in words', () => {
    expect(failedAnswer('429 rate_limit_error')).toContain('busy or out of usage')
    expect(failedAnswer('401 {"error":{"message":"invalid x-api-key"}}')).toContain(
      'sign-in was refused',
    )
    expect(failedAnswer('fetch failed: ECONNRESET')).toContain('could not be reached')
  })

  it('keeps the words of a reason it does not know, without its code or JSON', () => {
    expect(
      failedAnswer(
        '400 {"error":{"message":"Mid-conversation reasoning effort is not supported"}}',
      ),
    ).toBe('I could not answer that: Mid-conversation reasoning effort is not supported.')
    expect(failedAnswer('')).toBe(
      'I could not answer that: its model ended the turn with an error.',
    )
  })

  it('is what the window begins such a line with', () => {
    expect(COULD_NOT_ANSWER).toBe('The orchestrator could not answer: ')
  })

  it("finds the reason in the window's line, and tells the owner it by user id", () => {
    expect(failedTurnOf(`${COULD_NOT_ANSWER}no_model: x`)).toBe('no_model: x')
    expect(failedTurnOf('The orchestrator stopped: gone')).toBeNull()
    expect(failedTurnWarning('u_2', 'slack:C1', 'no_model: x')).toBe(
      'u_2’s orchestrator could not answer on slack:C1: no_model: x',
    )
  })
})
