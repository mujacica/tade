import { join } from 'node:path'
import {
  heldSays,
  inGroups,
  isChanged,
  type Reach,
  type Setting,
  type SettingChange,
  type SettingGroup,
  type SettingLine,
  type SettingsGroupId,
  historyOf as settingHistoryOf,
  settingReach,
  settingsOf,
} from '@tade/core'
import { loadConfig } from '@tade/core/config-file'
import type { ModelSuggestions, SuggestedSetting } from '@tade/core/model-suggestions'
import { isCredential } from '@tade/web/configuring'

// A Tade Server's own settings, on its desk (asked for on 12 Dec, when a
// server's `boxes.allow` could be changed only by editing `config.yaml` over
// SSH): the person's own page, behind their passkey login, and **the window's one
// write path** — the rows are the held Tade's own Settings page's
// (`Settings.rows`, over `settingsOf`) and a change is its `Settings.write`
// (`parseSetting`, `writeSetting`, read back, used, and `config_changed`), so a
// setting changed here is changed exactly as one changed at a window is.
//
// - **It is the person's UI, not the orchestrator's arm**: `settingReach` is not
//   asked, as the window's own page does not ask it. What stands instead is the
//   desk's session — a passkey login, `passkey_hours` long — and the role that
//   may change the server's settings.
// - **A credential is never sent**: its row says whether one is set
//   (`isCredential`, as the away view and the orchestrator's tools ask), and a
//   new one may be written; what is there is never read back.
// - **Nothing is written while the server's own Tade is not running**: the page
//   is read off the file (`settingsOf`) and says so, since the one write path
//   is that Tade's, and a second one here would be two.

/** The held Tade's Settings, as the desk reads and writes it (`server.holdSettings`). */
export interface HeldSettings {
  /** The rows its own Settings page draws, grouped as it groups them. */
  rows(): SettingGroup[]
  /** Setup › Models can ask for the same rows with OpenRouter comparisons. */
  advisedRows?(): Promise<SettingGroup[]>
  /** The one write: what applying it means, in words, or a throw saying why not. */
  write(path: string, value: string, by: string): Promise<string>
}

/** One row as the desk is sent it: a credential's value never, only whether there is one. */
export interface DeskSetting {
  path: string
  title: string
  means: string
  value: string
  fallback: string
  type: Setting['type']
  live: boolean
  keywords: readonly string[]
  scope: string | null
  /** A credential: its value is not sent, and `set` says whether there is one. */
  secret: boolean
  set: boolean
  /** Not what Tade does on its own (`isChanged`): the ● mark and the Changed filter. */
  changed: boolean
  /** The line under its title where `means` would run past it. */
  short: string | null
  /** What a person says to name it, which the search reads (`settingsSearched`). */
  saidAs: readonly string[]
  saidTogether: readonly (readonly string[])[]
  /** Behind its page's `Advanced` fold (`ADVANCED`). */
  advanced: boolean
  /** On its page's summary card, whatever is folded (`SAFETY`). */
  safety: boolean
  /** How far the orchestrator may change it, and why not (`settingReach`): its detail says so. */
  reach: { reach: Reach; because: string }
  /** Who answers a project's row now, and who would if it said nothing (`Setting.answered`). */
  answered?: Setting['answered']
  /** What changing it would do, drawn before anybody does (`Setting.says`). */
  says?: Setting['says']
  suggestions?: ModelSuggestions
}

export interface DeskGroup {
  id: string
  title: string
  about: string
  keywords: readonly string[]
  settings: DeskSetting[]
}

/** One heading of a page: today's group a row was built in, or a server's own heading for it. */
export interface DeskSection {
  /** The group the rows were built in (`SettingGroup.id`). */
  id: string
  title: string
  /** The words the group is found by, which every row under it is found by too. */
  keywords: readonly string[]
  /** Its rows, by path, each once in `DeskSettings.groups`. */
  paths: string[]
}

/** One of core's `GROUPS`, as the desk draws it: the five questions, Tade itself, and Server. */
export interface DeskPage {
  id: SettingsGroupId
  title: string
  question: string
  /** Drawn as a link at the foot of the list rather than among the groups (`Tade itself`). */
  link: boolean
  sections: DeskSection[]
}

export interface DeskSettings {
  /** Whether the server's own Tade is running, which is where a change is written. */
  held: boolean
  /** The rows, as `settingsOf` builds them: what Setup › Models reads, and where a page's paths are found. */
  groups: DeskGroup[]
  /** The rows as every surface groups them (`GROUPS`): what Settings draws. */
  pages: DeskPage[]
  /** Why there are no rows: a config that would not load. */
  problem: string | null
}

/** What is said where nothing can be written, because the one write path is not running. */
export const NOT_HELD =
  'your Tade on the server is not running, so its settings are read off config.yaml and nothing can be changed until it is'

/** The window's Settings group every credential is listed in, which a server's desk leaves out. */
const CREDENTIALS = 'credentials'

