// Groups, in Settings beside Projects and Accounts (`settings-home.js`): a card per group of
// projects, Tade's own first, and one group's page — its projects, its accounts, its own
// Tade and what its projects share. Which accounts may be whose and what a change would stop
// are the machine's words (`group-cards.ts`, `linking.ts`), read before anything is done.
// What a group's settings are is Settings' own page of it (`project-groups/<id>`), whose
// rows and presses are placed here and never written a second time.

import { marksOf } from './account-marks.js'
import { cardsPage, part, pickerOf, press, row, sayingPart } from './plain-parts.js'

const WORDS = 'Groups'

/** A part of the settings page of a group, by its section's title. */
const section = (settings, title) =>
  settings.parts.find((one) => one.key === `project-groups:${title}`)

/** `settings` is Settings' page of this group; `asking` what a change would do, read first. */
export function groupsPage(answer, settings, at, asking = null) {
  const groups = answer.groups ?? []
  const marks = marksOf(answer.accounts ?? [])
  const one = groups.find((each) => each.id === at)
  if (one === undefined)
    return cardsPage(
      'groups',
      WORDS,
      [newPart(settings), tadeCard(answer, marks), ...groups.map((each) => cardOf(each, marks))],
      'Projects that belong together: they share settings, and can have accounts and a Tade of their own.',
    )
  return cardsPage(
    'groups',
    WORDS,
    groupParts(one, settings, marks, asking),
    '',
    one.id,
    pickerOf('groups', WORDS, groups, one.id),
  )
}

const accountItems = (names, marks) => names.map((name) => ({ words: name, mark: marks.get(name) }))
const projectItems = (names) =>
  names.length === 0
    ? [{ words: 'none yet', tone: 'quiet' }]
    : names.map((name) => ({ words: name }))

/** New group: the settings row's own press, asked for by name and nothing else. */
function newPart(settings) {
  const make = settings.parts
    .flatMap((one) => one.rows)
    .find((one) => one.key === 'new_group')
    ?.presses.find((one) => one.asks.length > 0)
  return part('new', '', {
    presses:
      make === undefined
        ? []
        : [
            {
              ...make,
              words: 'New group',
              main: true,
              save: 'Make it',
              asks: make.asks.map((one) => ({ ...one, label: 'What to call it' })),
            },
          ],
  })
}

/** Tade's own: every project no group keeps for itself. Set up in Settings, as it always was. */
function tadeCard(answer, marks) {
  const tade = answer.tade ?? { name: 'Tade', projects: [], account: '' }
  return part('tade-own', tade.name, {
    half: true,
    marks: ['Everything else'],
    to: { page: 'settings', at: 'talking-to-tade' },
    said: tade.held ?? '',
    rows: [
      row('tade-own', '', {
        lists: [
          { name: 'Projects', items: projectItems(tade.projects) },
          { name: 'Tade runs on', items: accountItems([tade.account], marks) },
        ],
      }),
    ],
  })
}

function cardOf(one, marks) {
  const runs = one.company ? one.owns.map((each) => each.name) : one.runs
  return part(`group:${one.id}`, one.title, {
    half: true,
    to: { page: 'groups', at: one.id },
    marks: one.company ? ['Kept apart'] : [],
    rows: [
      row(`group:${one.id}`, '', {
        lists: [
          { name: 'Projects', items: projectItems(one.projects) },
          {
            name: one.company ? 'Its accounts' : 'Runs on',
            items:
              runs.length === 0 ? [{ words: 'none yet', tone: 'warn' }] : accountItems(runs, marks),
          },
          ...(one.tade === null
            ? []
            : [
                {
                  name: 'Its own Tade runs on',
                  items:
                    one.tade.account === null
                      ? [{ words: 'no account yet, so it does not run', tone: 'warn' }]
                      : accountItems([one.tade.account], marks),
                },
              ]),
        ],
      }),
    ],
  })
}

const says = (words, change, over = {}) => press(words, { do: 'says-group', change }, over)

/** What is being asked about, over the press that does it, in the place it was pressed. */
function sayingOf(asking, change, title, words) {
  if (asking === null || JSON.stringify(asking.change) !== JSON.stringify(change)) return null
  return sayingPart(title, asking, words, { do: 'group', change })
}

function groupParts(one, settings, marks, asking) {
  const removing = section(settings, 'Removing it')
  const shared = section(settings, 'What they share')
  return [
    projectsPart(settings),
    ...accountsParts(one, marks, asking),
    ...tadeParts(one, settings, asking),
    ...(shared === undefined ? [] : [{ ...shared, title: 'Settings its projects share' }]),
    part('about', 'This group', {
      rows: [
        ...settings.parts.flatMap((each) =>
          each.rows.filter((each) => each.key === `groups.${one.id}.title`),
        ),
        ...(removing?.rows ?? []),
      ],
      ...(one.company ? { said: 'To remove it, make it an ordinary group first.' } : {}),
    }),
  ].filter((each) => each !== null)
}

