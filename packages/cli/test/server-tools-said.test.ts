import type { Entry } from '@tade/app/transcript'
import { TOOL_TYPE } from '@tade/protocol/frames'
import { Server } from '@tade/server'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { toolsSaidOn } from '../src/server-tools-said.ts'

// A server-held orchestrator's settled tool calls, said on its conversation (94ca1a54b): each
// once by its id, none while it runs, none read back out of the record or run by you. Against
// a real server's journal, read back as a device's stream would read it.

const open: Server[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

async function serverWith() {
  const home = tmp('tade-tools-said-')
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
  })
  open.push(server)
  return { server, home }
}

function call(id: string, state: 'running' | 'ok' | 'failed', more: Partial<Entry> = {}): Entry {
  return {
    kind: 'tool',
    id,
    tool: `tool_${id}`,
    detail: '',
    input: { project: id },
    state,
    result: '',
    progress: null,
    at: 0,
    ...more,
  } as Entry
}

/** The tool lines on the journal, once it has as many as wanted or a moment has passed. */
async function toolLines(server: Server, want: number) {
  const end = Date.now() + 10_000
  for (;;) {
    const lines = await server.journal.read({ types: [TOOL_TYPE] })
    if (lines.length >= want || Date.now() > end) return lines
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('a server-held orchestrator’s tool lines', () => {
  it('says each settled call once, in order, and one that settles later on the next line', async () => {
    const { server, home } = await serverWith()
    const trouble: string[] = []
    const said = toolsSaidOn(server, 'u_1', home, (m) => trouble.push(m)).say
    said([call('a', 'ok'), call('b', 'running')])
    said([call('a', 'ok'), call('b', 'failed'), call('c', 'ok')])
    said([call('a', 'ok'), call('b', 'failed'), call('c', 'ok')])
    const lines = await toolLines(server, 3)
    expect(lines.map((line) => [line.detail.tool, line.detail.outcome])).toEqual([
      ['tool_a', 'ok'],
      ['tool_b', 'failed'],
      ['tool_c', 'ok'],
    ])
    expect(lines.every((line) => line.for === 'u_1')).toBe(true)
    expect(lines[0]?.detail.conversation).toBe('orchestrator:u_1')
    expect(trouble).toEqual([])
  })

  it('never says a call there as it started, read back out of the record, or that you ran', async () => {
    const { server, home } = await serverWith()
    const held = toolsSaidOn(server, 'u_1', home, () => {})
    // There as it started: the record's.
    held.already([call('started', 'ok')])
    const said = held.say
    said([call('old', 'ok', { read: true }), call('mine', 'ok', { yours: true })])
    said([call('started', 'ok'), call('old', 'ok'), call('mine', 'ok'), call('new', 'ok')])
    // A last call said after them, so the journal is read once everything said has landed.
    said([call('old', 'ok'), call('mine', 'ok'), call('new', 'ok'), call('last', 'ok')])
    const lines = await toolLines(server, 2)
    expect(lines.map((line) => line.detail.tool)).toEqual(['tool_new', 'tool_last'])
  })

  it('tells trouble when a line could not be written down', async () => {
    const { server, home } = await serverWith()
    const trouble: string[] = []
    const broken = {
      knownKeys: () => server.knownKeys(),
      conversations: { tool: () => Promise.reject(new Error('disk full')) },
    } as unknown as Server
    toolsSaidOn(broken, 'u_1', home, (m) => trouble.push(m)).say([call('a', 'ok')])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(trouble).toEqual([
      'a tool your orchestrator reached for was not written down: disk full',
    ])
  })
})
