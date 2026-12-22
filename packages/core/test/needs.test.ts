import { describe, expect, it } from 'vitest'
import { LABEL as MACHINE_LABEL } from '../src/machine-labels.ts'
import { LABEL, needsOf, needsProblem, needsUnmetHere, unmetBy } from '../src/needs.ts'
import {
  type Queued,
  type QueueFacts,
  queueStanding,
  queueStateOf,
  readyToStart,
} from '../src/queue.ts'
import { place } from '../src/router.ts'

describe('what a task needs of a machine', () => {
  it('is spelled as machines spell their labels, and a colon is refused with the dash it meant', () => {
    expect(LABEL).toBe(MACHINE_LABEL)
    expect(needsProblem(['os-macos', 'arch-arm64', 'xcode'])).toBeNull()
    const said = needsProblem(['os:macos'])
    expect(said).toContain('"os:macos" is not a label')
    expect(said).toContain('os-macos')
    expect(needsProblem(['Xcode', 'gpu'])).toContain('"Xcode"')
    expect(needsProblem(Array.from({ length: 33 }, (_, i) => `l${i}`))).toContain('at most 32')
  })

  it('is kept trimmed and once each, in the order given', () => {
    expect(needsOf([' xcode', 'os-macos', 'xcode', ''])).toEqual(['xcode', 'os-macos'])
    expect(needsOf(undefined)).toEqual([])
  })

  it('says which labels a machine lacks, by name, and never guesses before its labels are known', () => {
    expect(unmetBy(['os-macos', 'xcode'], ['os-macos'])).toEqual(['xcode'])
    expect(needsUnmetHere([], 'vps', [])).toBeNull()
    expect(needsUnmetHere(['xcode'], 'mac', ['os-macos', 'xcode'])).toBeNull()
    expect(needsUnmetHere(['os-macos', 'xcode'], 'vps', ['os-linux'])).toBe(
      "it needs os-macos, xcode, and vps is not labelled os-macos, xcode: put it on a machine that is (tade_servers lists each machine's labels)",
    )
    expect(needsUnmetHere(['xcode'], 'mac', null)).toContain('has not been worked out yet')
  })
})

const NOW = 1_000_000_000

function queued(needs?: string[]): Queued {
  return {
    task: 'app/build-ios',
    project: 'app',
    parked: false,
    start: { after: [], prompt: 'build it', touches: [] },
    ...(needs ? { needs } : {}),
  }
}

function factsWith(labels: readonly string[]): QueueFacts {
  return {
    tasks: new Map(),
    finished: new Map(),
    events: [],
    now: NOW,
    unmet: (needs) => needsUnmetHere(needs, 'vps', labels),
  }
}

describe('queued work that needs a label', () => {
  it('is held with why where the machine lacks it, without a word written, and ready once it has it', () => {
    const item = queued(['xcode'])
    const linux = factsWith(['os-linux'])
    const held = queueStateOf(item, linux)
    expect(held).toEqual({
      kind: 'held',
      on: null,
      because: needsUnmetHere(['xcode'], 'vps', ['os-linux']),
    })
    expect(queueStanding(item, linux)).toEqual(held)
    expect(readyToStart([item], linux, new Map())).toEqual([])
    expect(queueStateOf(item, factsWith(['os-macos', 'xcode']))).toEqual({ kind: 'ready' })
    expect(readyToStart([item], factsWith(['xcode']), new Map())).toEqual([item.task])
  })

  it('holds nothing that needs nothing, and a start anyway makes no machine carry a label', () => {
    expect(queueStateOf(queued(), factsWith([]))).toEqual({ kind: 'ready' })
    const anyway: QueueFacts = {
      ...factsWith([]),
      events: [
        {
          seq: 1,
          ts: new Date(NOW).toISOString(),
          type: 'queue_changed',
          urgency: 'notable',
          task: 'app/build-ios',
          lane: null,
          run: null,
          detail: { change: 'start', by: 'you' },
        },
      ],
    }
    expect(queueStateOf(queued(['xcode']), anyway)).toMatchObject({ kind: 'held' })
  })

  it('on a server, waits with the router’s sentence naming each node and what it lacks', () => {
    const node = {
      device: 'd_linux',
      name: 'linux-1',
      heard: NOW,
      provider: {
        name: 'gvisor',
        boundary: 'userspace-kernel' as const,
        billing: 'own-hardware' as const,
      },
      labels: ['os-linux', 'arch-x64'],
      boxes: 0,
      maxBoxes: 4,
      load: 0,
      cpus: 8,
      memoryFree: 16 * 1024 ** 3,
      diskFree: 100 * 1024 ** 3,
      environments: [],
      mirrors: [],
      projects: [],
      draining: false,
    }
    const placed = place({ project: 'app', labels: ['xcode'] }, [node], NOW)
    expect(placed.device).toBeNull()
    expect(placed.why).toContain('linux-1 is not labelled xcode')
    const facts: QueueFacts = {
      ...factsWith([]),
      unmet: (needs) => {
        const at = place({ project: '', labels: needs }, [node], NOW)
        return at.device === null ? `it needs ${needs.join(', ')}, and ${at.why}` : null
      },
    }
    expect(queueStateOf(queued(['xcode']), facts)).toMatchObject({
      kind: 'held',
      because: expect.stringContaining('linux-1 is not labelled xcode'),
    })
    expect(queueStateOf(queued(['os-linux']), facts)).toEqual({ kind: 'ready' })
  })
})
