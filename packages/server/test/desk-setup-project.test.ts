import { describe, expect, it } from 'vitest'
import { listSaid, weighs } from '../src/desk/setup-project.js'

// The words of Setup's First project step (`desk/setup-project.js`); its
// presses are in `away-screens.test.ts`, and the server's half in
// `project-fetch.test.ts`.

describe('the repositories, in words', () => {
  it('says what one weighs, and nothing where it is empty or nobody said', () => {
    expect([null, 0, 12, 2048, 1_572_864].map(weighs)).toEqual(['', '', '12 KB', '2 MB', '1.5 GB'])
  })

  it('tells none given from none found, and a cut list from a whole one', () => {
    const none = { shown: [], of: 0, complete: true }
    expect(listSaid(none, ' ')).toContain('was not given any')
    expect(listSaid(none, 'shop')).toContain('has that in its name')
    expect(listSaid({ shown: [1, 2], of: 9, complete: true }, '')).toBe(
      'The first 2 of 9. Search to find the others.',
    )
    expect(listSaid({ shown: [1], of: 1, complete: false }, '')).toContain('Some may be missing')
    expect(listSaid({ shown: [1], of: 1, complete: true }, '')).toBe('')
  })
})
