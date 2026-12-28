import { describe, expect, it } from 'vitest'
import { postsWords } from '../../src/view/automations.ts'

// What an automation's row says under its name about where its runs land.

describe('where an automation posts, in words', () => {
  it('says #general for one that is nobody’s and says nowhere, and nowhere for a project’s', () => {
    expect(postsWords({ project: 'here' })).toBe('posts in #general')
    expect(postsWords({ project: 'tade' })).toBe('posts nowhere: its work is its agent’s')
    expect(postsWords({ project: 'here', posts: { place: 'channel:disk', thread: 'new' } })).toBe(
      'a thread each run in #disk',
    )
  })
})
