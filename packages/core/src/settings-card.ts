import type { Setting, SettingGroup } from './settings.ts'
import { type SettingsGroupFilled, type SettingsGroupId, SHARED_TITLES } from './settings-groups.ts'
import { isChanged } from './settings-history.ts'

// What a group of Settings says about itself before anybody reads a row of it
// (settings redesign §4): its summary card — the three to five lines of state
// that matter, and every row that guards what agents may do or what leaves the
// machine (`SAFETY`), whatever else is folded — and, for the settings a
// project can answer for itself, which projects answer differently from the
// machine. Pure, like the groups it reads, because the away view and a
// server's desk draw the same card as the window does.

/** One line of a group's card: which row, what it is called there, and what it is. */
export interface CardLine {
  path: string
  /** Short, lower case: `push`, `approvals`. Empty where the value says it (`muted`). */
  label: string
  /** The value as the card says it: `never`, `on`, `12h`. */
  said: string
  safety: boolean
}

/** How a row is said on a card, where a plain `label value` would not read. */
interface CardWord {
  label: string
  /** For a flag: what on and off are called (`muted` / `unmuted`), the label then left out. */
  on?: string
  off?: string
  /** What nothing set is called, rather than the fallback's sentence. */
  unset?: string
  /** Said after a number: `h`. */
  unit?: string
  /** Said before one: `$`. */
  before?: string
}

/**
 * The rows each group's card leads with, in order, and how each is said.
 * A safety row a group holds and nobody listed here is added after them under
 * its own title, so a new one is never left off a card (`cardOf`).
 */
export const CARD: Readonly<Partial<Record<SettingsGroupId, Readonly<Record<string, CardWord>>>>> =
  {
    agents: {
      'agents.push': { label: 'push' },
      'approvals.mode': { label: 'approvals' },
      'checks.before': { label: 'checks before' },
      'checks.on_red': { label: 'red' },
      'agents.unattended_turns': { label: 'wakes' },
      'workers.routes.default.model': { label: 'on', unset: 'their default' },
      'budget.usd_per_day': { label: 'budget', unset: 'none', before: '$' },
      'budget.tokens_per_day': { label: 'tokens', unset: 'none' },
    },
    'talking-to-tade': {
      'orchestrator.model': { label: 'Tade on', unset: 'its default' },
      'surfaces.voice.muted': { label: '', on: 'muted', off: 'speaking' },
      'surfaces.voice.stt.driver': { label: 'speech' },
      'orchestrator.learn_you': { label: '', on: 'learns how you work', off: 'does not learn you' },
    },
    'away-and-notifications': {
      'surfaces.web.enabled': { label: '', on: 'away on', off: 'away off' },
      'surfaces.web.bind': { label: 'reach' },
      'surfaces.web.network': { label: '', on: 'home network', off: 'no home network' },
      'surfaces.web.public': { label: 'public', unset: 'none' },
      'surfaces.web.passkey_hours': { label: 'passkey', unit: 'h' },
      'surfaces.web.trusted_hosts': { label: 'trusted', unset: 'none' },
    },
    'this-machine': {
      'machine.name': { label: '' },
      'agents.keep_awake': { label: '', on: 'awake', off: 'may sleep' },
      'checks.suites': { label: 'suites' },
      'surfaces.search.context': { label: 'search sends', on: 'context', off: 'words only' },
    },
    'tade-itself': {
      'telemetry.dsn': { label: 'sends to', unset: 'nothing' },
    },
    server: {
      'surfaces.intake.enabled': { label: '', on: 'intake on', off: 'intake off' },
    },
  }

/** What a value is called on a card and in a short summary: a flag on or off, a model by its id. */
export function cardValue(setting: Setting, word: CardWord = { label: '' }): string {
  const value = setting.value
  if (setting.type.kind === 'flag') {
    const on = (value || setting.fallback) === 'true' || (value || setting.fallback) === 'on'
    return on ? (word.on ?? 'on') : (word.off ?? 'off')
  }
  if (value === '') return word.unset ?? (setting.fallback || 'not set')
  // A model is said by its own id: `claude-opus-5-5`, never `anthropic/…`.
  if (setting.type.kind === 'model') return value.split('/').at(-1) ?? value
  // A long value is a value, not something a card has room to say.
  if (value.length > 28) return 'set'
  return `${word.before ?? ''}${value}${word.unit ?? ''}`
}

