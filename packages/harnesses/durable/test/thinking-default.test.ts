import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ThinkingLevel } from '@tade/core'
import type { AccountModels } from '@tade/core/account-models'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { readLaunch } from '../src/launch.ts'

// How hard a run nobody chose a level for thinks, as the launch file carries it to the agent, the
// chat and the orchestrator alike: Tade's default, within what the account says its model can do.

const cwd = tmp('tade-thinking-default-cwd-')

/** An adapter whose account has said what each of `models` can think at. */
function adapter(models: Record<string, ThinkingLevel[] | undefined> = {}): DurableAdapter {
  const modelsDir = tmp('tade-thinking-default-models-')
  const list: AccountModels = {
    account: null,
    who: null,
    readAt: 1,
    triedAt: 1,
    problem: null,
    models: Object.entries(models).map(([id, levels]) => ({
      id,
      provider: id.split('/')[0] ?? id,
      name: id,
      ...(levels ? { thinkingLevels: levels } : {}),
    })),
  }
  mkdirSync(modelsDir, { recursive: true })
  writeFileSync(join(modelsDir, 'default.json'), JSON.stringify(list))
  return new DurableAdapter({ runDir: tmp('tade-thinking-default-run-'), modelsDir })
}

const thinkingOf = (
  on: DurableAdapter,
  model: { provider?: string; id: string } | undefined,
  thinking?: ThinkingLevel,
) =>
  readLaunch(
    on.launchSpec({
      run: 'tade/think/agent',
      task: 'tade/think',
      cwd,
      prompt: '',
      ...(model ? { model } : {}),
      ...(thinking ? { thinking } : {}),
    }).args[1] as string,
  ).thinking

describe('how hard a run thinks where nothing is set', () => {
  it('is high for a model named outright', () => {
    expect(thinkingOf(adapter(), { provider: 'faux', id: 'opus' })).toBe('high')
  })

  it('is high for a model the account never listed: its provider takes the nearest at the request', () => {
    expect(thinkingOf(adapter({ 'faux/other': ['low'] }), { provider: 'faux', id: 'opus' })).toBe(
      'high',
    )
  })

  it('is the family’s own level where a family has one, and high where it has none', () => {
    expect(thinkingOf(adapter(), { provider: 'family', id: 'tiny' })).toBe('low')
    expect(thinkingOf(adapter(), { provider: 'family', id: 'fast' })).toBe('high')
  })

  it('is the most a model can where it has no high', () => {
    const on = adapter({
      'faux/small': ['off', 'minimal', 'low', 'medium'],
      'faux/plain': ['off'],
      'faux/deep': ['low', 'xhigh', 'max'],
    })
    expect(thinkingOf(on, { provider: 'faux', id: 'small' })).toBe('medium')
    // A model that cannot think runs at `off`, said rather than asked for and taken away.
    expect(thinkingOf(on, { provider: 'faux', id: 'plain' })).toBe('off')
    // The same rule as pi's clamp at the request: the nearest above comes first.
    expect(thinkingOf(on, { provider: 'faux', id: 'deep' })).toBe('xhigh')
  })
})

describe('a level somebody chose', () => {
  it('goes as chosen, over the default', () => {
    expect(thinkingOf(adapter(), { provider: 'faux', id: 'opus' }, 'low')).toBe('low')
    expect(thinkingOf(adapter(), { provider: 'family', id: 'tiny' }, 'max')).toBe('max')
  })

  it('goes as chosen even where the model’s list has no such level', () => {
    // Settings refuses a level a model does not list; one that got through is
    // the person's, and the provider clamps it at the request, not Tade.
    const on = adapter({ 'faux/small': ['off', 'low'] })
    expect(thinkingOf(on, { provider: 'faux', id: 'small' }, 'off')).toBe('off')
    expect(thinkingOf(on, { provider: 'faux', id: 'small' }, 'xhigh')).toBe('xhigh')
  })
})
