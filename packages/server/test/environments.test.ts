import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import type { NodeAnswer, Prepare } from '@tade/protocol/node'
import { describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { REBUILD_AFTER_MS as REBUILD_AFTER_MS_FOR_TESTS } from '../../core/src/blueprint.ts'
import { blueprintRev } from '../../core/src/blueprint-store.ts'
import { Environments, environmentTask } from '../src/environments.ts'

const BLUEPRINT = 'install:\n  - pnpm install\ntest: pnpm test\nkeys: [pnpm-lock.yaml]\n'

/**
 * A server's journal and one node, as far as environments ask them: the node
 * builds what it is asked, passing or failing as the test says, and writes
 * `environment_built` as a node's feed would bring it.
 */
function world(opts: { fails?: boolean } = {}) {
  const repo = mkrepo()
  repo.commit('lockfile', { 'pnpm-lock.yaml': 'v1\n' })
  const home = tmp('tade-env-home-')
  const events: TadeEvent[] = []
  let seq = 0
  let now = Date.parse('2026-12-13T10:00:00.000Z')
  const append = async (input: EventInput) => {
    const event = {
      seq: ++seq,
      ts: new Date(now).toISOString(),
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      detail: {},
      ...input,
    } as unknown as TadeEvent
    events.push(event)
    return event
  }
  const asked: Prepare[] = []
  const forgotten: string[] = []
  let linked: string | null = 'ipax'
  const environments = new Environments({
    home,
    append,
    read: async (types) => events.filter((event) => types.includes(event.type)),
    projects: () => ({ shop: { root: repo.root } }),
    nodes: {
      builder: () => linked,
      prepare: async (_device, body): Promise<NodeAnswer<'prepare'>> => {
        asked.push(body)
        const ok = !opts.fails
        await append({
          type: 'environment_built',
          task: body.task,
          actor: 'node:ipax',
          detail: { environment: body.environment, ok, ...(ok ? {} : { failed: 'test' }) },
        })
        return {
          environment: body.environment,
          ok,
          failed: ok ? null : 'test',
          code: ok ? 0 : 1,
          timedOut: false,
          output: ok ? '' : '1 failed',
          cut: 0,
          held: null,
          ms: 10,
        }
      },
      forgetEnvironment: async (_device, environment) => {
        forgotten.push(environment)
      },
    },
    now: () => now,
  })
  return {
    repo,
    home,
    events,
    asked,
    forgotten,
    environments,
    later: (ms: number) => {
      now += ms
    },
    unlink: () => {
      linked = null
    },
  }
}

const types = (events: TadeEvent[]) => events.map((event) => event.type)

describe('a project’s environment', () => {
  it('is proposed, applied by a person, built on its node, and named for boxes at its head', async () => {
    const w = world()
    expect(await w.environments.stateOf('shop')).toEqual({ state: 'none' })
    const proposal = await w.environments.propose('shop', BLUEPRINT, {
      by: 'shop/setup',
      why: 'pnpm, and its tests',
    })
    expect(await w.environments.stateOf('shop')).toEqual({ state: 'proposed', proposals: 1 })
    // Never the blueprint's text in the journal.
    const said = w.events.find((event) => event.type === 'blueprint_proposed')
    expect(said?.detail).toEqual({
      project: 'shop',
      id: proposal.id,
      by: 'shop/setup',
      why: 'pnpm, and its tests',
    })
    expect(JSON.stringify(said)).not.toContain('pnpm install')
    // The same again is not a second proposal.
    await expect(w.environments.propose('shop', BLUEPRINT, { by: 'x', why: 'y' })).rejects.toThrow(
      /already proposed/,
    )

    const { was } = await w.environments.proposals('shop')
    await w.environments.apply('shop', proposal.id, was, 'u_owner', 'desk')
    await w.environments.build('shop')
    expect(w.asked).toHaveLength(1)
    expect(w.asked[0]).toMatchObject({
      task: environmentTask('shop'),
      install: ['pnpm install'],
      test: 'pnpm test',
      repo: { from: w.repo.root, base: w.repo.head() },
      // An hour, where the blueprint does not say.
      ms: 60 * 60_000,
    })
    const state = await w.environments.stateOf('shop')
    expect(state).toMatchObject({ state: 'ready', environment: w.asked[0]?.environment })
    expect(await w.environments.readyFor('shop', w.repo.head())).toBe(w.asked[0]?.environment)
    expect(types(w.events)).toEqual([
      'blueprint_proposed',
      'blueprint_applied',
      'environment_built',
    ])
    // Built already: nothing is asked again.
    expect(await w.environments.build('shop')).toBeNull()
    expect(w.asked).toHaveLength(1)
  })

  it('is given as long to build as its blueprint says', async () => {
    const w = world()
    const proposal = await w.environments.propose(
      'shop',
      `${BLUEPRINT}limits: { minutes: 150 }\n`,
      {
        by: 'shop/setup',
        why: 'its install is slow',
      },
    )
    const { was } = await w.environments.proposals('shop')
    await w.environments.apply('shop', proposal.id, was, 'u_owner', 'desk')
    await w.environments.build('shop')
    expect(w.asked[0]?.ms).toBe(150 * 60_000)
    // Minutes alone are no box limits.
    expect(w.asked[0]).not.toHaveProperty('limits')
  })

  it('is applied only where what the person was shown still stands', async () => {
    const w = world()
    const first = await w.environments.propose('shop', BLUEPRINT, { by: 'a', why: 'b' })
    const second = await w.environments.propose('shop', 'test: make test\n', { by: 'a', why: 'c' })
    const { was } = await w.environments.proposals('shop')
    expect(was).toBe(blueprintRev(null))
    await w.environments.apply('shop', first.id, was, 'u_owner', 'desk')
    await expect(w.environments.apply('shop', second.id, was, 'u_owner', 'slack')).rejects.toThrow(
      /changed since that card was drawn/,
    )
    await expect(w.environments.apply('shop', first.id, was, 'u_owner', 'desk')).rejects.toThrow(
      /no open proposal/,
    )
    await w.environments.dismiss('shop', second.id, 'u_owner')
    expect((await w.environments.proposals('shop')).open).toEqual([])
  })

  it('is not ready where its tests failed, and says where', async () => {
    const w = world({ fails: true })
    const proposal = await w.environments.propose('shop', BLUEPRINT, { by: 'a', why: 'b' })
    await w.environments.apply('shop', proposal.id, blueprintRev(null), 'u_owner', 'desk')
    await w.environments.build('shop')
    expect(await w.environments.stateOf('shop')).toMatchObject({ state: 'failed', where: 'test' })
    expect(await w.environments.readyFor('shop', w.repo.head())).toBeNull()
  })

  it('is a new environment where a key changed, and the old one is kept until there are two newer', async () => {
    const w = world()
    const proposal = await w.environments.propose('shop', BLUEPRINT, { by: 'a', why: 'b' })
    await w.environments.apply('shop', proposal.id, blueprintRev(null), 'u_owner', 'desk')
    await w.environments.build('shop')
    const first = w.asked[0]?.environment as string
    const before = w.repo.head()
    w.repo.commit('a readme', { 'README.md': 'changed\n' })
    // A change outside its keys is the same environment.
    expect(await w.environments.readyFor('shop', w.repo.head())).toBe(first)
    w.repo.commit('lockfile moved', { 'pnpm-lock.yaml': 'v2\n' })
    expect(await w.environments.stateOf('shop')).toMatchObject({ state: 'unbuilt' })
    expect(await w.environments.readyFor('shop', w.repo.head())).toBeNull()
    const problems: string[] = []
    await w.environments.look((message) => problems.push(message))
    await w.environments.build('shop')
    expect(problems).toEqual([])
    expect(w.asked).toHaveLength(2)
    // A box at the older commit still has its environment.
    expect(await w.environments.readyFor('shop', before)).toBe(first)
    expect(w.forgotten).toEqual([])
    w.repo.commit('lockfile again', { 'pnpm-lock.yaml': 'v3\n' })
    await w.environments.build('shop')
    expect(w.forgotten).toEqual([first])
  })

  it('is built again from nothing once its newest build is a week old', async () => {
    const w = world()
    const proposal = await w.environments.propose('shop', BLUEPRINT, { by: 'a', why: 'b' })
    await w.environments.apply('shop', proposal.id, blueprintRev(null), 'u_owner', 'desk')
    await w.environments.build('shop')
    const problems: string[] = []
    await w.environments.look((message) => problems.push(message))
    await w.environments.build('shop')
    expect(w.asked).toHaveLength(1)
    w.later(REBUILD_AFTER_MS_FOR_TESTS)
    await w.environments.look((message) => problems.push(message))
    await w.environments.build('shop')
    expect(problems).toEqual([])
    expect(w.forgotten).toEqual([w.asked[0]?.environment])
    expect(w.asked).toHaveLength(2)
  })

  it('takes a repository’s own tade.env.yaml as a proposal, never as applied', async () => {
    const w = world()
    w.repo.commit('environment', { 'tade.env.yaml': BLUEPRINT })
    await w.environments.look(() => {})
    const { open, applied } = await w.environments.proposals('shop')
    expect(applied).toBeNull()
    expect(open.map((one) => one.by)).toEqual(['repository'])
    // Looked at again, it is not proposed twice.
    await w.environments.look(() => {})
    expect((await w.environments.proposals('shop')).open).toHaveLength(1)
    expect(types(w.events).filter((type) => type === 'blueprint_proposed')).toHaveLength(1)
  })

  it('is built again at a person’s press where its build failed, and only then', async () => {
    const w = world({ fails: true })
    const proposal = await w.environments.propose('shop', BLUEPRINT, { by: 'a', why: 'b' })
    await w.environments.apply('shop', proposal.id, blueprintRev(null), 'u_owner', 'desk')
    await w.environments.build('shop')
    expect(w.asked).toHaveLength(1)
    expect(await w.environments.stateOf('shop')).toMatchObject({ state: 'failed' })
    // Started and not waited for: a build asked for while it runs waits on that one.
    await w.environments.again('shop', 'u_admin')
    await w.environments.build('shop')
    expect(w.asked).toHaveLength(2)
    expect(w.asked[1]!.environment).toBe(w.asked[0]!.environment)
    // Who pressed it is written down, for Records' audit; how it went is the node's line.
    expect(w.events.filter((event) => event.type === 'environment_retried')).toEqual([
      expect.objectContaining({
        actor: 'u_admin',
        task: environmentTask('shop'),
        detail: { project: 'shop', by: 'u_admin' },
      }),
    ])
    await expect(w.environments.again('elsewhere', 'u_admin')).rejects.toThrow(
      /no project called elsewhere/,
    )
    w.unlink()
    await expect(w.environments.again('shop', 'u_admin')).rejects.toThrow(/no node is linked/)

    const ready = world()
    const passing = await ready.environments.propose('shop', BLUEPRINT, { by: 'a', why: 'b' })
    await ready.environments.apply('shop', passing.id, blueprintRev(null), 'u_owner', 'desk')
    await ready.environments.build('shop')
    await expect(ready.environments.again('shop', 'u_admin')).rejects.toThrow(
      /has not failed, so there is nothing to build again: it is ready/,
    )
    expect(ready.asked).toHaveLength(1)
  })

  it('refuses a project it does not have, and a build with no node', async () => {
    const w = world()
    await expect(
      w.environments.propose('elsewhere', BLUEPRINT, { by: 'a', why: 'b' }),
    ).rejects.toThrow(/no project called elsewhere/)
    const proposal = await w.environments.propose('shop', BLUEPRINT, { by: 'a', why: 'b' })
    await w.environments
      .apply('shop', proposal.id, blueprintRev(null), 'u_owner', 'desk')
      .catch(() => {})
    w.unlink()
    await expect(w.environments.build('shop')).rejects.toThrow(/no node is linked/)
  })
})
