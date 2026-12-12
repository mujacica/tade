import { spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ChecksConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { countReads } from '../../../../test/fixtures/reads.ts'
import { takeRunLock } from '../src/lock.ts'
import type { Check, CheckLog } from '../src/port.ts'
import {
  besidePath,
  besidePaths,
  logsNamed,
  readRuns,
  recordsPath,
  relatedAt,
  rollup,
  savingDir,
  writeRun,
} from '../src/records.ts'
import { checkLine, pendingWords } from '../src/say.ts'
import { FAILING_KEPT } from '../src/tail.ts'

const run = (over: Partial<CheckLog> = {}): CheckLog => ({
  id: `a1b2c3d:${over.check ?? 'tests'}:here:1`,
  check: 'tests',
  commit: 'a1b2c3d',
  state: 'passed',
  where: { kind: 'here', runner: 'local', host: 'mbp' },
  required: true,
  startedAt: '2026-09-19T05:11:02.114Z',
  finishedAt: '2026-09-19T05:12:06.802Z',
  code: 0,
  summary: null,
  by: 'demo/task',
  tail: '',
  ...over,
})

const check = (id: string, required = true): Check => ({
  id,
  title: id,
  run: 'true',
  alone: false,
  minutes: 1,
  required,
})

describe('the run record', () => {
  it('writes a finished run and reads it back', async () => {
    const worktree = tmp('tade-runs-')
    await writeRun(worktree, run())
    const back = await readRuns(worktree)
    expect(back).toHaveLength(1)
    expect(back[0]?.check).toBe('tests')
    expect(statSync(recordsPath(worktree)).mode & 0o777).toBe(0o600)
  })

  it('writes nothing for a run that has not finished', async () => {
    const worktree = tmp('tade-runs-')
    await writeRun(worktree, run({ state: 'running', finishedAt: null }))
    expect(await readRuns(worktree)).toEqual([])
  })

  it('takes anything credential-shaped out of the tail before it lands on disk', async () => {
    const worktree = tmp('tade-runs-')
    await writeRun(
      worktree,
      run({ state: 'failed', tail: 'token: ghp_0123456789abcdefghij fail' }),
      {
        home: '/Users/nobody',
      },
    )
    const text = readFileSync(recordsPath(worktree), 'utf8')
    expect(text).not.toContain('ghp_0123456789abcdefghij')
  })

  it('keeps every file a red run named, bounded, and reads them back whole', async () => {
    const worktree = tmp('tade-runs-')
    const files = Array.from({ length: FAILING_KEPT + 4 }, (_, i) => `packages/p${i}/a.test.ts`)
    await writeRun(
      worktree,
      run({ state: 'failed', failing: { files: ['/Users/nobody/x.test.ts', ...files], more: 2 } }),
      { home: '/Users/nobody' },
    )
    await writeRun(worktree, run({ id: 'green' }))
    const [red, green] = await readRuns(worktree)
    expect(red?.failing?.files).toHaveLength(FAILING_KEPT)
    expect(red?.failing?.files[0]).toBe('~/x.test.ts')
    expect(red?.failing?.files[1]).toBe('packages/p0/a.test.ts')
    // What did not fit is counted with what the run already could not name.
    expect(red?.failing?.more).toBe(7)
    // A run that named none says nothing, which is not "none failed".
    expect(green && 'failing' in green).toBe(false)
  })

  it('keeps the newest runs and forgets the rest', async () => {
    const worktree = tmp('tade-runs-')
    for (let n = 0; n < 6; n++) {
      await writeRun(worktree, run({ id: `run-${n}` }), { keep: 3 })
    }
    const back = await readRuns(worktree)
    expect(back.map((one) => one.id)).toEqual(['run-3', 'run-4', 'run-5'])
  })

  it('skips a line that will not parse rather than losing the rest', async () => {
    const worktree = tmp('tade-runs-')
    await writeRun(worktree, run())
    appendFileSync(recordsPath(worktree), 'not json at all\n')
    await writeRun(worktree, run({ id: 'second', check: 'format' }))
    expect((await readRuns(worktree)).map((one) => one.check)).toEqual(['tests', 'format'])
  })
})

describe('writing a run where the record cannot be read', () => {
  const ids = async (dir: string) => (await readRuns(dir)).map((one) => one.id)

  // Root reads a file whatever its mode, so only somebody else can be refused it.
  it.skipIf(process.getuid?.() === 0)(
    'never replaces one that can be written and not read, and brings the runs together after',
    async () => {
      const dir = tmp('tade-runs-')
      for (const id of ['one', 'two']) expect(await writeRun(dir, run({ id }))).toBeNull()
      const before = readFileSync(recordsPath(dir), 'utf8')
      chmodSync(recordsPath(dir), 0o200)
      const said = await writeRun(dir, run({ id: 'three' }), { home: dir })
      await writeRun(dir, run({ id: 'four' }))
      expect(said).toMatch(/^the record of earlier runs could not be read \(EACCES/)
      expect(said).not.toContain(dir)
      // Readable meanwhile, and the run says so wherever it is drawn.
      expect(await ids(dir)).toEqual(['three', 'four'])
      const [three] = await readRuns(dir)
      expect(three?.recordTrouble).toBe(said)
      expect(three && checkLine(three)).toContain('the record of earlier runs could not be read')
      await expect(logsNamed(dir)).rejects.toThrow(/EACCES/)

      chmodSync(recordsPath(dir), 0o600)
      expect(readFileSync(recordsPath(dir), 'utf8')).toBe(before)
      expect(statSync(besidePath(dir)).mode & 0o777).toBe(0o600)
      expect(await ids(dir)).toEqual(['one', 'two', 'three', 'four'])
      expect(await writeRun(dir, run({ id: 'five' }))).toBeNull()
      expect(existsSync(besidePath(dir))).toBe(false)
      expect(await ids(dir)).toEqual(['one', 'two', 'three', 'four', 'five'])
    },
  )

  it('keeps the run beside a folder in the way, and as many of them as are kept', async () => {
    const dir = tmp('tade-runs-')
    mkdirSync(recordsPath(dir))
    for (const id of ['one', 'two', 'three']) {
      expect(await writeRun(dir, run({ id }), { keep: 2 })).toMatch(/EISDIR/)
    }
    expect(await ids(dir)).toEqual(['two', 'three'])
    rmdirSync(recordsPath(dir))
    expect(await writeRun(dir, run({ id: 'four' }))).toBeNull()
    expect(await ids(dir)).toEqual(['two', 'three', 'four'])
  })

  it('leaves one that holds something and not one run, and the runs beside it the same', async () => {
    const dir = tmp('tade-runs-')
    writeFileSync(recordsPath(dir), 'nothing anybody can read')
    writeFileSync(besidePath(dir), 'nor this')
    expect(await writeRun(dir, run({ id: 'one' }))).toContain('no line of it is a run')
    expect(readFileSync(recordsPath(dir), 'utf8')).toBe('nothing anybody can read')
    expect(readFileSync(besidePath(dir), 'utf8')).toBe('nor this')
    expect(await ids(dir)).toEqual(['one'])
  })

  it('leaves what is beside it where only that cannot be read, and says so', async () => {
    const dir = tmp('tade-runs-')
    writeFileSync(besidePath(dir), 'not a run')
    expect(await writeRun(dir, run({ id: 'one' }))).toMatch(/^the runs kept beside the record/)
    expect(readFileSync(besidePath(dir), 'utf8')).toBe('not a run')
    expect(await ids(dir)).toEqual(['one'])
  })

  it('loses no good line to one half written, at the end or in the middle', async () => {
    for (const half of ['{"id":"cut', '{"id":"cut\n']) {
      const dir = tmp('tade-runs-')
      for (const id of ['one', 'two']) await writeRun(dir, run({ id }))
      appendFileSync(recordsPath(dir), half)
      if (half.endsWith('\n')) {
        appendFileSync(recordsPath(dir), `${JSON.stringify(run({ id: 'after' }))}\n`)
      }
      expect(await writeRun(dir, run({ id: 'new' }))).toBeNull()
      const after = half.endsWith('\n') ? ['after'] : []
      expect(await ids(dir)).toEqual(['one', 'two', ...after, 'new'])
    }
  })

  it('is an ordinary first run where there is no record, or an empty one', async () => {
    for (const empty of [false, true]) {
      const dir = tmp('tade-runs-')
      if (empty) writeFileSync(recordsPath(dir), '')
      expect(await writeRun(dir, run({ id: 'one' }))).toBeNull()
      expect(await ids(dir)).toEqual(['one'])
      expect(existsSync(besidePath(dir))).toBe(false)
      expect((await readRuns(dir))[0]?.recordTrouble).toBeUndefined()
    }
  })

  it('counts a run once that a stop left in both', async () => {
    const dir = tmp('tade-runs-')
    await writeRun(dir, run({ id: 'one' }))
    writeFileSync(besidePath(dir), readFileSync(recordsPath(dir)))
    expect(await ids(dir)).toEqual(['one'])
  })
})

describe('a write that stops partway', () => {
  const ids = async (dir: string) => (await readRuns(dir)).map((one) => one.id)
  const SRC = new URL('../src/records.ts', import.meta.url).href

  /** A record of three runs, longer than the stopped write may be, and what it holds. */
  async function three() {
    const dir = tmp('tade-runs-')
    for (const id of ['one', 'two', 'three']) {
      await writeRun(dir, run({ id, tail: 'x '.repeat(1_900) }))
    }
    return { dir, before: readFileSync(recordsPath(dir), 'utf8') }
  }

  /** `writeRun` of a fourth run in a process of its own, started by this shell line. */
  const inProcess = (shell: string, dir: string, opts: string) =>
    spawnSync(
      'sh',
      [
        '-c',
        shell,
        process.execPath,
        `const { writeRun } = await import(${JSON.stringify(SRC)})
         console.log(await writeRun(${JSON.stringify(dir)}, ${JSON.stringify(run({ id: 'four' }))}, ${opts}))`,
      ],
      { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) },
    )

  it('keeps the record, and the new run beside it, where the system cuts the write off', async () => {
    const { dir, before } = await three()
    const ran = inProcess('ulimit -f 4; exec "$0" --input-type=module -e "$1"', dir, '{}')
    expect(ran.stdout, ran.stderr).toMatch(/could not be replaced \(EFBIG/)
    expect(readFileSync(recordsPath(dir), 'utf8')).toBe(before)
    expect(await ids(dir)).toEqual(['one', 'two', 'three', 'four'])
    expect(readdirSync(dir).filter((name) => name.endsWith('.writing'))).toEqual([])
    expect(await writeRun(dir, run({ id: 'five' }))).toBeNull()
    expect(await ids(dir)).toEqual(['one', 'two', 'three', 'four', 'five'])
  })

  it('keeps the record where the process is killed before the rename', async () => {
    const { dir, before } = await three()
    const kill = `{ move: () => { process.kill(process.pid, 'SIGKILL'); return new Promise(() => {}) } }`
    const ran = inProcess('exec "$0" --input-type=module -e "$1"', dir, kill)
    expect(ran.signal, ran.stderr).toBe('SIGKILL')
    expect(readdirSync(dir).some((name) => name.endsWith('.writing'))).toBe(true)
    expect(readFileSync(recordsPath(dir), 'utf8')).toBe(before)
    expect(await ids(dir)).toEqual(['one', 'two', 'three'])
    expect(await writeRun(dir, run({ id: 'five' }))).toBeNull()
    expect(await ids(dir)).toEqual(['one', 'two', 'three', 'five'])
  })

  it('keeps the record where the rename fails, and the run beside it, and says so', async () => {
    const { dir, before } = await three()
    const move = async () => {
      throw new Error('EXDEV: no rename today')
    }
    const said = await writeRun(dir, run({ id: 'four' }), { move })
    expect(said).toMatch(/^the record of earlier runs could not be replaced \(EXDEV/)
    expect(await writeRun(dir, run({ id: 'five' }), { move })).toBe(said)
    expect(readFileSync(recordsPath(dir), 'utf8')).toBe(before)
    expect((await ids(dir)).sort()).toEqual(['five', 'four', 'one', 'three', 'two'])
    expect((await readRuns(dir)).at(-1)?.recordTrouble).toBe(said)
    expect(await writeRun(dir, run({ id: 'six' }))).toBeNull()
    expect((await ids(dir)).sort()).toEqual(['five', 'four', 'one', 'six', 'three', 'two'])
    expect(await besidePaths(dir)).toEqual([])
  })

  it('says a run could not be written down at all, and keeps the record', async () => {
    const { dir, before } = await three()
    // Not a byte may be written, so the record, the file beside it and one by itself all fail.
    const ran = inProcess('ulimit -f 0; exec "$0" --input-type=module -e "$1"', dir, '{}')
    expect(ran.stdout, ran.stderr).toMatch(/^this run could not be written down \(EFBIG/)
    expect(readFileSync(recordsPath(dir), 'utf8')).toBe(before)
  })
})

describe('two saves at once', () => {
  const ids = async (dir: string) => (await readRuns(dir)).map((one) => one.id)
  const SRC = new URL('../src/records.ts', import.meta.url).href
  const node = (code: string) =>
    spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { writeRun } = await import(${JSON.stringify(SRC)})\n${code}`,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
  const ended = (child: ReturnType<typeof node>) =>
    new Promise<string>((done) => {
      let out = ''
      child.stdout?.on('data', (chunk) => {
        out += chunk
      })
      child.on('close', () => done(out))
    })
  const saves = (dir: string, who: string, many: number, opts = '{}') =>
    `for (let n = 0; n < ${many}; n++) await writeRun(${JSON.stringify(dir)},
       { ...${JSON.stringify(run({ tail: 'x'.repeat(3_000) }))}, id: '${who}-' + n }, ${opts})`

  it('lose none of them, from two processes, however many each saves', async () => {
    const dir = tmp('tade-runs-')
    // Whatever each wait allows, so a slow machine waits rather than keeping one beside.
    const two = ['a', 'b'].map((who) => ended(node(saves(dir, who, 40, '{ waitMs: 60_000 }'))))
    await Promise.all(two)
    const all = ['a', 'b'].flatMap((who) => Array.from({ length: 40 }, (_, n) => `${who}-${n}`))
    expect((await ids(dir)).sort()).toEqual(all.sort())
    expect(await besidePaths(dir)).toEqual([])
    expect(readdirSync(savingDir(dir)).filter((name) => name !== 'checks.queue')).toEqual([])
  })

  it('lose none of them where neither waits, and bring them into the record after', async () => {
    const dir = tmp('tade-runs-')
    const two = ['a', 'b'].map((who) => ended(node(saves(dir, who, 40, '{ waitMs: 0 }'))))
    await Promise.all(two)
    const all = ['a', 'b'].flatMap((who) => Array.from({ length: 40 }, (_, n) => `${who}-${n}`))
    expect((await ids(dir)).sort()).toEqual(all.sort())
    expect(await writeRun(dir, run({ id: 'last' }))).toBeNull()
    expect(await besidePaths(dir)).toEqual([])
    expect((await ids(dir)).sort()).toEqual([...all, 'last'].sort())
  })

  it('in one process lose none either', async () => {
    const dir = tmp('tade-runs-')
    const many = Array.from({ length: 12 }, (_, n) => `run-${n}`)
    await Promise.all(many.map((id) => writeRun(dir, run({ id }))))
    expect((await ids(dir)).sort()).toEqual(many.sort())
  })

  it('keep a run that could not have the lock beside the record, and say whose it was', async () => {
    const dir = tmp('tade-runs-')
    await writeRun(dir, run({ id: 'one' }))
    const before = readFileSync(recordsPath(dir), 'utf8')
    const lock = await takeRunLock(savingDir(dir), 'saving a run')
    if ('held' in lock) throw new Error('somebody has it')
    const said = await writeRun(dir, run({ id: 'two' }), { waitMs: 30 })
    expect(said).toMatch(
      new RegExp(
        `^the record of earlier runs could not be had to itself \\(process ${process.pid} `,
      ),
    )
    expect(readFileSync(recordsPath(dir), 'utf8')).toBe(before)
    expect(await ids(dir)).toEqual(['one', 'two'])
    expect((await readRuns(dir))[1]?.recordTrouble).toBe(said)
    expect(await besidePaths(dir)).toHaveLength(1)
    await lock.release()
    expect(await writeRun(dir, run({ id: 'three' }))).toBeNull()
    expect(await ids(dir)).toEqual(['one', 'two', 'three'])
    expect(await besidePaths(dir)).toEqual([])
  })

  it('never wait for one whose process died with the lock', async () => {
    const dir = tmp('tade-runs-')
    const died = node(
      saves(
        dir,
        'dead',
        1,
        `{ move: () => { process.kill(process.pid, 'SIGKILL'); return new Promise(() => {}) } }`,
      ),
    )
    await ended(died)
    expect(died.signalCode).toBe('SIGKILL')
    expect(readdirSync(savingDir(dir))).toContain('checks.lock')
    // No time to wait at all, and it has the lock all the same.
    expect(await writeRun(dir, run({ id: 'next' }), { waitMs: 0 })).toBeNull()
    expect(await ids(dir)).toEqual(['next'])
  })
})

describe('what the required checks add up to', () => {
  const checks = [check('format'), check('types'), check('tests'), check('slow', false)]

  it('is green only when every required check passed at this commit', () => {
    const runs = [
      run({ check: 'format' }),
      run({ check: 'types' }),
      run({ check: 'tests' }),
      run({ check: 'slow', state: 'failed' }),
    ]
    expect(rollup(checks, runs, 'a1b2c3d').state).toBe('pass')
  })

  it('is unknown when one required check never ran — never green', () => {
    const runs = [run({ check: 'format' }), run({ check: 'types' })]
    const said = rollup(checks, runs, 'a1b2c3d')
    expect(said.state).toBe('unknown')
    expect(said.missing).toContain('tests')
  })

  it('is red when a required check failed or was stopped', () => {
    const runs = [
      run({ check: 'format' }),
      run({ check: 'types' }),
      run({ check: 'tests', state: 'timed out' }),
    ]
    expect(rollup(checks, runs, 'a1b2c3d')).toMatchObject({ state: 'fail', failed: ['tests'] })
  })

  it('says nothing about a commit it did not run against', () => {
    const runs = [run({ check: 'format' }), run({ check: 'types' }), run({ check: 'tests' })]
    expect(rollup(checks, runs, 'ffffff').state).toBe('unknown')
    expect(rollup(checks, runs, null).state).toBe('unknown')
  })

  it('reads the newest run of a check, not the first', () => {
    const runs = [
      run({ check: 'format' }),
      run({ check: 'types' }),
      run({ check: 'tests', state: 'failed', finishedAt: '2026-09-19T05:00:00.000Z' }),
      run({ check: 'tests', state: 'passed', finishedAt: '2026-09-19T06:00:00.000Z' }),
    ]
    expect(rollup(checks, runs, 'a1b2c3d').state).toBe('pass')
  })

  it('never counts a run that happened somewhere else as one that happened here', () => {
    const runs = [
      run({ check: 'format' }),
      run({ check: 'types' }),
      run({
        check: 'tests',
        where: { kind: 'forge', forge: 'github', job: 'tests (ubuntu)', url: null },
      }),
    ]
    expect(rollup(checks, runs, 'a1b2c3d').state).toBe('unknown')
  })
})

describe('the related tests beside the rollup', () => {
  const checks = [check('format'), check('tests'), { ...check('related', false), related: true }]
  // Batched, with the window running the full checks on HEAD: a full run is coming.
  const here = { batched: true, rule: ChecksConfigSchema.parse({}) }

  it('never make the rollup green: a related run passing leaves the full checks unknown', () => {
    const runs = [run({ check: 'format' }), run({ check: 'related' })]
    expect(rollup(checks, runs, 'a1b2c3d')).toMatchObject({ state: 'unknown', missing: ['tests'] })
    expect(relatedAt(checks, runs, 'a1b2c3d')).toBe('passed')
    expect(pendingWords('unknown', 'passed', here)).toBe('related tests passed, full run pending')
  })

  it('add nothing to a rollup that has an answer of its own', () => {
    const runs = [run({ check: 'format' }), run({ check: 'tests' }), run({ check: 'related' })]
    expect(rollup(checks, runs, 'a1b2c3d').state).toBe('pass')
    expect(pendingWords('pass', relatedAt(checks, runs, 'a1b2c3d'), here)).toBeNull()
    expect(pendingWords('fail', 'passed', here)).toBeNull()
  })

  it('say a failed or stopped related run, and nothing for one that never finished', () => {
    expect(relatedAt(checks, [run({ check: 'related', state: 'timed out' })], 'a1b2c3d')).toBe(
      'failed',
    )
    expect(pendingWords('unknown', 'failed', here)).toBe('related tests failed')
    expect(relatedAt(checks, [run({ check: 'related', state: 'cancelled' })], 'a1b2c3d')).toBeNull()
    expect(relatedAt(checks, [run({ check: 'related' })], 'ffffff')).toBeNull()
    // A project with no related check has nothing to say beside its rollup.
    expect(relatedAt([check('tests')], [run({ check: 'related' })], 'a1b2c3d')).toBeNull()
  })

  it('say a related run that stood aside as that, and leave the rollup to the full checks', () => {
    const aside = run({ check: 'related', state: 'skipped', code: 77 })
    const runs = [run({ check: 'format' }), aside]
    expect(rollup(checks, runs, 'a1b2c3d')).toMatchObject({ state: 'unknown', missing: ['tests'] })
    expect(relatedAt(checks, runs, 'a1b2c3d')).toBe('stood aside')
    expect(pendingWords('unknown', 'stood aside', here)).toBe(
      'related tests stood aside, full run pending',
    )
    // Skipped for any other reason is nothing to say.
    expect(
      relatedAt(checks, [run({ check: 'related', state: 'skipped', code: null })], 'a1b2c3d'),
    ).toBeNull()
  })

  it('call the full run CI’s rather than pending where checks.before: off stops the batch', () => {
    const off = { batched: true, rule: ChecksConfigSchema.parse({ before: 'off' }) }
    expect(pendingWords('unknown', 'passed', off)).toBe("related tests passed, full run is CI's")
    expect(pendingWords('unknown', 'stood aside', off)).toBe(
      "related tests stood aside, full run is CI's",
    )
    expect(pendingWords('unknown', 'failed', off)).toBe('related tests failed')
    // Not batched, the agent runs the full checks before a push: still pending.
    expect(pendingWords('unknown', 'passed', { ...off, batched: false })).toBe(
      'related tests passed, full run pending',
    )
  })
})

describe('reading the record again', () => {
  it('reads an unchanged record not at all, and one a save replaced whole', async () => {
    const records = tmp('tade-runs-')
    for (let n = 0; n < 50; n++) await writeRun(records, run({ id: `a1b2c3d:tests:here:${n}` }))
    // Dated back, so what was read is past the racy rule however fast this runs.
    const then = new Date(Date.now() - 60_000)
    utimesSync(recordsPath(records), then, then)
    expect(await readRuns(records)).toHaveLength(50)
    const reads = await countReads()
    try {
      expect(await readRuns(records)).toHaveLength(50)
      expect(reads.bytes).toBe(0)
      await writeRun(records, run({ id: 'a1b2c3d:tests:here:new' }))
      expect((await readRuns(records)).at(-1)?.id).toBe('a1b2c3d:tests:here:new')
    } finally {
      reads.stop()
    }
  })
})
