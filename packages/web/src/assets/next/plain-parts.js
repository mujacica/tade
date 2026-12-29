// What a plain screen is made of (`plain-screen.js` draws it), for the pages this page makes
// itself out of another door's answer: Projects and Groups, whose door is `/api/projects`.

const PROJECTS = '/api/projects'

/** What asks for the machine's projects and groups. */
export const PROJECTS_ASKED = { do: 'look' }

export const part = (key, title, over = {}) => ({
  key,
  title,
  said: '',
  blocks: [],
  rows: [],
  presses: [],
  ...over,
})
export const row = (key, name, over = {}) => ({
  key,
  name,
  said: '',
  tone: '',
  facts: [],
  long: '',
  url: '',
  to: null,
  file: null,
  presses: [],
  ...over,
})
export const press = (words, body, over = {}) => ({
  verb: '',
  about: '',
  was: '',
  typed: {},
  asks: [],
  sure: '',
  off: '',
  words,
  post: { path: PROJECTS, body },
  ...over,
})
export const fact = (name, words, tone = '') => ({ name, words, tone })

/** What a change would do, as the machine said it, over the press that does it. */
export function sayingPart(title, asking, words, body) {
  return part('asking', title, {
    asking: true,
    blocks: [{ name: 'What it changes', words: asking.said, code: false }],
    presses: [
      press(words, { ...body, seen: asking.seen }, { main: true }),
      { ...press('Cancel', PROJECTS_ASKED), post: { does: 'unasked' } },
    ],
  })
}

/** The picker that names one of several and moves to the one before or after it. */
export function pickerOf(view, words, all, at) {
  const now = all.findIndex((one) => one.id === at)
  return {
    view,
    words,
    all,
    at,
    before: all[now - 1]?.id ?? null,
    after: all[now + 1]?.id ?? null,
  }
}

/** A page of cards, or with `one` that one's own, under its picker. */
export const cardsPage = (page, words, parts, said, one = null, picker = null) => ({
  page,
  at: one ?? '',
  tabs: [],
  by: [],
  said,
  parts,
  next: null,
  why: null,
  ...(one === null ? {} : { up: { at: '', words, picker } }),
})
