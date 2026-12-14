import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { ROUTES } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { NODE_ANSWERS } from '@tade/protocol/node'
import type { SandboxCapabilities } from '@tade/sandboxes-core'
import { NoneProvider } from '@tade/sandboxes-none'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'

// A project's environment built on a node (`tade/1`'s `prepare`, design
// §14.2): its install run once in a box, proved by its tests, and kept — the
// box's snapshot and the checkout with what the install wrote — so a task's
// box is made from it. On boxes that contain nothing (`none`), which keep
// filesystem snapshots as a gVisor box does.

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

/** Closing a node leaves its boxes running, as it should, so a test stops the ones it started: their relays outlive the test otherwise. */
async function stopAndClose(node: NodeAgent) {
  for (const one of node.held()) await node.stop(one.box).catch(() => {})
  await node.close()
}

/** The lines of a type once the journal has them: written as it happens, never awaited by what caused them. */
async function linesOf(node: NodeAgent, type: 'environment_built' | 'warning', count: number) {
  const until = Date.now() + 10_000
  for (;;) {
    const lines = await node.read([type])
    if (lines.length >= count || Date.now() > until) return lines
    await new Promise((resolve) => setImmediate(resolve))
  }
}

const hashOf = (text: string) => createHash('sha256').update(text).digest('hex')

async function aNode(home = join(tmp('tade-env-'), 'node')) {
  const node = await NodeAgent.open({
    home,
    name: 'env-test',
    provider: 'none',
    secret: (name) => (name === 'anthropic' ? 'sk-ant-api03-FAKE-env' : undefined),
    routes: ROUTES,
    makeIndex: makeScriptedIndex,
    relayPort: await freePort(),
  })
  return { node, ask: nodeHandler(node).ask }
}

function aProject() {
  const repo = mkrepo()
  repo.commit('its dependencies are installed, never committed', { '.gitignore': 'deps/\n' })
  return repo
}

const INSTALL = ['mkdir -p deps && echo installed > deps/one', 'echo cached > "$HOME/cache"']

