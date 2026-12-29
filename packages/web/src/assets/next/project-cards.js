// Settings › Projects, its own place in the menu: a card per project saying
// what it may run on, and one project's page with its picker kept in view,
// its accounts and models by kind of work, and Link an account. Every sentence
// about what runs where is the machine's (`project-cards.ts`), never this page's.
// Its answers come from `/api/projects`, put into the shape every plain screen
// is drawn from; a press here names its own door (`post`), as Accounts' does.

const PROJECTS = '/api/projects'

/** What asks for the machine's projects. */
export const PROJECTS_ASKED = { do: 'look' }

const part = (key, title, over = {}) => ({
  key,
  title,
  said: '',
  blocks: [],
  rows: [],
  presses: [],
  ...over,
})
const row = (key, name, over = {}) => ({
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
const press = (words, body, over = {}) => ({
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
const ask = (name, label, kind = 'line', over = {}) => ({
  name,
  label,
  kind,
  value: '',
  options: [],
  empty: false,
  ...over,
})
const fact = (name, words, tone = '') => ({ name, words, tone })

/** What each size of work is called where a person reads it: `link-rows.ts`' `WORK`. */
const WORK = { large: 'Heavy work', medium: 'Normal work', small: 'Easy work' }

/**
 * The page: every project's card, or with `at` one project's own. `linking` is
 * what a link would do, as the machine said it after `says`, with what to send back.
 */
export function projectCardsPage(answer, at, linking = null) {
  const all = answer.projects ?? []
  const one = all.find((each) => each.name === at)
  return {
    page: 'links',
    at: one === undefined ? '' : one.name,
    tabs: [],
    by: [],
    said:
      one === undefined
        ? 'What each project may run on, and its own settings.'
        : `Settings for ${one.name} only. Anything not set here follows Settings.`,
    parts: one === undefined ? all.map(cardOf) : projectParts(one, all, linking),
    next: null,
    why: null,
    ...(one === undefined ? {} : { up: { at: '', words: 'Projects', picker: pickerOf(all, one) } }),
  }
}

/** One project's card: what it may run on, linking to its own page. */
function cardOf(one) {
  return part(`project:${one.name}`, one.name, {
    half: true,
    marks: one.company === null ? [] : [one.company],
    rows: [
      // Named, so the whole card is one link to its page and a screen reader says where.
      row(`runs:${one.name}`, `Open ${one.name}`, {
        facts: [fact('Can run on', one.runsOn)],
        to: { page: 'links', at: one.name },
      }),
    ],
  })
}

/** The picker that names the project and moves to the one before or after it. */
function pickerOf(all, one) {
  const at = all.findIndex((each) => each.name === one.name)
  return {
    names: all.map((each) => each.name),
    before: all[at - 1]?.name ?? null,
    after: all[at + 1]?.name ?? null,
  }
}

/** One project's page: what it may run on, its links by kind of work, and Link an account. */
function projectParts(one, _all, linking) {
  const parts = [
    part('runs', '', {
      rows: [
        row('runs', '', { facts: [fact('Can run on', one.runsOn)] }),
        // Its rows in Settings, and what its agents reached for outside it, which only that page has.
        row('settings', 'Its other settings', {
          to: { page: 'settings', at: `projects/${one.name}` },
        }),
      ],
    }),
  ]
  for (const kind of one.work) {
    parts.push(
      part(`work:${kind.size}`, `${WORK[kind.size]} · tried in this order`, {
        half: true,
        said: kind.rows.length === 0 ? 'Nothing is linked for it.' : '',
        rows: kind.rows.map((each) =>
          row(
            `link:${kind.size}:${each.at}:${each.account ?? ''}:${each.model}`,
            `${each.at}  ${each.account ?? 'your own sign-in'}`,
            {
              said: each.model === '' ? 'any model it has' : each.model,
              tone: each.off === '' ? '' : 'bad',
              facts: each.off === '' ? [] : [fact('Not used', each.off, 'bad')],
              presses: [
                press(
                  'Unlink',
                  {
                    do: 'unlink',
                    project: one.name,
                    account: each.account ?? 'default',
                    ...(each.model === '' ? {} : { model: each.model }),
                  },
                  { sure: 'Unlink it? Press again', menu: true },
                ),
              ],
            },
          ),
        ),
      }),
    )
  }
  parts.push(linkPart(one, linking))
  return parts
}

/** Link an account: only those the rules allow, the rest greyed out with why, and what it would change. */
function linkPart(one, linking) {
  const may = one.offers.filter((each) => each.off === '')
  const not = one.offers.filter((each) => each.off !== '')
  if (linking !== null) {
    return part('linking', `Link ${linking.account} to ${one.name}`, {
      blocks: [{ name: 'What it changes', words: linking.said, code: false }],
      presses: [
        press(
          'Link it',
          {
            do: 'link',
            project: one.name,
            account: linking.account,
            ...(linking.model ? { model: linking.model } : {}),
            ...(linking.for ? { for: linking.for } : {}),
            seen: linking.seen,
          },
          { main: true },
        ),
        { ...press('Cancel', PROJECTS_ASKED), post: { does: 'unlinking' } },
      ],
    })
  }
  const models = may.flatMap((each) =>
    each.models.map((model) => ({
      value: model.id,
      words: model.name,
      note: '',
      when: { ask: 'account', is: [each.account] },
    })),
  )
  return part('link', '', {
    said: not.length === 0 ? '' : not.map((each) => `${each.account}: ${each.off}`).join(' · '),
    presses:
      may.length === 0
        ? []
        : [
            press(
              'Link an account',
              { do: 'says', project: one.name },
              {
                main: true,
                asks: [
                  ask('account', 'Account', 'pick', {
                    value: may[0].account,
                    options: may.map((each) => ({
                      value: each.account,
                      words: each.account,
                      note:
                        each.models.length === 0
                          ? 'Its models were never read: every model it has.'
                          : '',
                    })),
                  }),
                  ask('model', 'Model', 'pick', {
                    value: '',
                    empty: true,
                    options: [{ value: '', words: 'Every model it has', note: '' }, ...models],
                  }),
                  ask('for', 'For', 'pick', {
                    value: '',
                    empty: true,
                    options: [
                      { value: '', words: 'Every kind of work', note: '' },
                      { value: 'large', words: 'Heavy work', note: '' },
                      { value: 'medium', words: 'Normal work', note: '' },
                      { value: 'small', words: 'Easy work', note: '' },
                    ],
                  }),
                ],
              },
            ),
          ],
  })
}
