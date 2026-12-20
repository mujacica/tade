import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { previewPublish, templateDirs } from '@tade/core'
import type { ExtensionWhole } from '@tade/extensions-core'
import type { ServerWhole } from '@tade/mcp-core'
import {
  AtMachine,
  type Block,
  type From,
  Moved,
  NotThere,
  type PlainPart,
  plainNone,
  plainOut,
  wholeOf,
} from '@tade/web'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { PlainDoors } from '../../src/wire/web-plain-acts.ts'
import { publishAt } from '../../src/wire/web-plain-templates.ts'
import { switchAt } from '../../src/wire/web-plain-tools.ts'
import {
  enable,
  extensionWhole,
  publish,
  publishWhole,
  serverWhole,
  type Whole,
  wholePart,
  writtenWhole,
} from '../../src/wire/web-plain-whole.ts'

// All of what would be turned on or published, and the press that does it only
// where all of it was shown and is still the same.

const FROM = { device: '00112233445566aa', request: 'r1' } as unknown as From
const said = (words: string) => words
const KEY = ['ghp', 'aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789'].join('_')

const server = (
  over: Partial<ServerWhole> = {},
  is: Partial<ServerWhole['declaration']> = {},
): ServerWhole => ({
  name: 'linear',
  title: 'Linear',
  description: 'Issues in Linear.',
  on: false,
  problem: null,
  note: null,
  from: 'yours',
  yours: ['command'],
  fetches: false,
  offered: {
    asked: '2026-12-01T08:00:00.000Z',
    tools: [{ name: 'mcp_linear_search', from: 'search', summary: 'Search issues.', reads: true }],
    dropped: [{ name: 'weird', why: 'its name is too long' }],
  },
  declaration: {
    name: 'linear',
    transport: 'stdio',
    enabled: false,
    about: '',
    command: 'linear-mcp',
    args: ['--stdio', 'two words'],
    url: null,
    env: { LINEAR_REGION: 'eu' },
    header: {},
    auth: 'env',
    authName: 'LINEAR_API',
    variables: ['LINEAR_API'],
    tools: [],
    scope: 'window',
    install: null,
    ...is,
  },
  ...over,
})

const extension = (
  over: Partial<ExtensionWhole> = {},
  loaded: Partial<ExtensionWhole['loaded']> = {},
): ExtensionWhole => ({
  imported: true,
  files: null,
  watches: ['New errors'],
  lists: [],
  harness: [],
  ...over,
  loaded: {
    name: 'sentry',
    title: 'Sentry',
    description: 'Errors.',
    workflow: [],
    source: 'built-in',
    path: null,
    state: 'off',
    problem: 'turned off',
    tools: [{ name: 'sentry_issue', description: 'One issue.', for: ['agent'] }],
    actions: [{ id: 'open', title: 'Open Sentry' } as never],
    unknownSettings: [],
    ...loaded,
  },
})

const partOf = (whole: Whole, known: readonly string[] = []) =>
  wholePart(whole, known, { verb: 'enable', words: 'Turn it on', typed: {}, done: 'It is on.' })
const offOf = (part: PlainPart) => part.presses[0]?.off
const wordsOf = (blocks: readonly Block[]) =>
  blocks.map((one) => `${one.name}: ${one.words}`).join('\n')

