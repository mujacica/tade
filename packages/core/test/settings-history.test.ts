import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../src/config.ts'
import { settingsOf } from '../src/settings.ts'
import { historyOf, isChanged } from '../src/settings-history.ts'

// Whether a row is somebody's (`isChanged`), and what was done to it
// (`historyOf`), folded out of the journal's `config_changed` lines.

const rowsOf = (config: unknown) =>
  new Map(
    settingsOf(ConfigSchema.parse(config), [])
      .flatMap((group) => group.settings)
      .map((one) => [one.path, one]),
  )

describe('isChanged', () => {
  it('is false for every row of a config nobody wrote, project rows included', () => {
    const rows = rowsOf({ projects: { app: { root: '/src/app' } } })
    const changed = [...rows.values()].filter((one) => isChanged(one)).map((one) => one.path)
    // A project's root is what opened it, never a fallback.
    expect(changed).toEqual(['projects.app.root'])
  })

  it('is true for a value that differs, by the figure a number’s fallback leads with', () => {
    const rows = rowsOf({
      agents: { commit: 'never', keep_awake: true },
      journal: { max_mb: 32 },
      drivers: { pty: { scrollback: 10_000 } },
      budget: { usd_per_day: 5 },
    })
    expect(isChanged(rows.get('agents.commit')!)).toBe(true)
    expect(isChanged(rows.get('agents.keep_awake')!)).toBe(true)
    expect(isChanged(rows.get('journal.max_mb')!)).toBe(true)
    // `10,000 lines` is ten thousand: the default written out is not a change.
    expect(isChanged(rows.get('drivers.pty.scrollback')!)).toBe(false)
    // `no budget` is no figure, so any budget is one somebody set.
    expect(isChanged(rows.get('budget.usd_per_day')!)).toBe(true)
  })

  it('is false where nothing is set, whatever the fallback says', () => {
    const number = { kind: 'number' } as const
    expect(isChanged({ value: '', fallback: '5%', type: number })).toBe(false)
    expect(isChanged({ value: '5', fallback: '5%', type: number })).toBe(false)
    expect(isChanged({ value: '6', fallback: '5%', type: number })).toBe(true)
  })
})

describe('historyOf', () => {
  const line = (ts: string, detail: Record<string, unknown>, actor?: string) => ({
    type: 'config_changed',
    ts,
    ...(actor ? { actor } : {}),
    detail,
  })

  it('says who, when and on whose words, newest first, for the path and around it', () => {
    const lines = [
      line('2026-12-20T20:28:59Z', {
        path: 'workers.sizes.medium',
        was: '',
        now: 'openrouter/mistralai/mistral-5-flash',
        by: 'orchestrator',
        said: 'set the route for medium tasks to mistral',
      }),
      {
        type: 'task_done',
        ts: '2026-12-20T21:00:00Z',
        detail: { path: 'workers.sizes.medium.model' },
      },
      line('2026-12-21T20:06:13Z', {
        path: 'workers.sizes.medium.model',
        was: 'openrouter/openai/gpt-6.2-sol',
        now: 'claude-code/claude-opus-5-6',
        by: 'window',
      }),
      line('2026-12-21T20:07:00Z', { path: 'workers.sizes.mediumish', now: 'x', by: 'cli' }),
      line('2026-12-21T20:08:00Z', { path: 'workers.sizes.large.model', now: 'y', by: 'cli' }),
      line('2026-12-21T21:00:00Z', { path: 'workers.sizes.medium.model', now: 'z' }, 'u_1'),
    ]
    expect(historyOf('workers.sizes.medium.model', lines)).toEqual([
      {
        at: '2026-12-21T21:00:00Z',
        path: 'workers.sizes.medium.model',
        by: 'unknown',
        actor: 'u_1',
        was: '',
        now: 'z',
      },
      {
        at: '2026-12-21T20:06:13Z',
        path: 'workers.sizes.medium.model',
        by: 'window',
        was: 'openrouter/openai/gpt-6.2-sol',
        now: 'claude-code/claude-opus-5-6',
      },
      {
        at: '2026-12-20T20:28:59Z',
        path: 'workers.sizes.medium',
        by: 'orchestrator',
        was: '',
        now: 'openrouter/mistralai/mistral-5-flash',
        said: 'set the route for medium tasks to mistral',
      },
    ])
  })

  it('is empty for a setting nobody changed, and skips a line with no path', () => {
    const lines = [line('2026-12-21T00:00:00Z', { now: 'x', by: 'window' })]
    expect(historyOf('agents.commit', lines)).toEqual([])
  })
})
