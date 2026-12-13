import { join } from 'node:path'
import type { Check, CheckLog, Shell } from '@tade/checks-core'
import { testRunner } from '@tade/checks-core/conformance'
import { execStoppable, type Sandbox } from '@tade/sandboxes-core'
import { NoneProvider } from '@tade/sandboxes-none'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { makeBoxRunner, NO_BOX } from '../src/index.ts'

// The box runner against a real box: the `none` provider's, whose `exec` runs
// the line as a process of its own in the box's folder, the way a node's
// `run` runs it in a box of any provider. Never a mocked shell: what is worth
// knowing is what came back from the processes it asked for.

const check = (id: string, run: string, over: Partial<Check> = {}): Check => ({
  id,
  title: id,
  run,
  alone: false,
  minutes: 1,
  required: true,
  ...over,
})

let boxes = 0

/**
 * A shell into a fresh box, as the workbench hands one over (`Workbench.inBox`):
 * stopping a line the way a node does (`execStoppable`), or — `stops: false` —
 * a shell that cannot, as a node that does not know `run-stop` is.
 */
async function shellInBox(cut = 0, stops = true): Promise<{ shell: Shell; box: Sandbox }> {
  const provider = new NoneProvider({ root: join(tmp('tade-box-'), 'boxes') })
  const box = await provider.create({ id: `b-${++boxes}`, task: 'shop/fix', env: {}, egress: null })
  const root = box.info.workdir
  let lines = 0
  const shell: Shell = {
    host: `${box.info.id} on this machine`,
    root,
    stops,
    async run(line, options) {
      const ran = await execStoppable(box, ['sh', '-c', line], {
        cwd: options.cwd ? join(root, options.cwd) : root,
        timeoutMs: options.ms,
        ...(options.env ? { env: options.env } : {}),
        mark: `${box.info.id}-${++lines}`,
        ...(stops && options.signal ? { signal: options.signal } : {}),
      })
      const output = `${ran.stdout}${ran.stderr}`
      return { code: ran.code, timedOut: ran.timedOut, output: output.slice(cut), cut }
    },
  }
  return { shell, box }
}

testRunner('box', async () => makeBoxRunner({ shell: (await shellInBox()).shell }), {
  project: () => ({ name: 'demo', root: tmp('tade-box-project-') }),
  checks: {
    passes: check('passes', 'echo hello'),
    fails: check('fails', 'echo "8 failed" >&2; exit 1'),
    slow: check('slow', 'sleep 30', { minutes: 0.005 }),
    alone: check('alone', 'sleep 0.3', { alone: true }),
    lingers: check('lingers', 'sleep 30'),
    standsAside: check('aside', 'echo "the whole suite: standing aside"; exit 77', {
      related: true,
      required: false,
    }),
  },
  missing: () => ({
    runner: makeBoxRunner(),
    project: { name: 'gone', root: tmp('tade-box-project-') },
  }),
})

