import type { LoadedExtension } from '@tade/extensions-core'
import {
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
import type { McpServerShown } from '../panels/extensions/state.ts'

// Extensions, tool servers and what Tade wrote for itself, for a page: what
// each is, whether it is on, what it offers, and the one switch. What one is
// given — a key among it — is a setting, and is changed there.

export interface ToolsShown {
  extensions: readonly LoadedExtension[]
  servers: readonly McpServerShown[]
  written: readonly { name: string; why: string; path: string; on: boolean }[]
}

export function extensionsPage(shown: ToolsShown, wanted: PlainWanted): PlainPage {
  const servers = wanted.at === 'servers'
  const written = wanted.at === 'written'
  const rows = servers
    ? shown.servers.map((one) => serverRow(one))
    : written
      ? shown.written.map((one) => writtenRow(one))
      : shown.extensions.filter((one) => one.source !== 'mcp').map((one) => extensionRow(one))
  return {
    ...plainNone('extensions', null),
    at: wanted.at === 'servers' || wanted.at === 'written' ? wanted.at : '',
    tabs: [
      { at: '', words: 'Extensions', on: !servers && !written },
      { at: 'servers', words: 'Tool servers', on: servers },
      { at: 'written', words: 'Written by Tade', on: written },
    ],
    ...plainPaged(
      [partOf('all', '', { said: rows.length === 0 ? 'There are none.' : '', rows })],
      wanted.from,
    ),
  }
}

/** Whether one is on, in the word the page shows and a press is checked against. */
export const onRev = (kind: 'extension' | 'server', on: boolean): string =>
  `${kind[0]}${on ? 'on' : 'off'}`

/** Off from here, and on at the machine alone: turning one on grants it (`LOCAL_ONLY_ACTS`). */
function switchOf(kind: 'extension' | 'server', name: string, on: boolean): PlainPress {
  return pressOf('tool', on ? 'Turn it off' : 'Turn it on', onRev(kind, on), {
    typed: { kind, name, on: false },
    sure: on ? 'Turn it off? It is turned on again at the machine. Press again' : '',
    off: on ? '' : 'It is turned on at the machine.',
  })
}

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
    presses: [switchOf('server', one.name, one.on)],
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
