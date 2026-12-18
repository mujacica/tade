import { request } from 'node:http'
import { ActivityOutSchema } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { COOKIE, closeAll, type Machine, machine, paired } from './away-harness.ts'

// An agent's moments alone, from away: what its Timeline reads. The newest out
// of what the window holds, and the stretch before a cursor out of the whole
// journal — so everything that happened to a task can be read on the phone,
// back to its making — and neither ever makes the window read its screen or
// its conversation.
//
// **Real listener, real workbench, real journal**; the one stand-in is the
// driver's capture, counted, as `away-lanes.test.ts` does.

afterEach(closeAll)

/** A window whose capture is counted, with one device paired. */
async function ready(): Promise<Machine & { reads: string[] }> {
  const one = await machine()
  one.running(one.task)
  await paired(one.home, one.port)
  const reads: string[] = []
  ;(one.client as unknown as { capture: (lane: string) => Promise<string> }).capture = (lane) => {
    reads.push(lane)
    return Promise.resolve('')
  }
  await one.away.open()
  return Object.assign(one, { reads })
}

/** One `GET`, with everything the guard asks of a read on it. */
function get(port: number, path: string): Promise<{ status: number; body: unknown }> {
  return new Promise((done, failed) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'GET',
        headers: { host: `127.0.0.1:${port}`, cookie: COOKIE, 'sec-fetch-site': 'same-origin' },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          done({ status: res.statusCode ?? 0, body: JSON.parse(text) as unknown })
        })
      },
    )
    req.on('error', failed)
    req.end()
  })
}

const settle = () => new Promise<void>((done) => setImmediate(done))

describe('an agent’s moments alone, from away', () => {
  it('are answered with nothing of its screen or conversation, and make the window read neither', async () => {
    const one = await ready()
    const answer = await get(one.port, `/api/agent/${one.task}?only=activity`)
    expect(answer.status).toBe(200)
    const out = ActivityOutSchema.parse(answer.body)
    expect(out).toMatchObject({ task: one.task, here: true, unread: null })
    expect(Object.keys(answer.body as object).sort()).toEqual(
      ['activity', 'earlier', 'here', 'task', 'unread', 'v'].sort(),
    )
    // Asking for its moments is not looking at its lane.
    one.away.beat()
    await settle()
    expect(one.reads).toEqual([])
  })

  it('read back to its making out of the whole journal, a page at a time', async () => {
    const one = await ready()
    const ours: number[] = []
    for (let n = 0; n < 45; n += 1) {
      const line = await one.client.log.append({
        type: 'tool_call',
        task: one.task,
        detail: { tool: 'Bash', input: { command: 'cat /Users/testperson/secret' } },
      })
      ours.push(line.seq)
      // Lines about something else between them, which a page never counts.
      await one.client.log.append({ type: 'tool_call', task: 'app/other', detail: { tool: 'X' } })
    }
    const past = String((ours.at(-1) ?? 0) + 2)
    const first = await get(one.port, `/api/agent/${one.task}?before=${past}`)
    expect(first.status).toBe(200)
    const page = ActivityOutSchema.parse(first.body)
    expect(page.activity).toHaveLength(40)
    expect(page.activity.map((one) => one.id)).toEqual(
      ours
        .slice(-40)
        .reverse()
        .map((seq) => String(seq)),
    )
    expect(page.activity[0]?.said).toBe('used Bash')
    expect(JSON.stringify(first.body)).not.toContain('testperson')
    expect(page.earlier).toBe(String(ours[5]))

    const rest = ActivityOutSchema.parse(
      (await get(one.port, `/api/agent/${one.task}?before=${page.earlier}`)).body,
    )
    // The five before, and everything before them down to its making.
    expect(rest.activity.slice(0, 5).map((one) => one.id)).toEqual(
      ours
        .slice(0, 5)
        .reverse()
        .map((seq) => String(seq)),
    )
    expect(rest.activity.at(-1)?.kind).toBe('made')
    expect(rest.earlier).toBeNull()
    one.away.beat()
    await settle()
    expect(one.reads).toEqual([])
  })

  it('refuse a cursor that is not one, and read nothing for a task that is not here', async () => {
    const one = await ready()
    expect((await get(one.port, `/api/agent/${one.task}?before=..%2F1`)).status).toBe(400)
    const gone = await get(one.port, '/api/agent/elsewhere/anything?before=10')
    expect(gone.status).toBe(200)
    expect(gone.body).toMatchObject({ here: false, activity: [], earlier: null })
  })
})
