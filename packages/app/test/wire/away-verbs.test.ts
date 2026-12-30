import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { taskDir } from '@tade/core'
import { readTaskFile } from '@tade/workbench'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { leftAlone } from '../../src/wire/queue.ts'
import {
  act,
  ask,
  closeAll,
  KEY,
  type Machine,
  type MachineOptions,
  machine,
  paired,
  parkedIn,
  revOf,
  rowOf,
  waitFor,
} from './away-harness.ts'
import { delivered } from './away-intake.ts'

// The verbs beyond park, each all the way through a real listener.
//
// **What these are about is the half a unit test cannot say.** That the
// revision a phone echoes back is the value the projection put on the row;
// that the door each verb goes through is the thing that makes it safe at the
// moment of the write; that a refusal says what is true *now*; and that every
// one of them is in the journal under the device that asked. `away-harness.ts`
// says what is real here and what stands in.
//
// The shape of every test is the shape of the act: read the row the page would
// have read, send what it would have sent, and look at what moved — the task
// file, the journal — rather than at what the answer said about itself.

afterEach(closeAll)

/** A machine listening, with a device paired. */
async function ready(over: MachineOptions = {}): Promise<Machine> {
  const one = await machine(over)
  await paired(one.home, one.port)
  await one.away.open()
  return one
}

/** The four fields every body carries, for the task in view. */
function every(one: Machine, task = one.task) {
  return { task, was: revOf(one, task), key: KEY, rev: 0 }
}