/**
 * A group's summary card: the rows it leads with, then every safety row it
 * holds that was not one of them — never a project's own, which the Projects
 * card counts instead (`projectsDiffering`).
 */
export function cardOf(group: SettingsGroupFilled): CardLine[] {
  const words = CARD[group.id] ?? {}
  const rows = group.sections.flatMap((section) => section.settings)
  const lines: CardLine[] = []
  const add = (setting: Setting, word: CardWord | undefined) => {
    const said = cardValue(setting, word)
    const label = word?.label ?? setting.title.toLowerCase()
    const flagSays = setting.type.kind === 'flag' && word?.on !== undefined
    lines.push({
      path: setting.path,
      label: flagSays ? '' : label,
      said,
      safety: setting.safety === true,
    })
  }
  for (const [path, word] of Object.entries(words)) {
    const setting = rows.find((one) => one.path === path)
    if (setting) add(setting, word)
  }
  for (const setting of rows) {
    if (setting.safety !== true || setting.scope !== undefined) continue
    if (lines.some((one) => one.path === setting.path)) continue
    add(setting, undefined)
  }
  return lines
}

/** A card line as words: `push never`, `muted`. */
export function cardSaid(line: CardLine): string {
  return line.label === '' ? line.said : `${line.label} ${line.said}`
}

/**
 * What one project's row of a setting the machine answers too is called,
 * after `projects.<name>.`: the machine's path without `agents.` — `push`,
 * `checks.before`, `budget.usd_per_day`. Null for a setting no project answers.
 */
export function projectKeyOf(machinePath: string): string | null {
  if (!(machinePath in SHARED_TITLES)) return null
  return machinePath.startsWith('agents.') ? machinePath.slice('agents.'.length) : machinePath
}

/** The machine's path a project's own row answers for itself, or null for one only a project has. */
export function machinePathOf(setting: Pick<Setting, 'path' | 'scope'>): string | null {
  if (setting.scope === undefined || !setting.path.startsWith('projects.')) return null
  const rest = setting.path.slice(`projects.${setting.scope}.`.length)
  for (const machine of Object.keys(SHARED_TITLES))
    if (projectKeyOf(machine) === rest) return machine
  return null
}

/** Every project's own row of a machine setting, set or not, in the order projects are listed. */
export function projectRowsOf(machinePath: string, groups: readonly SettingGroup[]): Setting[] {
  const key = projectKeyOf(machinePath)
  if (key === null) return []
  return groups.flatMap((group) =>
    group.settings.filter(
      (one) => one.scope !== undefined && one.path === `projects.${one.scope}.${key}`,
    ),
  )
}

/** The projects that answer a machine setting differently: their own row is set, or their group's. */
export function projectOverrides(machinePath: string, groups: readonly SettingGroup[]): Setting[] {
  return projectRowsOf(machinePath, groups).filter(
    (one) => one.value !== '' || one.answered?.from === 'group',
  )
}

/** How many projects answer any machine setting for themselves. */
export function projectsDiffering(groups: readonly SettingGroup[]): number {
  const differ = new Set<string>()
  for (const machine of Object.keys(SHARED_TITLES))
    for (const one of projectOverrides(machine, groups)) if (one.scope) differ.add(one.scope)
  return differ.size
}

/**
 * Whether a row is somebody's choice the Changed filter counts: not at its
 * default (`isChanged`), and not a project's root — where a project is is what
 * makes it one, so every open project would otherwise be a changed row.
 */
export function changedHere(setting: Setting): boolean {
  if (setting.scope !== undefined && setting.path === `projects.${setting.scope}.root`) return false
  // Which projects a group holds and what it is called are what it is, not a change.
  if (/^groups\.[^.]+\.(?:title$|projects\.)/.test(setting.path)) return false
  return isChanged(setting)
}

/** Every row of `groups` not at its default, once each, in the order they are drawn. */
export function changedRows(groups: readonly SettingsGroupFilled[]): Setting[] {
  const seen = new Set<string>()
  const out: Setting[] = []
  for (const group of groups)
    for (const section of group.sections)
      for (const setting of section.settings)
        if (!seen.has(setting.path) && changedHere(setting)) {
          seen.add(setting.path)
          out.push(setting)
        }
  return out
}
