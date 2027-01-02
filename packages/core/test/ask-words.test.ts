import { describe, expect, it } from 'vitest'
import { askWords, moreFolds, namedDocuments, withoutPlaces } from '../src/ask-words.ts'

// What an item asks, apart from everything written with it: the words are divided and never rewritten.

const MOCK_AT =
  '/Users/mujacic/.tade/projects/tade/documents/mock-of-the-project-side/project-side-mock.html'
/** As it was put on 2 Jan 2027, when Amir's Inbox drew it as thirteen lines with the path in them. */
const MOCK_ASKED = `The mock is ready: ${MOCK_AT}. Which direction should be built? All three show Stop, Start or Close in each agent's row, the rest under ⋯, and "Close 2 finished" on Agents, on the closed Duo too. Open it in away to try those buttons; in the app folds, tabs and menus work, but Stop, Start and Close do nothing. I have not seen it drawn in a browser or on a device, so the first look may turn up layout faults.`

describe('the question alone', () => {
  it('finds it in the middle of everything an agent wrote, and keeps the rest', () => {
    const { asks, more } = askWords(namedDocuments(MOCK_ASKED, [MOCK_AT]))
    expect(asks).toBe('Which direction should be built?')
    expect(more).toContain('The mock is ready: project-side-mock.html.')
    expect(more).toContain('the first look may turn up layout faults.')
    expect(more).not.toContain('/')
    expect(moreFolds(more)).toBe(true)
  })

  it('leaves a short question as it is, with nothing beside it', () => {
    expect(askWords('Fold or split?')).toEqual({ asks: 'Fold or split?', more: '' })
  })

  it('puts the details after what was round the question', () => {
    const { asks, more } = askWords('Which of the two should be built?', 'Both are drawn.')
    expect(asks).toBe('Which of the two should be built?')
    expect(more).toBe('Both are drawn.')
  })

  it('never loses a word of what was written', () => {
    const { asks, more } = askWords(MOCK_ASKED)
    for (const word of MOCK_ASKED.split(/\s+/)) expect(`${asks} ${more}`).toContain(word)
  })
})

describe('where a file is', () => {
  it('is never said: a document goes by its name, home written out or not', () => {
    const short = MOCK_ASKED.replace('/Users/mujacic', '~')
    for (const words of [namedDocuments(MOCK_ASKED), namedDocuments(short, [MOCK_AT])]) {
      expect(words).toContain('The mock is ready: project-side-mock.html. Which')
      expect(words).not.toContain('.tade')
    }
  })

  it('is its last name in a notification, and words with a slash are left', () => {
    expect(withoutPlaces('Read /h/a/plan.md, and/or ask')).toBe('Read plan.md, and/or ask')
  })
})
