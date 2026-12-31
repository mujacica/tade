import { createHash } from 'node:crypto'
import {
  allowedWith,
  CARD,
  cardOf,
  cardSaid,
  type DeclaredReaches,
  type FolderReport,
  GROUPS,
  groupShown,
  inGroups,
  isChanged,
  lettable,
  reportSaid,
  type Setting,
  type SettingChange,
  type SettingGroup,
  type SettingsGroupFilled,
  SHARED_TITLES,
  settingLabel,
  settingReach,
  settingsSearched,
} from '@tade/core'
import {
  askOf,
  isCredential,
  type PlainEdit,
  type PlainPage,
  type PlainPart,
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
  // What it said it would change is part of what was drawn, so a press after that moved is stale.
  const says = one.says === undefined ? '' : `\n${one.says.lines.join('\n')}`
  return `s${createHash('sha256').update(`${one.path}\n${is}${says}`).digest('hex').slice(0, 12)}`
}

/** What a settings page is drawn from, beside the rows: who may change each, and what was done to one. */
export interface SettingsAround {
  /** The open row's changes, newest first (`Settings.history`); absent where none was read. */
  history?: readonly SettingChange[] | 'unavailable'
  /** What the loaded extensions declared about their own settings (`settingReach`). */
  declared?: DeclaredReaches
  /** The paths not at what Tade does on its own (`Settings.changed`); each row's `isChanged` where absent. */
  changed?: readonly string[]
  /** What a linked project's agents reached for outside it (`folder-reports.ts`), read for its page. */
  reached?: (project: string) => readonly FolderReport[] | 'unavailable'
  /**
   * The models a model row may choose among: those of the account it is about
   * (`Setting.type.account`, the machine's where absent), as that account last
   * said them. Absent, a model row keeps its typed Change.
   */
  models?: ModelsOf
}

/** One model an account offers, by the id a config names it and the name a person reads. */
export interface ModelOffered {
  id: string
  name: string
}

/** The models of the account a model row is about: none where its list was never read. */
export type ModelsOf = (
  harness: string,
  account: string | null | undefined,
) => readonly ModelOffered[]

/** Whether a row is somebody's: the ● mark, and the Changed filter. */
type Mine = (one: Setting) => boolean

/** Where on Settings: its home, a group of `GROUPS`, a project's overrides, one row, or a filter. */
export type SettingsAt =
  | { kind: 'home' }
  | { kind: 'group'; id: string; scope: string }
  | { kind: 'row'; path: string }
  | { kind: 'changed' }
  | { kind: 'safety' }

/**
 * What `wanted.at` names: `''` the home, a group's id (`how-agents-work`,
 * `projects/app`), `row/<path>` one setting, `changed` or `safety` a filter.
 * A group of today's (`agents`, `task-bumps`) is the one of `GROUPS` that
 * holds it, so an older link still lands where its rows are.
 */
export function settingsAt(at: string): SettingsAt {
  if (at === '') return { kind: 'home' }
  if (at === 'changed' || at === 'safety') return { kind: at }
  if (at.startsWith('row/')) return { kind: 'row', path: at.slice('row/'.length) }
  const [id = '', scope = ''] = at.split('/')
  const shown = groupShown(id) ?? GROUPS.find((one) => one.holds.includes(id))
  return { kind: 'group', id: shown?.id ?? id, scope }
}

/**
 * Settings, for a page, as every surface groups it (`GROUPS`, `inGroups`):
 * its home — each group with what it stands at and how many of its rows are
 * changed — a group's page, opened by its summary card of the rows that guard
 * what agents may do and what leaves the machine, then its rows by section
 * with the rarely-changed behind one fold; a search over every row, best
 * first; the Changed and Safety filters; and one row's own page.
 */
