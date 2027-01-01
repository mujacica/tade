import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CommentsSaid,
  framed,
  JobSaid,
  ListsSaid,
  NotesSaid,
  PLAIN_READ_PAGES,
  PlainSaid,
} from '@tade/protocol/pages'
import { PAGE_READS } from '@tade/protocol/place'
import { jobOut, PLAIN_PAGES, type PlainPage, partOf, plainNone, pressOf, rowOf } from '@tade/web'
import { PAGE_READ_NAMES } from '@tade/web/reads'
import { outPart } from '@tade/workbench/job-out'
import { describe, expect, it } from 'vitest'
import { documentComments, pageReads, plainFitted } from '../../src/wire/page-reads.ts'
import { extensionsPage } from '../../src/wire/web-plain-tools.ts'

// The rest of what a device reads of a laptop (`page-reads.ts`): what the away view's own halves
// answer, said in `tade/1`'s words, fitted to a frame, and nothing cut without being counted.

const ask = (name: string, task: string, query = '') =>
  ({ name, task, n: null, query }) as Parameters<ReturnType<typeof pageReads>['read']>[0]
const signal = new AbortController().signal

describe('page reads', () => {
  it('names the same reads and pages on both sides of the boundary', () => {
    expect([...PAGE_READ_NAMES].sort()).toEqual(Object.keys(PAGE_READS).sort())
    expect([...PLAIN_READ_PAGES]).toEqual([...PLAIN_PAGES])
  })

  it('says a document’s links without one, and where a copied link goes', async () => {
    const row = (n: number) => ({
      id: n.toString(16).padStart(16, '0'),
      comments: true,
      at: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(),
      until: '2026-12-31T00:00:00.000Z',
    })
    const asked: unknown[] = []
    const reads = pageReads({
      documentShare: async (what) => {
        asked.push(what)
        const shares = Array.from({ length: 43 }, (_, n) => ({
          ...row(n),
          title: 'plan.md',
          project: 'app',
          task: what.task,
          document: what.document,
          changes: false,
          by: '',
          waiting: [],
        }))
        return { cannot: null, days: 7, comments: false, shares: shares as never, picks: 'ipax' }
      },
      link: () => ({ base: 'https://tade.example.com', m: 'm1' }),
    })
    const go = (name: string, task: string, query = '') =>
      reads.read(ask(name, task, query), '', 56 * 1024, signal)
    const said = JSON.parse((await go('document share', 'app/a', 'name=plan.md')) as string)
    expect(asked).toEqual([{ task: 'app/a', document: 'plan.md' }])
    expect(said).toMatchObject({ cannot: null, days: 7, comments: false, more: 3 })
    expect(said.shares).toHaveLength(40)
    expect(said.shares[0]).toEqual(row(42))
    // The linked server is said only where the query asks, as an older device's never does.
    expect(said).not.toHaveProperty('picks')
    const picks = await go('document share', 'app/a', 'name=plan.md&picks=1')
    expect(JSON.parse(picks as string).picks).toBe('ipax')
    expect(await go('document share', 'app/a')).toBeNull()
    expect(JSON.parse((await go('link address', 'here')) as string)).toEqual({
      base: 'https://tade.example.com',
      m: 'm1',
    })
    const alone = pageReads({ link: () => null })
    const here = await alone.read(ask('link address', 'here'), '', 56 * 1024, signal)
    expect(JSON.parse(here as string)).toEqual({ base: null, m: null })
    for (const [name, task, query] of [
      ['document share', 'app/a', 'name=plan.md'],
      ['document download', 'app/a', 'name=plan.md'],
    ] as const)
      expect(await alone.read(ask(name, task, query), '', 56 * 1024, signal), name).toMatchObject({
        refused: expect.any(String),
      })
  })

  it('says a settings group as the page draws it, each change with the `was` `set` takes', async () => {
    const page: PlainPage = {
      ...plainNone('settings', null),
      at: 'agents',
      parts: [
        partOf('agents', 'Agents', {
          rows: [
            rowOf('agents.commit', 'How agents commit', {
              said: 'by path',
              edit: {
                kind: 'line',
                value: 'by path',
                options: [],
                hint: '',
                press: pressOf('set', 'Change', 's0abc', { typed: { setting: 'agents.commit' } }),
                sure: '',
                reset: '',
              },
            }),
          ],
        }),
      ],
    }
    const reads = pageReads({ plain: async () => page })
    const body = await reads.read(ask('plain', 'settings', 'at=agents'), '', 56 * 1024, signal)
    const said = PlainSaid.parse(JSON.parse(body as string))
    expect(said.parts[0]?.rows[0]?.edit?.press).toMatchObject({ verb: 'set', was: 's0abc' })
    expect(said.dropped).toBe(0)
    // A page it has not, or a key the route does not take, is no read.
    expect(await reads.read(ask('plain', 'nowhere'), '', 56 * 1024, signal)).toBeNull()
    expect(await reads.read(ask('plain', 'settings', 'x=1'), '', 56 * 1024, signal)).toBeNull()
  })

  it('says Extensions with every field a device draws its list and its switches by', () => {
    const shown = {
      extensions: [
        {
          name: 'deps',
          title: 'Dependencies',
          description: 'Finds packages.',
          summary: 'Updates outdated packages',
          icon: 'package',
          source: 'built-in',
          state: 'ready',
          problem: null,
          path: null,
          tools: [],
          unknownSettings: [],
        },
      ],
      servers: [],
      written: [],
    } as unknown as Parameters<typeof extensionsPage>[0]
    const said = (at: string) =>
      plainFitted(extensionsPage(shown, { at, find: '', from: 0 }), 56 * 1024)
    const list = said('')
    expect(list.dropped).toBe(0)
    expect(list.parts[0]).toMatchObject({
      list: true,
      rows: [{ said: 'Updates outdated packages', icon: 'package', state: 'On' }],
    })
    const one = said('one/extension/deps')
    expect(one).toMatchObject({ name: 'Dependencies', up: { at: '' }, dropped: 0 })
    expect(one.parts[0]?.rows[0]).toMatchObject({ switch: true, presses: [{ verb: 'tool' }] })
  })

  it('fits a page too big for a frame by its last rows, and counts them', () => {
    const rows = Array.from({ length: 200 }, (_, n) =>
      rowOf(`r${n}`, `row ${n}`, { long: 'x'.repeat(2_000) }),
    )
    const said = plainFitted(
      { ...plainNone('notes', null), parts: [partOf('notes', '', { rows })] },
      32 * 1024,
    )
    const kept = said.parts[0]?.rows.length ?? 0
    expect(kept).toBeLessThan(200)
    expect(said.dropped).toBeGreaterThan(0)
    expect(
      new TextEncoder().encode(JSON.stringify(JSON.stringify(said))).length,
    ).toBeLessThanOrEqual(32 * 1024)
  })

  it('lists the notes newest first, by their key, and finds them by their words', async () => {
    const reads = pageReads({
      notes: () => ({
        notes: [
          {
            text: 'refunds retry three times',
            at: '2026-12-01T00:00:00.000Z',
            by: 'you',
            scope: null,
          },
          {
            text: 'deploys go out on fridays',
            at: '2026-12-02T00:00:00.000Z',
            by: 'you',
            scope: 'app',
          },
        ] as never,
        projects: ['app'],
      }),
    })
    const all = NotesSaid.parse(
      JSON.parse((await reads.read(ask('notes', 'here'), '', 56 * 1024, signal)) as string),
    )
    expect(all.notes.map((one) => one.text)).toEqual([
      'deploys go out on fridays',
      'refunds retry three times',
    ])
    expect(all.notes[0]?.key).toMatch(/^n[0-9a-f]{16}$/)
    const found = NotesSaid.parse(
      JSON.parse(
        (await reads.read(ask('notes', 'here', 'find=refunds'), '', 56 * 1024, signal)) as string,
      ),
    )
    expect(found.notes.map((one) => one.text)).toEqual(['refunds retry three times'])
  })

  it('draws an extension section narrowed to a project, and none for a project with no rows', async () => {
    const reads = pageReads({
      lists: async () => [
        {
          id: 'deps.outdated',
          title: 'DEPENDENCIES',
          problem: null,
          rows: [
            { section: 'deps.outdated', id: 'zod', title: 'zod 4.1 → 4.6', project: 'app' },
            { section: 'deps.outdated', id: 'ws', title: 'ws 8.1 → 8.2', project: 'web' },
          ],
        },
      ],
    })
    const app = ListsSaid.parse(
      JSON.parse(
        (await reads.read(ask('lists', 'here', 'project=app'), '', 56 * 1024, signal)) as string,
      ),
    )
    expect(app.sections[0]?.rows.map((one) => one.id)).toEqual(['zod'])
    const none = ListsSaid.parse(
      JSON.parse(
        (await reads.read(ask('lists', 'here', 'project=other'), '', 56 * 1024, signal)) as string,
      ),
    )
    expect(none.sections).toEqual([])
  })

  it('says the comments sent on a document by its acts, and a reader’s still waiting', async () => {
    const lines = [
      {
        ts: '2026-12-30T10:00:00.000Z',
        detail: {
          tool: 'annotate',
          about: 'plan.md',
          state: 'sent its agent 2 comments on its document',
          device: 'abcd',
        },
      },
      {
        ts: '2026-12-30T10:01:00.000Z',
        detail: { tool: 'annotate', about: 'plan.md', state: 'refused', device: 'abcd' },
      },
      {
        ts: '2026-12-30T10:02:00.000Z',
        detail: {
          tool: 'annotate',
          about: 'other.md',
          state: 'sent its agent 1 comment on its document',
        },
      },
    ]
    const share = {
      id: '0123456789abcdef',
      digest: 'd',
      what: { project: 'app', task: 'app/plan', document: 'plan.md', changes: false },
      comments: true,
      at: 0,
      until: Date.now() + 60_000,
      by: 'you',
      waiting: [{ id: 'c1', at: 0, name: 'Ana', passage: 'step two', words: 'why?' }],
    }
    const got = await documentComments({ events: async () => lines }, 'app/plan', 'plan.md', {
      store: { open: async () => {}, live: () => [share] },
    })
    const said = CommentsSaid.parse({ task: 'app/plan', name: 'plan.md', ...got, why: null })
    expect(said.sent).toEqual([
      {
        at: '2026-12-30T10:00:00.000Z',
        by: 'device abcd',
        count: 2,
        said: 'sent its agent 2 comments on its document',
      },
    ])
    expect(said.waiting.map((one) => one.words)).toEqual(['why?'])
  })

  it('says in words that the sections could not be read, never a side with none', async () => {
    const reads = pageReads({
      lists: async () => {
        throw new Error('the host stopped answering')
      },
    })
    expect(await reads.read(ask('lists', 'here'), '', 56 * 1024, signal)).toEqual({
      refused: 'its extensions’ sections could not be read now: the host stopped answering',
    })
  })

  it('opens a job a frame at a time, losing no line between two parts and letting no key out', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-job-read-'))
    try {
      const key = 'sk-ant-api03-QpZ7xT2mVb9LcR4nWd8KsY1gHf6JtE3u'
      // Quotes and escapes, which ride in a frame at several times their size.
      const lines = Array.from({ length: 6_000 }, (_, n) => `"${n}"\\\t"ok" ${'"'.repeat(20)}`)
      lines[3_000] = `token ${key}`
      const path = join(dir, 'out')
      await writeFile(path, `${lines.join('\n')}\n`)
      const job = {
        id: 'j-0a1b2c',
        kind: 'command' as const,
        what: 'the tests',
        asked: null,
        cwd: '/work/app',
        at: 0,
        limit: 1_800,
      }
      const reads = pageReads({
        job: async ({ id, ...where }, most) =>
          id !== job.id
            ? null
            : jobOut(
                {
                  job,
                  ended: { at: 1_000, how: 'finished', said: 'exit 0' },
                  thread: null,
                  command: `TOKEN=${key} pnpm test # ${'x'.repeat(30_000)}`,
                  out: await outPart(path, where, most, true),
                },
                [],
                (text) => text,
              ),
      })
      const read = async (query: string) => {
        const body = await reads.read(ask('job', 'here', query), '', 56 * 1024, signal)
        expect(framed(JSON.parse(body as string))).toBeLessThanOrEqual(56 * 1024)
        expect(body).not.toContain(key)
        return JobSaid.parse(JSON.parse(body as string))
      }
      const first = await read('id=j-0a1b2c&from=0')
      expect(first.command).toContain('pnpm test')
      // The command that did not fit is counted, never cut in silence.
      expect(first.cut).toBeGreaterThan(9_000)
      let all = first.out?.text ?? ''
      let at = first.out
      while (at?.more) {
        const next = await read(`id=j-0a1b2c&from=${at.next}`)
        expect(next.out?.from).toBe(at.next)
        all += next.out?.text ?? ''
        at = next.out
      }
      const got = all.trimEnd().split('\n')
      expect(got).toHaveLength(lines.length)
      // A tab is drawn as two spaces, as every screen is cleaned; only the key's line differs.
      const shown = lines.map((line) => line.replaceAll('\t', '  '))
      expect(got.flatMap((line, n) => (line === shown[n] ? [] : [n]))).toEqual([3_000])
      // Opened with no place, it is the end, and what came before is asked for from there.
      const end = await read('id=j-0a1b2c')
      expect(end.out?.text.trimEnd().endsWith(shown.at(-1) as string)).toBe(true)
      const earlier = await read(`id=j-0a1b2c&before=${end.out?.from}`)
      expect(earlier.out?.next).toBe(end.out?.from)
      expect(await reads.read(ask('job', 'here', 'id=j-ffffff'), '', 56 * 1024, signal)).toEqual({
        refused: 'this job is not listed any more',
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('says a helper by what it was asked and its thread, with no output of its own', async () => {
    const job = {
      id: 'j-0a1b2c',
      kind: 'helper' as const,
      what: 'retries',
      asked: 'How often does it retry?',
      cwd: '/work',
      at: 0,
      limit: 600,
    }
    const reads = pageReads({
      job: async () =>
        jobOut({ job, ended: null, thread: 'topic:abc', command: null, out: null }, []),
    })
    const body = await reads.read(ask('job', 'here', 'id=j-0a1b2c'), '', 56 * 1024, signal)
    expect(JobSaid.parse(JSON.parse(body as string))).toMatchObject({
      asked: 'How often does it retry?',
      thread: 'topic:abc',
      command: null,
      cwd: null,
      out: null,
    })
  })

  it('refuses in words a read whose half this machine does not hold', async () => {
    const reads = pageReads({})
    expect(await reads.read(ask('notes', 'here'), '', 56 * 1024, signal)).toEqual({
      refused: 'this machine does not show its notes to a device',
    })
  })
})
