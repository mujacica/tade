import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { taskDir } from '@tade/core/home'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { socketPath, userDir } from '../src/home.ts'
import { Server } from '../src/server.ts'
import { ask } from '../src/socket.ts'

// Export, erasure, retention and the audit (design §6.3, §13.1), against a
// real server and its real journal: what is one person's is written out whole,
// erased only once they are taken off, and every act is in the audit with who
// did it — the chain still walking to what each segment says.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

const SECRET = 'the payments key rotates on fridays'

async function team(socket = false) {
  const home = tmp('tade-server-records-')
  const server = await Server.open({
    home,
    socket,
    journal: { batch: { events: 64, ms: 1 } },
  })
  running.push(server)
  await server.team.setMode('u_1', 'team')
  const bea = await server.team.accept(
    (await server.team.invite('u_1', { role: 'member' })).secret,
    { name: 'Bea', email: 'bea@example.test' },
  )
  // What is Bea's: what she said, a thread she began a task with, the task, its thread, her notes.
  await server.append({
    type: 'said',
    actor: bea.id,
    for: bea.id,
    detail: { text: SECRET, conversation: `orchestrator:${bea.id}` },
  })
  await server.append({
    type: 'said',
    actor: 'u_1',
    for: 'u_1',
    detail: { text: 'the owner’s own words', conversation: 'orchestrator:u_1' },
  })
  await server.append({
    type: 'conversation_attached',
    actor: 'integration:slack',
    for: bea.id,
    task: 'pay/rotate',
    detail: { integration: 'slack', place: 'C1', thread: '1.2', intent: SECRET },
  })
  const dir = taskDir(home, 'pay/rotate')
  mkdirSync(join(dir, 'sessions'), { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    `id: pay/rotate\nproject: pay\nintent_spoken: ${SECRET}\ncreated: 2026-12-10T08:00:00.000Z\nparked: false\nfor: ${bea.id}\n`,
  )
  writeFileSync(join(dir, 'sessions', 'agent.jsonl'), '{"turn":1}\n')
  writeFileSync(
    join(dir, 'thread.jsonl'),
    `${JSON.stringify({ n: 1, at: 'x', author: bea.id, surface: 'slack', text: SECRET })}\n${JSON.stringify({ n: 2, at: 'x', author: 'u_1', surface: 'slack', text: 'on it' })}\n`,
  )
  mkdirSync(userDir(home, bea.id), { recursive: true })
  writeFileSync(join(userDir(home, bea.id), 'memory.jsonl'), `{"text":"${SECRET}"}\n`)
  return { home, server, bea: bea.id }
}

it('writes out everything of one person’s, and erases them only once they are taken off', async () => {
  const { home, server, bea } = await team()

  const out = join(tmp('tade-export-'), 'bea')
  const exported = await server.exportUser('u_1', bea, out)
  expect(exported.lines).toBeGreaterThanOrEqual(3)
  expect(JSON.parse(readFileSync(join(out, 'person.json'), 'utf8'))).toMatchObject({
    id: bea,
    name: 'Bea',
  })
  expect(readFileSync(join(out, 'journal.jsonl'), 'utf8')).toContain(SECRET)
  expect(readFileSync(join(out, 'users', bea, 'memory.jsonl'), 'utf8')).toContain(SECRET)
  expect(readFileSync(join(out, 'tasks', 'pay', 'rotate', 'task.yaml'), 'utf8')).toContain(SECRET)
  // A member exports their own, never anybody else's; a folder with something in it is refused.
  await expect(server.exportUser(bea, 'u_1', join(tmp('tade-export-'), 'x'))).rejects.toThrow(
    /may not export anybody else/,
  )
  await expect(server.exportUser('u_1', bea, out)).rejects.toThrow(/is not empty/)

  // Still using the server, they are not erased; nor by themselves; nor the owner.
  await expect(server.erase('u_1', bea)).rejects.toThrow(/take them off first/)
  await server.team.disable('u_1', bea)
  await expect(server.erase(bea, bea)).rejects.toThrow(/may not erase|erases themselves/)
  await expect(server.erase('u_1', 'u_1')).rejects.toThrow(/erases themselves|never erased/)

  const epoch = server.identity.epoch.id
  const erased = await server.erase('u_1', bea)
  expect(erased).toMatchObject({ blanked: 2, messages: 1, tasks: 1, folder: true })
  expect(server.identity.epoch.id).not.toBe(epoch)

  // Their words are nowhere in the journal, their tasks or their folder; everybody else's stand.
  const said = await server.journal.read({ types: ['said', 'conversation_attached'] })
  expect(JSON.stringify(said)).not.toContain(SECRET)
  expect(JSON.stringify(said)).toContain('the owner’s own words')
  for (const name of server.journal.segments.map((one) => String(one.n).padStart(6, '0')))
    if (existsSync(join(server.journal.dir, `${name}.jsonl`)))
      expect(readFileSync(join(server.journal.dir, `${name}.jsonl`), 'utf8')).not.toContain(SECRET)
  const dir = taskDir(home, 'pay/rotate')
  expect(readFileSync(join(dir, 'task.yaml'), 'utf8')).not.toContain(SECRET)
  expect(readFileSync(join(dir, 'thread.jsonl'), 'utf8')).not.toContain(SECRET)
  expect(readFileSync(join(dir, 'thread.jsonl'), 'utf8')).toContain('on it')
  expect(existsSync(userDir(home, bea))).toBe(false)
  expect(server.users.users.map((one) => one.id)).toEqual(['u_1'])
  expect(readFileSync(join(home, 'people.yaml'), 'utf8')).not.toContain('Bea')

  // The chain still walks to what every segment says, and the audit names who did what.
  expect((await server.verifyChain()).wrong).toEqual([])
  const audit = await server.audit({ user: bea })
  expect(audit.map((one) => one.type)).toEqual(
    expect.arrayContaining(['user_joined', 'user_exported', 'user_disabled', 'user_erased']),
  )
  const record = audit.find((one) => one.type === 'user_erased')!
  expect(record.actor).toBe('u_1')
  expect(record.what).toMatch(/2 lines blanked/)
  expect(JSON.stringify(audit)).not.toContain(SECRET)
})

it('drops a torn thread line of theirs no reader could read, says so, and leaves anybody else’s', async () => {
  const { home, server, bea } = await team()
  const dir = taskDir(home, 'pay/rotate')
  const whole = readFileSync(join(dir, 'thread.jsonl'), 'utf8')
  // A crash mid-append leaves a line cut short: Bea's, and one of the owner's.
  const hers = JSON.stringify({ n: 3, at: 'x', author: bea, surface: 'slack', text: SECRET })
  const owners = JSON.stringify({ n: 4, at: 'x', author: 'u_1', surface: 'slack', text: 'mine' })
  writeFileSync(
    join(dir, 'thread.jsonl'),
    `${whole}${hers.slice(0, -10)}\n${owners.slice(0, -3)}\n`,
  )
  await server.team.disable('u_1', bea)
  const erased = await server.erase('u_1', bea)
  expect(erased).toMatchObject({ messages: 1, torn: 1 })
  const after = readFileSync(join(dir, 'thread.jsonl'), 'utf8')
  expect(after).not.toContain(SECRET.slice(0, 20))
  expect(after).toContain('on it')
  expect(after).toContain(owners.slice(0, -3))
})

it('says the new epoch to whoever asks after an erasure, not the one it opened with', async () => {
  const { home, server, bea } = await team(true)
  const before = await ask(socketPath(home), { op: 'hello' })
  expect(before).toMatchObject({ epoch: server.identity.epoch })
  await server.team.disable('u_1', bea)
  await server.erase('u_1', bea)
  const after = await ask(socketPath(home), { op: 'hello' })
  expect(after).toMatchObject({
    ok: true,
    server: server.identity.id,
    epoch: server.identity.epoch,
  })
  expect(after).not.toMatchObject({ epoch: (before as { epoch: unknown }).epoch })
})

it('erases nobody on a personal server', async () => {
  const home = tmp('tade-server-records-')
  const server = await Server.open({ home, socket: false })
  running.push(server)
  await expect(server.erase('u_1', 'u_2')).rejects.toThrow(/a team’s/)
})

it('lets go of a finished task’s transcripts once keep_days are over, and says so once', async () => {
  const { home, server } = await team()
  await server.append({ type: 'task_done', task: 'pay/rotate', detail: {} })
  const dir = taskDir(home, 'pay/rotate')
  const now = Date.now()
  // Not yet: finished minutes ago.
  expect(await server.sweepRetention(now)).toEqual({ tasks: 0, files: 0 })
  expect(existsSync(join(dir, 'sessions'))).toBe(true)
  // Ninety-one days on (the default is 90), its words go and its file stays.
  const later = now + 91 * 24 * 60 * 60_000
  expect(await server.sweepRetention(later)).toEqual({ tasks: 1, files: 2 })
  expect(existsSync(join(dir, 'sessions'))).toBe(false)
  expect(existsSync(join(dir, 'thread.jsonl'))).toBe(false)
  expect(existsSync(join(dir, 'task.yaml'))).toBe(true)
  expect(await server.sweepRetention(later)).toEqual({ tasks: 0, files: 0 })
  const swept = await server.journal.read({ types: ['retention_swept'] })
  expect(swept).toHaveLength(1)
  expect(swept[0]!.detail).toMatchObject({ tasks: 1, files: 2, keep_days: 90 })
  // A shorter clock, set in the config, is read at the next sweep.
  writeFileSync(join(home, 'config.yaml'), 'transcripts:\n  keep_days: 1\n')
  await server.append({ type: 'task_done', task: 'pay/other', detail: {} })
  mkdirSync(join(taskDir(home, 'pay/other'), 'sessions'), { recursive: true })
  expect(await server.sweepRetention(now + 2 * 24 * 60 * 60_000)).toEqual({ tasks: 1, files: 1 })
})
