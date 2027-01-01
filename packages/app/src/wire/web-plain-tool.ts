import { AS_IT_SAYS, isChanged, type SettingGroup } from '@tade/core'
import type { LoadedExtension } from '@tade/extensions-core'
import {
  isCredential,
  type PlainPage,
  type PlainPart,
  type PlainPress,
  type PlainRow,
  partOf,
  plainNone,
  plainPaged,
  pressOf,
  rowOf,
  signedRev,
} from '@tade/web'
import { type McpServerShown, toolSummary } from '../panels/extensions/state.ts'
import { actionsPart } from './web-plain-presses.ts'
import { settingRow } from './web-plain-settings.ts'
import type { ActionHere } from './web-presses.ts'

// One extension, tool server or tool Tade wrote, on a page of its own: what it
// does and its switch, what it needs, its settings, its watches and where they
// are on, what it can do now, and behind their titles its details and tools.
//
// **The switch is the press there was.** Off is sent at once; on opens the page
// that shows all of it first (`turnOnPage`). A key is a Settings row, which
// says only whether one is set (`settingRow`).

export type Kind = 'extension' | 'server'

/** A watch an extension offers, and the projects it is on or paused in. */
export interface WatchShown {
  extension: string
  title: string
  means: string
  on: readonly string[]
  paused: readonly string[]
}

/** A setting in its setup's words: its name, what it is in a line, and what a value looks like. */
export interface FieldSaid {
  label: string
  line: string
  hint: string
}

/** What a page of one is drawn from, beside the extensions and servers themselves. */
export interface ToolsAround {
  /** The names `mcp.servers` holds, which a new one is checked against. */
  servers: readonly string[]
  settings: readonly SettingGroup[]
  /** What an extension's own setup says of a setting, by its key; one it does not ask for is rarely changed. */
  fields(extension: string): Readonly<Record<string, FieldSaid>>
  watches: readonly WatchShown[]
  actions: readonly ActionHere[]
  projects: readonly string[]
}

/** One of them as both the list and its page read it. */
export interface ToolSeen {
  kind: Kind
  name: string
  /** What `extensions.<it>` holds its settings under: a server's is `mcp-<name>`. */
  under: string
  title: string
  icon: string
  /** What it does, in a line; and in a sentence or two. */
  line: string
  about: string
  on: boolean
  /** The word at its row's end. */
  state: string
  /** What it needs before it works, whole, or null; `needs` is that in a line. */
  problem: string | null
  needs: string | null
  /** The command that installs what it is missing, which is run at the machine. */
  install: string | null
  /** Whether anybody has turned it on or off. */
  decided: boolean
  source: 'tade' | 'yours' | 'server' | 'written'
  /** Signed in through a browser: its keys are written by that, never typed. */
  signs?: boolean
  /** A custom off server's Remove, with the exact deletion and its revision. */
  removal?: PlainPress
  presses: PlainPress[]
  facts: { name: string; words: string }[]
  tools: readonly { name: string; summary: string }[]
}

/** Whether one is on, in the word the page shows and a press is checked against. */
export const onRev = (kind: Kind, on: boolean): string => `${kind[0]}${on ? 'on' : 'off'}`

/** Off at once; on is read first, all of it, on a page of its own. */
export function switchOf(kind: Kind, name: string, on: boolean): PlainPress {
  if (!on)
    return pressOf('enable', 'Turn it on', '', {
      to: { page: 'extensions', at: `on/${kind}/${name}` },
    })
  return pressOf('tool', 'Turn it off', onRev(kind, on), { typed: { kind, name, on: false } })
}

const capital = (words: string) => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`

/** Its first sentence, as a line: what a tool nobody wrote a line for says of itself. */
const lineOf = (words: string): string => capital(toolSummary(words))

/** The most a row's line may be before it says less rather than wrapping over the row. */
const NEEDS_MOST = 72

/** What is wrong in a line: its first clause, without the paths, ticks and ways to fix it. */
export function needsLine(problem: string, title = ''): string {
  const first = problem.split(/: |; |, or |(?<=\?) /)[0] ?? ''
  const bare = first.replace(/`/g, '').trim()
  // The row is headed by its name already, and a credential is a key to a person.
  const named = `${title} needs `.toLowerCase()
  const clause = (
    bare.toLowerCase().startsWith(named) ? `needs ${bare.slice(named.length)}` : bare
  ).replace('a credential', 'a key')
  return clause === '' || clause.length > NEEDS_MOST || clause.includes('/')
    ? 'Needs setting up'
    : capital(clause)
}

