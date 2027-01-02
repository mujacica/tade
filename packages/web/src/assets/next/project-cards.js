// Projects, in Settings (`settings-home.js`): a card per project with the accounts it runs on, a
// mark each, and one project's page, where each account it uses has Change (its model and how
// hard it thinks) and Remove beside it, and each it could use has Add. Every sentence about what
// runs where is the machine's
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
    projectParts(one, marks, answer.own ?? OWN, asking, answer.levels ?? []),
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

/** What a project links, a row a link in the order of its list, with the kinds of work each is for. */
function linksOf(one, own) {
  const found = new Map()
  for (const kind of one.work)
    for (const each of kind.rows) {
      const key = `${each.row}:${each.account ?? ''}:${each.model}`
      const had = found.get(key) ?? { ...each, key, name: each.account ?? own, sizes: [] }
      had.sizes.push(kind.size)
      found.set(key, had)
    }
  return [...found.values()].sort((a, b) => a.row - b.row)
}

function projectParts(one, marks, own, asking, levels) {
  const links = linksOf(one, own)
  const none = one.work.filter((kind) => kind.rows.length === 0)
  const free = links.length > 0 ? [] : (one.accounts ?? [])
  return [
    part('uses', `Accounts ${one.name} runs on`, {
      said:
        links.length === 0
          ? one.runsOn
          : links.length > 1
            ? 'Tried from the top, and each takes work only when it says.'
            : '',
      rows: [
        ...links.map((each) => usedRow(one, each, marks, links.length === 1, levels)),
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
      ? addPart(one, marks, levels)
      : asking.row !== undefined
        ? sayingPart(`Change ${asking.account} in ${one.name}?`, asking, 'Save it', {
            do: 'relink',
            project: one.name,
            row: asking.row,
            account: asking.account,
            ...(asking.was ? { was: asking.was } : {}),
            ...(asking.model ? { model: asking.model } : {}),
            ...(asking.thinking ? { thinking: asking.thinking } : {}),
            ...(asking.when ? { when: asking.when } : {}),
          })
        : sayingPart(`Add ${asking.account} to ${one.name}?`, asking, 'Add it', {
            do: 'link',
            project: one.name,
            account: asking.account,
            ...(asking.model ? { model: asking.model } : {}),
            ...(asking.for ? { for: asking.for } : {}),
            ...(asking.thinking ? { thinking: asking.thinking } : {}),
            ...(asking.when ? { when: asking.when } : {}),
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

/** One link: what it runs and for what, Change, and Remove. The only one says why it stays. */
function usedRow(one, each, marks, only, levels) {
  return row(`link:${each.key}`, each.name, {
    mark: marks.get(each.name),
    said: [
      each.model === '' ? 'any model' : each.model,
      ...(each.thinking ? [`thinking ${each.thinking}`] : []),
      workSaid(each.sizes),
      ...(each.takes ? [each.takes] : []),
    ].join(' · '),
    tone: each.when === 'unsaid' ? 'warn' : '',
    facts: each.off === '' ? [] : [fact('Not used', each.off, 'bad')],
    presses: [
      changePress(one, each, levels),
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
function addPart(one, marks, levels) {
  if (one.offers.length === 0) return part('add', '')
  return part('add', 'Add an account', {
    rows: one.offers.map((each) =>
      row(`add:${each.account}`, each.account, {
        mark: marks.get(each.account),
        said: each.off,
        tone: 'quiet',
        presses: each.off === '' ? [addPress(one, each, levels)] : [],
      }),
    ),
  })
}

const pick = (name, label, options, value = '') => ({
  name,
  label,
  kind: 'pick',
  value,
  empty: true,
  options,
})

/** The models an account has, `now` among them though it is on no list that was read. */
function modelPick(models, now = '') {
  const listed = now === '' || models.some((model) => model.id === now)
  const note = models.length === 0 ? 'Its models were never read.' : ''
  return pick(
    'model',
    'Model',
    [
      { value: '', words: 'Every model it has', note },
      ...(listed ? [] : [{ value: now, words: now, note }]),
      ...models.map((model) => ({ value: model.id, words: model.name, note: '' })),
    ],
    now,
  )
}

/** How hard it thinks: each level only beside a model that has it, where its account said. */
function thinkingPick(models, levels, now = '', model = '') {
  const ids = ['', ...models.map((model) => model.id), ...(model === '' ? [] : [model])]
  // Shown beside every model but those said to lack it (`when`, as `plain-screen.js` reads it).
  const has = (level) => {
    const lacks = models.filter((one) => one.levels.length > 0 && !one.levels.includes(level))
    if (lacks.length === 0) return {}
    const without = new Set(lacks.map((one) => one.id))
    return { when: { ask: 'model', is: ids.filter((id) => !without.has(id)) } }
  }
  return pick(
    'thinking',
    'Thinking effort',
    [
      { value: '', words: 'Default', note: 'High, or its route’s where the link names no model.' },
      ...levels.map((level) => ({ value: level, words: level, note: '', ...has(level) })),
    ],
    now,
  )
}

/** When it takes work: nothing moves to an account that does not say. */
function whenPick(now) {
  return pick(
    'when',
    'Takes work',
    [
      ...(now === 'unsaid'
        ? [{ value: '', words: 'Not said yet', note: 'Nothing starts on it by itself.' }]
        : []),
      {
        value: 'always',
        words: 'Always',
        note: 'Whenever it can run it, in its place in the list.',
      },
      {
        value: 'full',
        words: 'When the plans before it are full',
        note: 'Never because one before it could not run for another reason.',
      },
      { value: 'asked', words: 'Only when asked for', note: 'You or Tade name it for a task.' },
    ],
    now === 'unsaid' ? '' : now,
  )
}

/** Its model and thinking changed where it stands: what it is for and its place stay. */
function changePress(one, each, levels) {
  const models = (one.uses ?? []).find((use) => use.account === each.account)?.models ?? []
  return press(
    'Change',
    {
      do: 'says-relink',
      project: one.name,
      row: each.row,
      account: each.account ?? 'default',
      ...(each.model === '' ? {} : { was: each.model }),
    },
    {
      save: 'See what it changes',
      asks: [
        modelPick(models, each.model),
        thinkingPick(models, levels, each.thinking, each.model),
        whenPick(each.when),
      ],
    },
  )
}

function addPress(one, each, levels) {
  return press(
    'Add',
    { do: 'says', project: one.name, account: each.account },
    {
      save: 'See what it changes',
      asks: [
        modelPick(each.models),
        thinkingPick(each.models, levels),
        pick('for', 'For', [
          { value: '', words: 'Every kind of work', note: '' },
          { value: 'large', words: 'Heavy work', note: '' },
          { value: 'medium', words: 'Normal work', note: '' },
          { value: 'small', words: 'Easy work', note: '' },
        ]),
        // The first always does; one beside others hands nothing over unless it says so.
        whenPick(one.linked ? 'full' : 'always'),
      ],
    },
  )
}
