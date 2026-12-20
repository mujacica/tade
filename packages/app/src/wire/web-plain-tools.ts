import type { LoadedExtension } from '@tade/extensions-core'
import {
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
  signedRev,
} from '@tade/web'
import type { McpServerShown } from '../panels/extensions/state.ts'
import type { PlainFace } from './web-plain.ts'
import { newServerPart } from './web-plain-presses.ts'
import { type Whole, wholePart } from './web-plain-whole.ts'

// Extensions, tool servers and what Tade wrote for itself, for a page: what
// each is, whether it is on, what it offers, and the one switch. What one is
// given — a key among it — is a setting, and is changed there.

export interface ToolsShown {
  extensions: readonly LoadedExtension[]
  servers: readonly McpServerShown[]
  written: readonly { name: string; why: string; path: string; on: boolean }[]
}

/**
 * A page with only the presses this Tade can carry out: a control nothing
 * could carry out is never drawn (`acted.ts` answers a crafted one
 * `not_offered`), so a press whose door the face has not handed over — turning
 * a tool off, showing all of one in order to turn it on, beginning a sign-in —
 * comes off the page. A switch this person may not press stays drawn, disabled
 * with why; its door refuses a crafted call all the same. A window hands over
 * every door, and nothing comes off.
 */
export function offeredBy(page: PlainPage, tools: PlainFace['tools']): PlainPage {
  const off = tools?.switchOff ?? ''
  const can = (one: PlainPress): boolean => {
    // An off row's Turn it on is a link to the whole page, with the kind in
    // that address rather than in the press's typed fields.
    const kind = one.typed.kind ?? (one.to === null ? undefined : switchAt(one.to.at)?.kind)
    if (
      (one.verb === 'tool' || one.verb === 'enable') &&
      tools?.switches !== undefined &&
      (kind === 'extension' || kind === 'server') &&
      !tools.switches.includes(kind)
    ) {
      return false
    }
    switch (one.verb) {
      case 'tool':
        return tools?.turnOff !== undefined
      case 'enable':
        return tools?.whole !== undefined && tools?.turnOn !== undefined
      case 'connect':
        return tools?.connect !== undefined
      default:
        return true
    }
  }
  const kept = (all: readonly PlainPress[]): PlainPress[] =>
    all
      .filter((one) => can(one))
      .map((one) =>
        off !== '' && (one.verb === 'tool' || one.verb === 'enable')
          ? // A link would be drawn before its off reason is read; a disabled
            // switch goes nowhere, including to the page that would turn it on.
            { ...one, to: null, off }
          : one,
      )
  return {
    ...page,
    parts: page.parts.map((part) => ({
      ...part,
      presses: kept(part.presses),
      rows: part.rows.map((row) => ({ ...row, presses: kept(row.presses) })),
    })),
  }
}

export function extensionsPage(
  shown: ToolsShown,
  wanted: PlainWanted,
  more: { servers: readonly string[]; actions: PlainPart } | null = null,
): PlainPage {
  const servers = wanted.at === 'servers'
  const written = wanted.at === 'written'
  const rows = servers
    ? shown.servers.map((one) => serverRow(one))
    : written
      ? shown.written.map((one) => writtenRow(one))
      : shown.extensions.filter((one) => one.source !== 'mcp').map((one) => extensionRow(one))
  // A tool server of your own is written down on its tab, and what the
  // extensions offer to run is under them (`web-plain-presses.ts`).
  const before = more !== null && servers ? [newServerPart(more.servers)] : []
  const after = more !== null && !servers && !written ? [more.actions] : []
  return {
    ...plainNone('extensions', null),
    at: wanted.at === 'servers' || wanted.at === 'written' ? wanted.at : '',
    tabs: tabsOf(servers ? 'servers' : written ? 'written' : ''),
    ...plainPaged(
      [
        ...before,
        partOf('all', '', { said: rows.length === 0 ? 'There are none.' : '', rows }),
        ...after,
      ],
      wanted.from,
    ),
  }
}

/**
 * Connect, on a server that is on, signs in only through a browser and has no
 * sign-in kept: the same press its row has in the window (`extensionControls`).
 */
