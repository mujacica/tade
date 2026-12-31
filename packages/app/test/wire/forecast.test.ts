import { join } from 'node:path'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { type FakeTerminal, type Repo, until, windowUnderTest } from './harness.ts'

// The conflict forecast, through the whole window: two agents' branches that
// would conflict, a mark on both of them, and the orchestrator hearing it once
// with what it is told next — with the call that answers it, and without a turn
// of its own. A branch its base has moved under is told now.

describe('the window, and work that would collide', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let repo: Repo
  const { start, sidebar, beats } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
    repo = wired.repo
  })

  it('marks both agents and starts no turn over it, then says when it has gone', async () => {
    const refunds = join(repo.root, '..', 'worktrees', 'app-refunds')
    const search = join(repo.root, '..', 'worktrees', 'app-search')
    repo.commit('refunds', { 'charge.ts': 'charge once\n' }, refunds)
    repo.commit('search', { 'charge.ts': 'charge twice\n' }, search)
    const told: string[] = []
    await start({
      thinker: {
        ask: async () => 'ok',
        tell: async (text: string) => {
          told.push(text)
        },
      },
    })
    const forecasts = () => client.events({ types: ['conflict_forecast'] })
    await until('the pair written down', async () => (await forecasts()).length === 1)
    await beats(3)
    // Nothing is wrong until one of them lands: no turn is spent on it.
    expect(told.join()).not.toContain('charge.ts')

    await until('both marked', () => {
      const side = sidebar()
      return side.includes('refunds ⇄') && side.includes('search ⇄')
    })
    const [line] = await forecasts()
    expect(line).toMatchObject({
      task: 'app/refunds',
      detail: {
        project: 'app',
        kind: 'branches',
        tasks: ['app/refunds', 'app/search'],
        files: ['charge.ts'],
      },
    })

    // Moving on without touching the files it collides over is not news.
    repo.commit('search more', { 'search.ts': 'faster\n' }, search)
    await beats(3)
    expect(await forecasts()).toHaveLength(1)
    expect(told.join()).not.toContain('charge.ts')

    // Taking the other's work in resolves it, and that is written down.
    repo.git('-C', search, 'merge', '-q', 'tade/refunds', '-X', 'theirs', '-m', 'take refunds')
    await until(
      'the collision gone',
      async () =>
        (await client.events({ types: ['conflict_forecast'] })).some(
          (event) => event.detail.gone === true,
        ),
      15_000,
    )
    // The conversation keeps its line about it; the agents stop wearing it.
    await until('the marks gone', () => {
      const side = sidebar()
      return !side.includes('refunds ⇄') && !side.includes('search ⇄')
    })
    expect(terminal.written).toContain('would conflict in charge.ts')
  })

  it('tells at once of a branch its base moved under, and the pair goes with it', async () => {
    const refunds = join(repo.root, '..', 'worktrees', 'app-refunds')
    const search = join(repo.root, '..', 'worktrees', 'app-search')
    repo.commit('refunds', { 'charge.ts': 'charge once\n' }, refunds)
    repo.commit('search', { 'charge.ts': 'charge twice\n' }, search)
    const told: string[] = []
    await start({
      thinker: {
        ask: async () => 'ok',
        tell: async (text: string) => {
          told.push(text)
        },
      },
    })
    await until(
      'the pair written down',
      async () => (await client.events({ types: ['conflict_forecast'] })).length === 1,
    )
    // The base moving under a branch is told now, and what waited goes with it.
    repo.commit('refund notes', { 'notes.md': 'as refunds has it\n' }, refunds)
    repo.commit('main notes', { 'notes.md': 'as main has it\n' })
    await until('the orchestrator told', () => told.some((text) => text.includes('charge.ts')))
    const said = told.find((text) => text.includes('charge.ts')) ?? ''
    expect(said).toContain('app/refunds would no longer merge into main cleanly')
    expect(said.indexOf('would conflict in charge.ts')).toBeLessThan(
      said.indexOf('would no longer merge into main'),
    )
    expect(said).toContain('app/refunds and app/search would conflict in charge.ts')
    // Both waiting for review, so the later one takes the other's in, by its branch.
    expect(said).toContain(
      'tade_steer with task: app/search, message: "app/refunds (branch tade/refunds) changes charge.ts too',
    )
    expect(said).toContain('Resolving it is yours (queue.holds), without asking them')
  })

  it('says several at once as one line of news, and nothing over work that is finished', async () => {
    const at = (slug: string) => join(repo.root, '..', 'worktrees', `app-${slug}`)
    repo.commit('refunds', { 'charge.ts': 'charge once\n' }, at('refunds'))
    repo.commit('search', { 'charge.ts': 'charge twice\n' }, at('search'))
    const emails = repo.addTask('emails', { project: 'app' })
    repo.commit('emails', { 'charge.ts': 'charge thrice\n' }, emails)
    const over = repo.addTask('over', { project: 'app' })
    repo.commit('over', { 'charge.ts': 'charge never\n' }, over)
    await client.log.append({ type: 'task_done', task: 'app/over', detail: { by: 'agent' } })
    const window = await start()
    await until(
      'all of them written down',
      async () => (await client.events({ types: ['conflict_forecast'] })).length === 3,
    )
    await beats(3)
    const asked: string[] = []
    window.attachThinker({
      ask: async (text: string) => {
        asked.push(text)
        return 'ok'
      },
      tell: async () => {},
    })
    terminal.press('\x1f')
    for (const char of 'anything new') terminal.press(char)
    terminal.press('\r')
    await until('the orchestrator asked', () => asked.length === 1)
    const news = (asked[0] ?? '').split('\n').filter((line) => line.includes('would conflict in'))
    expect(news).toHaveLength(1)
    expect(news[0]).toContain('3 collisions, found in one look:')
    expect(asked[0]).not.toContain('app/over')
    const lines = await client.events({ types: ['conflict_forecast'] })
    expect(lines.flatMap((line) => line.detail.tasks)).not.toContain('app/over')
  })

  it('keeps what it would have told while no orchestrator is running, once written down', async () => {
    // Written down first, so it is never told again: resolved as if told, a
    // collision seen while the orchestrator was starting was heard by nobody.
    const refunds = join(repo.root, '..', 'worktrees', 'app-refunds')
    const search = join(repo.root, '..', 'worktrees', 'app-search')
    repo.commit('refunds', { 'charge.ts': 'charge once\n' }, refunds)
    repo.commit('search', { 'charge.ts': 'charge twice\n' }, search)
    const window = await start()
    await until(
      'the collision written down',
      async () => (await client.events({ types: ['conflict_forecast'] })).length === 1,
    )
    const asked: string[] = []
    window.attachThinker({
      ask: async (text: string) => {
        asked.push(text)
        return 'ok'
      },
      tell: async () => {},
    })
    terminal.press('\x1f')
    for (const char of 'anything new') terminal.press(char)
    terminal.press('\r')
    await until('the orchestrator asked', () => asked.length === 1)
    expect(asked[0]).toContain('app/refunds and app/search would conflict in charge.ts')
  })
})
