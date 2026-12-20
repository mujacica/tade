import { describe, expect, it } from 'vitest'
import {
  REACTION_DEFAULTS,
  REACTION_STATES,
  reactionKey,
  reactionName,
  slackReactions,
} from '../src/slack-reactions.ts'

describe('a Slack reaction, as the config writes it', () => {
  it('takes a name with or without its colons, a custom one included', () => {
    expect(reactionName('eyes')).toBe('eyes')
    expect(reactionName(':eyes:')).toBe('eyes')
    expect(reactionName(' :Junior-Thinking: ')).toBe('junior-thinking')
    expect(reactionName('+1')).toBe('+1')
    expect(reactionName('wave::skin-tone-3')).toBe('wave::skin-tone-3')
  })

  it('turns one off by empty or none, and leaves one not written to its default', () => {
    expect(reactionName('')).toBeNull()
    expect(reactionName('  ')).toBeNull()
    expect(reactionName('none')).toBeNull()
    expect(reactionName(undefined)).toBeUndefined()
  })

  it('refuses what is not an emoji’s name, in words', () => {
    expect(() => reactionName('two words')).toThrow('is not an emoji’s name')
    expect(() => reactionName(':eyes')).not.toThrow()
    expect(() => reactionName('👀')).toThrow('like eyes or :eyes:')
    expect(() => reactionName(3)).toThrow('written as text')
  })
})

describe('the reactions a server’s Slack marks messages with', () => {
  it('are the defaults where nothing is written', () => {
    expect(slackReactions().reactions).toEqual(REACTION_DEFAULTS)
    expect(REACTION_DEFAULTS).toEqual({
      seen: 'eyes',
      working: 'hourglass_flowing_sand',
      needs_you: 'raising_hand',
      done: 'white_check_mark',
      failed: 'x',
      declined: 'no_entry_sign',
    })
  })

  it('read each state from extensions.intake.slack.reactions, nested as the config writes it', () => {
    expect(reactionKey('needs_you')).toBe('slack.reactions.needs_you')
    const read = slackReactions({
      slack: { reactions: { seen: ':junior-thinking:', done: 'junior-done', working: '' } },
    })
    expect(read.problems).toEqual([])
    expect(read.reactions).toMatchObject({
      seen: 'junior-thinking',
      working: null,
      done: 'junior-done',
      failed: 'x',
    })
  })

  it('keep the default for one that is not a name, and say so', () => {
    const read = slackReactions({ slack: { reactions: { failed: 'not one' } } })
    expect(read.reactions.failed).toBe('x')
    expect(read.problems).toEqual([
      expect.stringContaining('slack.reactions.failed: “not one” is not an emoji’s name'),
    ])
    expect(REACTION_STATES).toHaveLength(6)
  })
})