export function settingsPage(
  all: readonly SettingGroup[],
  wanted: PlainWanted,
  bumps?: BumpHistory | 'unavailable',
  around: SettingsAround = {},
): PlainPage {
  const filled = inGroups(all)
  if (filled.length === 0) return plainNone('settings', null)
  const rows = filled.flatMap((shown) =>
    shown.sections.flatMap((group) => group.settings.map((one) => ({ shown, group, one }))),
  )
  const held = around.changed === undefined ? null : new Set(around.changed)
  const mine: Mine = (one) => (held === null ? isChanged(one) : held.has(one.path))
  const find = wanted.find.trim()
  const asked = find === '' ? settingsAt(wanted.at) : null
  const groupId = asked?.kind === 'group' ? asked.id : ''
  const changed = rows.filter(({ one }) => mine(one))
  const safety = rows.filter(({ one }) => one.safety === true && one.scope === undefined)
  const tabs = filled.map((shown) => ({
    at: shown.id,
    words: shown.title,
    on: shown.id === groupId,
    said: glanceOf(shown, mine),
    question: shown.question,
    n: changed.filter((row) => row.shown.id === shown.id).length,
    ...(shown.link ? { link: true } : {}),
    ...(shown.menu ? { menu: true } : {}),
  }))
  const chips = [
    { at: 'changed', words: 'Changed', on: asked?.kind === 'changed', n: changed.length },
    { at: 'safety', words: 'Safety', on: asked?.kind === 'safety', n: safety.length },
  ]
  const base = { ...plainNone('settings', null), tabs, chips }
  const listed = (title: string, found: typeof rows, said = ''): PlainPage => ({
    ...base,
    said,
    ...plainPaged(
      found.length === 0
        ? [partOf('none', '', { said: 'Nothing found.' })]
        : [
            partOf('found', title, {
              rows: found.map((row) => elsewhere(row, rows, mine, around.models)),
            }),
          ],
      wanted.from,
    ),
  })
  if (asked === null) {
    const found = settingsSearched(
      rows.map(({ group }) => group).filter((one, at, list) => list.indexOf(one) === at),
      find,
    )
    const byPath = new Map(rows.map((row) => [row.one.path, row]))
    // A path typed as it is in the file (`agents.instructions`) is that row:
    // the words of a search split on spaces, and a path has none.
    const typed = find.toLowerCase()
    const paths = /^[\w-]+(?:[._][\w-]+)+$/.test(typed)
      ? rows.filter(({ one }) => one.path.toLowerCase().includes(typed))
      : []
    const hits = [...paths, ...found.flatMap((hit) => byPath.get(hit.setting.path) ?? [])].filter(
      (row, at, all) => all.indexOf(row) === at,
    )
    return listed(`${hits.length} ${hits.length === 1 ? 'setting' : 'settings'}, best first`, hits)
  }
  if (asked.kind === 'home') return { ...base, ...plainPaged([], 0) }
  if (asked.kind === 'changed')
    return { ...listed('Changed from what Tade does on its own', changed), at: 'changed' }
  if (asked.kind === 'safety')
    return {
      ...listed('What agents may do, and what leaves this machine', safety),
      at: 'safety',
    }
  if (asked.kind === 'row') {
    const row = rows.find(({ one }) => one.path === asked.path)
    if (row === undefined) return { ...base, why: 'gone' }
    return {
      ...base,
      ...rowPage(row, rows, around, mine),
      tabs: tabs.map((one) => ({ ...one, on: one.at === row.shown.id })),
    }
  }
  const shown = filled.find((one) => one.id === asked.id)
  if (shown === undefined) return { ...base, why: 'gone' }
  return {
    ...base,
    ...groupPage(shown, asked.scope, wanted, bumps, mine, around.reached, around.models),
  }
}

type Placed = { shown: SettingsGroupFilled; group: SettingGroup; one: Setting }

/** A setting's value as it stands, its fallback where nothing is written. */
const nowValue = (one: Setting | undefined): string =>
  one === undefined ? '' : one.value === '' ? one.fallback : one.value

/** Whether a flag stands on. */
const isOn = (one: Setting | undefined): boolean => nowValue(one) === 'true'

/** `1 project`, `3 projects`: a count with its word, never nought (that is `none`). */
const howMany = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/**
 * What a group stands at, in a person's words, for its line on the home:
 * what matters about it now — what agents may do, who reaches this page,
 * what leaves the machine — never a path and a value (`sends to set`). A
 * group with nothing worth saying says its question. Exported for the tests.
 */
