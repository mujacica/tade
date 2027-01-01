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
  rowOf,
} from '@tade/web'
import type { McpServerShown } from '../panels/extensions/state.ts'
import type { PlainFace } from './web-plain.ts'
import { newServerPart } from './web-plain-presses.ts'
import {
  extensionSeen,
  type Kind,
  serverSeen,
  type ToolSeen,
  type ToolsAround,
  toolPage,
  writtenSeen,
} from './web-plain-tool.ts'
import { type Whole, wholePart } from './web-plain-whole.ts'

// Extensions, tool servers and what Tade wrote for itself, for a page: one list,
// what needs the person first, each row opening a page of its own
// (`web-plain-tool.ts`), and the page that shows all of one before it is on.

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
      case 'delete':
        return tools?.remove !== undefined
      default:
        return true
    }
  }
  const kept = (all: readonly PlainPress[]): PlainPress[] =>
    all
      .filter((one) => can(one))
      .map((one) =>
        off !== '' && (one.verb === 'tool' || one.verb === 'enable' || one.verb === 'delete')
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
      rows: part.rows.map((row) => {
        const { switch: on, ...rest } = row
        const presses = kept(row.presses)
        // A switch whose door is not here is a word, not a control.
        return on === undefined || presses.length > 0 ? { ...row, presses } : { ...rest, presses }
      }),
    })),
  }
}

/** Every one there is, as the list and its page read it: extensions, tool servers, what Tade wrote. */
function seenOf(shown: ToolsShown): ToolSeen[] {
  return [
    ...shown.extensions.filter((one) => one.source !== 'mcp').map(extensionSeen),
    ...shown.servers.map((one) =>
      serverSeen(
        one,
        shown.extensions.find((each) => each.source === 'mcp' && each.name === `mcp-${one.name}`),
      ),
    ),
    ...shown.written.map(writtenSeen),
  ]
}

/** The page a new tool server is written down on. */
export const ADD_AT = 'add'

/**
 * One list, or the page of one of them (`one/<kind>/<name>`). What needs the
 * person comes first, then what is on, then what is off, then what could be
 * added; an older address of a tab is the list.
 */
export function extensionsPage(
  shown: ToolsShown,
  wanted: PlainWanted,
  around: ToolsAround | null = null,
): PlainPage {
  const seen = seenOf(shown)
  const asked = addressIn('one', wanted.at)
  if (asked !== null) {
    const one = seen.find((each) => each.kind === asked.kind && each.name === asked.name)
    return one === undefined
      ? { ...plainNone('extensions', 'It is not here any more.'), at: wanted.at, up: LIST }
      : toolPage(one, around)
  }
  if (wanted.at === ADD_AT && around !== null)
    return {
      ...plainNone('extensions', null),
      at: ADD_AT,
      name: 'Add a tool server',
      up: LIST,
      parts: [{ ...newServerPart(around.servers), said: 'It stays off until you turn it on.' }],
    }
  // A server keeps its own on/off row even when it is broken; its problem is
  // drawn on that row rather than moving it into a different bucket.
  const needs = seen.filter((one) => one.needs !== null && one.source !== 'server')
  const rest = seen.filter((one) => one.needs === null || one.source === 'server')
  const has = (source: ToolSeen['source'][], on: boolean) =>
    rest.filter((one) => source.includes(one.source) && one.on === on && one.decided)
  const add = rowOf(ADD_AT, 'Add your own', {
    said: 'A program on this machine, or an address',
    icon: 'edit',
    to: { page: 'extensions', at: ADD_AT },
  })
  const listed = (key: string, title: string, rows: readonly ToolSeen[], also: PlainRow[] = []) => {
    const all = [...rows.map(listRow), ...also]
    return all.length === 0 ? [] : [partOf(key, title, { list: true, rows: all })]
  }
  return {
    ...plainNone('extensions', null),
    ...plainPaged(
      [
        ...listed('needs', 'Needs you', needs),
        ...listed('extensions', 'Extensions', has(['tade', 'yours'], true)),
        ...listed(
          'servers',
          'MCP servers on',
          rest.filter((one) => one.source === 'server' && one.on),
        ),
        ...listed('written', 'Written by Tade', [
          ...has(['written'], true),
          ...has(['written'], false),
        ]),
        ...listed('off', 'Off', has(['tade', 'yours'], false)),
        ...listed(
          'mcp-servers',
          'MCP servers',
          rest.filter((one) => one.source === 'server' && !one.on),
          around === null ? [] : [add],
        ),
        ...listed(
          'more',
          'More tools',
          rest.filter((one) => one.source !== 'server' && !one.decided),
        ),
      ],
      wanted.from,
    ),
  }
}

const LIST = { at: '', words: 'Extensions' }

/** A row of the list: what it does or what it needs, and how it stands. */
function listRow(one: ToolSeen): PlainRow {
  return rowOf(`${one.source}:${one.name}`, one.title, {
    said: one.needs ?? one.line,
    tone: one.needs === null ? '' : one.state === 'Broken' ? 'bad' : 'warn',
    icon: one.icon,
    ...(one.state === '' ? {} : { state: one.state }),
    to: { page: 'extensions', at: `one/${one.kind}/${one.name}` },
  })
}

/** Which one a page is asked to show all of, or null where it is asked for none. */
export const switchAt = (at: string): { kind: Kind; name: string } | null => addressIn('on', at)

/** The one an address names: `one/<kind>/<name>` its page, `on/<kind>/<name>` turning it on. */
function addressIn(page: 'on' | 'one', at: string): { kind: Kind; name: string } | null {
  const found = /^(on|one)\/(extension|server)\/([A-Za-z0-9_-]+)$/.exec(at)
  if (found === null || found[1] !== page) return null
  return { kind: found[2] === 'server' ? 'server' : 'extension', name: found[3] ?? '' }
}

/** All of one, and the press that turns it on. */
export function turnOnPage(
  asked: { kind: Kind; name: string },
  whole: Whole,
  wanted: PlainWanted,
  known: readonly string[],
): PlainPage {
  return {
    ...plainNone('extensions', null),
    at: wanted.at,
    name: `Turn on ${whole.title}`,
    up: { at: `one/${asked.kind}/${asked.name}`, words: whole.title },
    said: whole.done || whole.off !== '' ? '' : 'All it does and brings. Turn it on at the end.',
    // Its name is the page's.
    parts: [
      {
        ...wholePart(whole, known, {
          verb: 'enable',
          words: 'Turn it on',
          typed: asked,
          done: 'It is on.',
        }),
        title: '',
      },
    ],
  }
}