describe('a tool server, all of it', () => {
  it('says its name, what it runs, its tools and where it came from, before one press', () => {
    const part = partOf(serverWhole(server()))
    const words = wordsOf(part.blocks)
    for (const one of [
      'Linear (linear)',
      'Your config file on this machine',
      'linear-mcp\n"--stdio"\n"two words"',
      'LINEAR_REGION: eu',
      'env LINEAR_API',
      'mcp_linear_search\nSearch issues.',
      'weird: its name is too long',
      '2026-12-01',
      'the next time Tade starts',
      'runs as you',
    ]) {
      expect(words.toLowerCase(), one).toContain(one.toLowerCase())
    }
    // One press, asking no passkey of its own: the door already did (d55eab214).
    expect(part.presses).toMatchObject([{ verb: 'enable', off: '' }])
    expect(part.presses[0]).not.toHaveProperty('proof')
    expect(part.presses[0]?.was).toBe(wholeOf(part.blocks, []))
    // And every word of it leaves as it is: the cleaning changes nothing.
    const out = plainOut({ ...plainNone('extensions', null), parts: [part] }, [])
    expect(out.parts[0]?.blocks).toEqual(part.blocks)
  })

  it('says the address, the headers and what a catalogue’s own has changed', () => {
    const whole = serverWhole(
      server(
        { from: 'both', yours: ['url'], fetches: true, note: 'Ask an admin.' },
        {
          transport: 'http',
          command: null,
          args: [],
          env: {},
          url: 'https://mcp.linear.app/mcp',
          header: { 'X-Team': 'core' },
          auth: 'none',
        },
      ),
    )
    const words = wordsOf(whole.blocks)
    expect(words).toContain('https://mcp.linear.app/mcp')
    expect(words).toContain('X-Team: core')
    expect(words).toContain('with url from your config file')
    expect(words).toContain('Ask an admin.')
    expect(words).toContain('Which key it uses: None')
    expect(offOf(partOf(whole))).toBe('')
  })

  it('is done at the machine where its tools are not known, or it is not ready', () => {
    for (const one of [server({ offered: null }), server({ problem: 'no program' })]) {
      const part = partOf(serverWhole(one))
      expect(offOf(part)).toBe('Do it at the machine.')
      expect(part.said).toContain('Do it at the machine.')
      expect(part.presses[0]?.was).toBe('')
    }
  })

  it('is done at the machine where any of it would not be shown', () => {
    for (const one of [
      server({}, { command: '/opt/linear/bin/mcp' }),
      server({}, { args: ['--stdio', KEY] }),
      server({}, { args: ['--api-key=abc'] }),
      server({}, { env: { LINEAR_TOKEN: 'short' } }),
      server({}, { header: { Authorization: 'x' } }),
      server({}, { command: null, url: 'https://mcp.example.com/mcp?key=abc' }),
      server({}, { command: null, url: 'https://me:pw@mcp.example.com/mcp' }),
      server({ note: 'a‮b' }),
      server({ note: 'x'.repeat(300_000) }),
    ]) {
      expect(offOf(partOf(serverWhole(one)))).toBe('Do it at the machine.')
    }
    // A key only this machine knows.
    const known = partOf(serverWhole(server({ note: 'it is hunter2hunter2' })), ['hunter2hunter2'])
    expect(offOf(known)).toBe('Do it at the machine.')
  })

  it('is a page with no press at all once it is on', () => {
    const part = partOf(serverWhole(server({ on: true })))
    expect([part.said, part.presses]).toEqual(['It is on.', []])
  })
})

describe('an extension, all of it', () => {
  it('says what it is, what it brings and that its code is Tade’s', () => {
    const part = partOf(extensionWhole(extension()))
    const words = wordsOf(part.blocks)
    for (const one of ['Sentry (sentry)', 'comes with Tade', 'sentry_issue\nOne issue.']) {
      expect(words).toContain(one)
    }
    for (const one of ['Open Sentry', 'New errors']) expect(words).toContain(one)
    expect(offOf(part)).toBe('')
  })

  it('shows every file of one of yours, and is done at the machine where it cannot', () => {
    const files = [
      { path: 'extension.ts', words: 'export default { name: "mine" }\n' },
      { path: 'lib/a.ts', words: 'export const a = 1\n' },
    ]
    const yours = { source: 'yours', path: '/x/mine' } as const
    const shown = partOf(extensionWhole(extension({ files }, yours)))
    expect(wordsOf(shown.blocks)).toContain('Code: lib/a.ts: export const a = 1')
    expect(offOf(shown)).toBe('')
    for (const one of [
      // Its code changed since, or is too much to show.
      extension({ files: null }, yours),
      // Nobody has ever run it, so nobody knows which tools it has.
      extension({ files, imported: false }, yours),
      extension({ files: [{ path: 'a.ts', words: `const key = '${KEY}'` }] }, yours),
      extension({}, { state: 'broken', problem: 'it threw' }),
    ]) {
      const part = partOf(extensionWhole(one))
      if (one.loaded.state === 'broken') expect(part.presses).toEqual([])
      else expect(offOf(part)).toBe('Do it at the machine.')
    }
    expect(offOf(partOf(writtenWhole({ name: 'mine', on: false })))).toBe('Do it at the machine.')
  })
})