/** The groups as the desk is sent them, all but the keys, which are Setup's. */
export function deskGroups(groups: readonly SettingGroup[]): DeskGroup[] {
  // A key is shown on the connection it belongs to, in Setup, and nowhere
  // else on a server's desk (`server-setup-simple.md` §1): not a list of its own.
  return groups
    .filter((group) => group.id !== CREDENTIALS)
    .map((group) => ({
      id: group.id,
      title: group.title,
      about: group.about,
      keywords: group.keywords ?? [],
      settings: group.settings.map((one) => {
        const secret = isCredential(group, one)
        const suggestions = (one as SuggestedSetting).suggestions
        return {
          path: one.path,
          title: one.title,
          means: one.means,
          value: secret ? '' : one.value,
          fallback: secret ? '' : one.fallback,
          type: one.type,
          live: one.live,
          keywords: one.keywords ?? [],
          scope: one.scope ?? null,
          secret,
          set: secret && one.value !== '',
          changed: isChanged(one),
          short: one.short ?? null,
          saidAs: one.saidAs ?? [],
          saidTogether: one.saidTogether ?? [],
          advanced: one.advanced === true,
          safety: one.safety === true,
          reach: settingReach(one.path),
          ...(one.answered ? { answered: one.answered } : {}),
          ...(one.says ? { says: one.says } : {}),
          ...(!secret && suggestions ? { suggestions } : {}),
        }
      }),
    }))
}

/**
 * The headings a server's own rows are drawn under on its page, by path or a
 * path's start: they are built in Agents, Journal and Intake, which say
 * nothing about boxes, money or keeping. Only the desk draws the Server page.
 */
const SERVER_HEADINGS: readonly (readonly [string, string])[] = [
  ['boxes', 'Boxes'],
  ['boxes.budgets', 'Money'],
  ['transcripts', 'Keeping'],
]

/** The heading a row is drawn under: a server's own, or the group it was built in. */
function headingOf(section: SettingGroup, path: string): string {
  // The longest path that holds it: `boxes.budgets` is Money, the rest of `boxes` Boxes.
  const own = SERVER_HEADINGS.filter(([at]) => path === at || path.startsWith(`${at}.`)).sort(
    (a, b) => b[0].length - a[0].length,
  )[0]
  return own?.[1] ?? section.title
}

/**
 * The pages of the desk's Settings, in `GROUPS`' order (`inGroups`), all but
 * the keys, which are Setup's. Every row of `deskGroups` is on exactly one,
 * named by its path. A page with nothing left on it is not drawn.
 */
export function deskPages(groups: readonly SettingGroup[]): DeskPage[] {
  return inGroups(groups.filter((group) => group.id !== CREDENTIALS)).map((page) => {
    const sections: DeskSection[] = []
    for (const section of page.sections)
      for (const row of section.settings) {
        const title = headingOf(section, row.path)
        const at = sections.find((one) => one.title === title && one.id === section.id)
        if (at) at.paths.push(row.path)
        else
          sections.push({
            id: section.id,
            title,
            keywords: section.keywords ?? [],
            paths: [row.path],
          })
      }
    // A server's own headings first, as the page is about them; then the groups they came with.
    const own = (one: DeskSection) => SERVER_HEADINGS.findIndex(([, title]) => title === one.title)
    const rank = (one: DeskSection) => (own(one) === -1 ? SERVER_HEADINGS.length : own(one))
    return {
      id: page.id,
      title: page.title,
      question: page.question,
      link: page.link === true,
      sections: page.id === 'server' ? [...sections].sort((a, b) => rank(a) - rank(b)) : sections,
    }
  })
}

/** The rows a server's settings are read from: its held Tade's, or the file's where none runs. */
export async function settingsHere(
  home: string,
  held: HeldSettings | null,
  models = false,
): Promise<{ held: HeldSettings | null; groups: SettingGroup[]; problem: string | null }> {
  if (held) {
    return {
      held,
      groups: models && held.advisedRows ? await held.advisedRows() : held.rows(),
      problem: null,
    }
  }
  const loaded = await loadConfig(join(home, 'config.yaml'))
  if (!loaded.ok)
    return {
      held: null,
      groups: [],
      problem: `config.yaml would not load: ${loaded.issues[0]?.message ?? 'it is not a config'}`,
    }
  // A server's held Tade boxes every agent (`server-tade.ts`), running or not.
  return { held: null, groups: settingsOf(loaded.config, [], {}, null, true), problem: null }
}

/** The row at `path` among `groups`, or null: nothing else is written from the desk. */
export function rowAt(groups: readonly SettingGroup[], path: unknown): Setting | null {
  if (typeof path !== 'string') return null
  for (const group of groups) {
    const found = group.settings.find((one) => one.path === path)
    if (found) return found
  }
  return null
}

/** What `/v1/settings?history=<path>` answers: every change to one row, newest first. */
export interface DeskHistory {
  path: string
  changes: SettingChange[]
}

/**
 * What was done to the row at `path`, out of the journal's `config_changed`
 * lines (`historyOf`). A credential's changes say only whether there was one,
 * whatever an old line carried: its value is never sent from the desk.
 */
export function deskHistory(
  groups: readonly SettingGroup[],
  path: string,
  lines: readonly SettingLine[],
): DeskHistory {
  const changes = settingHistoryOf(path, lines)
  const group = groups.find((one) => one.settings.some((row) => row.path === path))
  const row = group?.settings.find((one) => one.path === path)
  if (!group || !row || !isCredential(group, row)) return { path, changes }
  const held = (text: string) => (text === 'not set' ? text : heldSays(text))
  return {
    path,
    changes: changes.map((one) => ({ ...one, was: held(one.was), now: held(one.now) })),
  }
}
