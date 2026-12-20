import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig, resolveRoute } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { giveModelDefaults, MODEL_DEFAULTS } from '../src/model-defaults.ts'

// The model defaults a fresh server is given (`model-defaults.ts`): Opus for
// code, plans and research, Sonnet for talking to Tade and for answers — and
// nothing written where somebody chose a route already.

describe('the model defaults', () => {
  it('route a fresh server’s work by kind: Opus for code, plans and research, Sonnet for Tade and answers', async () => {
    const home = tmp('tade-model-defaults-')
    const path = join(home, 'config.yaml')
    const noted: Array<[string, string]> = []
    const written = await giveModelDefaults(path, async (one, now) => void noted.push([one, now]))
    expect(written).toEqual(MODEL_DEFAULTS.map(([one]) => one))
    expect(noted).toEqual([...MODEL_DEFAULTS])
    const loaded = await loadConfig(path)
    if (!loaded.ok) throw new Error('the defaults left a config that does not load')
    const config = loaded.config
    const model = (role: 'act' | 'plan' | 'research' | 'answer') =>
      resolveRoute(config, { role }).model
    expect(model('act')).toBe('claude-opus-5-5')
    expect(model('plan')).toBe('claude-opus-5-5')
    expect(model('research')).toBe('claude-opus-5-5')
    expect(model('answer')).toBe('claude-sonnet-5-5')
    expect(config.orchestrator.model).toBe('claude-sonnet-5-5')
    expect(config.workers.routes.opus?.thinking).toBe('high')
    // Every inbound source is by kind of work.
    expect(config.workers.sources).toEqual({})
    // Given once: a second time writes nothing.
    expect(await giveModelDefaults(path, async () => {})).toEqual([])
  })

  it('write nothing over a route somebody wrote', async () => {
    const home = tmp('tade-model-defaults-')
    const path = join(home, 'config.yaml')
    const mine = 'workers:\n  routes:\n    mine:\n      model: claude-haiku-5-5\n'
    writeFileSync(path, mine)
    expect(await giveModelDefaults(path, async () => {})).toEqual([])
    expect(readFileSync(path, 'utf8')).toBe(mine)
  })
})
