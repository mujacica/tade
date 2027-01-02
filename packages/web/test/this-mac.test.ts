import { describe, expect, it } from 'vitest'
import { NOTICE_CATEGORIES, postedOf } from '../src/noticed.ts'
import { surfaceOf, type WebConfig } from '../src/surface.ts'

// The Mac app's door on this machine (`surfaces.web.this_mac`, THREADS.md
// §6.3): with the away view off, the loopback listener alone — whatever the
// keys beside it say about a network, a tailnet, a public name or a trusted
// host — and with it on, nothing different. And the notice such a device posts
// itself (`postedOf`): the push's own notice, held to the frame's bounds.

const WIDE: WebConfig = {
  enabled: false,
  bind: 'lan',
  port: 7654,
  trusted_hosts: ['studio.yak-bebop.ts.net'],
  public: 'tade.example.com',
  network: true,
  passkey_hours: 12,
  acting: true,
  orchestrator: true,
  install: true,
  offline: true,
  push: true,
  push_details: true,
}

describe('this Mac’s loopback, with the away view off', () => {
  it('listens on loopback alone, at the port the app looks for', () => {
    const surface = surfaceOf({ ...WIDE, this_mac: true }, 'studio.local', 'studio.ts.net')
    expect(surface.enabled).toBe(true)
    expect(surface.bind).toBe('loopback')
    expect(surface.port).toBe(7654)
    expect(surface.network).toBeNull()
    expect(surface.tailnet).toBeNull()
    expect(surface.publicName).toBeNull()
    expect(surface.trustedHosts).toEqual([])
  })

  it('is nothing at all without it', () => {
    expect(surfaceOf(WIDE, 'studio.local', 'studio.ts.net').enabled).toBe(false)
    expect(surfaceOf({ ...WIDE, this_mac: false }).enabled).toBe(false)
  })

  it('changes nothing where the away view is on', () => {
    const on = { ...WIDE, enabled: true, bind: 'loopback' as const }
    expect(surfaceOf({ ...on, this_mac: true }, 'studio.local')).toEqual(
      surfaceOf(on, 'studio.local'),
    )
  })
})

describe('a notice a device posts itself', () => {
  it('is the push’s notice, named by the transition its category is', () => {
    for (const [happening, category] of Object.entries(NOTICE_CATEGORIES)) {
      const posted = postedOf({ title: 'Tade', body: 'Work moved', tag: 'tade', category })
      expect(posted.happening).toBe(happening)
      expect(posted.category).toBe(category)
      expect(posted.says).toBe('Work moved')
      expect(posted.opens).toBeUndefined()
      expect(posted.rev).toBeUndefined()
      expect(posted.thread).toBeUndefined()
    }
  })

  it('carries the thread a reply answers in, without a task address', () => {
    const reply = {
      title: 'Tade',
      body: '[Reply] Fan noise · #general: mds_stores…',
      tag: 'tade',
      category: 'replied' as const,
      thread: 'topic:fan-noise',
    }
    const posted = postedOf(reply)
    expect(posted).toMatchObject({
      happening: 'replied',
      category: 'replied',
      thread: 'topic:fan-noise',
    })
    expect(posted.opens).toBeUndefined()
    expect(posted.rev).toBeUndefined()
    expect(postedOf({ ...reply, thread: 'not-a-thread' }).thread).toBeUndefined()
  })

  it('carries a revision only beside the address it is of', () => {
    const named = { title: 'Tade', body: 'x', tag: 'tade', category: 'approval' as const }
    expect(postedOf({ ...named, opens: '/t/app/one', rev: 'r1' })).toMatchObject({
      opens: '/t/app/one',
      rev: 'r1',
    })
    expect(postedOf({ ...named, rev: 'r1' }).rev).toBeUndefined()
    const long = postedOf({ ...named, opens: `/t/${'a'.repeat(300)}`, rev: 'r1' })
    expect(long.opens).toBeUndefined()
    expect(long.rev).toBeUndefined()
  })
})
