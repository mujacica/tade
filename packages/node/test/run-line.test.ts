import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { BoxRun, NODE_ANSWERS, RUN_OUTPUT_BYTES, RUN_OUTPUT_MOST } from '@tade/protocol/node'
import { afterAll, describe, expect, it } from 'vitest'
import { NodeAgent, ranOutput } from '../src/node.ts'

// `tade/1`'s `run`: a line run to its end in a box's checkout, inside the box,
// which is how a server runs a project's own checks for an agent in a box
// rather than running the box's code on the master. On boxes that contain
// nothing (`none`), whose `exec` is the same call a gVisor box's is.

const dir = mkdtempSync(join(tmpdir(), 'tade-node-run-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

describe('a line run in a box', () => {
  it('runs in its working folder, told only what it is handed, and answers its exit and output', async () => {
    const node = await NodeAgent.open({
      home: join(dir, 'node'),
      name: 'run-test',
      provider: 'none',
      secret: (name) => (name === 'anthropic' ? 'sk-ant-api03-FAKE-run' : undefined),
      routes: ROUTES,
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
    })
    try {
      await node.start({
        id: 'box-run',
        task: 'tade/run-test',
        person: null,
        harness: 'claude-code',
        route: { kind: 'anthropic' },
      })
      const workdir = node.workdirOf('box-run') as string
      mkdirSync(join(workdir, 'pkg'))
      const ran = await node.run({
        box: 'box-run',
        line: 'pwd; echo "check=$TADE_CHECK"; echo red >&2; exit 3',
        cwd: 'pkg',
        ms: 10_000,
        env: { TADE_CHECK: 'tests' },
      })
      expect(NODE_ANSWERS.run.parse(ran)).toEqual(ran)
      expect(ran).toMatchObject({ box: 'box-run', code: 3, timedOut: false, cut: 0 })
      expect(ran.output).toBe(`${join(workdir, 'pkg')}\ncheck=tests\nred\n`)

      const slow = await node.run({ box: 'box-run', line: 'sleep 30', ms: 1_000 })
      expect(slow).toMatchObject({ code: null, timedOut: true })

      await expect(node.run({ box: 'nobody', line: 'true', ms: 1_000 })).rejects.toThrow(
        /holds no box nobody/,
      )

      // A line the server named is stopped by that name, with what it left
      // running behind it, and answered as a line that was killed.
      const named = node.run({
        box: 'box-run',
        id: 'tests-1',
        line: 'sleep 30 & echo up > up; sleep 30',
        ms: 60_000,
      })
      // Paced by the line saying it is up, never by a sleep here.
      const until = Date.now() + 20_000
      while ((await node.run({ box: 'box-run', line: 'test -e up', ms: 5_000 })).code !== 0) {
        if (Date.now() > until) throw new Error('the line never said it was up')
      }
      await expect(
        node.run({ box: 'box-run', id: 'tests-1', line: 'true', ms: 1_000 }),
      ).rejects.toThrow(/already running/)
      const stop = node.runStop({ box: 'box-run', id: 'tests-1' })
      expect(NODE_ANSWERS['run-stop'].parse(stop)).toEqual({
        box: 'box-run',
        id: 'tests-1',
        running: true,
      })
      expect(await named).toMatchObject({ box: 'box-run', code: null, timedOut: false })
      // Once it has ended there is nothing by that name to stop, and that is not a failure.
      expect(node.runStop({ box: 'box-run', id: 'tests-1' }).running).toBe(false)
    } finally {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })
})

describe('what a line printed, as its answer carries it', () => {
  it('keeps standard output then standard error, whole while it fits', () => {
    expect(ranOutput('out', 'err')).toEqual({ output: 'out\nerr', cut: 0 })
    expect(ranOutput('out\n', '')).toEqual({ output: 'out\n', cut: 0 })
    expect(ranOutput('', 'err')).toEqual({ output: 'err', cut: 0 })
  })

  it('keeps its end, and says how much of the front it left off', () => {
    const long = `${'x'.repeat(RUN_OUTPUT_MOST)}the end`
    const kept = ranOutput(long, '')
    expect(kept.output.endsWith('the end')).toBe(true)
    expect(kept.output.length).toBe(RUN_OUTPUT_MOST)
    expect(kept.cut).toBe(long.length - RUN_OUTPUT_MOST)
  })

  it('fits a frame even where every character is escaped', () => {
    // A terminal's colours are control characters, six bytes each once in JSON.
    const kept = ranOutput('\u001b'.repeat(RUN_OUTPUT_MOST), 'failed')
    expect(Buffer.byteLength(JSON.stringify(kept.output))).toBeLessThanOrEqual(RUN_OUTPUT_BYTES)
    expect(kept.output.endsWith('failed')).toBe(true)
    expect(kept.cut + kept.output.length).toBe(RUN_OUTPUT_MOST + 'failed'.length + 1)
  })
})

describe('what a server may ask to be run', () => {
  const body = { box: 'b-1', line: 'pnpm test', ms: 60_000 }

  it('takes a line, a folder inside the checkout, a limit and a few variables', () => {
    expect(BoxRun.safeParse(body).success).toBe(true)
    expect(BoxRun.safeParse({ ...body, cwd: 'packages/app', env: { CI: '1' } }).success).toBe(true)
  })

  it('refuses a folder out of the checkout, a limit out of bounds and a variable that is not a name', () => {
    for (const cwd of ['../etc', '/etc', 'a/../../b', '']) {
      expect(BoxRun.safeParse({ ...body, cwd }).success).toBe(false)
    }
    for (const ms of [0, 999, 5 * 60 * 60_000]) {
      expect(BoxRun.safeParse({ ...body, ms }).success).toBe(false)
    }
    expect(BoxRun.safeParse({ ...body, env: { 'A=B': 'x' } }).success).toBe(false)
    expect(BoxRun.safeParse({ ...body, line: '' }).success).toBe(false)
    expect(BoxRun.safeParse({ ...body, extra: true }).success).toBe(false)
    expect(BoxRun.safeParse({ ...body, id: 'a1b2c3' }).success).toBe(true)
    expect(BoxRun.safeParse({ ...body, id: 'Not A Name' }).success).toBe(false)
  })
})
