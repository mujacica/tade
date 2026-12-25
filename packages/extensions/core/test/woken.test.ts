import { describe, expect, it } from 'vitest'
import { ExtensionHost } from '../src/host.ts'
import { gatedOf, type WatchOffer, wokenBy } from '../src/offer.ts'

// What wakes a watch now rather than at its next turn, read off what it
// declares: the rule the window applies to each tool that answers, each look
// that finds something and each line in the journal.

const offer = (id: string, by?: WatchOffer['wokenBy']): WatchOffer => {
  const [extension = ''] = id.split('.')
  return {
    id,
    extension,
    title: id,
    means: '',
    every: '1h',
    input: null,
    offers: 'ask',
    standing: false,
    network: false,
    most: null,
    needs: [],
    intake: null,
    rechecks: false,
    replies: false,
    problem: null,
    ...(by ? { wokenBy: by } : {}),
  }
}

const OFFERS = [
  offer('jev.review'),
  offer('jev.verdicts', {
    tools: ['jev_account'],
    watches: ['review', 'verdicts'],
    events: ['task_done'],
  }),
  offer('other.sweep', { tools: ['jev_account'], watches: ['review'], events: ['task_done'] }),
]

describe('what wakes a watch', () => {
  it('wakes on its own extension’s tool, never on another extension’s of the same name', () => {
    expect(wokenBy(OFFERS, { tool: 'jev_account', extension: 'jev' })).toEqual(['jev.verdicts'])
    expect(wokenBy(OFFERS, { tool: 'jev_verdict', extension: 'jev' })).toEqual([])
  })

  it('wakes on its own extension’s watch finding something, and never on its own look', () => {
    expect(wokenBy(OFFERS, { watch: 'jev.review' })).toEqual(['jev.verdicts'])
    // Its own look waking itself would be a look for ever.
    expect(wokenBy(OFFERS, { watch: 'jev.verdicts' })).toEqual([])
    // Another extension's watch of the same name wakes that extension's own
    // watch, never jev's.
    expect(wokenBy(OFFERS, { watch: 'other.review' })).toEqual(['other.sweep'])
  })

  it('wakes on a journal line, whoever’s watch it is', () => {
    expect(wokenBy(OFFERS, { event: 'task_done' })).toEqual(['jev.verdicts', 'other.sweep'])
    expect(wokenBy(OFFERS, { event: 'run_started' })).toEqual([])
  })

  it('wakes nothing that declares nothing', () => {
    expect(wokenBy([offer('jev.review')], { event: 'task_done' })).toEqual([])
  })

  it('is offered as the watch declares it, and not at all where it declares nothing', async () => {
    const host = await ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining.',
          watches: [
            {
              id: 'rain',
              title: 'Rain',
              means: 'Looks for rain.',
              every: '1h',
              offers: 'ask',
              wokenBy: { tools: ['weather_ping'], events: ['task_done'] },
              check: async () => ({ found: [] }),
            },
            {
              id: 'sun',
              title: 'Sun',
              means: 'Looks for sun.',
              every: '1h',
              offers: 'ask',
              check: async () => ({ found: [] }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: {} },
      home: '/home',
    })
    const [rain, sun] = host.watches()
    expect(rain?.wokenBy).toEqual({ tools: ['weather_ping'], events: ['task_done'] })
    expect(sun && 'wokenBy' in sun).toBe(false)
  })
})

describe('which projects a gate holds', () => {
  const gate = { ...offer('done-gate.finished'), gates: true }
  const on = (project: string, watch: string, paused = false) => ({
    project,
    paused,
    does: { kind: 'watch', watch },
  })

  it('is a project whose schedule of a declared gate is on, and nothing where it cannot look', () => {
    const gated = gatedOf(
      [gate, offer('jev.review')],
      [
        on('shop', 'done-gate.finished'),
        on('paused', 'done-gate.finished', true),
        on('other', 'jev.review'),
      ],
    )
    expect(['shop', 'paused', 'other', 'none'].map(gated)).toEqual(['done-gate', null, null, null])
    // Needs setting up, or off: a gate that cannot look holds nothing.
    const broken = gatedOf(
      [{ ...gate, problem: 'needs setup' }],
      [on('shop', 'done-gate.finished')],
    )
    expect(broken('shop')).toBeNull()
    // Read off what it declares, never its name.
    expect(
      gatedOf([offer('done-gate.finished')], [on('shop', 'done-gate.finished')])('shop'),
    ).toBeNull()
  })
})