export function extensionSeen(one: LoadedExtension): ToolSeen {
  const on = one.state !== 'off'
  const broken = one.state === 'broken'
  const problem = on ? one.problem : null
  return {
    kind: 'extension',
    name: one.name,
    under: one.name,
    title: one.title,
    icon: one.icon ?? 'extensions',
    line: one.summary ?? lineOf(one.description),
    about: one.description,
    on,
    state: broken ? 'Broken' : on ? 'On' : 'Off',
    problem,
    needs:
      problem === null
        ? null
        : broken
          ? 'It could not start'
          : one.install
            ? `${one.install.title} to use it`
            : needsLine(problem, one.title),
    install: problem === null ? null : (one.install?.command ?? null),
    decided: true,
    source: one.source === 'yours' ? 'yours' : 'tade',
    presses: broken ? [] : [switchOf('extension', one.name, on)],
    facts: [
      { name: 'From', words: one.source === 'yours' ? 'Your own extensions folder' : 'Tade' },
      ...(one.source === 'yours' && one.path !== null ? [{ name: 'Folder', words: one.path }] : []),
      ...(one.unknownSettings.length === 0
        ? []
        : [{ name: 'Settings it does not read', words: one.unknownSettings.join(', ') }]),
    ],
    tools: one.tools.map((tool) => ({ name: tool.name, summary: toolSummary(tool.description) })),
  }
}

/**
 * A tool server. `loaded` is the extension made of it as Tade started, which
 * knows whether its key is there; a server on with none was turned on since.
 */
export function serverSeen(one: McpServerShown, loaded: LoadedExtension | undefined): ToolSeen {
  const signs = one.on && one.auth === 'oauth' && !one.signedIn && one.problem === null
  const waits = one.on && one.problem === null && (loaded === undefined || loaded.state === 'off')
  const lacks = loaded !== undefined && loaded.state !== 'ready' && loaded.state !== 'off'
  const problem = !one.on
    ? null
    : signs
      ? 'Sign in to use it. A browser opens to do it.'
      : (one.problem ??
        (waits ? 'It connects the next time Tade starts.' : lacks ? loaded.problem : null))
  return {
    kind: 'server',
    name: one.name,
    under: `mcp-${one.name}`,
    title: one.title,
    icon: /^https?:/.test(one.how) ? 'globe' : 'terminal',
    line: lineOf(one.description),
    about: one.description,
    on: one.on,
    state: one.on ? 'On' : one.decided ? 'Off' : '',
    problem,
    needs:
      problem === null
        ? null
        : signs
          ? 'Sign in to use it'
          : waits
            ? 'Connects when Tade restarts'
            : needsLine(problem, one.title),
    install: null,
    decided: one.decided,
    source: 'server',
    signs: one.auth === 'oauth',
    ...(one.removal
      ? {
          removal: pressOf('delete', 'Remove', one.removal.rev, {
            typed: { name: one.name, confirm: true },
            sure: `Remove ${one.title}?`,
            what: one.removal.what,
          }),
        }
      : {}),
    presses: [
      switchOf('server', one.name, one.on),
      ...(signs
        ? [pressOf('connect', 'Connect', signedRev(false), { typed: { name: one.name } })]
        : []),
    ],
    facts: [
      { name: 'Runs', words: one.how },
      ...(one.install === null ? [] : [{ name: 'To install it', words: one.install }]),
      ...(one.note === null || one.note === '' ? [] : [{ name: 'Good to know', words: one.note }]),
      ...(one.fetches ? [{ name: 'Each start', words: 'Downloads its code again' }] : []),
      ...(one.dropped ?? []).map((tool) => ({ name: `Leaves out ${tool.name}`, words: tool.why })),
    ],
    tools: one.tools.map((tool) => ({ name: tool.name, summary: tool.summary ?? '' })),
  }
}