describe('a project’s environment on a node', () => {
  it('is built where its tests pass, kept, said once, and a task’s box is made from it', async () => {
    const { node, ask } = await aNode()
    const repo = aProject()
    const environment = hashOf('passing')
    try {
      const prepare = {
        environment,
        task: 'api/setup',
        repo: { from: repo.root, branch: 'tade/setup', base: repo.head() },
        install: INSTALL,
        test: 'test "$(cat deps/one)" = installed',
        ms: 60_000,
      }
      // Asked twice at once: one build, and both told what it came to.
      const [built, twice] = await Promise.all([ask('prepare', prepare), ask('prepare', prepare)])
      const answer = NODE_ANSWERS.prepare.parse(built)
      expect(answer).toMatchObject({ environment, ok: true, failed: null, code: 0 })
      expect(answer.held).toMatchObject({ environment, provider: 'none', kind: 'filesystem' })
      expect(twice).toEqual(built)
      const lines = await linesOf(node, 'environment_built', 1)
      expect(lines).toHaveLength(1)
      expect(lines[0]?.detail).toMatchObject({
        environment,
        ok: true,
        failed: null,
        kind: 'filesystem',
      })
      expect(lines[0]?.detail).not.toHaveProperty('output')
      // Asked again, it is what is held, not built again.
      expect(NODE_ANSWERS.prepare.parse(await ask('prepare', prepare))).toMatchObject({
        ok: true,
        ms: 0,
      })
      expect(await node.read(['environment_built'])).toHaveLength(1)
      expect(await ask('environments', {})).toEqual({ environments: [answer.held] })
      // Nothing of the build's box is left.
      expect((await node.provider.list()).map((one) => one.id)).toEqual([])

      repo.git('checkout', '-q', '-b', 'tade/task')
      const theirs = repo.commit('the task so far', { 'task.txt': 'so far\n' })
      repo.git('checkout', '-q', 'main')
      const started = await ask('start', {
        box: 'box-task',
        task: 'api/task',
        person: null,
        harness: 'claude-code',
        route: 'anthropic',
        repo: { from: repo.root, branch: 'tade/task', base: repo.head() },
        environment,
      })
      expect(NODE_ANSWERS.start.parse(started)).toMatchObject({ from: 'environment' })
      const workdir = node.workdirOf('box-task') as string
      expect(readFileSync(join(workdir, 'deps', 'one'), 'utf8')).toBe('installed\n')
      expect(runGit(workdir, 'rev-parse', 'HEAD').trim()).toBe(theirs)
      const box = (await node.provider.reopen('box-task'))!
      expect(new TextDecoder().decode(await box.read(`${box.info.user.home}/cache`))).toBe(
        'cached\n',
      )

      // Forgotten: its snapshot and its checkout gone, and boxes made from it untouched.
      expect(await ask('forget-environment', { environment })).toEqual({ environment })
      expect(await ask('environments', {})).toEqual({ environments: [] })
      expect(await node.provider.snapshots()).toEqual([])
      expect(existsSync(join(workdir, 'deps', 'one'))).toBe(true)
    } finally {
      await stopAndClose(node)
    }
  })

  it('keeps nothing where an install line or its tests fail, and says which and what it printed', async () => {
    const { node, ask } = await aNode()
    const repo = aProject()
    try {
      const base = {
        task: 'api/setup',
        repo: { from: repo.root, branch: 'tade/setup', base: repo.head() },
        ms: 60_000,
      }
      const install = NODE_ANSWERS.prepare.parse(
        await ask('prepare', {
          ...base,
          environment: hashOf('install fails'),
          install: ['true', 'echo no registry >&2; exit 7'],
          test: 'true',
        }),
      )
      expect(install).toMatchObject({ ok: false, failed: { install: 1 }, code: 7, held: null })
      expect(install.output).toBe('no registry\n')
      const tests = NODE_ANSWERS.prepare.parse(
        await ask('prepare', {
          ...base,
          environment: hashOf('tests fail'),
          install: INSTALL,
          test: 'echo 2 failed; exit 1',
        }),
      )
      expect(tests).toMatchObject({ ok: false, failed: 'test', code: 1, output: '2 failed\n' })
      expect(await ask('environments', {})).toEqual({ environments: [] })
      expect(await node.provider.snapshots()).toEqual([])
      expect((await node.provider.list()).map((one) => one.id)).toEqual([])
      expect((await linesOf(node, 'environment_built', 2)).map((one) => one.detail.failed)).toEqual(
        ['install 1', 'test'],
      )
    } finally {
      await stopAndClose(node)
    }
  })

  it('makes a box plain, and says so, where the environment its start names is not here', async () => {
    const { node, ask } = await aNode()
    const repo = aProject()
    try {
      const started = await ask('start', {
        box: 'box-plain',
        task: 'api/plain',
        person: null,
        harness: 'claude-code',
        route: 'anthropic',
        repo: { from: repo.root, branch: 'tade/plain', base: repo.head() },
        environment: hashOf('never built'),
      })
      expect(NODE_ANSWERS.start.parse(started)).toMatchObject({ from: 'plain' })
      const said = (await linesOf(node, 'warning', 1)).map((one) => String(one.detail.message))
      expect(
        said.some((one) => /which this node does not hold, so it was made plain/.test(one)),
      ).toBe(true)
      // A start that named none says nothing of where it came from.
      const none = await ask('start', {
        box: 'box-none',
        task: 'api/none',
        person: null,
        harness: 'claude-code',
        route: 'anthropic',
      })
      expect(none).not.toHaveProperty('from')
    } finally {
      await stopAndClose(node)
    }
  })

  it('still says what a box was made from once a node started again has taken it back', async () => {
    const home = join(tmp('tade-env-'), 'node')
    const repo = aProject()
    const start = {
      box: 'box-back',
      task: 'api/back',
      person: null,
      harness: 'claude-code',
      route: 'anthropic',
      repo: { from: repo.root, branch: 'tade/back', base: repo.head() },
      environment: hashOf('never built'),
    }
    const first = await aNode(home)
    try {
      expect(NODE_ANSWERS.start.parse(await first.ask('start', start))).toMatchObject({
        from: 'plain',
      })
    } finally {
      await first.node.close()
    }
    const again = await aNode(home)
    try {
      expect(again.node.held().map((one) => one.box)).toEqual(['box-back'])
      // The server starting again the work it knew was running: the box taken back is that box.
      expect(NODE_ANSWERS.start.parse(await again.ask('start', start))).toMatchObject({
        from: 'plain',
      })
    } finally {
      await stopAndClose(again.node)
    }
  })

  it('is refused, as an agent is, on a provider that cannot show a box a folder live', async () => {
    const home = join(tmp('tade-env-'), 'node')
    const node = await NodeAgent.open({
      home,
      name: 'unshared',
      provider: (root) => {
        const none = new NoneProvider({ root })
        const capabilities: SandboxCapabilities = {
          ...none.capabilities,
          share: 'none',
          why: { ...none.capabilities.why, share: 'this test’s boxes are shown no folder' },
        }
        return Object.assign(none, { capabilities })
      },
      secret: () => undefined,
      routes: ROUTES,
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
    })
    const repo = aProject()
    try {
      const answer = await nodeHandler(node).ask('prepare', {
        environment: hashOf('unshared'),
        task: 'api/setup',
        repo: { from: repo.root, branch: 'tade/setup', base: repo.head() },
        install: [],
        test: 'true',
        ms: 60_000,
      })
      expect(answer).toMatchObject({ ok: false, failed: 'box' })
      expect(NODE_ANSWERS.prepare.parse(answer).output).toMatch(/shown no folder/)
      await expect(
        node.start({
          id: 'box-unshared',
          task: 'api/unshared',
          person: null,
          harness: 'claude-code',
          route: { kind: 'anthropic' },
        }),
      ).rejects.toThrow(/cannot run an agent: .*shown no folder/)
    } finally {
      await stopAndClose(node)
    }
  })
})