export function plainGlance(shown: SettingsGroupFilled): string | null {
  const all = shown.sections.flatMap((group) => group.settings)
  const at = (path: string) => all.find((one) => one.path === path && one.scope === undefined)
  const said = (...parts: (string | null | false)[]) =>
    parts.filter((one): one is string => typeof one === 'string' && one !== '').join(' · ')
  switch (shown.id) {
    case 'agents': {
      const push = nowValue(at('agents.push'))
      const pushes =
        push === 'never'
          ? 'Never push'
          : push === 'branch'
            ? 'Push their branch'
            : push === 'branch-and-review'
              ? 'Push and open a review'
              : ''
      const approvals = nowValue(at('approvals.mode'))
      const asks = approvals === 'bypass' ? 'run without asking' : approvals ? 'ask first' : ''
      const before = nowValue(at('checks.before'))
      const checks =
        before === 'off' || before === '' ? '' : `checks before ${before.replace(' and ', ' & ')}`
      const budget = at('budget.usd_per_day')?.value ?? ''
      return said(pushes, asks, checks, budget === '' ? null : `$${budget} a day`) || null
    }
    case 'talking-to-tade': {
      const model = at('orchestrator.model')?.value ?? ''
      return (
        said(
          model === '' ? 'Its default model' : (model.split('/').at(-1) ?? model),
          isOn(at('orchestrator.learn_you')) ? 'learns how you work' : null,
        ) || null
      )
    }
    case 'away-and-notifications': {
      if (at('surfaces.web.enabled') !== undefined && !isOn(at('surfaces.web.enabled')))
        return 'Off: no phone can reach this machine'
      const lan = nowValue(at('surfaces.web.bind')) === 'lan'
      const publicName = at('surfaces.web.public')?.value ?? ''
      return (
        said(
          publicName !== ''
            ? `On at ${publicName}`
            : lan || isOn(at('surfaces.web.network'))
              ? 'On, at home'
              : 'On, this computer only',
        ) || null
      )
    }
    case 'this-machine': {
      const name = nowValue(at('machine.name'))
      const awake = at('agents.keep_awake')
      return (
        said(
          name === '' ? null : `Called ${name}`,
          awake === undefined ? null : isOn(awake) ? 'stays awake' : 'may sleep',
        ) || null
      )
    }
    case 'tade-itself': {
      const dsn = at('telemetry.dsn')?.value ?? ''
      const keys = shown.sections
        .flatMap((group) => group.settings.filter((one) => isCredential(group, one)))
        .filter((one) => one.scope === undefined && one.value !== '').length
      return said(
        // `$TADE_TELEMETRY_DSN` may still name one, which a setting's row cannot see.
        dsn === '' ? 'No crash reporting chosen' : 'Reports its own trouble',
        keys === 0 ? 'no keys kept' : `${howMany(keys, 'key')} kept`,
      )
    }
    case 'server':
      return isOn(at('surfaces.intake.enabled')) ? 'Takes requests from outside' : 'No intake'
    default:
      return null
  }
}

/**
 * A group in a few words, for its line on the home: what it stands at in
 * plain words (`plainGlance`), else its safety rows' values first — what a
 * person must see without searching — then its other changed rows, at most
 * four. Projects says how many there are and how many differ, never nought.
 */
function glanceOf(shown: SettingsGroupFilled, mine: Mine): string {
  const all = shown.sections.flatMap((group) => group.settings.map((one) => ({ group, one })))
  if (shown.id === 'projects') {
    const scopes = shown.sections.flatMap((group) => group.scoped?.scopes ?? [])
    const differ = new Set(
      all
        .filter(({ one }) => isOverride(one) && (mine(one) || one.answered?.from === 'group'))
        .map(({ one }) => one.scope),
    )
    if (scopes.length === 0) return 'None open yet'
    return differ.size === 0
      ? `${howMany(scopes.length, 'project')}, all as this machine`
      : `${howMany(scopes.length, 'project')} · ${differ.size} ${differ.size === 1 ? 'differs' : 'differ'} from this machine`
  }
  const plain = plainGlance(shown)
  if (plain !== null) return plain
  if (shown.id === 'project-groups') {
    const names = shown.sections.flatMap((group) => group.scoped?.scopes ?? [])
    return names.length === 0 ? 'none yet' : names.map((one) => one.title).join(' · ')
  }
  // The group's card first, in the words it is said in everywhere (`CARD`): `push branch · budget $40`.
  const card = new Set(Object.keys(CARD[shown.id] ?? {}))
  const carded = cardOf(shown).filter((line) => card.has(line.path))
  const said = carded.filter(
    (line) => line.safety || all.some(({ one }) => one.path === line.path && mine(one)),
  )
  const own = all.filter(({ one }) => one.scope === undefined && !card.has(one.path))
  const picked = [
    ...said.map((line) => cardSaid(line)),
    ...own
      .filter(({ one }) => one.safety || mine(one))
      .map(({ group, one }) => `${glanceWord(one)} ${glanceValue(group, one)}`),
  ]
  if (picked.length === 0) return shown.question
  return picked.slice(0, 4).join(' · ')
}