/** What moving a project changes, but for whose it is, which the press says already. */
function moving(one) {
  if (one.name === 'Default') return []
  const words = one.words
    .split('; ')
    .filter((each) => !each.startsWith('Company: ') && each !== 'no value changes')
    .join('; ')
  return words === '' ? [] : [{ ...one, words }]
}

/** Every project, in it or not, each with the one press that moves it: in it first. */
function projectsPart(settings) {
  const rows = section(settings, 'Projects in it')?.rows ?? []
  const isIn = (each) => each.presses.some((one) => one.typed?.value === 'false')
  const drawn = [...rows.filter(isIn), ...rows.filter((each) => !isIn(each))].map((each) => ({
    ...each,
    said: isIn(each) ? 'in this group' : '',
    tone: 'good',
    facts: each.facts.flatMap(moving),
    long: '',
  }))
  return part('projects', 'Projects', { rows: drawn, half: true })
}

/** The accounts that are a company's own, and those that could be; or where its projects run. */
function accountsParts(one, marks, asking) {
  if (!one.company)
    return [
      part('accounts', 'Accounts', {
        half: true,
        said: 'Each project uses the accounts it was given. Choose them on the project.',
        rows: one.runs.map((name) => row(`runs:${name}`, name, { mark: marks.get(name) })),
      }),
    ]
  const mine = one.owns.map((each) => {
    const change = { do: 'give', account: each.account, company: null }
    return {
      each,
      change,
      saying: sayingOf(asking, change, `Take ${each.name} from ${one.title}?`, 'Take it away'),
    }
  })
  const rest = one.offers.map((each) => {
    const change = { do: 'give', account: each.account, company: one.id }
    return {
      each,
      change,
      saying: sayingOf(asking, change, `Give ${each.name} to ${one.title}?`, 'Give it'),
    }
  })
  return [
    part('accounts', 'Accounts', {
      half: true,
      said:
        one.owns.length === 0
          ? 'None yet, so nothing of it can run. Add one.'
          : 'Only these carry its projects.',
      rows: [
        ...mine.map(({ each, change }) =>
          row(`own:${each.account}`, each.name, {
            mark: marks.get(each.name),
            said: 'its own',
            tone: 'good',
            presses: [says('Remove', change)],
          }),
        ),
        ...rest.map(({ each, change }) =>
          row(`offer:${each.account}`, each.name, {
            mark: marks.get(each.name),
            said: each.off,
            tone: 'quiet',
            presses: each.off === '' ? [says('Add', change)] : [],
          }),
        ),
      ],
    }),
    ...[...mine, ...rest].map((each) => each.saying),
  ]
}

/** Its own Tade: the settings it has where it has one, else what it takes to have one. */
function tadeParts(one, settings, asking) {
  const apart = { do: 'company', group: one.id, on: true }
  const joined = { do: 'company', group: one.id, on: false }
  const several = { do: 'orchestrators', each: true }
  const own = section(settings, 'Its orchestrator')
  const title = `${one.title}’s own Tade`
  const saying =
    sayingOf(asking, apart, `Keep ${one.title} apart?`, 'Keep it apart') ??
    sayingOf(asking, joined, `Make ${one.title} an ordinary group?`, 'Make it ordinary') ??
    sayingOf(asking, several, 'Give each group kept apart its own Tade?', 'Give each its own')
  if (!one.company)
    return [
      part('tade', title, {
        said: `Tade has these projects now. Kept apart, ${one.title} has a Tade of its own, and its projects run only on its own accounts.`,
        presses: [says('Keep it apart', apart, { main: true })],
      }),
      saying,
    ]
  return [
    part('tade', title, {
      ...(one.tade === null
        ? { said: 'One Tade has every project now, this group’s too.' }
        : one.tade.account === null
          ? { said: 'It does not run yet: choose one of its accounts.' }
          : {}),
      rows: (own?.rows ?? []).map((each) => ({
        ...each,
        name: each.name.replace(/^Its orchestrator’s (.)/, (_, first) => first.toUpperCase()),
      })),
      presses: [
        ...(one.tade === null
          ? [says('Give each group its own Tade', several, { main: true })]
          : [
              {
                ...press(`Talk to ${one.title}`, null, { main: true }),
                post: { does: 'talk', id: one.id },
              },
            ]),
        says('Make it an ordinary group', joined),
      ],
    }),
    saying,
  ]
}
