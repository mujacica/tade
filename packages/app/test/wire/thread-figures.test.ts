import { ConfigSchema } from '@tade/core'
import type { LaneRecord } from '@tade/workbench/registry'
import { describe, expect, it } from 'vitest'
import { threadFigures } from '../../src/wire/thread-figures.ts'

// What the Threads place's chips and rows say beside the fold: each topic's and
// channel's model, a draft's, and how each running topic agent stands — read off
// the registry's lanes and whether each is in a turn, never guessed.

const model = (label: string) => ({
  asked: null,
  model: null,
  label,
  account: null,
  thinking: null,
  from: 'default' as const,
  pending: false,
})

const lane = (id: string, alive = true) =>
  ({
    id,
    alive,
    spec: { cwd: '/Users/me' },
    harness: 'durable',
    startedAt: 1,
    openedAt: 1,
  }) as unknown as LaneRecord

describe('thread figures', () => {
  it('says each topic’s model and its channel’s, never a task thread’s, and the draft’s', () => {
    const got = threadFigures(
      { lanes: () => [], turnOf: () => 'unknown' },
      ConfigSchema.parse({}),
      { modelOf: (one) => model(`for ${one.key}`), channelModel: (c) => model(`in ${c}`) },
      {
        threads: [
          { key: 'topic:k7f2', home: 'channel:general' },
          { key: 'task:tade/fix', home: 'channel:general' },
        ] as never,
      },
      ['channel:general'],
      'small\0channel:general',
    )
    expect(got.models.get('topic:k7f2')?.label).toBe('for topic:k7f2')
    expect(got.models.has('task:tade/fix')).toBe(false)
    expect(got.models.get('channel:general')?.label).toBe('in channel:general')
    // A draft's chosen size is what it says it runs on.
    expect(got.models.get('draft')?.from).toBe('thread')
  })

  it('says a running topic agent is working in a turn and idle between, and nothing of a dead lane', () => {
    const got = threadFigures(
      {
        lanes: () => [
          lane('here/k7f2/agent'),
          lane('here/d15c/agent'),
          lane('here/o1d0/agent', false),
        ],
        turnOf: (run) => (run === 'here/k7f2/agent' ? 'running' : 'idle'),
      },
      ConfigSchema.parse({}),
      { modelOf: () => null, channelModel: (c) => model(c) },
      { threads: [] },
      [],
      null,
    )
    expect(Object.fromEntries(got.agents)).toEqual({
      'topic:k7f2': 'working',
      'topic:d15c': 'idle',
    })
    expect(got.models.has('draft')).toBe(false)
  })
})
