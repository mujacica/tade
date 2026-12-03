import { createHash } from 'node:crypto'
import { type Note, scopesOf } from '@tade/core'
import {
  askOf,
  type PlainPage,
  type PlainPress,
  type PlainRow,
  type PlainWanted,
  partOf,
  plainNone,
  plainPaged,
  pressOf,
  rowOf,
} from '@tade/web'

// The notes, for a page: what the person told Tade to remember, in their own
// words, newest first, and the retired ones beside them. Changing one says it
// again in its new words and takes the old line back, as the window does.

/** Which note a press is about, in a word that names exactly one. */
export const noteKey = (one: Pick<Note, 'at' | 'text'>): string =>
  `n${createHash('sha256').update(`${one.at}\n${one.text}`).digest('hex').slice(0, 16)}`

export function notesPage(
  notes: readonly Note[],
  projects: readonly string[],
  wanted: PlainWanted,
): PlainPage {
  const retired = wanted.at === 'retired'
  const find = wanted.find.trim().toLowerCase()
  const about = projects.includes(wanted.at) ? wanted.at : ''
  const shown = notes
    .filter((one) => (one.retired !== undefined) === retired)
    .filter((one) => about === '' || scopesOf(one).some((each) => under(each, about)))
    .filter(
      (one) => find === '' || `${one.summary ?? ''}\n${one.text}`.toLowerCase().includes(find),
    )
    .sort((a, b) => b.at.localeCompare(a.at))
  return {
    ...plainNone('notes', null),
    at: retired ? 'retired' : about,
    tabs: [
      { at: '', words: 'All', on: !retired && about === '' },
      ...projects.map((one) => ({ at: one, words: one, on: one === about })),
      { at: 'retired', words: 'Retired', on: retired },
    ],
    ...plainPaged(
      [
        partOf('notes', '', {
          said: shown.length === 0 ? 'There are none.' : '',
          presses: retired ? [] : [addPress(projects, about)],
          rows: shown.map((one) => noteRow(one)),
        }),
      ],
      wanted.from,
    ),
  }
}

const under = (scope: string | null, project: string): boolean =>
  scope === project || scope?.startsWith(`${project}/`) === true

function addPress(projects: readonly string[], about: string): PlainPress {
  return pressOf('note', 'Add a note', 'new', {
    typed: { change: 'add', note: '' },
    asks: [
      askOf('words', 'What to remember', { kind: 'text' }),
      askOf('scope', 'About', {
        kind: 'pick',
        value: about,
        empty: true,
        options: [
          { value: '', words: 'Everything', note: '' },
          ...projects.map((one) => ({ value: one, words: one, note: '' })),
        ],
      }),
    ],
  })
}

function noteRow(one: Note): PlainRow {
  const key = noteKey(one)
  const scopes = scopesOf(one).map((each) => each ?? 'everything')
  return rowOf(key, one.summary ?? one.text, {
    facts: [
      { name: 'About', words: scopes.join(', '), tone: '' },
      { name: 'Said', words: `${one.at.slice(0, 16).replace('T', ' ')}, ${one.by}`, tone: '' },
      ...(one.from === undefined ? [] : [{ name: 'Taken on', words: one.from, tone: '' as const }]),
      ...(one.retired === undefined
        ? []
        : [
            {
              name: 'Retired',
              words: `${one.retired.because} (${one.retired.by})`,
              tone: '' as const,
            },
          ]),
    ],
    long: one.summary === undefined ? '' : one.text,
    presses:
      one.retired !== undefined
        ? []
        : [
            pressOf('note', 'Change', key, {
              typed: { change: 'words', note: key, scope: '' },
              asks: [askOf('words', 'What to remember', { kind: 'text', value: one.text })],
            }),
            pressOf('note', 'Headline', key, {
              typed: { change: 'headline', note: key, scope: '' },
              asks: [askOf('words', 'Its headline', { value: one.summary ?? '' })],
            }),
            pressOf('note', 'Forget', key, {
              typed: { change: 'forget', note: key, scope: '', words: '' },
              sure: 'Forget it? Press again',
            }),
          ],
  })
}