/** Give a task the start condition queued work has in its own file. */
function asQueuedWork(home: string, task: string): void {
  const file = join(taskDir(home, task), 'task.yaml')
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}start:\n  after: []\n  prompt: do the thing\n  touches: []\n`,
  )
}

describe('answering what an agent is held on', () => {
  it('decides the approval it names, and never whichever one is waiting', async () => {
    const one = await ready()
    one.running(one.task)
    one.waiting(one.task, 'req-1', 'Bash')
    await one.refresh()

    const answer = await act(one.port, 'answer', {
      ...every(one),
      approval: 'req-1',
      allow: true,
    })
    expect(answer.status).toBe(200)
    expect(answer.body).toMatchObject({ did: true, said: 'allowed Bash' })
    expect(one.decided).toEqual([{ run: one.task, requestId: 'req-1', allow: true }])
  })

  it('tells the agent where a denial came from, and puts no words in anybody’s mouth', async () => {
    // `PermissionDecision.said` is *the exact words that decided it*, kept
    // verbatim in the ledger. A request from a phone has none, so the agent
    // gets Tade's own sentence naming the device and the ledger gets no
    // sentence at all.
    const one = await ready()
    one.running(one.task)
    one.waiting(one.task, 'req-1')
    await one.refresh()

    await act(one.port, 'answer', { ...every(one), approval: 'req-1', allow: false })
    expect(one.decided[0]?.allow).toBe(false)
    expect(one.decided[0]?.reason).toBe('denied from device 00112233445566aa')
    expect(one.decided[0]).not.toHaveProperty('said')
  })

  it('refuses an approval that has gone, with what is waiting now', async () => {
    // The commonest way a screen goes stale on a working agent: it finished
    // one call and is held on the next, which from a revision looks
    // identical. The id is what makes it exact.
    const one = await ready()
    one.running(one.task)
    one.waiting(one.task, 'req-1')
    await one.refresh()
    const drawn = every(one)
    // It finished that call and is held on the next one. From a revision the
    // two worlds are identical, which is exactly why the id is in the act.
    one.answered('req-1')
    one.waiting(one.task, 'req-2')
    one.decided.length = 0

    const answer = await act(one.port, 'answer', { ...drawn, approval: 'req-1', allow: true })
    expect(answer.status).toBe(409)
    expect(answer.body.error).toBe('gone')
    // Still an approval waiting, so the revision says so and the page redraws
    // the one that is actually there rather than insisting on the old one.
    expect(answer.body.rev).toBe(drawn.was)
    expect(one.decided).toEqual([])
  })

  it('refuses a screen drawn before anything was waiting', async () => {
    const one = await ready()
    one.running(one.task)
    await one.refresh()
    const drawn = every(one)
    one.waiting(one.task, 'req-1')
    await one.refresh()

    const answer = await act(one.port, 'answer', { ...drawn, approval: 'req-1', allow: true })
    expect(answer.status).toBe(409)
    expect(answer.body.error).toBe('gone')
    expect(one.decided).toEqual([])
  })
})

describe('answering what an agent put up in its own lane', () => {
  it('is no verb here: an older page’s reply is refused in words, and nothing is told', async () => {
    const one = await ready()
    one.running(one.task)
    await one.refresh()
    const row = rowOf(one, one.task)
    expect(row.can.map((one) => one.verb)).not.toContain('reply')
    expect(row.cannot.map((one) => one.verb)).not.toContain('reply')
    const answer = await act(one.port, 'reply', { ...every(one), asked: 'q1', picks: [[0]] })
    expect(answer.status).toBe(404)
    expect(answer.body.error).toBe('no_such')
    expect(one.told).toEqual([])
  })
})

describe('telling an agent something', () => {
  it('delivers the words as they were typed, and writes down only how many', async () => {
    const one = await ready()
    one.running(one.task)
    await one.refresh()
    const said = '  try the other migration\n\n    the nullable one  '

    const answer = await act(one.port, 'steer', { ...every(one), said })
    expect(answer.status).toBe(200)
    expect(one.told).toEqual([{ task: one.task, said }])

    // **`web_did` is the whole record, and there is no second one.** The
    // keyboard's own steer writes no line, so a remote one that did would make
    // `historyFrom` count a message from a phone and not the identical one
    // typed here — and the words stay in the conversation, where the agent
    // read them.
    expect(await one.client.events({ types: ['input'] })).toEqual([])
    const did = await waitFor(one.client, 'web_did')
    expect(did.at(-1)?.detail).toMatchObject({
      device: '00112233445566aa',
      tool: 'steer',
      why: 'done',
    })
    expect(JSON.stringify(did.at(-1)?.detail)).not.toContain('migration')
  })

  it('copies what a device handed over where its agent works from, tells it where, and sends a picture as one', async () => {
    const one = await ready({ talking: true })
    await one.away.open()
    one.running(one.task)
    await one.refresh()
    // A real PNG (a pixel), and a log: kept as `/api/ask/file` keeps a page's.
    const pixel = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    const shot = await ask(one.port, 'file', { name: 'shot.png', data: pixel.toString('base64') })
    const log = await ask(one.port, 'file', {
      name: 'build.log',
      data: Buffer.from('exit 1').toString('base64'),
    })
    expect([shot.status, log.status]).toEqual([200, 200])
    const answer = await act(one.port, 'steer', {
      ...every(one),
      said: 'what is wrong here?',
      files: [shot.body.id, log.body.id],
    })
    expect(answer.status).toBe(200)
    const folder = join(taskDir(one.home, one.task), 'attachments')
    const told = one.told.at(-1)
    // Its words first, as typed, then where each one is: Tade's folder, never the project's.
    expect(told?.said.startsWith('what is wrong here?\n\n')).toBe(true)
    expect(told?.said).toContain(folder)
    expect(told?.pictures).toBe(1)
    const named = readdirSync(folder)
    expect(named.some((name) => name.endsWith('-shot.png'))).toBe(true)
    expect(named.some((name) => name.endsWith('-build.log'))).toBe(true)
    // An id this machine never kept is refused before anything is said.
    await one.refresh()
    const gone = await act(one.port, 'steer', {
      ...every(one),
      key: 'second-key-0002',
      said: 'and this',
      files: ['f'.repeat(24)],
    })
    expect(gone.status).toBe(404)
    expect(one.told).toHaveLength(1)
  })

  it('carries `now` to its agent when the words are to be read now, and a plain steer without it', async () => {
    const one = await ready()
    one.running(one.task)
    await one.refresh()

    const now = await act(one.port, 'steer', { ...every(one), said: 'stop that', now: true })
    expect(now.status).toBe(200)
    // The same words without it, under a key of their own, are a plain steer.
    await one.refresh()
    const plain = await act(one.port, 'steer', {
      ...every(one),
      key: 'second-key-0002',
      said: 'stop that',
    })
    expect(plain.status).toBe(200)
    expect(one.told).toEqual([
      { task: one.task, said: 'stop that', now: true },
      { task: one.task, said: 'stop that' },
    ])
  })

  it('says a plain steer waits behind a long tool call, and how to have it read now', async () => {
    const since = Date.now() - 18 * 60_000
    const one = await ready({
      steering: async () => ({ tool: 'bash', about: 'pnpm check', since, at: Date.now() }),
    })
    one.running(one.task)
    await one.refresh()
    const got = await act(one.port, 'steer', { ...every(one), said: 'only run the gates in CI' })
    expect(got.status).toBe(200)
    // Never a bare "told": the person sees it is not read yet, what it waits for, and the way out.
    expect(String(got.body.said)).toContain('tool call running 18 min (pnpm check)')
    expect(String(got.body.said)).toContain('send it again with now')
  })

  it('hurries what its agent was told and has not read yet, and only where one is running', async () => {
    const one = await ready()
    const idle = await act(one.port, 'hurry', every(one))
    expect(idle.status).not.toBe(200)
    expect(one.hurried).toEqual([])
    one.running(one.task)
    await one.refresh()
    const got = await act(one.port, 'hurry', { ...every(one), key: 'second-key-0002' })
    expect(got.status).toBe(200)
    expect(one.hurried).toEqual([one.task])
    expect(one.told).toEqual([])
  })

  it('refuses where no agent is running, rather than typing at a lane', async () => {
    // **The line that keeps `steer` from becoming a way to start work.**
    // `steerAgent` falls back to typing at the lane when a channel has gone,
    // so a task with nothing running must be refused before it gets there.
    const one = await ready()
    await one.refresh()

    const answer = await act(one.port, 'steer', { ...every(one), said: 'go on then' })
    expect(answer.status).toBe(404)
    expect(answer.body.error).toBe('not_offered')
    expect(one.told).toEqual([])
  })

  it('refuses where the harness has no way to take one, in the harness’s own words', async () => {
    const one = await ready({ cannotSteer: true })
    await paired(one.home, one.port)
    one.running(one.task)
    await one.refresh()

    const answer = await act(one.port, 'steer', { ...every(one), said: 'go on then' })
    expect(answer.status).toBe(404)
    expect(one.told).toEqual([])
    // And the row says so, with the sentence, so no control was ever drawn.
    const row = rowOf(one, one.task)
    expect(row.can.map((each) => each.verb)).not.toContain('steer')
    expect(row.cannot.find((each) => each.verb === 'steer')?.why).toContain('no way to take')
  })

  it('refuses with what is true now when the agent goes between the look and the write', async () => {
    const one = await ready({
      steering: () => Promise.reject(new Error('no agent running on app/migration')),
    })
    one.running(one.task)
    await one.refresh()

    const answer = await act(one.port, 'steer', { ...every(one), said: 'go on then' })
    expect(answer.status).toBe(409)
    expect(answer.body.error).toBe('gone')
    expect(one.told).toEqual([])
  })
})

describe('a choice about queued work', () => {
  it('refuses a choice about work the queue has never heard of', async () => {
    // **The answer has to be the same as the row's.** `ableOn` already says
    // `cannot: queue` for anything with no `start` in its file; without the
    // check at the act the verb would write a `queue_changed` line about a
    // task the queue knows nothing about, which `choicesFor` would read back
    // the day somebody made it queued work.
    const one = await ready()
    await one.refresh()
    expect(rowOf(one, one.task).can.map((each) => each.verb)).not.toContain('queue')

    const answer = await act(one.port, 'queue', { ...every(one), change: 'pause' })
    expect(answer.status).toBe(404)
    expect(answer.body.error).toBe('not_offered')
    expect(await one.client.events({ types: ['queue_changed'] })).toEqual([])
  })

  it('writes the choice down and starts nothing', async () => {
    const one = await ready()
    one.queued(one.task)
    await one.refresh()

    const answer = await act(one.port, 'queue', { ...every(one), change: 'start' })
    expect(answer.status).toBe(200)
    expect(answer.body).toMatchObject({
      did: true,
      said: 'starts now, past its project’s limit if it must',
    })
    // A line in the journal, by the device, and **no agent**: what starts is
    // `readyToStart`'s decision on the window's own next pass.
    const lines = await one.client.events({ types: ['queue_changed'] })
    expect(lines.at(-1)?.detail).toMatchObject({
      change: 'start',
      by: 'device 00112233445566aa',
    })
    expect(await one.client.events({ types: ['run_started'] })).toEqual([])
    expect(await one.client.events({ types: ['queue_started'] })).toEqual([])
  })

  it('picks parked work up when a device starts it, and writes down that the device did', async () => {
    // `pickUpToStart` is the rule and this goes through it rather than keeping
    // a second copy. It used to refuse, so the start a phone offered on a
    // watch's parked work could only ever say no.
    const one = await ready()
    asQueuedWork(one.home, one.task)
    one.queued(one.task)
    await one.client.parkTask(one.task, true, { by: 'schedule:jev-mistakes-app' })
    await one.refresh()

    const answer = await act(one.port, 'queue', { ...every(one), change: 'start', size: 'large' })
    expect(answer.status).toBe(200)
    expect(answer.body).toMatchObject({
      did: true,
      said: 'picked up, and starts now, past its project’s limit if it must',
    })
    expect(await readTaskFile(one.home, one.task)).toMatchObject({ parked: false, size: 'large' })
    const lines = await one.client.events({ types: ['state_change', 'queue_changed'] })
    expect(lines.map((line) => [line.detail.state ?? line.detail.change, line.detail.by])).toEqual([
      ['parked', 'schedule:jev-mistakes-app'],
      ['resumed', 'device 00112233445566aa'],
      ['start', 'device 00112233445566aa'],
    ])
    // Still no agent from here: what starts is the window's next pass.
    expect(await one.client.events({ types: ['run_started'] })).toEqual([])
  })

  it('leaves parked work a device starts out of the window’s queue passes until both its lines are written', async () => {
    // Starting parked work is two lines, the park lifted and then the start
    // (`pickUpToStart`), and a pass whose look fell between them read it as
    // ready and nobody's choice and started it by its own rule. The queue's
    // own tool left it alone across both; a device's start did not.
    const one = await ready()
    asQueuedWork(one.home, one.task)
    one.queued(one.task)
    await one.client.parkTask(one.task, true, { by: 'schedule:jev-mistakes-app' })
    await one.refresh()
    const during: boolean[] = []
    const write = one.client.changeQueued.bind(one.client)
    vi.spyOn(one.client, 'changeQueued').mockImplementation((req) => {
      during.push(leftAlone(one.wire, one.task))
      return write(req)
    })

    const answer = await act(one.port, 'queue', { ...every(one), change: 'start' })
    expect(answer.status).toBe(200)
    expect(during).toEqual([true])
    expect(leftAlone(one.wire, one.task)).toBe(false)
    expect(parkedIn(one.home, one.task)).toBe(false)
  })

  it('starts work from outside the machine, which is the person approving it', async () => {
    const one = await ready({ intake: true })
    const task = await delivered(one)
    one.queued(task)
    await one.refresh()

    const answer = await act(one.port, 'queue', { ...every(one, task), change: 'start' })
    expect(answer.status).toBe(200)
    expect(parkedIn(one.home, task)).toBe(false)
  })

  it('puts one piece of work first without a device ever sending a list', async () => {
    // **An order is a list of task ids, which is the one shape a device never
    // sends**: the list is computed at the machine from the queue the window
    // already holds, through the queue's own `orderFirst`.
    const one = await ready()
    one.queued(one.task)
    await one.refresh()
    const answer = await act(one.port, 'queue', { ...every(one), change: 'first' })
    expect(answer.status).toBe(200)
    const lines = await one.client.events({ types: ['queue_changed'] })
    expect(lines.at(-1)?.detail).toMatchObject({
      change: 'order',
      order: [one.task],
      by: 'device 00112233445566aa',
    })
  })

  it('draws a queue control once it is queued work, and says so when it is not', async () => {
    const one = await ready()
    one.queued(one.task)
    await one.refresh()
    expect(rowOf(one, one.task).can.map((each) => each.verb)).toContain('queue')
  })
})

describe('marking work finished', () => {
  it('writes one `task_done`, by the device, and never as a rule', async () => {
    const one = await ready()
    await one.refresh()

    const answer = await act(one.port, 'done', {
      ...every(one),
      confirm: true,
      summary: 'the migration runs',
    })
    expect(answer.status).toBe(200)
    const lines = await one.client.events({ types: ['task_done'] })
    expect(lines).toHaveLength(1)
    expect(lines[0]?.detail).toMatchObject({
      by: 'device 00112233445566aa',
      summary: 'the migration runs',
    })
    // `rule` is Tade having seen a task's own rule met, and a tap is not that.
    expect(lines[0]?.detail.by).not.toBe('rule')
    expect(lines[0]?.detail).not.toHaveProperty('rule')
  })

  it('refuses a second one, read out of the journal at the act', async () => {
    // **The journal is this verb's whole safety at the moment of the write.**
    // A `task_done` line is what work waiting on this task waits for, so two
    // of them is two starts' worth of confusion. A different key, so nothing
    // about idempotency is doing the work.
    const one = await ready()
    await one.refresh()
    const drawn = every(one)
    expect((await act(one.port, 'done', { ...drawn, confirm: true })).status).toBe(200)

    const again = await act(one.port, 'done', { ...drawn, key: 'second0012345678', confirm: true })
    expect(again.status).toBe(409)
    expect(again.body.error).toBe('gone')
    expect(await one.client.events({ types: ['task_done'] })).toHaveLength(1)
  })

  it('marks a restarted agent finished from away and tade/1 after its turn ends without another `task_done`', async () => {
    // A reload opens the agent again (`run_started`), so an earlier finish is
    // not this run's finish. Its next turn ends without tade_done: the person
    // marking it is the first finish of this run, not a second one. Away's HTTP
    // route and the acting half a Tade Server holds for tade/1 share this door.
    const one = await ready()
    await one.client.log.append({
      type: 'task_done',
      task: one.task,
      detail: { by: 'agent', summary: 'the first run' },
    })
    await one.client.log.append({ type: 'run_started', task: one.task, run: 'r2', detail: {} })
    one.running(one.task)
    await one.client.log.append({
      type: 'turn_done',
      task: one.task,
      run: 'r2',
      detail: { status: 'ok' },
    })
    await one.refresh()

    const answer = await act(one.port, 'done', { ...every(one), confirm: true })
    expect(answer.status).toBe(200)
    let lines = await one.client.events({ types: ['task_done'], task: one.task })
    expect(lines).toHaveLength(2)
    expect(lines.at(-1)?.detail).toMatchObject({ by: 'device 00112233445566aa', summary: '' })

    // The same case on the next run, through the exact acting half `tade/1`
    // is handed (`Away.serverActing`), not a stand-in for its done method.
    await one.client.log.append({ type: 'run_started', task: one.task, run: 'r3', detail: {} })
    await one.client.log.append({
      type: 'turn_done',
      task: one.task,
      run: 'r3',
      detail: { status: 'ok' },
    })
    await one.refresh()
    const outcome = await one.away
      .serverActing()
      .done(
        { task: one.task, was: revOf(one, one.task), confirm: true, summary: '' },
        { how: 'remote', device: '00112233445566aa' },
      )
    expect(outcome).toMatchObject({ did: true, said: 'marked finished' })
    lines = await one.client.events({ types: ['task_done'], task: one.task })
    expect(lines).toHaveLength(3)
    expect(lines.at(-1)?.detail).toMatchObject({ by: 'device 00112233445566aa', summary: '' })
  })

  it('marks work finished whose checks are red, because the local door does too', async () => {
    // **Not a gate, deliberately.** Anyone can mark a task finished by hand
    // whatever its rule (`DONE_RULES`), and the keyboard's own door asks
    // nothing about checks — so a verb that refused here would be a gate Tade
    // does not have, invented in the one surface a person is furthest from
    // the work. What the page owes instead is the rollup *beside* the control,
    // which the row carries.
    const one = await ready()
    one.checked(one.task, 'fail')
    await one.refresh()
    expect(rowOf(one, one.task).checks).toMatchObject({ state: 'fail', failed: ['tests'] })
    expect(rowOf(one, one.task).can.map((each) => each.verb)).toContain('done')

    const answer = await act(one.port, 'done', { ...every(one), confirm: true })
    expect(answer.status).toBe(200)
    expect(await one.client.events({ types: ['task_done'] })).toHaveLength(1)
  })

  it('says `unknown` where nothing has looked, and never `pass` by omission', async () => {
    // A check nobody ran is not a check that passed, and the away view may not
    // start a look to find out. The row says `unknown`, which is first-class,
    // and marking work finished is still a person's to do.
    const one = await ready()
    await one.refresh()
    expect(rowOf(one, one.task).checks).toMatchObject({ state: 'unknown', failed: [] })
    const answer = await act(one.port, 'done', { ...every(one), confirm: true })
    expect(answer.status).toBe(200)
  })

  it('says so on the row once it is finished, rather than offering it again', async () => {
    const one = await ready()
    await one.refresh()
    await act(one.port, 'done', { ...every(one), confirm: true })
    await one.refresh()
    const row = rowOf(one, one.task)
    expect(row.finished).toBe(true)
    expect(row.can.map((each) => each.verb)).not.toContain('done')
    expect(row.cannot.find((each) => each.verb === 'done')?.why).toContain('already says')
  })
})

describe('what is written down whatever happened', () => {
  it('is a line per act, refusals included, under the device that asked', async () => {
    // **A refusal is the case the audit matters most in**: a device that
    // asked to change something and was not allowed to is exactly what a
    // person reading back needs to see.
    const one = await ready()
    await one.refresh()
    const answer = await act(one.port, 'rename', { ...every(one), was: 'o1.c9', title: 'any' })
    expect(answer.status).toBe(409)
    const did = await waitFor(one.client, 'web_did')
    expect(did.at(-1)?.detail).toMatchObject({
      device: '00112233445566aa',
      tool: 'rename',
      state: 'refused',
      why: 'gone',
    })
  })

  it('answers a repeat of one key with the first answer, and does nothing twice', async () => {
    const one = await ready()
    await one.refresh()
    const body = { ...every(one), title: 'the ledger migration' }
    const first = await act(one.port, 'rename', body)
    const again = await act(one.port, 'rename', body)
    expect(again.status).toBe(200)
    expect(again.body).toEqual(first.body)
    expect(await one.client.events({ types: ['task_named'], task: one.task })).toHaveLength(1)
  })

  it('refuses one key used for a different act', async () => {
    // A key is bound to the device, the verb, the target and the payload, so
    // the same key with different words is a `reused` and not a second rename.
    const one = await ready()
    await one.refresh()
    await act(one.port, 'rename', { ...every(one), title: 'the first name' })
    const other = await act(one.port, 'rename', { ...every(one), title: 'another name' })
    expect(other.status).toBe(409)
    expect(other.body.error).toBe('reused')
    expect(await one.client.events({ types: ['task_named'], task: one.task })).toHaveLength(1)
  })

  it('has no route for any verb while the setting is off', async () => {
    const one = await ready({ acting: false })
    await one.refresh()
    for (const verb of ['answer', 'steer', 'queue', 'done', 'rename']) {
      const answer = await act(one.port, verb, { ...every(one), confirm: true })
      expect(answer.status, verb).toBe(404)
    }
    expect(await one.client.events({ types: ['task_done'] })).toEqual([])
  })
})
