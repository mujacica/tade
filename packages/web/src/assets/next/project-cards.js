// Projects, in Settings (`settings-home.js`): a card per project with the accounts it runs on, a
// mark each, and one project's page, where each account it uses has Remove beside it and
// each it could use has Add. Every sentence about what runs where is the machine's
// (`project-cards.ts`), never this page's. Its answers come from `/api/projects`, put into the
// shape every plain screen is drawn from; a press here names its own door (`post`).

import { marksOf } from './account-marks.js'
import { cardsPage, fact, part, pickerOf, press, row, sayingPart } from './plain-parts.js'

/** What each size of work is called where a person reads it: `link-rows.ts`' `WORK`. */
const WORK = { large: 'Heavy', medium: 'Normal', small: 'Easy' }

/** Your own sign-in, where the machine did not say its name. */
const OWN = 'your own sign-in'

/** Sizes in words: every one of them, or which. */
const workSaid = (sizes) =>
  sizes.length === 3
    ? 'every kind of work'
    : `${sizes.map((one, at) => (at === 0 ? WORK[one] : WORK[one].toLowerCase())).join(' and ')} work`

/**
 * The page: every project's card, or with `at` one project's own. `asking` is what adding
 * an account would do, as the machine said it after `says`, with what to send back.
 */
export function projectCardsPage(answer, at, asking = null) {
  const all = answer.projects ?? []
  const marks = marksOf(answer.accounts ?? [])
  const one = all.find((each) => each.name === at)
  const words = 'Projects'
  if (one === undefined)
    return cardsPage(
      'links',
      words,
      all.map((each) => cardOf(each, marks, answer.own ?? OWN)),
      'The accounts each project runs on. Open one to add or remove an account.',
    )
  return cardsPage(
    'links',
    words,
    projectParts(one, marks, answer.own ?? OWN, asking),
    '',
    one.name,
    pickerOf(
      'links',
      words,
      all.map((each) => ({ id: each.name, title: each.name })),
      one.name,
    ),
  )
}

/** One project's card: the accounts it runs on in the order they are tried, and its group. */
function cardOf(one, marks, own) {
  const links = linksOf(one, own)
  const names = [...new Set(links.length > 0 ? links.map((each) => each.name) : one.accounts)]
  // An account every one of whose links is off now carries nothing, and says so.
  const off = (name) => links.length > 0 && links.every((each) => each.name !== name || each.off)
  return part(`project:${one.name}`, one.name, {
    half: true,
    to: { page: 'links', at: one.name },
    marks: one.group ? [one.group.title] : [],
    rows: [
      row(`runs:${one.name}`, '', {
        // Nothing to run on is said whole, by the machine: which link is missing, and why.
        facts: names.length === 0 ? [fact('Runs on', one.runsOn, 'warn')] : [],
        lists:
          names.length === 0
            ? []
            : [
                {
                  name: links.length > 0 ? 'Runs on' : 'Runs on any free account',
                  items: names.map((name) => ({
                    words: name,
                    mark: marks.get(name),
                    ...(off(name) ? { note: 'not used now', tone: 'quiet' } : {}),
                  })),
                },
              ],
      }),
    ],
  })
}

/** What a project links, a row an account and model, with the kinds of work each is for. */
function linksOf(one, own) {
  const found = new Map()
  for (const kind of one.work)
    for (const each of kind.rows) {
      const key = `${each.account ?? ''}:${each.model}`
      const had = found.get(key) ?? { ...each, key, name: each.account ?? own, sizes: [], order: 0 }
      had.sizes.push(kind.size)
      had.order = Math.max(had.order, each.at)
      found.set(key, had)
    }
  return [...found.values()].sort((a, b) => a.order - b.order)
}

function projectParts(one, marks, own, asking) {
  const links = linksOf(one, own)
  const none = one.work.filter((kind) => kind.rows.length === 0)
  const free = links.length > 0 ? [] : (one.accounts ?? [])
  return [
    part('uses', `Accounts ${one.name} runs on`, {
      said:
        links.length === 0
          ? one.runsOn
          : links.length > 1
            ? 'Tried from the top: the next is used when one has run out.'
            : '',
      rows: [
        ...links.map((each) => usedRow(one, each, marks, links.length === 1)),
        ...free.map((name) =>
          row(`free:${name}`, name, { mark: marks.get(name), said: 'free for any project' }),
        ),
        ...(links.length > 0 && none.length > 0
          ? [
              row(
                'none',
                `Nothing for ${none.map((kind) => WORK[kind.size].toLowerCase()).join(' or ')} work`,
                {
                  said: 'Add an account for it, or it cannot start.',
                  tone: 'warn',
                },
              ),
            ]
          : []),
      ],
    }),
    asking === null
      ? addPart(one, marks)
      : sayingPart(`Add ${asking.account} to ${one.name}?`, asking, 'Add it', {
          do: 'link',
          project: one.name,
          account: asking.account,
          ...(asking.model ? { model: asking.model } : {}),
          ...(asking.for ? { for: asking.for } : {}),
        }),
    part('rest', '', {
      rows: [
        ...(one.group
          ? [
              row('group', `Its group, ${one.group.title}`, {
                to: { page: 'groups', at: one.group.id },
              }),
            ]
          : []),
        // Its rows in Settings, and what its agents reached for outside it, which only that page has.
        row('settings', 'Its other settings', {
          to: { page: 'settings', at: `projects/${one.name}` },
        }),
      ],
    }),
  ]
}

/** One account it uses: for what, and Remove beside it. The only one says why it stays. */
function usedRow(one, each, marks, only) {
  return row(`link:${each.key}`, each.name, {
    mark: marks.get(each.name),
    said: `${each.model === '' ? 'any model' : each.model} · ${workSaid(each.sizes)}`,
    facts: each.off === '' ? [] : [fact('Not used', each.off, 'bad')],
    presses: [
      press(
        'Remove',
        {
          do: 'unlink',
          project: one.name,
          account: each.account ?? 'default',
          ...(each.model === '' ? {} : { model: each.model }),
        },
        only
          ? { off: 'Its only account: add another first.' }
          : { sure: `Remove ${each.name}? Press again` },
      ),
    ],
  })
}

/** The accounts it does not use, each with Add; one it may not have says why in its place. */
function addPart(one, marks) {
  if (one.offers.length === 0) return part('add', '')
  return part('add', 'Add an account', {
    rows: one.offers.map((each) =>
      row(`add:${each.account}`, each.account, {
        mark: marks.get(each.account),
        said: each.off,
        tone: 'quiet',
        presses: each.off === '' ? [addPress(one, each)] : [],
      }),
    ),
  })
}

const pick = (name, label, options, note = '') => ({
  name,
  label,
  kind: 'pick',
  value: '',
  empty: true,
  options: options.map(([value, words]) => ({ value, words, note })),
})

function addPress(one, each) {
  return press(
    'Add',
    { do: 'says', project: one.name, account: each.account },
    {
      save: 'See what it changes',
      asks: [
        pick(
          'model',
          'Model',
          [['', 'Every model it has'], ...each.models.map((model) => [model.id, model.name])],
          each.models.length === 0 ? 'Its models were never read.' : '',
        ),
        pick('for', 'For', [
          ['', 'Every kind of work'],
          ['large', 'Heavy work'],
          ['medium', 'Normal work'],
          ['small', 'Easy work'],
        ]),
      ],
    },
  )
}
