import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { ExtensionHost } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { brokered } from '@tade/mcp-broker'
import type { CatalogueEntry, OfferedTool } from '@tade/mcp-core'
import { pollProblem } from '@tade/mcp-core'
import { brokeredConformance } from '@tade/mcp-core/conformance'
import { makeScriptedTransport } from '@tade/mcp-scripted'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { mcpExtension, valueAt } from '../src/index.ts'

// `mcp.poll`, end to end: a real host, the real broker, a scripted server. It
// polls only what the catalogue says only reads, keeps what makes each thing
// the same thing, and the broker's own extension is still tools and nothing
// else — the watch is Tade's.

const tool = (name: string): OfferedTool => ({
  name,
  description: `Does ${name}.`,
  input: { type: 'object', properties: {} },
})

const catalogue: readonly CatalogueEntry[] = [
  {
    name: 'pager',
    title: 'Pager',
    description: 'Incidents.',
    workflow: [],
    transport: 'scripted',
    tools: ['list_incidents', 'ack_incident'],
    reads: ['list_incidents'],
  },
  {
    name: 'loose',
    title: 'Loose',
    description: 'Says nothing.',
    workflow: [],
    transport: 'scripted',
  },
]

function serverAnswering(incidents: () => unknown, calls: string[]) {
  return makeScriptedTransport({
    servers: {
      pager: {
        tools: [tool('list_incidents'), tool('ack_incident')],
        answers: {
          list_incidents: (input) => {
            calls.push(`list_incidents ${JSON.stringify(input)}`)
            return { text: JSON.stringify(incidents()), failed: false }
          },
          ack_incident: () => {
            calls.push('ack_incident')
            return { text: 'acknowledged', failed: false }
          },
        },
      },
      loose: { tools: [tool('ping')], answers: { ping: { text: '[]', failed: false } } },
    },
  })
}

async function window(incidents: () => unknown, calls: string[] = []) {
  const home = tmp('mcp-poll-')
  const root = join(home, 'shop')
  mkdirSync(root)
  const broker = brokered({
    servers: { pager: { enabled: true }, loose: { enabled: true } },
    home,
    catalogue,
    transports: { scripted: () => serverAnswering(incidents, calls) },
    cache: (name) => ({
      about: { title: name, version: '1' },
      tools: name === 'pager' ? [tool('list_incidents'), tool('ack_incident')] : [tool('ping')],
      asked: '2026-12-27T08:00:00.000Z',
    }),
  })
  const host = await ExtensionHost.load({
    builtin: [mcpExtension],
    brokered: broker.extensions,
    config: { extensions: {}, projects: { shop: { root } } },
    home,
    env: {},
  })
  const look = (input: Record<string, unknown>, since: string | null = null) =>
    host.look('mcp.poll', { project: 'shop', input, since, turnedOn: '2026-12-27T08:00:00.000Z' })
  return { host, look, broker, calls }
}

const input = {
  server: 'pager',
  tool: 'list_incidents',
  args: { open: true },
  list: '$.incidents',
  key: '$.id',
  title: '$.summary',
  link: '$.url',
}

extensionConformance(() => mcpExtension)