describe('turning one on', () => {
  function doors(whole: () => Whole | null, known: readonly string[] = []) {
    const done: string[] = []
    const made = {
      known: () => known,
      face: () => ({
        tools: {
          shown: () => Promise.reject(new Error('not asked')),
          turnOff: () => Promise.reject(new Error('not asked')),
          whole: () => Promise.resolve(whole()),
          turnOn: (kind: string, name: string, by: string) => {
            done.push(`${kind} ${name} by ${by.split(' ')[0]}`)
            return Promise.resolve(`${name} is on.`)
          },
        },
      }),
    } as unknown as PlainDoors
    return { made, done }
  }
  const call = (was: string) => ({ was, kind: 'server' as const, name: 'linear' })
  const wasOf = (whole: Whole) => wholeOf(whole.blocks, []) ?? ''

  it('does it, as the device that asked, where all of it is as it was shown', async () => {
    const whole = serverWhole(server())
    const { made, done } = doors(() => whole)
    expect(await enable(made, call(wasOf(whole)), FROM, said)).toMatchObject({ did: true })
    expect(done).toEqual(['server linear by device'])
  })

  it('refuses where a word of it has moved since', async () => {
    const was = wasOf(serverWhole(server()))
    for (const now of [
      server({}, { command: 'other-mcp' }),
      server({}, { args: ['--stdio'] }),
      server({}, { env: { LINEAR_REGION: 'us' } }),
      server({}, { tools: ['mcp_linear_search'] }),
      server({
        offered: {
          asked: '2026-12-01T08:00:00.000Z',
          tools: [{ name: 'mcp_linear_delete', from: 'delete', summary: 'Delete.', reads: false }],
          dropped: [],
        },
      }),
    ]) {
      const { made, done } = doors(() => serverWhole(now))
      await expect(enable(made, call(was), FROM, said)).rejects.toBeInstanceOf(Moved)
      expect(done).toEqual([])
    }
  })

  it('refuses what cannot be shown whole, whatever it is sent', async () => {
    for (const [now, known] of [
      [server({ offered: null }), []],
      [server({ problem: 'no program' }), []],
      [server({}, { command: '/opt/mcp' }), []],
      [server({}, { env: { LINEAR_TOKEN: 'short' } }), []],
      [server({ note: 'hunter2hunter2' }), ['hunter2hunter2']],
    ] as const) {
      const { made, done } = doors(() => serverWhole(now), known)
      const was = wasOf(serverWhole(server()))
      for (const sent of [was, '', wasOf(serverWhole(now))]) {
        await expect(enable(made, call(sent), FROM, said)).rejects.toBeInstanceOf(AtMachine)
      }
      expect(done).toEqual([])
    }
  })

  it('does nothing for one that is on, and refuses one that is not there', async () => {
    const on = doors(() => serverWhole(server({ on: true })))
    expect(await enable(on.made, call('w'), FROM, said)).toMatchObject({ did: false })
    const none = doors(() => null)
    await expect(enable(none.made, call('w'), FROM, said)).rejects.toBeInstanceOf(NotThere)
    const { made } = none
    made.face = () => ({})
    await expect(enable(made, call('w'), FROM, said)).rejects.toThrow('not offered here')
    expect([...on.done, ...none.done]).toEqual([])
  })
})

