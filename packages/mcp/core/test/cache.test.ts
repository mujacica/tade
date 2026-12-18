import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  cachePath,
  declarationMark,
  declared,
  parseCache,
  readCache,
  type ServerSettings,
  writeCache,
} from '@tade/mcp-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'

// What a server offered, last time anybody asked — and every way a file on
// disk holding a third party's words can be wrong.

const tool = { name: 'search', description: 'Search.', input: { type: 'object' } }

describe('the cache of what a server offered', () => {
  it('is written where the page says, kept to this user, and read back whole', () => {
    const home = tmp('mcp-cache-')
    writeCache(home, 'linear', {
      about: { title: 'Linear', version: '2' },
      tools: [tool],
      asked: '2026-09-21T08:00:00.000Z',
    })
    const path = cachePath(home, 'linear')
    expect(path).toBe(join(home, 'mcp', 'linear.json'))
    // A file holding what somebody else's server said, beside the keys.
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(readCache(home, 'linear')).toEqual({
      about: { title: 'Linear', version: '2' },
      tools: [tool],
      asked: '2026-09-21T08:00:00.000Z',
    })
  })

  it('keeps which server it was, in a word that moves with what is started or reached', () => {
    const home = tmp('mcp-cache-')
    const base: ServerSettings = { transport: 'stdio', command: 'a', args: ['-x'], env: { A: '1' } }
    const mark = (over: ServerSettings = {}) => {
      const [one] = declared({ servers: { mine: { ...base, ...over } }, catalogue: [] })
      if (one === undefined) throw new Error('it was declared')
      return declarationMark(one.declaration)
    }
    const was = mark()
    // On or off, and which tools are offered, is not which server it is.
    expect(mark({ enabled: true, tools: ['mcp_mine_x'] })).toBe(was)
    for (const over of [
      { command: 'b' },
      { args: ['-y'] },
      { env: { A: '2' } },
      { url: 'https://example.com' },
      { header: { B: '1' } },
      { scope: 'project' },
      { key_env: 'KEY_B' },
    ] satisfies ServerSettings[]) {
      expect(mark(over), JSON.stringify(over)).not.toBe(was)
    }
    const kept = { about: { title: 'M', version: '1' }, tools: [tool], asked: 'now', of: was }
    writeCache(home, 'mine', kept)
    expect(readCache(home, 'mine')).toEqual(kept)
  })

  it('is no cache rather than a throw, wherever it is wrong', () => {
    const home = tmp('mcp-cache-')
    // Nobody has asked yet: the normal case on a fresh machine.
    expect(readCache(home, 'linear')).toBeNull()
    mkdirSync(join(home, 'mcp'), { recursive: true })
    for (const written of ['', 'not json', '[]', '{}', '{"tools":[]}', 'null']) {
      writeFileSync(cachePath(home, 'linear'), written)
      expect(readCache(home, 'linear'), written).toBeNull()
    }
  })

  it('leaves out a tool it does not recognise, and keeps the rest of the list', () => {
    const read = parseCache(
      JSON.stringify({
        about: { title: 'Linear' },
        tools: [tool, { name: 'nope' }, null, 'a string'],
        asked: '2026-09-21T08:00:00.000Z',
      }),
    )
    expect(read?.tools).toEqual([tool])
    // Its version was not in the file, so it is empty and not invented.
    expect(read?.about).toEqual({ title: 'Linear', version: '' })
  })

  it("keeps a tool's title, and only a title that is a word", () => {
    const read = parseCache(
      JSON.stringify({
        about: { title: 'Ledger' },
        tools: [
          { ...tool, title: 'Search rows' },
          { ...tool, name: 'other', title: 7 },
        ],
        asked: '2026-09-21T08:00:00.000Z',
      }),
    )
    expect(read?.tools.map((one) => one.title)).toEqual(['Search rows', undefined])
  })

  it('is never what a window refuses to open over', () => {
    const home = tmp('mcp-cache-')
    // A home that is a file: nothing can be written under it at all.
    const wedged = join(home, 'wedged')
    writeFileSync(wedged, 'not a directory')
    expect(() =>
      writeCache(wedged, 'linear', { about: { title: '', version: '' }, tools: [], asked: 'now' }),
    ).not.toThrow()
    expect(readCache(wedged, 'linear')).toBeNull()
  })
})
