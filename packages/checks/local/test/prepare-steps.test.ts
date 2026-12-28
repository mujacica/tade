import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Check, Preparation } from '@tade/checks-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { makePreparer } from '../src/prepare.ts'

// One step at a time through the preparer, beside `prepare.test.ts`'s whole
// workflow: what a step that cannot be done here is told, what `hashFiles`
// answers, a kept folder that was only half made, and a step stopped or out
// of time. Each is something a real workflow writes.

// A `${{ … }}` expression, as a workflow writes one.
const ci = (inner: string): string => `\${{ ${inner} }}`

let keys = 0
const step = (over: Partial<Preparation>): Preparation => ({
  key: `s${keys++}`,
  name: over.name ?? 'a step',
  minutes: 1,
  ...over,
})

const check = (prepare: Preparation[], from = 'ci / job'): Check => ({
  id: 'the-check',
  title: 'The check',
  run: 'true',
  alone: false,
  minutes: 1,
  required: true,
  from,
  prepare,
})

function preparer(root = tmp('tade-prep-root-')) {
  const keep = tmp('tade-prep-keep-')
  return { root, keep, it: makePreparer({ root, keep, env: { PATH: process.env.PATH } }) }
}

async function run(steps: Preparation[], opts: { root?: string; signal?: AbortSignal } = {}) {
  const p = preparer(opts.root)
  let log = ''
  const prepared = await p.it.before(
    check(steps),
    (text) => {
      log += text
    },
    opts.signal ?? new AbortController().signal,
  )
  await p.it.close()
  return { ...prepared, log, root: p.root }
}