describe('publishing a template', () => {
  const DRAFT = `template: mine
version: 1
title: One change
project_input: project
said_input: summary
name_suffix: ticket
inputs:
  project: { kind: project }
  ticket: { kind: slug }
  summary: { kind: text }
agents:
  - name: fix
    prompt: |
      Fix it.
    touches: [src/**]
    done: idle
`
  const put = (home: string, text = DRAFT) => {
    const { drafts } = templateDirs(home)
    mkdirSync(drafts, { recursive: true })
    writeFileSync(join(drafts, 'mine.yaml'), text)
  }
  const doorsAt = (home: string, known: readonly string[] = []) =>
    ({ home, known: () => known }) as unknown as PlainDoors
  const shown = async (home: string) => {
    const now = await previewPublish({ home, name: 'mine', personas: new Map() })
    const whole = publishWhole('mine', now)
    return { now, whole, was: wholeOf(whole.blocks, []) ?? '' }
  }
  const kept = (home: string) => join(templateDirs(home).published, 'mine', '1.yaml')

  it('shows every byte that would be kept, and keeps exactly those', async () => {
    const home = tmp('tade-publish-')
    put(home)
    const { now, whole, was } = await shown(home)
    if (now.kind !== 'ready') throw new Error(JSON.stringify(now))
    expect(whole.blocks.at(-1)?.words).toBe(now.snapshot)
    expect(whole.blocks.map((one) => one.words)).toContain('mine')
    const got = await publish(doorsAt(home), { was, name: 'mine' }, said)
    expect(got).toMatchObject({ did: true, said: 'mine@1 is published.' })
    expect(readFileSync(kept(home), 'utf8')).toBe(now.snapshot)
    // Again: it is there, and nothing is done twice.
    expect(await publish(doorsAt(home), { was, name: 'mine' }, said)).toMatchObject({ did: false })
    expect(wholePart((await shown(home)).whole, [], PRESS).presses).toEqual([])
  })

  const PRESS = { verb: 'publish', words: 'Publish it', typed: {}, done: 'done' } as const

  it('refuses a draft that has changed since, and writes nothing', async () => {
    const home = tmp('tade-publish-')
    put(home)
    const { was } = await shown(home)
    put(home, DRAFT.replace('Fix it.', 'Fix it differently.'))
    await expect(publish(doorsAt(home), { was, name: 'mine' }, said)).rejects.toBeInstanceOf(Moved)
    expect(() => readFileSync(kept(home))).toThrow()
  })

  it('refuses one not all of which can be shown', async () => {
    const home = tmp('tade-publish-')
    put(home, DRAFT.replace('Fix it.', 'Fix /home/someone/app/src.'))
    const { whole } = await shown(home)
    expect(offOf(wholePart(whole, [], PRESS))).toBe('Do it at the machine.')
    for (const was of ['', 'w1']) {
      await expect(publish(doorsAt(home), { was, name: 'mine' }, said)).rejects.toBeInstanceOf(
        AtMachine,
      )
    }
    expect(() => readFileSync(kept(home))).toThrow()
  })

  it('says what is wrong with one that cannot be published at all', async () => {
    const home = tmp('tade-publish-')
    const none = await publish(doorsAt(home), { was: 'w', name: 'mine' }, said)
    expect(none).toMatchObject({ did: false })
    put(home, DRAFT.replace('idle', 'never-heard-of-it'))
    const bad = await publish(doorsAt(home), { was: 'w', name: 'mine' }, said)
    expect(bad.did).toBe(false)
    const { whole } = await shown(home)
    expect(offOf(wholePart(whole, [], PRESS))).toBe('Do it at the machine.')
  })

  it('refuses to change a version that is published', async () => {
    const home = tmp('tade-publish-')
    put(home)
    const { was } = await shown(home)
    await publish(doorsAt(home), { was, name: 'mine' }, said)
    put(home, DRAFT.replace('Fix it.', 'Fix it differently.'))
    const got = await publish(doorsAt(home), { was, name: 'mine' }, said)
    expect(got.did).toBe(false)
    expect(got.said).toContain('bump version to 2')
    expect(readFileSync(kept(home), 'utf8')).toContain('Fix it.')
  })
})

describe('where each is shown', () => {
  it('is an address of its own, for a name and never a place', () => {
    expect(switchAt('on/server/linear')).toEqual({ kind: 'server', name: 'linear' })
    expect(switchAt('on/extension/my-one')).toEqual({ kind: 'extension', name: 'my-one' })
    for (const at of ['', 'servers', 'on/server/', 'on/key/x', 'on/server/../x', 'on/server/a/b']) {
      expect(switchAt(at), at).toBeNull()
    }
    expect(publishAt('publish/one.change_2')).toBe('one.change_2')
    for (const at of ['', 'mine', 'publish/', 'publish/../x', 'publish/.x']) {
      expect(publishAt(at), at).toBeNull()
    }
  })
})
