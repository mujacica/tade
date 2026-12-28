import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../src/config.ts'
import { describeSetting, settingsOf } from '../src/settings.ts'
import { companyOrchestratorRows } from '../src/settings-orchestrator.ts'
import { DEFAULT_THINKING, THINKING_LEVELS, thinkingWithin } from '../src/thinking.ts'

// How hard an agent thinks where nobody said: Tade's default, within what its
// model can do, and said as that wherever somebody reads a thinking row.

const config = (over: Record<string, unknown> = {}) => ConfigSchema.parse(over)
const row = (path: string, over: Record<string, unknown> = {}) => {
  const found = settingsOf(config(over), [], {}, null, true)
    .flatMap((group) => group.settings)
    .find((setting) => setting.path === path)
  if (!found) throw new Error(`no setting called ${path}`)
  return found
}

describe('the default level', () => {
  it('is high', () => {
    expect(DEFAULT_THINKING).toBe('high')
  })
})

describe('a level within what a model can do', () => {
  it('is the level asked for where the model has it', () => {
    expect(thinkingWithin('high', ['low', 'medium', 'high', 'xhigh', 'max'])).toBe('high')
    expect(thinkingWithin('high', THINKING_LEVELS)).toBe('high')
  })

  it('is the nearest above where the model has nothing at that level', () => {
    // pi's clamp goes up first: `high` mapped away leaves `xhigh`.
    expect(thinkingWithin('high', ['off', 'low', 'xhigh'])).toBe('xhigh')
  })

  it('is the most the model can below it where there is nothing above', () => {
    expect(thinkingWithin('high', ['off', 'minimal', 'low', 'medium'])).toBe('medium')
    expect(thinkingWithin('high', ['low'])).toBe('low')
  })

  it('is off for a model that cannot think at all', () => {
    expect(thinkingWithin('high', ['off'])).toBe('off')
    expect(thinkingWithin('high', [])).toBe('off')
  })
})

describe('what a thinking row says where nothing is set', () => {
  it('is high for new agents, each size, and the orchestrator', () => {
    for (const path of [
      'workers.routes.default.thinking',
      'workers.sizes.small.thinking',
      'workers.sizes.medium.thinking',
      'workers.sizes.large.thinking',
      'orchestrator.thinking',
    ]) {
      const setting = row(path)
      expect(setting.value).toBe('')
      expect(setting.fallback).toBe(DEFAULT_THINKING)
      expect(describeSetting(setting)).toContain(`(${DEFAULT_THINKING})`)
    }
    expect(row('workers.routes.default.thinking').means).toContain('high when unset')
    expect(row('orchestrator.thinking').means).toContain('high when unset')
  })

  it('is high for a company’s own orchestrator', () => {
    const c = config({
      orchestrator: { per_company: true },
      groups: { northwind: { title: 'Northwind', company: true } },
    })
    const thinking = companyOrchestratorRows(c, 'northwind').find((one) =>
      one.path.endsWith('.orchestrator.thinking'),
    )
    expect(thinking?.value).toBe('')
    expect(thinking?.fallback).toBe(DEFAULT_THINKING)
  })

  it('is the default route’s level for a size, where the person chose one', () => {
    const over = { workers: { routes: { default: { thinking: 'low' } } } }
    expect(row('workers.routes.default.thinking', over).value).toBe('low')
    expect(row('workers.sizes.medium.thinking', over).fallback).toBe('low')
  })
})
