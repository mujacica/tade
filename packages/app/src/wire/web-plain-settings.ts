import { createHash } from 'node:crypto'
import { isAPage, type Setting, type SettingGroup, settingLabel } from '@tade/core'
import {
  askOf,
  isCredential,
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
import {
  BUMP_COUNT_WINDOW,
  BUMP_GROUP,
  BUMP_HISTORY_EMPTY,
  BUMP_HISTORY_TITLE,
  BUMP_HISTORY_UNAVAILABLE,
  type BumpHistory,
  bumpDetector,
  bumpDetectorName,
  bumpModels,
  bumpTime,
} from '../bump-history.ts'

// Every setting, for a page: what each is now, what it is when nothing is set,
// and the press that changes it. The rows are the Settings page's own
// (`Settings.rows`), so nothing here knows a setting by name.
//
// **A key never leaves.** A credential's row says whether one is set and where
// it comes from, its field is empty, and its revision is made of that alone.
//
// **Every setting has its press** (decided 16 Dec): a device that got this far
// is this machine's own door or logged in with its passkey, and either is the
// person at the keyboard, whose Settings page writes every one. The
// orchestrator's reach (`settingReach`) is about what a model can be talked
// into, and a press is not a model.

/** What a setting stands at, in a word that moves when it does and tells nothing. */
export function settingRev(group: Pick<SettingGroup, 'id'>, one: Setting): string {
  const is = isCredential(group, one) ? `${one.value !== ''}` : one.value
  return `s${createHash('sha256').update(`${one.path}\n${is}`).digest('hex').slice(0, 12)}`
}

export function settingsPage(
  groups: readonly SettingGroup[],
  wanted: PlainWanted,
  history?: BumpHistory | 'unavailable',
): PlainPage {
  const find = wanted.find.trim().toLowerCase()
  const first = groups[0]
  if (first === undefined) return plainNone('settings', null)
  const [id = '', scope = ''] = wanted.at.split('/')
  const open = groups.find((one) => one.id === id) ?? first
  const at = find === '' ? open.id : ''
  const inGroup = (group: SettingGroup) => {
    const scopes = group.scoped?.scopes ?? []
    const on = scopes.find((one) => one.id === scope) ?? scopes[0]
    return group.settings.filter((one) => one.scope === undefined || one.scope === on?.id)
  }
  const shown: { group: SettingGroup; one: Setting }[] =
    find === ''
      ? inGroup(open).map((one) => ({ group: open, one }))
      : groups.flatMap((group) =>
          group.settings
            .filter((one) => says(group, one).includes(find))
            .map((one) => ({ group, one })),
        )
  const sections = new Map<string, { group: SettingGroup; one: Setting }[]>()
  for (const each of shown) {
    const title = find === '' ? (each.one.section ?? '') : each.group.title
    sections.set(title, [...(sections.get(title) ?? []), each])
  }
  const parts = [...sections].map(([title, all]) =>
    partOf(title, title, {
      rows: all.map(({ group, one }) => {
        const row = settingRow(group, one, find !== '')
        const detector = at === BUMP_GROUP ? bumpDetector(one) : null
        if (!detector) return row
        return {
          ...row,
          name: 'Enabled',
          facts: [
            {
              name: BUMP_COUNT_WINDOW,
              words:
                history && history !== 'unavailable' ? String(history.counts[detector] ?? 0) : '—',
              tone: '',
            },
            ...row.facts,
          ],
        }
      }),
    }),
  )
  if (at === BUMP_GROUP) parts.push(bumpPart(open.settings, history))
  const scopes = find === '' ? (open.scoped?.scopes ?? []) : []
  const on = scopes.find((one) => one.id === scope) ?? scopes[0]
  return {
    ...plainNone('settings', null),
    at: find === '' ? (on === undefined ? at : `${at}/${on.id}`) : '',
    // Shortcuts are the window's keys, changed on its keys sheet: found by search, never a tab.
    tabs: groups
      .filter(isAPage)
      .map((one) => ({ at: one.id, words: one.title, on: one.id === at })),
    by: scopes.map((one) => ({
      at: `${open.id}/${one.id}`,
      words: one.title,
      on: one.id === on?.id,
    })),
    said: find === '' ? open.about : '',
    ...plainPaged(
      parts.length === 0
        ? [partOf('none', '', { said: find === '' ? (open.scoped?.none ?? '') : 'Nothing found.' })]
        : parts,
      wanted.from,
    ),
  }
}

function bumpPart(settings: readonly Setting[], history: BumpHistory | 'unavailable' | undefined) {
  const rows = history && history !== 'unavailable' ? history.recent : []
  return partOf('bump-history', BUMP_HISTORY_TITLE, {
    said:
      !history || history === 'unavailable'
        ? BUMP_HISTORY_UNAVAILABLE
        : rows.length === 0
          ? BUMP_HISTORY_EMPTY
          : '',
    rows: rows.map((row) =>
      rowOf(`bump:${row.seq}`, row.task, {
        said: bumpTime(row.at),
        long: bumpModels(row),
        facts: [{ name: 'Detector', words: bumpDetectorName(settings, row.detector), tone: '' }],
      }),
    ),
  })
}

const says = (group: SettingGroup, one: Setting): string =>
  [one.title, one.means, one.path, one.scope ?? '', group.title, ...(one.keywords ?? [])]
    .join('\n')
    .toLowerCase()

function settingRow(group: SettingGroup, one: Setting, wide: boolean): PlainRow {
  const secret = isCredential(group, one)
  const now = secret
    ? one.value !== ''
      ? 'Set'
      : one.fallback === ''
        ? 'Not set'
        : one.fallback
    : shownAs(one, one.value === '' ? one.fallback : one.value)
  return rowOf(one.path, wide ? settingLabel(one) : one.title, {
    said: now === '' ? 'Nothing set' : now,
    tone: one.value === '' ? 'quiet' : '',
    facts: [
      ...(!secret && one.value !== '' && one.fallback !== ''
        ? [{ name: 'When nothing is set', words: shownAs(one, one.fallback), tone: '' as const }]
        : []),
      ...(one.live ? [] : [{ name: 'A change', words: 'needs a restart', tone: '' as const }]),
    ],
    long: one.means,
    presses: pressesOf(group, one, secret),
  })
}

/** A value as a person reads it: a flag's words, an option's own name, or what it means. */
function shownAs(one: Setting, value: string): string {
  if (one.type.kind === 'flag') return value === 'true' ? 'On' : 'Off'
  if (one.type.kind === 'choice') return one.type.about?.[value]?.label ?? meantBy(one, value)
  if (one.type.kind === 'number' && one.type.unit !== undefined && value !== '')
    return `${value} ${one.type.unit}`
  return value
}

/**
 * What one option of a choice means, in the words its setting already says it
 * in (`means`: `checkout: all in the project’s own checkout at once; worktree:
 * one each`), so a page reads *All in the project’s own checkout at once* rather
 * than `checkout`. The option itself where `means` does not say.
 */
export function meantBy(one: Pick<Setting, 'means'>, value: string): string {
  if (value === '') return value
  for (const part of one.means.split(/;\s*/)) {
    const said = part.trim()
    const words = said.startsWith(`${value}: `)
      ? said.slice(value.length + 2)
      : said.startsWith(`${value} `) && !said.startsWith(`${value} -`)
        ? said.slice(value.length + 1)
        : ''
    const plain = words.split(/\.\s/)[0]?.trim() ?? ''
    if (plain !== '' && plain.length <= 80) return `${plain[0]?.toUpperCase()}${plain.slice(1)}`
  }
  return value
}

function pressesOf(group: SettingGroup, one: Setting, secret: boolean): PlainPress[] {
  const was = settingRev(group, one)
  const clear = pressOf('set', secret ? 'Remove it' : 'Put it back', was, {
    typed: { setting: one.path, value: '' },
    sure: secret ? 'Remove it? Press again' : '',
  })
  const isSet = one.value !== ''
  const type = one.type
  if (type.kind === 'flag') {
    const on = (one.value === '' ? one.fallback : one.value) === 'true'
    return [
      pressOf('set', on ? 'Turn it off' : 'Turn it on', was, {
        typed: { setting: one.path, value: on ? 'false' : 'true' },
      }),
      ...(isSet ? [clear] : []),
    ]
  }
  const value = secret ? '' : one.value
  const ask =
    type.kind === 'choice'
      ? askOf('value', one.title, {
          kind: 'pick',
          value,
          options: type.options.map((option) => ({
            value: option,
            words:
              type.about?.[option]?.label ??
              (option === ''
                ? `As it comes${one.fallback === '' ? '' : ` (${meantBy(one, one.fallback)})`}`
                : meantBy(one, option)),
            note: type.about?.[option]?.note ?? '',
          })),
        })
      : askOf('value', one.title, { kind: secret ? 'secret' : 'line', value })
  return [
    pressOf('set', secret ? (isSet ? 'Set another one' : 'Set it') : 'Change', was, {
      typed: { setting: one.path },
      asks: [ask],
    }),
    ...(isSet && type.kind !== 'choice' ? [clear] : []),
  ]
}
