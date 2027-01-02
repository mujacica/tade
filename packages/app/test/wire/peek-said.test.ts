import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Shell } from '@tade/checks-core'
import { RUN_OUTPUT_MOST } from '@tade/protocol/node'
import { type PeekAsk, PeekNow } from '@tade/protocol/peek'
import { describe, expect, it } from 'vitest'
import { gitEnv, mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import {
  BOX_LOOK_MS,
  boxLookLine,
  type HereDrawn,
  noBox,
  type PeekDoors,
  peeker,
  peekOf,
} from '../../src/wire/peek-said.ts'

// What a project's checkout and notes hold, as a Tade Server's own Tade says
// it over `tade/1` (`peek`): the project's own checkout by its own side's rule,
// and an agent in a box read in its box — here, a real git checkout and the
// very line a box's shell runs, run by `sh` as a node runs it, so what git
// prints is what is parsed. A box no node holds is said, never an empty
// checkout, and nothing of a box's tree is asked of this Tade's side.

const execAsync = promisify(execFile)

/** A box's shell, as a node runs a line: `sh -c` in its checkout, stdout then stderr, cut at the front to fit. */
function shellIn(root: string, lines: string[] = []): Shell {
  return {
    host: 'a box',
    root,
    run: async (line, options) => {
      lines.push(line)
      const ran = await execAsync('sh', ['-c', line], {
        cwd: root,
        env: gitEnv(),
        timeout: options.ms,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      }).then(
        (out) => ({ code: 0, out: out.stdout + out.stderr }),
        (err: { code?: number; stdout?: string; stderr?: string }) => ({
          code: typeof err.code === 'number' ? err.code : null,
          out: `${err.stdout ?? ''}${err.stderr ?? ''}`,
        }),
      )
      const cut = Math.max(0, ran.out.length - RUN_OUTPUT_MOST)
      return { code: ran.code, timedOut: false, output: ran.out.slice(cut), cut }
    },
  }
}

const NOTE = { text: 'refunds go to finance', at: '2026-12-13T09:00:00.000Z', scope: 'shop' }

function doors(over: Partial<PeekDoors> = {}): PeekDoors & { asked: PeekAsk[] } {
  const asked: PeekAsk[] = []
  return {
    asked,
    projects: () => ['shop'],
    here: (ask) => {
      asked.push(ask)
      const drawn: HereDrawn = {
        files: null,
        fileMarks: {},
        changes: [{ path: 'src/server-side.ts', mark: 'M', added: 1, removed: 0 }],
        base: null,
        where: {
          repo: '~/src/shop',
          branch: 'main',
          base: null,
          worktree: null,
          path: '/home/tade/src/shop',
          shownPath: '~/src/shop',
          links: [{ title: 'the double charge', url: 'https://example.com/issues/1' }],
        },
      }
      return drawn
    },
    notes: () => [NOTE],
    boxes: true,
    inBox: async () => null,
    baseOf: () => 'main',
    links: () => [{ title: 'the double charge', url: 'https://example.com/issues/1' }],
    now: () => 0,
    ...over,
  }
}

describe('a peek on a server', () => {
  it('says the project’s own checkout by its side’s rule, with its notes, and refuses what is not one of its', async () => {
    const reading = doors()
    const peeked = await peekOf(reading, { project: 'shop', task: null, open: null })
    expect(PeekNow.safeParse(peeked).success).toBe(true)
    expect(peeked).toMatchObject({
      task: null,
      where: { repo: '~/src/shop', branch: 'main', path: '~/src/shop' },
      changes: [{ path: 'src/server-side.ts', mark: 'M' }],
      files: null,
      notes: [{ text: NOTE.text, cut: 0 }],
      unread: null,
    })
    expect(await peekOf(reading, { project: 'pay', task: null, open: null })).toMatch(/no project/)
    expect(await peekOf(reading, { project: 'shop', task: 'pay/refund', open: null })).toMatch(
      /not a task of shop/,
    )
  })

  it('says why the project’s own checkout could not be read in the existing unread field', async () => {
    const reading = doors()
    const here = reading.here
    reading.here = (ask) => {
      const drawn = here(ask)
      return (
        drawn && {
          ...drawn,
          files: null,
          checkoutUnread: 'this checkout could not be read: ENOENT: no such file or directory',
        }
      )
    }

    const peeked = await peekOf(reading, { project: 'shop', task: null, open: [] })

    expect(PeekNow.safeParse(peeked).success).toBe(true)
    expect(peeked).toMatchObject({
      task: null,
      files: null,
      unread: 'this checkout could not be read: ENOENT: no such file or directory',
    })
  })

  it('leaves an opened folder out of checkout-wide unread, without adding a field to its row', async () => {
    const reading = doors()
    const here = reading.here
    const filesUnread = 'locked could not be read: EACCES: permission denied'
    const files: HereDrawn['files'] = [
      { path: 'locked', name: 'locked', depth: 0, folder: true, open: true },
    ]
    reading.here = (ask) => {
      const drawn = here(ask)
      return drawn && { ...drawn, files, filesUnread, checkoutUnread: null }
    }
    const ask = { project: 'shop', task: null, open: ['locked'] } satisfies PeekAsk

    const peeked = await peekOf(reading, ask)
    expect(PeekNow.safeParse(peeked).success).toBe(true)
    if (typeof peeked === 'string') throw new Error(peeked)
    expect(peeked.unread).toBeNull()
    expect(peeked.files?.[0]).toEqual({
      path: 'locked',
      name: 'locked',
      depth: 0,
      folder: true,
      open: true,
    })
  })

  it('says why an agent’s checkout is not read where no node holds its box, its lists not read rather than empty', async () => {
    const reading = doors()
    const peeked = await peekOf(reading, { project: 'shop', task: 'shop/refund', open: [] })
    expect(peeked).toMatchObject({
      changes: null,
      files: null,
      unread: noBox('shop/refund'),
      where: { repo: '~/src/shop', branch: null, worktree: null },
    })
    // Its side was asked of the project's own checkout alone, never the agent's.
    expect(reading.asked).toEqual([{ project: 'shop', task: null, open: null }])
  })

  it('reads an agent’s checkout in its box: its branch, what changed since where it branched, and the folders opened', async () => {
    const repo = mkrepo()
    repo.git('checkout', '-q', '-b', 'tade/refund')
    repo.commit('the refund', { 'src/refund.ts': 'export const refund = 1\n' })
    mkdirSync(join(repo.root, 'src', 'deep'), { recursive: true })
    writeFileSync(join(repo.root, 'src', 'refund.ts'), 'export const refund = 2\nexport {}\n')
    writeFileSync(join(repo.root, 'src', 'deep', 'new.ts'), 'new\n')
    writeFileSync(join(repo.root, "it's odd.md"), 'quoted\n')
    const lines: string[] = []
    const reading = doors({ inBox: async () => shellIn(repo.root, lines) })
    const peeked = await peekOf(reading, {
      project: 'shop',
      task: 'shop/refund',
      // A folder that climbs out of the checkout is never listed.
      open: ['src', '../..', '/etc'],
    })
    expect(PeekNow.safeParse(peeked).success).toBe(true)
    if (typeof peeked === 'string') throw new Error(peeked)
    expect(peeked.unread).toBeNull()
    expect(peeked.where).toMatchObject({
      repo: '~/src/shop',
      branch: 'tade/refund',
      base: 'main',
      worktree: repo.root,
      links: [{ title: 'the double charge' }],
    })
    // Since it branched from main: its commit and what it has not committed, and what git does not track.
    expect(peeked.changes).toEqual([
      { path: "it's odd.md", mark: '?', added: null, removed: null },
      { path: 'src/deep/new.ts', mark: '?', added: null, removed: null },
      { path: 'src/refund.ts', mark: 'A', added: 2, removed: 0 },
    ])
    expect(peeked.files?.map((one) => [one.path, one.depth, one.open])).toEqual([
      ['src', 0, true],
      ['src/deep', 1, false],
      ['src/refund.ts', 1, false],
      ["it's odd.md", 0, false],
      ['README.md', 0, false],
    ])
    expect(peeked.marks).toMatchObject({ 'src/refund.ts': 'M', 'src/deep/new.ts': 'U' })
    expect(lines.join('\n')).not.toContain('/etc')
    expect(lines.join('\n')).not.toContain('../..')
  })

  it('asks a box once for the same folders within a few seconds, however many windows look', async () => {
    const repo = mkrepo()
    const lines: string[] = []
    let now = 1_000
    const peek = peeker(doors({ inBox: async () => shellIn(repo.root, lines), now: () => now }))
    const ask = { project: 'shop', task: 'shop/refund', open: null }
    await Promise.all([peek(ask), peek(ask)])
    expect(lines).toHaveLength(1)
    await peek({ ...ask, open: [] })
    expect(lines).toHaveLength(2)
    now += BOX_LOOK_MS
    await peek(ask)
    expect(lines).toHaveLength(3)
  })

  it('quotes what it is handed, so no folder name runs as a command in the box', () => {
    const line = boxLookLine("main'; touch pwned; '", ["a'; touch pwned; '"])
    expect(line).toContain(`'main'\\''; touch pwned; '\\'''`)
    expect(line).toContain(`'a'\\''; touch pwned; '\\'''`)
  })
})