export function writtenSeen(one: {
  name: string
  why: string
  path: string
  on: boolean
}): ToolSeen {
  return {
    kind: 'extension',
    name: one.name,
    under: one.name,
    title: capital(one.name.replace(/[-_]+/g, ' ')),
    icon: 'edit',
    line: one.why === '' ? 'A tool Tade wrote' : lineOf(one.why),
    about: one.why === '' ? 'It does not say what it is for.' : one.why,
    on: one.on,
    state: one.on ? 'On' : 'Off',
    problem: null,
    needs: null,
    install: null,
    decided: true,
    source: 'written',
    presses: [switchOf('extension', one.name, one.on)],
    facts: [{ name: 'File', words: one.path }],
    tools: [],
  }
}

/** The page of one. */
export function toolPage(one: ToolSeen, around: ToolsAround | null): PlainPage {
  const [flip, ...others] = one.presses
  const parts: PlainPart[] = [
    partOf('card', '', {
      said: one.about,
      rows: [
        rowOf('switch', one.on ? 'On' : 'Off', {
          said: flip === undefined ? one.state : '',
          tone: one.state === 'Broken' ? 'bad' : '',
          presses: flip === undefined ? [] : [flip],
          ...(flip === undefined ? {} : { switch: one.on }),
        }),
      ],
    }),
  ]
  if (one.removal) {
    parts.push(
      partOf('remove', 'Remove', {
        said: one.removal.what,
        presses: [one.removal],
      }),
    )
  }
  const settings = around === null || !one.on ? [] : settingsOf(one, around)
  const asked =
    one.problem === null || one.install ? [] : settings.filter((each) => answers(one, each))
  const whole = one.problem === null ? '' : capital(one.problem.replace(/`/g, ''))
  if (one.problem !== null)
    parts.push(
      partOf('needs', one.state === 'Broken' ? 'It could not start' : 'What it needs', {
        // What a field here answers is said short, and the whole of it is in Details.
        said: asked.length > 0 || one.install ? (one.needs ?? '') : whole,
        blocks: one.install
          ? [{ name: 'Run this on this machine', words: one.install, code: true }]
          : [],
        presses: others,
        rows: asked.map((each) => each.row),
      }),
    )
  const group = (key: string, title: string, rows: readonly SettingSaid[], folded = false) =>
    rows.length === 0
      ? []
      : [partOf(key, title, { rows: rows.map((each) => each.row), ...(folded ? { folded } : {}) })]
  const left = settings.filter((each) => !asked.includes(each))
  parts.push(
    ...group(
      'settings',
      'Settings',
      left.filter((each) => !each.rare),
    ),
  )
  const watches = (around?.watches ?? []).filter(
    (watch) => one.kind === 'extension' && watch.extension === one.name,
  )
  if (watches.length > 0)
    parts.push(
      partOf('watches', 'Watches', {
        said: watches.every((watch) => watch.on.length === 0)
          ? 'None is on. Ask Tade to turn one on in a project.'
          : '',
        rows: watches.map((watch) =>
          rowOf(`watch:${watch.title}`, watch.title, {
            said: whereOn(watch),
            tone: watch.on.length > 0 ? 'good' : 'quiet',
            long: watchLine(watch.means),
          }),
        ),
      }),
    )
  const actions = (around?.actions ?? []).filter(
    (action) => one.kind === 'extension' && action.extension === one.name,
  )
  if (around !== null && actions.length > 0) parts.push(actionsPart(actions, around.projects))
  const rare = left.filter((each) => each.rare)
  parts.push(...group('rare', `More settings · ${rare.length}`, rare, true))
  const facts = [
    ...one.facts,
    ...(asked.length > 0 ? [{ name: 'What it needs', words: whole }] : []),
  ].filter((fact) => fact.words.trim() !== '')
  if (facts.length > 0)
    parts.push(
      partOf('details', 'Details', {
        folded: true,
        rows: [
          rowOf('details', '', { facts: facts.map((fact) => ({ ...fact, tone: '' as const })) }),
        ],
      }),
    )
  if (one.tools.length > 0)
    parts.push(
      partOf('tools', `Tools · ${one.tools.length}`, {
        folded: true,
        rows: one.tools.map((tool) =>
          rowOf(`tool:${tool.name}`, tool.name, { long: capital(tool.summary) }),
        ),
      }),
    )
  return {
    ...plainNone('extensions', null),
    at: `one/${one.kind}/${one.name}`,
    name: one.title,
    up: { at: '', words: 'Extensions' },
    ...plainPaged(parts, 0),
  }
}

/** Where a watch is on, by project: `On in harbor-web`, `Paused in parcel-api`, or `Off`. */
function whereOn(watch: WatchShown): string {
  const said = [
    watch.on.length === 0 ? '' : `On in ${watch.on.join(', ')}`,
    watch.paused.length === 0 ? '' : `Paused in ${watch.paused.join(', ')}`,
  ].filter((words) => words !== '')
  return said.length === 0 ? 'Off' : said.join(' · ')
}

/** The most of a watch's own words its row says: past it, their first clause. */
const WATCH_MOST = 120

/** What a watch does, in a line. */
function watchLine(means: string): string {
  const words = means.trim()
  return capital(
    words.length <= WATCH_MOST ? words : (words.split(/ — |[;:.](?:\s|$)/)[0] ?? words),
  )
}

/** One setting: its key, its row, whether anything is set, and whether its setup never asks for it. */
interface SettingSaid {
  key: string
  row: PlainRow
  set: boolean
  rare: boolean
}

/**
 * Whether filling this one in is what the problem asks for: it names the
 * setting by its path, or, where it names none, by the word its key ends in.
 */
function answers(one: ToolSeen, setting: SettingSaid): boolean {
  if (setting.set || one.state === 'Broken') return false
  const words = (one.problem ?? '').replace(/\([^)]*\)/g, '')
  const prefix = `extensions.${one.under}.`
  if (words.includes(prefix)) return words.includes(`${prefix}${setting.key}`)
  const last = setting.key.split('_').at(-1) ?? ''
  const named = new RegExp(`\\b${last === 'key' ? '(?:key|credential)' : last}\\b`, 'i')
  return last !== '' && named.test(words)
}

/** Its settings as Settings draws its rows, called and explained as its own setup does. */
function settingsOf(one: ToolSeen, around: ToolsAround): SettingSaid[] {
  const prefix = `extensions.${one.under}.`
  const fields = around.fields(one.under)
  return around.settings.flatMap((group) =>
    group.settings
      .filter((row) => row.path.startsWith(prefix) && row.path !== `${prefix}enabled`)
      .filter((row) => !(one.signs === true && isCredential(group, row)))
      .map((row): SettingSaid => {
        const key = row.path.slice(prefix.length)
        const field = fields[key]
        const secret = isCredential(group, row)
        const bare = row.title.startsWith(`${one.title} `)
          ? row.title.slice(one.title.length + 1)
          : row.title
        const plain = row.means.replace(/\s*\((?:true|false) unless set[^)]*\)/g, '')
        const said = {
          ...row,
          title: field?.label || capital(bare),
          // A key's first sentence is who can read it, which is said wherever one is typed.
          means: capital(
            secret
              ? (plain.split(/; |\. /)[0] ?? plain)
              : (field?.line ?? '').replace(/\s*\(on unless[^)]*\)/, '') ||
                  plain.replace(/;.*$/s, ''),
          ),
          fallback:
            row.type.kind === 'flag' || secret
              ? row.fallback === AS_IT_SAYS || row.fallback === 'not set'
                ? ''
                : row.fallback
              : '',
        }
        const drawn = settingRow(group, said, false)
        const hint = field?.hint ?? ''
        return {
          key,
          // A key nobody pasted may still be in the environment, which its fallback says.
          set: row.value !== '' || (secret && row.fallback.startsWith('in use')),
          // A key is never rare: it is what the rest waits on.
          rare: field === undefined && !secret,
          row: {
            ...drawn,
            ...(drawn.edit?.kind === 'line'
              ? { edit: { ...drawn.edit, hint: hint === '' ? 'Not set' : hint } }
              : {}),
            ...(!secret && isChanged(said) ? { changed: true } : {}),
          },
        }
      }),
  )
}
