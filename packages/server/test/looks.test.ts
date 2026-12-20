import type { PeekNow } from '@tade/protocol/peek'
import type { ProjectStanding } from '@tade/protocol/standing'
import { describe, expect, it } from 'vitest'
import { mayRead } from '../src/grants.ts'
import type { People } from '../src/home.ts'
import { Looks, notYours } from '../src/looks.ts'

// A user's Tade on the server reads the server's projects, every one of them,
// so a device's look and peek are held to its person's grants here, before
// their Tade is asked anything about a project restricted to others.

const PEOPLE: People = {
  users: [
    { id: 'u_1', role: 'owner' },
    { id: 'u_3', role: 'member' },
    { id: 'u_6', role: 'member' },
  ],
  grants: { projects: { pay: { u_6: 'read' } } },
}

const standing = (project: string): ProjectStanding => ({
  project,
  queued: [],
  queuedMore: 0,
  schedules: [],
  schedulesMore: 0,
  checks: null,
  checksSaid: 'its checks could not be read there',
})

const peeked = (project: string): PeekNow => ({
  project,
  task: null,
  where: null,
  base: null,
  changes: null,
  changesMore: 0,
  files: null,
  filesMore: 0,
  marks: {},
  notes: [{ text: 'refunds go out on fridays', cut: 0, at: '2026-12-13T09:00:00.000Z' }],
  notesMore: 0,
  retired: [],
  retiredMore: 0,
  unread: null,
})

/** Looks for every user, each Tade counting what it was asked. */
function held(mode: 'team' | 'personal') {
  const asked: string[] = []
  const looks = new Looks({ mayRead: (user, project) => mayRead(PEOPLE, mode, user, project) })
  for (const user of ['u_1', 'u_3', 'u_6']) {
    looks.hold(user, async (project) => {
      asked.push(`${user} look ${project}`)
      return standing(project)
    })
    looks.holdPeek(user, async (ask) => {
      asked.push(`${user} peek ${ask.project}`)
      return peeked(ask.project)
    })
  }
  return { looks, asked }
}

describe('a look and a peek at a project', () => {
  it('are refused to a member a restricted project does not name, and their Tade is never asked', async () => {
    const { looks, asked } = held('team')
    expect(await looks.look('u_3', 'pay')).toBe(notYours('pay'))
    expect(await looks.peek('u_3', { project: 'pay', task: null, open: null })).toBe(
      notYours('pay'),
    )
    expect(asked).toEqual([])
  })

  it('are answered for whom a restricted project names, its owner, and a project nobody restricted', async () => {
    const { looks, asked } = held('team')
    expect(await looks.look('u_6', 'pay')).toMatchObject({ project: 'pay' })
    expect(await looks.peek('u_6', { project: 'pay', task: null, open: null })).toMatchObject({
      project: 'pay',
    })
    expect(await looks.look('u_1', 'pay')).toMatchObject({ project: 'pay' })
    expect(await looks.look('u_3', 'web')).toMatchObject({ project: 'web' })
    expect(asked).toEqual(['u_6 look pay', 'u_6 peek pay', 'u_1 look pay', 'u_3 look web'])
  })

  it('are refused to somebody who does not use the server', async () => {
    const { looks } = held('personal')
    expect(await looks.look('u_3', 'web')).toBe(notYours('web'))
    expect(await looks.look('u_1', 'pay')).toMatchObject({ project: 'pay' })
  })
})
