import { describe, expect, it } from 'vitest'
import { FRESH_MS, LOST_MS, lostOf, type NodeSeen, place } from '../src/router.ts'

const NOW = 1_000_000_000

function node(name: string, over: Partial<NodeSeen> = {}): NodeSeen {
  return {
    device: `d_${name}`,
    name,
    heard: NOW - 1_000,
    provider: { name: 'gvisor', boundary: 'userspace-kernel', billing: 'own-hardware' },
    labels: [],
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
    ...over,
  }
}

describe('place', () => {
  it('says no node is linked where none is', () => {
    expect(place({ project: 'p' }, [], NOW)).toEqual({ device: null, why: 'no node is linked' })
  })

  it('keeps a node out whose heartbeat is stale, draining, full, or walled too weakly — and names each', () => {
    const placed = place(
      { project: 'p', boundary: 'userspace-kernel', labels: ['gpu'] },
      [
        node('stale', { heard: NOW - FRESH_MS, labels: ['gpu'] }),
        node('drain', { draining: true, labels: ['gpu'] }),
        node('full', { boxes: 4, labels: ['gpu'] }),
        node('weak', {
          provider: { name: 'none', boundary: 'none', billing: 'own-hardware' },
          labels: ['gpu'],
        }),
        node('plain'),
      ],
      NOW,
    )
    expect(placed.device).toBeNull()
    expect(placed.why).toContain('stale has not reported for 30s')
    expect(placed.why).toContain('drain is draining')
    expect(placed.why).toContain('full is full (4 of 4 boxes)')
    expect(placed.why).toContain("weak's boxes are walled by none")
    expect(placed.why).toContain('plain is not labelled gpu')
  })

  it('prefers a warm environment, then a fresh mirror, then the least busy', () => {
    const nodes = [
      node('a', { load: 6 }),
      node('b', { mirrors: ['https://x/r.git'], load: 4 }),
      node('c', { environments: ['env1'], boxes: 3 }),
    ]
    expect(
      place({ project: 'p', environment: 'env1', repo: 'https://x/r.git' }, nodes, NOW),
    ).toMatchObject({
      device: 'd_c',
      why: 'c holds its environment built',
    })
    expect(place({ project: 'p', repo: 'https://x/r.git' }, nodes, NOW)).toMatchObject({
      device: 'd_b',
    })
    expect(place({ project: 'p' }, [node('a', { load: 6 }), node('z')], NOW)).toMatchObject({
      device: 'd_z',
    })
  })

  it('spreads a project across nodes equally busy', () => {
    const nodes = [node('a', { projects: ['p'] }), node('b', { projects: ['q'] })]
    // Each holds one box of four: equally busy; b holds none of p's.
    expect(
      place(
        { project: 'p' },
        nodes.map((n) => ({ ...n, boxes: 1 })),
        NOW,
      ),
    ).toMatchObject({
      device: 'd_b',
    })
  })

  it('bursts to a hosted node only when allowed, every own node is unfit, and the budget has money', () => {
    const hosted = node('cloud', {
      provider: { name: 'hosted', boundary: 'vm', billing: 'active-cpu' },
    })
    const own = node('home')
    // An own node that fits always wins, burst or not.
    expect(
      place({ project: 'p', burst: { allowed: true, leftUsd: 50 } }, [hosted, own], NOW),
    ).toMatchObject({ device: 'd_home', hosted: false })
    const full = node('home', { boxes: 4 })
    expect(place({ project: 'p' }, [hosted, full], NOW).why).toContain('nodes.burst.allowed')
    expect(
      place({ project: 'p', burst: { allowed: true, leftUsd: 0 } }, [hosted, full], NOW).why,
    ).toContain('burst budget for this month is spent')
    expect(
      place({ project: 'p', burst: { allowed: true, leftUsd: null } }, [hosted, full], NOW).why,
    ).toContain('cannot say')
    expect(
      place({ project: 'p', burst: { allowed: true, leftUsd: 5 } }, [hosted, full], NOW),
    ).toMatchObject({
      device: 'd_cloud',
      hosted: true,
    })
  })

  it('places the same reports the same way every time', () => {
    const nodes = [node('b'), node('a'), node('c')]
    const once = place({ project: 'p' }, nodes, NOW)
    expect(place({ project: 'p' }, [...nodes].reverse(), NOW)).toEqual(once)
    expect(once).toMatchObject({ device: 'd_a' })
  })
})

describe('lostOf', () => {
  it('is the nodes silent for a minute or more', () => {
    const nodes = [
      node('fresh'),
      node('quiet', { heard: NOW - LOST_MS + 1 }),
      node('gone', { heard: NOW - LOST_MS }),
    ]
    expect(lostOf(nodes, NOW).map((n) => n.name)).toEqual(['gone'])
  })
})