function connectOf(one: McpServerShown): PlainPress[] {
  if (one.auth !== 'oauth' || !one.on || one.signedIn) return []
  return [pressOf('connect', 'Connect', signedRev(false), { typed: { name: one.name } })]
}

/** Whether one is on, in the word the page shows and a press is checked against. */
export const onRev = (kind: 'extension' | 'server', on: boolean): string =>
  `${kind[0]}${on ? 'on' : 'off'}`

/** Off at once; on is read first, all of it, on a page of its own. */
function switchOf(kind: 'extension' | 'server', name: string, on: boolean): PlainPress {
  if (!on) {
    return pressOf('enable', 'Turn it on', '', {
      to: { page: 'extensions', at: `on/${kind}/${name}` },
    })
  }
  return pressOf('tool', 'Turn it off', onRev(kind, on), {
    typed: { kind, name, on: false },
    sure: 'Turn it off? Press again',
  })
}

/** Which one a page is asked to show all of, or null where it is asked for none. */
export function switchAt(at: string): { kind: 'extension' | 'server'; name: string } | null {
  const found = /^on\/(extension|server)\/([A-Za-z0-9_-]+)$/.exec(at)
  if (found === null) return null
  return { kind: found[1] === 'server' ? 'server' : 'extension', name: found[2] ?? '' }
}

/** All of one, and the press that turns it on. */
export function turnOnPage(
  asked: { kind: 'extension' | 'server'; name: string },
  whole: Whole,
  wanted: PlainWanted,
  known: readonly string[],
): PlainPage {
  return {
    ...plainNone('extensions', null),
    at: wanted.at,
    tabs: tabsOf(asked.kind === 'server' ? 'servers' : ''),
    parts: [
      wholePart(whole, known, {
        verb: 'enable',
        words: 'Turn it on',
        typed: asked,
        done: 'It is on.',
      }),
    ],
  }
}

const tabsOf = (at: string) =>
  [
    { at: '', words: 'Extensions' },
    { at: 'servers', words: 'Tool servers' },
    { at: 'written', words: 'Written by Tade' },
  ].map((one) => ({ ...one, on: one.at === at }))

function extensionRow(one: LoadedExtension): PlainRow {
  const on = one.state !== 'off'
  return rowOf(one.name, one.title, {
    said: one.state === 'off' ? 'Off' : one.state === 'ready' ? 'On' : `${one.state}`,
    tone: one.state === 'broken' ? 'bad' : one.state === 'needs setup' ? 'warn' : '',
    facts: [
      { name: 'From', words: one.source === 'yours' ? 'your folder' : 'Tade', tone: '' },
      ...(one.problem === null
        ? []
        : [{ name: 'Problem', words: one.problem, tone: 'bad' as const }]),
      { name: 'Tools', words: one.tools.map((tool) => tool.name).join(', ') || 'none', tone: '' },
    ],
    long: one.description,
    presses: one.state === 'broken' ? [] : [switchOf('extension', one.name, on)],
  })
}

function serverRow(one: McpServerShown): PlainRow {
  return rowOf(one.name, one.title, {
    said: one.on ? 'On' : one.decided ? 'Off' : 'Not turned on yet',
    tone: one.problem !== null && one.on ? 'bad' : '',
    facts: [
      { name: 'Runs', words: one.how, tone: '' },
      ...(one.problem === null
        ? []
        : [{ name: 'Problem', words: one.problem, tone: 'bad' as const }]),
      ...(one.install === null
        ? []
        : [{ name: 'To install it', words: one.install, tone: '' as const }]),
      {
        name: 'Tools',
        words: one.tools.map((tool) => tool.name).join(', ') || 'none asked yet',
        tone: '',
      },
    ],
    long: [one.description, one.note ?? ''].filter((each) => each !== '').join('\n\n'),
    presses: [...connectOf(one), switchOf('server', one.name, one.on)],
  })
}

function writtenRow(one: ToolsShown['written'][number]): PlainRow {
  return rowOf(one.name, one.name, {
    said: one.on ? 'On' : 'Off',
    facts: [{ name: 'File', words: one.path, tone: '' }],
    long: one.why,
    presses: [switchOf('extension', one.name, one.on)],
  })
}
