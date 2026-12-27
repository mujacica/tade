import { describe, expect, it } from 'vitest'
import { postsWords } from '../../src/view/automations.ts'

// What an automation's row says under its name about where its runs land.

describe('where an automation posts, in words', () => {
  it('says #tade-here for one that is nobody’s and says nowhere, and its project otherwise', () => {
    expect(postsWords({ project: 'here' })).toBe('posts in #tade-here')
    expect(postsWords({ project: 'tade' })).toBe('posts in tade, as it always has')
    expect(postsWords({ project: 'here', posts: { place: 'channel:disk', thread: 'new' } })).toBe(
      'a thread each run in #disk',
    )
  })
})
