import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { socketPath } from '../src/home.ts'
import { Server } from '../src/server.ts'
import { ask } from '../src/socket.ts'

// A request from outside is approved at the server, over its own socket
// (`tade server intake approve`): it reaches whichever Tade holds intake, says
// so where none does, and takes nothing it was not asked for.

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

it('hands the request to the Tade that holds intake, and says so where none does', async () => {
  const { home, server } = await opened()
  const path = socketPath(home)
  await expect(
    ask(path, { op: 'intake-approve', ask: { item: 'github:acme/app#1' } }),
  ).rejects.toThrow(/no Tade is holding this server’s intake/)

  const asked: unknown[] = []
  const unheld = server.holdIntake(async (one) => {
    asked.push(one)
    return { said: 'approved', tasks: ['fix-1'] }
  })
  const answered = await ask(path, {
    op: 'intake-approve',
    ask: { item: 'github:acme/app#1', start: true },
  })
  expect(answered).toMatchObject({ ok: true, said: 'approved', tasks: ['fix-1'] })
  await ask(path, { op: 'intake-approve', ask: { item: 'github:acme/app#2' } })
  expect(asked).toEqual([
    { item: 'github:acme/app#1', start: true },
    { item: 'github:acme/app#2', start: false },
  ])

  // A refusal inside the Tade comes back as the refusal, not as success.
  unheld()
  server.holdIntake(async () => {
    throw new Error('surfaces.intake.enabled is off: nothing would start')
  })
  await expect(
    ask(path, { op: 'intake-approve', ask: { item: 'github:acme/app#1' } }),
  ).rejects.toThrow(/surfaces\.intake\.enabled is off/)
})