/** The parts of a path that say what kind of thing it is rather than which: `approvals.mode`. */
const GENERIC = new Set(['mode', 'driver', 'enabled', 'dsn', 'context', 'before', 'on_red'])

/**
 * A row in a word or two, for a glance: the end of its path, or the part
 * before where the end only says what kind it is — `push`, `approvals`,
 * `checks before`.
 */
function glanceWord(one: Setting): string {
  const parts = one.path.split('.')
  const last = parts.at(-1) ?? ''
  const words = GENERIC.has(last) ? parts.slice(-2) : [last]
  return words
    .filter((word) => word !== 'mode' && word !== 'driver' && word !== 'enabled')
    .join(' ')
    .replace(/_/g, ' ')
}

/** What a row stands at, as short as it says it: the option itself, never a sentence. */
function glanceValue(group: SettingGroup, one: Setting): string {
  const now = one.value === '' ? one.fallback : one.value
  if (isCredential(group, one)) return one.value !== '' ? 'set' : 'not set'
  if (one.type.kind === 'flag') return now === 'true' ? 'on' : 'off'
  if (one.type.kind === 'number') {
    // A fallback is written for a person (`8 wakes, 0 for no cap`): its figure is the glance.
    const figure = /^-?\d[\d,.]*/.exec(now.trim())?.[0]
    if (figure === undefined) return now === '' ? 'none' : now.length > 24 ? 'set' : now
    // And a unit can carry its own explanation (`wakes, 0 for no cap`): its first word is enough.
    const unit = one.type.unit?.split(/[,;(]/)[0]?.trim() ?? ''
    return unit === '' ? figure : `${figure} ${unit}`
  }
  if (now === '') return 'none'
  return now.length > 24 ? 'set' : now
}

/** A project's row that answers what the machine answers too: an override, not a fact of its own. */
const isOverride = (one: Setting) =>
  one.scope !== undefined &&
  one.path.startsWith('projects.') &&
  !/\.(?:root|title|brief|group|same_as_group)$/.test(one.path)

/** What a row stands at, as its line says it. */
function nowOf(group: SettingGroup, one: Setting): string {
  if (isCredential(group, one)) return one.value !== '' ? 'set' : 'not set'
  const now = shownAs(one, one.value === '' ? one.fallback : one.value)
  return now === '' ? 'nothing set' : now
}

function groupPage(
  shown: SettingsGroupFilled,
  scope: string,
  wanted: PlainWanted,
  bumps: BumpHistory | 'unavailable' | undefined,
  mine: Mine,
  reached?: SettingsAround['reached'],
  models?: ModelsOf,
): Partial<PlainPage> {
  const scopes = shown.sections.flatMap((group) => group.scoped?.scopes ?? [])
  const on = scopes.find((one) => one.id === scope) ?? scopes[0]
  const inScope = (one: Setting) => one.scope === undefined || one.scope === on?.id
  // The card: the safety rows, whatever is folded, each a link to its own page.
  const card = shown.sections.flatMap((group) =>
    group.settings
      .filter((one) => one.safety && inScope(one))
      .map((one) =>
        rowOf(one.path, one.title, {
          said: glanceValue(group, one),
          to: { page: 'settings', at: `row/${one.path}` },
          ...(mine(one) ? { changed: true } : {}),
        }),
      ),
  )
  const parts: PlainPart[] = []
  if (card.length > 0) parts.push(partOf('card', '', { rows: card, marks: ['Safety'] }))
  const folded: PlainRow[] = []
  for (const group of shown.sections) {
    const sections = new Map<string, PlainRow[]>()
    for (const one of group.settings.filter(inScope)) {
      const row = counted(
        group,
        one,
        linked(one, settingRow(group, one, false, models), mine),
        bumps,
      )
      if (one.advanced) {
        folded.push(row)
        continue
      }
      const title = one.section ?? group.title
      sections.set(title, [...(sections.get(title) ?? []), row])
    }
    for (const [title, rows] of sections)
      parts.push(partOf(`${group.id}:${title}`, title, { rows }))
    if (group.id === BUMP_GROUP) parts.push(bumpPart(group.settings, bumps))
  }
  const outside =
    on === undefined || reached === undefined ? null : reachedPart(shown, on.id, reached)
  if (outside !== null) parts.push(outside)
  if (folded.length > 0)
    parts.push(
      partOf('advanced', `Advanced · ${folded.length}`, {
        rows: folded,
        folded: true,
        said: 'Rarely changed; the default is right for nearly everybody.',
      }),
    )
  return {
    at: on === undefined ? shown.id : `${shown.id}/${on.id}`,
    by: scopes.map((one) => ({
      at: `${shown.id}/${one.id}`,
      words: one.title,
      on: one.id === on?.id,
    })),
    said: shown.question,
    ...plainPaged(
      parts.length === 0
        ? [
            partOf('none', '', {
              said: shown.sections.find((one) => one.scoped)?.scoped?.none ?? '',
            }),
          ]
        : parts,
      wanted.from,
    ),
  }
}

/**
 * What a linked project's agents reached for outside it, under its rows, each with Allow — its
 * path written into the project's `allow.folders` — and Block, which turns blocking on for the
 * project: both the `set` of a row the page has, against that row's revision as drawn, so a
 * press after it moved is refused. Only on a project with links, which is where its rows are.
 */
function reachedPart(
  shown: SettingsGroupFilled,
  project: string,
  reached: NonNullable<SettingsAround['reached']>,
): PlainPart | null {
  const rowAt = (path: string) =>
    shown.sections.flatMap((group) =>
      group.settings.flatMap((one) => (one.path === path ? [{ group, one }] : [])),
    )[0]
  const allow = rowAt(`projects.${project}.allow.folders`)
  const mode = rowAt(`projects.${project}.other_folders`)
  if (allow === undefined || mode === undefined) return null
  const reports = reached(project)
  if (reports === 'unavailable')
    return partOf('reached', REACHED_TITLE, {
      said: 'What its agents reached for could not be read now.',
    })
  if (reports.length === 0) return null
  const blocking = (mode.one.value || mode.one.fallback) === 'block'
  const had = allow.one.value.split(/\s+/).filter((one) => one !== '')
  const rows = reports.map((one) =>
    rowOf(`reached:${one.place}:${one.name}:${one.program}:${one.blocked}`, reportSaid(one), {
      said: one.path,
      tone: one.blocked ? '' : 'warn',
      facts: [{ name: 'By', words: one.task, tone: '' as const }],
      presses: [
        ...(lettable(one)
          ? [
              pressOf('set', 'Allow', settingRev(allow.group, allow.one), {
                typed: { setting: allow.one.path, value: allowedWith(had, one.path) },
                about: `let ${project}'s agents read ${one.path}`,
              }),
            ]
          : []),
        ...(blocking
          ? []
          : [
              pressOf('set', 'Block', settingRev(mode.group, mode.one), {
                typed: { setting: mode.one.path, value: 'block' },
                about: `refuse what ${project}'s agents reach for outside it, this and the rest`,
                sure: `Block everything ${project}'s agents reach for outside it? Press again`,
              }),
            ]),
      ],
    }),
  )
  return partOf('reached', REACHED_TITLE, {
    said: blocking
      ? 'Blocked now. Allow lets one through.'
      : 'Reported, not stopped. Allow lets one through; Block refuses them all.',
    rows,
  })
}

const REACHED_TITLE = 'Reached outside'

/** A detector's row says how often it fired; the rest are as they are. */
function counted(
  group: SettingGroup,
  one: Setting,
  row: PlainRow,
  bumps: BumpHistory | 'unavailable' | undefined,
): PlainRow {
  const detector = group.id === BUMP_GROUP ? bumpDetector(one) : null
  if (!detector) return row
  return {
    ...row,
    // Under its detector's heading it is that detector's switch; in the fold it keeps its name.
    name: one.advanced ? row.name : 'Enabled',
    facts: [
      {
        name: BUMP_COUNT_WINDOW,
        words: bumps && bumps !== 'unavailable' ? String(bumps.counts[detector] ?? 0) : '—',
        tone: '',
      },
      ...row.facts,
    ],
  }
}

/** A row that opens its own page, marked where it is somebody's. */
export function linked(one: Setting, row: PlainRow, mine: Mine): PlainRow {
  return {
    ...row,
    to: { page: 'settings', at: `row/${one.path}` },
    ...(mine(one) ? { changed: true } : {}),
  }
}

/** A row listed away from its group: a search's or a filter's, saying where it lives. */
function elsewhere(row: Placed, rows: readonly Placed[], mine: Mine, models?: ModelsOf): PlainRow {
  const { shown, group, one } = row
  const differ = overridesOf(one, rows).filter(({ one: two }) => mine(two)).length
  const where = [shown.title, group.title === shown.title ? '' : group.title].filter(Boolean)
  return {
    ...linked(one, settingRow(group, one, true, models), mine),
    over: [
      where.join(' › '),
      differ === 0 ? '' : `${differ} ${differ === 1 ? 'project differs' : 'projects differ'}`,
    ]
      .filter(Boolean)
      .join(' · '),
  }
}

/** Every project's row that answers the same question as the machine's `one`, by its shared title. */
function overridesOf(one: Setting, rows: readonly Placed[]): Placed[] {
  if (one.scope !== undefined || !(one.path in SHARED_TITLES)) return []
  return rows.filter(({ one: two }) => isOverride(two) && two.title === one.title)
}

/**
 * One setting's own page: its control, what it means, what it is when nothing
 * is set, every project that answers it otherwise, when a change takes
 * effect, who may change it, what was done to it and where it is in the file.
 */
function rowPage(
  row: Placed,
  rows: readonly Placed[],
  around: SettingsAround,
  mine: Mine,
): PlainPage {
  const { shown, group, one } = row
  const secret = isCredential(group, one)
  const reach = settingReach(one.path, around.declared)
  const marks = [
    ...(one.safety ? ['Safety'] : []),
    reach.reach === 'open'
      ? 'Tade may change it'
      : reach.reach === 'asked'
        ? 'Your words'
        : 'Only you',
  ]
  const head = settingRow(group, one, false, around.models)
  const control = partOf('control', settingLabel(one), {
    marks,
    rows: [
      {
        ...head,
        name: one.scope ? one.scope : 'This machine',
        ...(mine(one) ? { changed: true } : {}),
      },
    ],
  })
  const differ = overridesOf(one, rows)
  const overrides =
    differ.length === 0
      ? []
      : [
          partOf(
            'projects',
            `Projects · ${differ.filter(({ one: two }) => mine(two)).length} differ`,
            {
              rows: differ.map(({ group: g, one: two }) => ({
                ...rowOf(two.path, two.scope ?? '', {
                  said:
                    two.value === ''
                      ? `as ${two.answered?.by ?? 'this machine'} (${nowOf(g, two)})`
                      : nowOf(g, two),
                  tone: two.value === '' ? ('quiet' as const) : ('' as const),
                  to: { page: 'settings', at: `row/${two.path}` },
                }),
                ...(mine(two) ? { changed: true } : {}),
              })),
            },
          ),
        ]
  const history = around.history
  const changes = history === undefined || history === 'unavailable' ? [] : history
  const facts = partOf('about', '', {
    blocks: [
      { name: 'Means', words: one.means, code: false },
      ...(one.fallback === '' || secret
        ? []
        : [{ name: 'Default', words: shownAs(one, one.fallback), code: false }]),
      { name: 'Takes effect', words: one.live ? 'now' : 'on the next restart', code: false },
      {
        name: 'Who may change it',
        words: `you, here or on a paired device · Tade ${
          reach.reach === 'open'
            ? 'when asked'
            : reach.reach === 'asked'
              ? 'only when your own words name it'
              : 'never'
        }${reach.because === '' ? '' : `: ${reach.because}`}`,
        code: false,
      },
      {
        name: 'In config.yaml',
        words: `${one.path}: ${secret ? (one.value === '' ? '' : '(set)') : one.value}`.trim(),
        code: true,
      },
    ],
  })
  const past = partOf('history', changes.length === 0 ? 'History' : `History · ${changes.length}`, {
    said:
      history === 'unavailable'
        ? 'Its history could not be read.'
        : changes.length === 0
          ? 'Never changed through Tade.'
          : '',
    rows: changes.slice(0, HISTORY_MOST).map((change, at) =>
      rowOf(`history:${at}`, changeSaid(change), {
        said: change.at,
        long: change.said === undefined ? '' : `On their words: “${change.said}”`,
        facts: [
          {
            name: 'By',
            words: change.actor ? `${change.by} (${change.actor})` : change.by,
            tone: '',
          },
          ...(change.path === one.path
            ? []
            : [{ name: 'As part of', words: change.path, tone: '' as const }]),
        ],
      }),
    ),
  })
  return {
    ...plainNone('settings', null),
    at: `row/${one.path}`,
    up: {
      at: shown.id,
      words: group.title === shown.title ? shown.title : `${shown.title} › ${group.title}`,
    },
    said: '',
    ...plainPaged([control, ...overrides, facts, past], 0),
  }
}

/** The most changes a row's page lists: the rest are in the journal, and `tade config` says them. */
export const HISTORY_MOST = 50

/** One change, as its line on a row's page says it. */
function changeSaid(change: SettingChange): string {
  const was = change.was === '' ? 'not set' : change.was
  const now = change.now === '' ? 'not set' : change.now
  return `${was} → ${now}`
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

export function settingRow(
  group: SettingGroup,
  one: Setting,
  wide: boolean,
  models?: ModelsOf,
): PlainRow {
  const secret = isCredential(group, one)
  const now = secret
    ? one.value !== ''
      ? 'Set'
      : one.fallback === ''
        ? 'Not set'
        : one.fallback
    : shownAs(one, one.value === '' ? one.fallback : one.value)
  const edit = secret ? {} : editOf(group, one, models)
  return rowOf(one.path, wide ? settingLabel(one) : one.title, {
    said: now === '' ? 'Nothing set' : now,
    tone: one.value === '' ? 'quiet' : '',
    facts: [
      ...(one.answered ? [{ name: 'From', words: one.answered.by, tone: '' as const }] : []),
      ...(one.says
        ? [{ name: one.says.name, words: one.says.lines.join('; '), tone: '' as const }]
        : []),
      ...(!secret && one.fallback !== '' && isChanged(one) && !edit.edit
        ? [{ name: 'Default', words: shownAs(one, one.fallback), tone: '' as const }]
        : []),
      ...(one.live ? [] : [{ name: 'A change', words: 'needs a restart', tone: '' as const }]),
    ],
    long: one.means,
    // Where it is changed in place, its control holds its reset too.
    presses: edit.edit ? [] : pressesOf(group, one, secret),
    ...edit,
  })
}

/** Why a safety row asks before it moves off its default, as it is asked in place. */
export const SAFETY_ASKS =
  'This decides what agents may do without you, or what leaves this machine.'

/**
 * The control a row is changed with where it stands: a switch for a flag, a
 * list for a choice or a model, a field for a number or words. Every other
 * kind — a key, hours, an act — keeps its own presses.
 */
function editOf(group: SettingGroup, one: Setting, models?: ModelsOf): { edit?: PlainEdit } {
  const type = one.type
  // A press named for what it does (`Put it in`, `Make a group`), or one that
  // says what it would change, is an act and keeps its button: a switch would
  // hide what pressing it does.
  if (one.says || (type.kind === 'flag' && type.words) || (type.kind === 'text' && type.press))
    return {}
  const press = pressOf('set', one.title, settingRev(group, one), {
    typed: { setting: one.path },
  })
  const sure = one.safety === true ? SAFETY_ASKS : ''
  const now = one.value === '' ? one.fallback : one.value
  const reset = (one.answered ? one.value !== '' : isChanged(one)) ? resetWords(one) : ''
  if (type.kind === 'flag')
    return {
      edit: {
        kind: 'switch',
        value: now === 'true' ? 'true' : 'false',
        options: [
          { value: 'false', words: shownAs(one, 'false') },
          { value: 'true', words: shownAs(one, 'true') },
        ],
        hint: '',
        press,
        sure,
        reset,
      },
    }
  if (type.kind === 'choice') {
    // A set with an empty option is "this one's own, or the answer above it":
    // empty is chosen there, and the fallback never stands in for it.
    const optional = type.options.includes('')
    return {
      edit: {
        kind: 'pick',
        value: optional ? one.value : now,
        options: type.options.map((option) => ({
          value: option,
          words:
            type.about?.[option]?.label ??
            (option === ''
              ? `${one.answered ? `As ${one.answered.under} says` : 'As it comes'}${one.fallback === '' ? '' : ` (${meantBy(one, one.fallback)})`}`
              : meantBy(one, option)),
        })),
        hint: '',
        press,
        sure,
        reset,
      },
    }
  }
  if (type.kind === 'model' && models !== undefined) {
    // The models of the account the row is about, never a name typed blind:
    // what is set now stays offered though no list that was read has it.
    const offered = models(type.harness, type.account)
    // A list never read leaves the typed Change, rather than a list with nothing in it.
    if (offered.length === 0) return {}
    const listed = one.value === '' || offered.some((model) => model.id === one.value)
    return {
      edit: {
        kind: 'pick',
        value: one.value,
        options: [
          {
            value: '',
            words: `${one.answered ? `As ${one.answered.under} says` : 'As it comes'}${one.fallback === '' ? '' : ` (${one.fallback})`}`,
          },
          ...(listed ? [] : [{ value: one.value, words: one.value }]),
          ...offered.map((model) => ({ value: model.id, words: model.name })),
        ],
        hint: '',
        press,
        sure,
        reset,
      },
    }
  }
  if (type.kind === 'number' || type.kind === 'text')
    return {
      edit: {
        kind: 'line',
        value: one.value,
        options: [],
        hint: one.fallback === '' ? 'Nothing set' : shownAs(one, one.fallback),
        press,
        sure,
        reset,
      },
    }
  return {}
}

/** A value as a person reads it: a flag's words, an option's own name, or what it means. */
function shownAs(one: Setting, value: string): string {
  if (one.type.kind === 'flag')
    return value === 'true' ? (one.type.words?.on ?? 'On') : (one.type.words?.off ?? 'Off')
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

/**
 * What the press that unsets a value says: what the row goes back to, named.
 *
 * It said *Put it back*, which reads as undoing the last thing you did rather
 * than as going back to what Tade does when nothing is set. Now it says where
 * it goes — `↺ Default: Off` — and, on a project's row whose group or the
 * machine answers once its own is gone, whose answer that is.
 */
export function resetWords(one: Setting): string {
  const now = one.fallback === '' ? '' : `: ${shownAs(one, one.fallback)}`
  return one.answered ? `↺ As ${one.answered.under} says${now}` : `↺ Default${now}`
}

function pressesOf(group: SettingGroup, one: Setting, secret: boolean): PlainPress[] {
  const was = settingRev(group, one)
  if (one.type.kind === 'act')
    return [
      pressOf('set', one.type.press, was, {
        typed: { setting: one.path, value: '' },
        sure: one.type.sure,
      }),
    ]
  const clear = pressOf('set', secret ? 'Remove it' : resetWords(one), was, {
    typed: { setting: one.path, value: '' },
    sure: secret ? 'Remove it? Press again' : '',
  })
  const isSet = one.value !== ''
  // The reset is offered beside a value somebody changed, never beside one that
  // is what nothing set would be anyway: `↺ Default: Off` beside Off says nothing.
  const resets = secret ? isSet : one.answered ? isSet : isChanged(one)
  const type = one.type
  if (type.kind === 'flag') {
    const on = (one.value === '' ? one.fallback : one.value) === 'true'
    const { words } = type
    return [
      pressOf(
        'set',
        on ? (words?.turnOff ?? 'Turn it off') : (words?.turnOn ?? 'Turn it on'),
        was,
        {
          typed: { setting: one.path, value: on ? 'false' : 'true' },
        },
      ),
      ...(resets && words === undefined ? [clear] : []),
    ]
  }
  const value = secret ? '' : one.value
  const change = (type.kind === 'text' ? type.press : undefined) ?? 'Change'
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
                ? `${one.answered ? `As ${one.answered.under} says` : 'As it comes'}${one.fallback === '' ? '' : ` (${meantBy(one, one.fallback)})`}`
                : meantBy(one, option)),
            note: type.about?.[option]?.note ?? '',
          })),
        })
      : askOf('value', one.title, { kind: secret ? 'secret' : 'line', value })
  return [
    pressOf('set', secret ? (isSet ? 'Set another one' : 'Set it') : change, was, {
      typed: { setting: one.path },
      asks: [ask],
    }),
    ...(resets ? [clear] : []),
  ]
}