describe('the box runner', () => {
  const runIn = async (
    shell: Shell,
    checks: readonly Check[],
    parallel = 2,
    signal = new AbortController().signal,
    onRun: (run: CheckLog) => void = () => {},
  ) => {
    const said: string[] = []
    const runs = await makeBoxRunner({ shell, parallel }).run(
      { name: 'demo', root: '/nowhere' },
      checks,
      {
        commit: 'a1b2c3d4',
        by: 'shop/fix',
        signal,
        onRun,
        onOutput: (_, chunk) => said.push(chunk),
      },
    )
    return { runs, said }
  }

  it('runs each line in the box, in the folder the check names, told which check it is', async () => {
    const { shell, box } = await shellInBox()
    await box.write(`${shell.root}/pkg/marker`, 'here')
    const { runs } = await runIn(shell, [
      check('where', 'cat marker; echo " $TADE_CHECK"', { cwd: 'pkg' }),
    ])
    expect(runs[0]).toMatchObject({
      state: 'passed',
      code: 0,
      where: { kind: 'here', runner: 'box', host: shell.host },
    })
    expect(runs[0]?.tail).toContain('here where')
  })

  it('says the check names as failing, and what was not brought back from its box', async () => {
    const { shell } = await shellInBox(4)
    const { runs, said } = await runIn(shell, [
      check('tests', 'echo "FAIL  src/a.test.ts > adds"; echo "1 failed"; exit 1'),
    ])
    expect(runs[0]?.state).toBe('failed')
    expect(runs[0]?.code).toBe(1)
    expect(said.join('')).toMatch(/^\[4 characters it printed before this were not brought back/)
    expect(runs[0]?.summary).toBeTruthy()
  })

  it('skips what waits on a check that did not pass, and never runs it', async () => {
    const { shell } = await shellInBox()
    const { runs } = await runIn(
      shell,
      [check('types', 'exit 2'), check('tests', 'touch ran', { needs: ['types'] })],
      1,
    )
    expect(runs.map((run) => [run.check, run.state])).toEqual([
      ['types', 'failed'],
      ['tests', 'skipped'],
    ])
    expect((await shell.run('test -e ran', { ms: 5_000 })).code).toBe(1)
  })

  it('waits for a need with room beside it, and skips what it failed', async () => {
    const { shell } = await shellInBox()
    const { runs } = await runIn(shell, [
      check('types', 'sleep 0.3; exit 2'),
      check('tests', 'touch ran', { needs: ['types'] }),
    ])
    expect(runs.map((run) => [run.check, run.state])).toEqual([
      ['types', 'failed'],
      ['tests', 'skipped'],
    ])
    expect((await shell.run('test -e ran', { ms: 5_000 })).code).toBe(1)
  })

  it('stops a check in its box when the run is stopped, with what it left running, and starts nothing after', async () => {
    const { shell } = await shellInBox()
    const stopping = new AbortController()
    const { runs } = await runIn(
      shell,
      [check('lingers', 'sleep 30 & sleep 30'), check('after', 'touch ran')],
      1,
      stopping.signal,
      // Stopped the moment the box has it running, never after a sleep here.
      (run) => {
        if (run.check === 'lingers' && run.state === 'running') stopping.abort()
      },
    )
    expect(runs.map((run) => [run.check, run.state, run.code])).toEqual([
      ['lingers', 'cancelled', null],
      ['after', 'cancelled', null],
    ])
    expect(runs[0]?.summary).toMatch(/ended in its box/)
    expect(runs[1]?.summary).toMatch(/before this was started/)
    expect((await shell.run('test -e ran', { ms: 5_000 })).code).toBe(1)
  })

  it('refuses to be stopped through a shell that cannot stop a line, rather than calling it cancelled', async () => {
    const { shell } = await shellInBox(0, false)
    const runner = makeBoxRunner({ shell })
    expect(runner.capabilities.cancel).toBe(false)
    const stopping = new AbortController()
    const asked = runner.run({ name: 'demo', root: '/nowhere' }, [check('short', 'sleep 1')], {
      commit: 'a1b2c3d4',
      by: 'shop/fix',
      signal: stopping.signal,
      onRun: (run) => {
        if (run.state === 'running') stopping.abort()
      },
      onOutput: () => {},
    })
    await expect(asked).rejects.toMatchObject({ trouble: 'unsupported' })
    expect(makeBoxRunner({ shell: (await shellInBox()).shell }).capabilities.cancel).toBe(true)
  })

  it('readies the box’s tree with its setup first, and again only where what it installs from changed', async () => {
    const { shell } = await shellInBox()
    const made = await shell.run(
      'git init -q && echo "{}" > package.json && git add package.json',
      { ms: 30_000 },
    )
    // Outside a repository there is no stamp, and the setup runs every time.
    expect(made.code).toBe(0)
    const setup = { command: 'echo once >> setups && mkdir -p node_modules', ms: 30_000 }
    const checks = [check('tests', 'test -d node_modules')]
    const runs = () =>
      makeBoxRunner({ shell, setup }).run({ name: 'demo', root: '/nowhere' }, checks, {
        commit: 'a1b2c3d4',
        by: 'shop/fix',
        signal: new AbortController().signal,
        onRun: () => {},
        onOutput: () => {},
      })
    const setups = async () => (await shell.run('cat setups', { ms: 30_000 })).output
    expect((await runs())[0]?.state).toBe('passed')
    await runs()
    expect(await setups()).toBe('once\n')
    // The agent's own edit, uncommitted, is what its checks are about.
    await shell.run('echo \'{"dependencies":{}}\' > package.json', { ms: 30_000 })
    await runs()
    expect(await setups()).toBe('once\nonce\n')
  })

  it('refuses the run in its setup’s own words where that fails, and runs none of its checks', async () => {
    const { shell } = await shellInBox()
    const setup = { command: 'echo "ERR_PNPM_FETCH the network is down" >&2; exit 1', ms: 30_000 }
    const asked = makeBoxRunner({ shell, setup }).run(
      { name: 'demo', root: '/nowhere' },
      [check('tests', 'touch ran')],
      {
        commit: 'a1b2c3d4',
        by: 'shop/fix',
        signal: new AbortController().signal,
        onRun: () => {},
        onOutput: () => {},
      },
    )
    await expect(asked).rejects.toMatchObject({
      trouble: 'unavailable',
      message: expect.stringMatching(
        /setup \(echo .*\) failed: ERR_PNPM_FETCH the network is down/,
      ),
    })
    expect((await shell.run('test -e ran', { ms: 5_000 })).code).toBe(1)
  })

  it('has nowhere to run without a box, and says so before anything is asked', async () => {
    const runner = makeBoxRunner()
    expect(await runner.ready({ name: 'demo', root: '/nowhere' })).toBe(NO_BOX)
  })
})
