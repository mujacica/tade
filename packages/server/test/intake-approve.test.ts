import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { socketPath } from '../src/home.ts'
import { type HeldIntake, Server } from '../src/server.ts'
import { ask } from '../src/socket.ts'

// A request from outside is approved, refused or tried again at the server,
// over its own socket (`tade server intake approve|refuse|retry`): it reaches
// whichever Tade holds intake, says so where none does, and takes nothing it
// was not asked for.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

async function opened() {
  const home = tmp('tade-server-')
  const server = await Server.open({ home, journal: { batch: { events: 64, ms: 1 } } })
  running.push(server)
  return { home, server }
}

/** Every act answered by recording what it was asked, and one sentence. */
function recording(asked: unknown[]): HeldIntake {
  return {
    read: async () => ({ rows: [], grants: {}, titles: {} }),
    approve: async (one) => {
      asked.push({ approve: one })
      return { said: 'approved', tasks: ['fix-1'] }
    },
    refuse: async (one) => {
      asked.push({ refuse: one })
      return { said: 'refused', tasks: ['fix-1'] }
    },
    retry: async (one) => {
      asked.push({ retry: one })
      return { said: 'taken in again', tasks: ['fix-1'] }
    },
  }
}

it('hands the request to the Tade that holds intake, and says so where none does', async () => {
  const { home, server } = await opened()
  const path = socketPath(home)
  await expect(
    ask(path, { op: 'intake-approve', ask: { item: 'github:acme/app#1' } }),
  ).rejects.toThrow(/no Tade is holding this server’s intake/)
  await expect(
    ask(path, { op: 'intake-refuse', ask: { item: 'github:acme/app#1' } }),
  ).rejects.toThrow(/no Tade is holding this server’s intake/)
  await expect(
    ask(path, { op: 'intake-retry', ask: { item: 'github:acme/app#1' } }),
  ).rejects.toThrow(/no Tade is holding this server’s intake/)

  const asked: unknown[] = []
  const unheld = server.holdIntake(recording(asked))
  const answered = await ask(path, {
    op: 'intake-approve',
    ask: { item: 'github:acme/app#1', start: true },
  })
  expect(answered).toMatchObject({ ok: true, said: 'approved', tasks: ['fix-1'] })
  await ask(path, { op: 'intake-approve', ask: { item: 'github:acme/app#2' } })
  expect(asked).toEqual([
    { approve: { item: 'github:acme/app#1', start: true } },
    { approve: { item: 'github:acme/app#2', start: false } },
  ])

  // A refusal inside the Tade comes back as the refusal, not as success.
  unheld()
  server.holdIntake({
    ...recording([]),
    approve: async () => {
      throw new Error('surfaces.intake.enabled is off: nothing would start')
    },
  })
  await expect(
    ask(path, { op: 'intake-approve', ask: { item: 'github:acme/app#1' } }),
  ).rejects.toThrow(/surfaces\.intake\.enabled is off/)
})

it('refuses and retries through the same Tade, the reason trimmed and an empty one none', async () => {
  const { home, server } = await opened()
  const path = socketPath(home)
  const asked: unknown[] = []
  server.holdIntake(recording(asked))

  const refused = await ask(path, {
    op: 'intake-refuse',
    ask: { item: 'github:acme/app#1', why: '  not this week  ' },
  })
  expect(refused).toMatchObject({ ok: true, said: 'refused' })
  await ask(path, { op: 'intake-refuse', ask: { item: 'github:acme/app#2', why: '   ' } })
  await ask(path, { op: 'intake-refuse', ask: { item: 'github:acme/app#3' } })
  const retried = await ask(path, { op: 'intake-retry', ask: { item: 'linear:req-1' } })
  expect(retried).toMatchObject({ ok: true, said: 'taken in again' })
  expect(asked).toEqual([
    { refuse: { item: 'github:acme/app#1', why: 'not this week' } },
    { refuse: { item: 'github:acme/app#2', why: null } },
    { refuse: { item: 'github:acme/app#3', why: null } },
    { retry: { item: 'linear:req-1' } },
  ])

  // Nothing past what each act takes: a retry carries no reason, a refusal no start.
  await expect(
    ask(path, { op: 'intake-retry', ask: { item: 'linear:req-1', why: 'x' } } as never),
  ).rejects.toThrow()
  await expect(
    ask(path, { op: 'intake-refuse', ask: { item: 'linear:req-1', start: true } } as never),
  ).rejects.toThrow()
  expect(asked).toHaveLength(4)
})