describe('a step before a check', () => {
  it('is not run, and says why, where it asks what only CI can answer', async () => {
    const { log, failed } = await run([
      step({ name: 'env', env: { A: ci('secrets.TOKEN') }, run: 'true' }),
      step({ name: 'only', only: "matrix.os == 'linux'", run: 'true' }),
      step({ name: 'empty' }),
      step({ name: 'command', run: `echo ${ci('matrix.os')}` }),
      step({ name: 'key', keep: { paths: 'out', key: ci('matrix.os') } }),
      step({ name: 'outside', keep: { paths: '/etc/somewhere', key: 'k' } }),
    ])
    expect(failed).toBeNull()
    expect(log).toContain('env — not run here: its `env: A` asks what only CI knows')
    expect(log).toContain("only — not run here: it runs only when `matrix.os == 'linux'`")
    expect(log).toContain('empty — not run here: it has nothing to run')
    expect(log).toContain('command — not run here: its command asks what only CI knows')
    expect(log).toContain('key — not run here: its key or its folder asks what only CI knows')
    expect(log).toContain(
      "outside — not run here: it keeps /etc/somewhere, outside the checkout and the runner's temp folder",
    )
  })

  it('answers hashFiles over plain files, the same for the same bytes, and not for a glob', async () => {
    const root = tmp('tade-prep-root-')
    writeFileSync(join(root, 'lock'), 'pinned\n')
    const id = 'h'
    const { env, log } = await run(
      [
        step({
          id,
          name: 'hash',
          env: { H: ci("hashFiles('lock', 'not-there')"), NONE: ci("hashFiles('gone')") },
          run: 'echo "H=$H" >> "$GITHUB_ENV"; echo "NONE=[$NONE]" >> "$GITHUB_ENV"',
          shell: 'sh',
        }),
        step({ name: 'glob', env: { G: ci("hashFiles('**/lock')") }, run: 'true' }),
      ],
      { root },
    )
    expect(env.H).toMatch(/^[0-9a-f]{64}$/)
    expect(env.NONE).toBe('[]')
    expect(log).toContain('glob — not run here: its `env: G` asks what only CI knows')
    const again = await run(
      [step({ env: { H: ci("hashFiles('lock')") }, run: 'echo "H=$H" >> "$GITHUB_ENV"' })],
      { root },
    )
    expect(again.env.H).toBe(env.H)
  })

  it('runs in its own folder and keeps nothing where only part of a kept folder was made', async () => {
    const root = tmp('tade-prep-root-')
    mkdirSync(join(root, 'sub'))
    const p = preparer(root)
    let log = ''
    const prepared = await p.it.before(
      check([
        step({ name: 'cache', keep: { paths: 'a\nb', key: 'half' } }),
        step({ name: 'fill', cwd: 'sub', run: 'mkdir -p ../a && pwd > ../a/where' }),
      ]),
      (text) => {
        log += text
      },
      new AbortController().signal,
    )
    await p.it.close()
    expect(prepared.failed).toBeNull()
    expect(log).toContain('nothing kept under half yet')
    expect(log).not.toContain('keeping')
    expect(existsSync(join(root, 'a', 'where'))).toBe(true)
  })

  it('keeps nothing, and says so, where the kept folder cannot be copied', async () => {
    const root = tmp('tade-prep-root-')
    const p = preparer(root)
    let log = ''
    const prepared = await p.it.before(
      check([
        step({ name: 'cache', keep: { paths: 'out', key: 'unreadable' } }),
        step({
          name: 'fill',
          run: 'mkdir -p out/locked && touch out/locked/f && chmod 000 out/locked',
        }),
      ]),
      (text) => {
        log += text
      },
      new AbortController().signal,
    )
    await p.it.close()
    // Readable again, so the run's temp folders can be taken away after it.
    chmodSync(join(root, 'out/locked'), 0o755)
    expect(prepared.failed).toBeNull()
    expect(log).toContain('[before: could not keep it: Error: cp exited')
    expect(existsSync(join(p.keep, 'kept'))).toBe(true)
    const again = preparer(root)
    let second = ''
    await again.it.before(
      check([step({ name: 'cache', keep: { paths: 'out', key: 'unreadable' } })]),
      (text) => {
        second += text
      },
      new AbortController().signal,
    )
    await again.it.close()
    expect(second).toContain('nothing kept under unreadable yet')
  })

  it('reads a step that took its own $GITHUB_ENV away as one that wrote nothing', async () => {
    const { env, failed } = await run([step({ run: 'rm "$GITHUB_ENV"' })])
    expect(failed).toBeNull()
    expect(env).toEqual({})
  })

  it('throws, rather than reading it as nothing, where $GITHUB_ENV cannot be read back', async () => {
    const p = preparer()
    await expect(
      p.it.before(
        check([step({ name: 'folder', run: 'rm "$GITHUB_ENV" && mkdir "$GITHUB_ENV"' })]),
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow(/EISDIR/)
    await p.it.close()
  })

  it('throws, rather than calling it not kept, where what was kept cannot be looked at', async () => {
    const p = preparer()
    const store = join(
      p.keep,
      'kept',
      createHash('sha256').update('sealed').digest('hex').slice(0, 32),
    )
    mkdirSync(store, { recursive: true })
    chmodSync(store, 0o000)
    try {
      await expect(
        p.it.before(
          check([step({ name: 'cache', keep: { paths: 'out', key: 'sealed' } })]),
          () => {},
          new AbortController().signal,
        ),
      ).rejects.toThrow(/EACCES/)
    } finally {
      chmodSync(store, 0o755)
      await p.it.close()
    }
  })

  it('fails the check when a step is stopped, and when it runs out of time', async () => {
    const stopped = new AbortController()
    stopped.abort()
    const aborted = await run([step({ name: 'long', run: 'sleep 30' })], {
      signal: stopped.signal,
    })
    expect(aborted.failed).toBe('long')
    expect(aborted.log).toContain('long — stopped')

    const slow = await run([step({ name: 'slow', run: 'sleep 30', minutes: 0.001 })])
    expect(slow.failed).toBe('slow')
    expect(slow.log).toContain('slow — stopped')
  })

  it('fails a step whose shell cannot be started', async () => {
    const { failed, log } = await run([step({ name: 'nowhere', cwd: 'not-a-folder', run: 'true' })])
    expect(failed).toBe('nowhere')
    expect(log).toContain('nowhere — exited 127')
  })
})