describe('mcp.poll', () => {
  it('learns what is there on its first look, and posts only what is new after it', async () => {
    let incidents = [
      { id: 'P1', summary: 'Disk full', url: 'https://pager.example/P1' },
      { id: 'P2', summary: 'Checkout 500s', url: 'https://pager.example/P2' },
    ]
    const { look, calls } = await window(() => ({ incidents }))
    const first = await look(input)
    expect(first.found).toEqual([])
    expect(first.said).toBe('it posts only what is new since it was turned on')
    expect(calls).toEqual(['list_incidents {"open":true}'])

    incidents = [
      ...incidents,
      { id: 'P3', summary: 'Queue\u001b[2J backed up', url: 'https://pager.example/P3' },
    ]
    const next = await look(input, first.since)
    // Somebody else's words: one line, no control characters.
    expect(next.found).toEqual([
      {
        key: 'P3',
        title: 'Queue [2J backed up',
        links: [{ title: 'pager', url: 'https://pager.example/P3' }],
      },
    ])
    // The cursor stays where the first look put it; what it found is the
    // journal's to remember (`watch_found`'s key), so it is offered once.
    expect(next.since).toBe(first.since)
  })

  it('leaves out what it cannot know again, and says so', async () => {
    const { look } = await window(() => [{ id: 'A', summary: 'ok' }, { summary: 'no id' }])
    const first = await look({ ...input, list: undefined })
    const again = await look({ ...input, list: undefined }, first.since)
    expect(again.found).toEqual([])
    expect(again.said).toBe('1 of what it answered had no $.id or $.summary, and is left out')
  })

  it('finds the one list an answer holds, and says so where it cannot tell which', async () => {
    const one = { id: 'P1', summary: 'Disk full' }
    let answer: unknown = { total: 1, incidents: [] }
    const { look } = await window(() => answer)
    const unsaid = { ...input, list: undefined }
    const first = await look(unsaid)
    answer = { total: 1, incidents: [one] }
    expect((await look(unsaid, first.since)).found).toEqual([{ key: 'P1', title: 'Disk full' }])

    // Two lists, or none where it was told to look: never a guess, and never
    // read as an answer with nothing in it.
    answer = { incidents: [one], people: [] }
    await expect(look(unsaid, first.since)).rejects.toThrow('say where the list is with `list`')
    await expect(look({ ...input, list: '$.alerts' }, first.since)).rejects.toThrow(
      'there is no list at $.alerts in what it answered',
    )
  })

  it('refuses a look that cannot read where the last one left off, rather than posting it all', async () => {
    const { look } = await window(() => ({ incidents: [{ id: 'P1', summary: 'Disk full' }] }))
    await expect(look(input, 'not json')).rejects.toThrow(
      'where its last look left off is not JSON',
    )
  })

  it('polls nothing the catalogue does not say only reads', async () => {
    const { look, calls } = await window(() => [])
    await expect(look({ ...input, tool: 'ack_incident' })).rejects.toThrow(
      'ack_incident is not one of the tools the catalogue says pager only reads with',
    )
    await expect(look({ ...input, server: 'loose', tool: 'ping' })).rejects.toThrow(
      "the catalogue does not say which of loose's tools only read",
    )
    // A server nobody turned on has no tools to call at all.
    await expect(look({ ...input, server: 'nowhere' })).rejects.toThrow(
      'no extension has a tool called mcp_nowhere_list_incidents',
    )
    expect(calls).toEqual([])
  })

  it('is held at the broker too: a watch reaches only an MCP read, whatever it asks', async () => {
    const { host, calls } = await window(() => [])
    const caller = { kind: 'watch' as const, watch: 'mcp.poll', project: 'shop' }
    await expect(host.call('mcp_pager_ack_incident', {}, { caller })).rejects.toThrow(
      'only reads with',
    )
    expect(calls).toEqual([])
    // Anybody else's call is exactly as it was: `reads` narrows for a watch only.
    expect(
      (await host.call('mcp_pager_ack_incident', {}, { caller: { kind: 'orchestrator' } })).text,
    ).toBe('acknowledged')
    expect((await host.call('mcp_pager_list_incidents', {}, { caller })).text).toBe('[]')
  })

  it('offers itself as a quiet watch that tells, and reaches off this machine', async () => {
    const { host } = await window(() => [])
    expect(host.watches().find((one) => one.id === 'mcp.poll')).toMatchObject({
      offers: 'ask',
      quiet: true,
      network: true,
      needs: ['server', 'tool', 'key', 'title'],
    })
  })
})

// The brokered extensions beside it are what they always were.
brokeredConformance(
  'the broker beside mcp.poll',
  () =>
    brokered({
      servers: { pager: { enabled: true } },
      home: '/nonexistent',
      catalogue,
      transports: { scripted: () => serverAnswering(() => [], []) },
      cache: () => ({
        about: { title: 'pager', version: '1' },
        tools: [tool('list_incidents')],
        asked: '2026-12-27T08:00:00.000Z',
      }),
    }).extensions,
)

describe('what the catalogue lets a watch call', () => {
  it('reads either name, and nothing outside `reads`', () => {
    expect(pollProblem('pager', 'list_incidents', catalogue)).toBeNull()
    expect(pollProblem('pager', 'mcp_pager_list_incidents', catalogue)).toBeNull()
    expect(pollProblem('pager', 'ack_incident', catalogue)).toMatch(/only reads with/)
    expect(pollProblem('github', 'list_notifications')).toBeNull()
    expect(pollProblem('github', 'create_issue')).toMatch(/only reads with/)
  })

  it('finds a value at a path, and nothing where there is none', () => {
    const at = { a: { b: [{ id: 7 }] } }
    expect(valueAt(at, '$.a.b[0].id')).toBe(7)
    expect(valueAt(at, '$')).toBe(at)
    expect(valueAt(at, '$.a.c.d')).toBeUndefined()
    expect(valueAt('text', '$.a')).toBeUndefined()
  })
})
