import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { readLaunch } from '../src/launch.ts'
import { refName, refusalMove } from '../src/models.ts'

// A route's fallback model on a content-policy refusal: the move one rule decides, the launch
// file it travels in, and the capability the harness declares — no model and no network.

describe('the move a content-policy refusal asks for', () => {
  const fallback = { provider: 'faux', modelId: 'haiku' }

  it('is the route’s fallback, from the model that refused', () => {
    expect(refusalMove('faux/opus', fallback)).toEqual({ from: 'faux/opus', to: fallback })
  })

  it('names no model that refused where the agent never said one', () => {
    expect(refusalMove(null, fallback)).toEqual({ from: null, to: fallback })
  })

  it('is nothing where the route names no fallback', () => {
    expect(refusalMove('faux/opus', null)).toBeNull()
  })

  it('is nothing on the fallback itself: a refusal never bounces an agent between two models', () => {
    expect(refusalMove(refName(fallback), fallback)).toBeNull()
  })
})

describe('the harness’s declaration', () => {
  it('declares the fallback from the next turn, and says why in its own words', () => {
    const adapter = new DurableAdapter({ runDir: tmp('tade-refusal-fallback-run-') })
    expect(adapter.capabilities.refusalFallback).toBe('idle')
    // `idle` and not `live`: pi-durable fixes a request's model when it is
    // prepared, so the refused request is never re-sent on the fallback.
    expect(adapter.capabilities.why.refusalFallback).toMatch(/next turn/)
    expect(adapter.capabilities.why.refusalFallback).toMatch(/prepared/)
  })
})

describe('the launch file it travels in', () => {
  const cwd = tmp('tade-refusal-fallback-cwd-')
  const spec = (fallback?: { provider?: string; id: string }) => ({
    run: 'tade/refusal/agent',
    task: 'tade/refusal',
    cwd,
    prompt: '',
    model: { provider: 'faux', id: 'opus' },
    ...(fallback ? { fallback } : {}),
  })

  it('carries the route’s fallback, spelled as the harness names it', () => {
    const adapter = new DurableAdapter({ runDir: tmp('tade-refusal-fallback-run-') })
    // As the workbench hands it: the route's spelling left whole, as its model is.
    const launch = readLaunch(adapter.launchSpec(spec({ id: 'faux/haiku' })).args[1] as string)
    expect(launch.model).toEqual({ provider: 'faux', modelId: 'opus' })
    expect(launch.fallback).toEqual({ provider: 'faux', modelId: 'haiku' })
  })

  it('is null where the route names none, and where none was handed over', () => {
    const adapter = new DurableAdapter({ runDir: tmp('tade-refusal-fallback-run-') })
    expect(readLaunch(adapter.launchSpec(spec()).args[1] as string).fallback).toBeNull()
  })

  it('resolves a family name as the model itself is resolved', () => {
    const adapter = new DurableAdapter({ runDir: tmp('tade-refusal-fallback-run-') })
    const launch = readLaunch(
      adapter.launchSpec(spec({ provider: 'family', id: 'fast' })).args[1] as string,
    )
    expect(launch.fallback?.modelId).toBe('gpt-6.1-sol')
  })
})
