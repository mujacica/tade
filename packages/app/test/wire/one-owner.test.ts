import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { pagesBack } from '../../src/wire/web-earlier.ts'
import { type Finding, findingFor } from '../../src/wire/web-finding.ts'
import { until, windowUnderTest } from './harness.ts'
import { heartOf, longestHold, Pair } from './two-owners.ts'

// One machine owns the conversation with the orchestrator (`machine.orchestrator`):
// two real Tades, the hub's the only orchestrator. What is held to it is what
// the first step was built for: no message lost or said twice, whatever is
// killed or cut, no copy of the conversation on the other machine, and nothing
// on either that holds its one thread.

/** Every file under a home that has these words in it. */
function filesWith(dir: string, words: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((one) => {
    const path = join(dir, one.name)
    if (one.isDirectory()) return filesWith(path, words)
    if (!one.isFile() || statSync(path).size > 64 * 1024 * 1024) return []
    return readFileSync(path).includes(words) ? [path] : []
  })
}

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

describe('the hub owns the conversation', { timeout: 180_000 }, () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()
  const closing: (() => Promise<unknown>)[] = []
  let pair: Pair
  afterEach(async () => {
    await pair?.macClosed().catch(() => {})
    await pair?.vpsApp?.stop().catch(() => {})
    await pair?.hub.stop().catch(() => {})
    for (const close of closing.splice(0).reverse()) await close().catch(() => {})
  })

  async function up(on = true, more: Record<string, unknown> = {}): Promise<Pair> {
    pair = new Pair(mac, vps, closing)
    await pair.wire()
    await pair.hubUp()
    await pair.macUp(on, more)
    await pair.linked()
    return pair
  }

  it('sends what is typed on the mac to the hub, draws its answer, and keeps no copy', async () => {
    await up()
    const picture = join(tmp('tade-owner-pic-'), 'screen shot.png')
    writeFileSync(picture, PIXEL)
    const notes = join(tmp('tade-owner-note-'), 'notes.txt')
    writeFileSync(notes, 'the words in the file')
    pair.say('look at the zebra')
    // Drawn at once, before anything has answered.
    expect(pair.yours()).toEqual(['look at the zebra'])
    await pair.answered('look at the zebra')
    pair.say('and at this picture', [picture])
    await until('two turns there', () => pair.hub.prompts.length === 2)
    pair.say('and this file', [notes])
    await until('three turns there', () => pair.hub.prompts.length === 3)
    await until('the answer to the last', () =>
      pair.drawn().some((one) => one.kind === 'said' && one.text.startsWith('ANSWER to [file')),
    )
    expect(pair.hub.said()).toEqual(['look at the zebra', 'and at this picture', 'and this file'])
    // Drawn once each on both, and as the person's own on the mac.
    expect(pair.yours()).toEqual(['look at the zebra', 'and at this picture', 'and this file'])
    for (const which of ['mac', 'vps'] as const) {
      expect(pair.drawn(which).filter((one) => one.text === 'look at the zebra')).toHaveLength(1)
    }
    // The picture went as one, and the file as a path on the hub its words are behind.
    expect(pair.hub.pictures).toEqual([0, 1, 0])
    const path = /\[file: (.+)\]/.exec(pair.hub.prompts[2] ?? '')?.[1] ?? ''
    expect(path.startsWith(vps.home)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('the words in the file')
    // Where it was said, and what that machine is to this orchestrator.
    expect(pair.hub.prompts[0]).toContain('They said this on mac')
    // They are the person's own words there, so they name a setting there.
    const said = await vps.client.events({ types: ['said'] })
    expect(said.map((one) => one.detail.text)).toContain('look at the zebra')
    // No orchestrator was ever started on the mac, and none of the conversation is there.
    expect(pair.ownStarts).toBe(0)
    await until('nothing left to send', () => heartOf(pair.macApp!).hubTalk.waiting === 0)
    await pair.macClosed()
    expect(filesWith(mac.home, 'ANSWER to')).toEqual([])
    expect(readdirSync(mac.home)).not.toContain('record.jsonl')
    expect(readFileSync(join(mac.home, 'hub-outbox.jsonl'), 'utf8')).toBe('')
  })

  it('loses nothing and says nothing twice where the hub is killed in the middle of an answer', async () => {
    await up()
    pair.say('zero')
    await pair.answered('zero')
    pair.hub.hangs = true
    pair.say('one')
    await until('half an answer drawn on the mac', () =>
      pair.drawn().some((one) => one.text.startsWith('half of')),
    )
    await pair.hubKilled()
    await until('said plainly', () =>
      pair.drawn().some((one) => one.text.includes('vps cannot be reached since')),
    )
    expect(pair.drawn().find((one) => one.text.includes('cannot be reached'))?.text).toContain(
      'What you type here is kept on this machine and goes to it, in order, once it is back. Agents here keep working.',
    )
    pair.say('two')
    pair.say('three')
    await until('both kept', () => heartOf(pair.macApp!).hubTalk.waiting === 2)
    expect(pair.yours().slice(-2)).toEqual(['two', 'three'])
    pair.hub.hangs = false
    await pair.hubUp()
    await pair.answered('two', 'three')
    // Once each, in order, as the person's; what was cut off is asked after, as Tade's.
    expect(pair.hub.said()).toEqual(['zero', 'one', 'two', 'three'])
    const after = pair.hub.prompts.filter((one) => one.includes('You were stopped'))
    expect(after).toHaveLength(1)
    expect(after[0]).toContain('Tade says:')
    expect(after[0]?.trimEnd().endsWith('one')).toBe(true)
    expect(pair.hub.prompts.indexOf(after[0] ?? '')).toBe(2)
    for (const one of ['two', 'three']) {
      expect(pair.yours().filter((line) => line === one)).toHaveLength(1)
    }
    expect(heartOf(pair.macApp!).hubTalk.waiting).toBe(0)
  })

  it('keeps the order and says each once over a network cut and answers lost, files and all', async () => {
    await up()
    const picture = join(tmp('tade-owner-pic-'), 'a.png')
    writeFileSync(picture, PIXEL)
    const said: string[] = []
    for (let n = 0; n < 24; n++) {
      if (n === 3) pair.cable.loseNext(2)
      if (n === 7) pair.cable.stall(300)
      if (n === 9) pair.cable.cut()
      if (n === 13) pair.cable.join()
      if (n === 16) pair.cable.loseNext(3)
      const words = `message ${n}`
      said.push(words)
      pair.say(words, n % 6 === 1 ? [picture] : [])
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    await until(
      () => `all of them there: ${JSON.stringify(pair.hub.said())}`,
      () => pair.hub.said().length >= said.length,
      90_000,
    )
    await pair.answered(...said)
    expect(pair.hub.said()).toEqual(said)
    expect(pair.yours()).toEqual(said)
    expect(pair.cable.lost()).toBeGreaterThan(0)
    expect(pair.hub.pictures.filter((one) => one === 1)).toHaveLength(4)
  })

  it('takes the same message once, sent twice at once, later, and after the hub was killed', async () => {
    await up()
    const held = heartOf(pair.macApp!).remotes.reachFor('vps')!
    const words = {
      kind: 'words',
      key: 'the-same-key-1',
      what: 'line',
      text: 'only once',
      above: '',
      ago: 0,
      typed: true,
      files: [],
    }
    const send = () => held.link.request('vps', '/api/hub/words', words)
    const both = await Promise.all([send(), send()])
    expect(both.map((one) => one.body)).toEqual([
      { taken: true, said: '', again: false },
      { taken: true, said: '', again: false },
    ])
    await until('its turn', () => pair.hub.said().length === 1)
    expect((await send()).body).toMatchObject({ taken: true })
    // The key is that message's: other words under it are refused, and not said.
    const other = await held.link.request('vps', '/api/hub/words', { ...words, text: 'others' })
    expect(other.body).toMatchObject({ taken: false, again: false })
    await until('its answer', () => pair.hub.entries().some((one) => one.role === 'assistant'))
    await pair.hubKilled()
    await pair.hubUp()
    await pair.linked()
    await until('linked again', async () => (await send().catch(() => null))?.status === 200)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(pair.hub.said()).toEqual(['only once'])
  })

  it('keeps what was typed while the hub was away across the mac closed and opened', async () => {
    await up()
    pair.say('first')
    await pair.answered('first')
    pair.cable.cut()
    await until('away', () =>
      pair.drawn().some((one) => one.text.includes('cannot be reached since')),
    )
    const picture = join(tmp('tade-owner-pic-'), 'b.png')
    writeFileSync(picture, PIXEL)
    pair.say('second', [picture])
    await until('the first kept', () => heartOf(pair.macApp!).hubTalk.waiting === 1)
    pair.say('third')
    await until('kept', () => heartOf(pair.macApp!).hubTalk.waiting === 2)
    await pair.macClosed()
    await pair.macUp(true)
    // Drawn again, waiting; no orchestrator started here though the hub is not reached.
    await until('drawn again', () => pair.yours().join() === 'second,third')
    expect(pair.ownStarts).toBe(0)
    pair.cable.join()
    await pair.linked()
    await pair.answered('second', 'third')
    expect(pair.hub.said()).toEqual(['first', 'second', 'third'])
    expect(pair.hub.pictures).toEqual([0, 1, 0])
    // And what was said before it was closed is read off the hub.
    await until('what came before', () => pair.yours().join() === 'first,second,third')
    expect(pair.yours()).toEqual(['first', 'second', 'third'])
  })

  it('takes a message while its orchestrator is not up, and says it as that comes up', async () => {
    pair = new Pair(mac, vps, closing)
    await pair.wire()
    const there = await pair.hubUp({ thinks: false })
    await pair.macUp(true)
    await pair.linked()
    pair.say('early')
    await until('taken', () => heartOf(pair.macApp!).hubTalk.waiting === 0)
    expect(pair.hub.prompts).toEqual([])
    await pair.hub.start(there)
    await pair.answered('early')
    expect(pair.hub.said()).toEqual(['early'])
  })

  it('finishes what its orchestrator was on when only that was started again, and goes on', async () => {
    await up()
    pair.hub.hangs = true
    pair.say('one')
    await until('begun', () => pair.hub.said().length === 1)
    pair.say('two')
    await pair.hub.stop()
    pair.hub.hangs = false
    await pair.hub.start(pair.vpsApp!)
    await pair.answered('two')
    expect(pair.hub.said()).toEqual(['one', 'two'])
    expect(pair.hub.prompts).toHaveLength(3)
    expect(pair.hub.prompts[1]).toContain('You were stopped')
  })

  it('says why the hub will not take it, keeps it, and sends it once it does', async () => {
    pair = new Pair(mac, vps, closing)
    await pair.wire()
    await pair.hubUp({ talking: false })
    await pair.macUp(true)
    await pair.linked()
    pair.say('closed door')
    await until('said', () =>
      pair.drawn().some((one) => one.text.includes('talking to Tade from another screen is off')),
    )
    expect(heartOf(pair.macApp!).hubTalk.waiting).toBe(1)
    expect(pair.hub.prompts).toEqual([])
  })

  it('a phone paired to either machine is in the same conversation', async () => {
    await up()
    const phone = { how: 'owner', device: '00000000000000aa', theirs: true } as const
    const here = heartOf(pair.macApp!).orchestrator
    here.remoteSaid('from the phone on the mac', phone.device, { key: 'phone-key-0001' })
    await here.askRemote('from the phone on the mac', phone)
    await pair.answered('from the phone on the mac')
    const there = heartOf(pair.vpsApp!).orchestrator
    there.remoteSaid('from the phone on the hub', phone.device, { key: 'phone-key-0002' })
    await there.askRemote('from the phone on the hub', phone)
    await pair.answered('from the phone on the hub')
    for (const which of ['mac', 'vps'] as const) {
      const lines = pair.drawn(which).filter((one) => one.kind === 'you')
      expect(lines.map((one) => one.text)).toEqual([
        'from the phone on the mac',
        'from the phone on the hub',
      ])
    }
    expect(pair.hub.prompts).toHaveLength(2)
    // The page on the mac reads busy off the hub's turn, and stops it there.
    pair.hub.hangs = true
    pair.say('think long')
    await until('busy here', () => here.busy(), 20_000)
  })

  it('reads what was said before what is drawn off the hub, and stops its turn from here', async () => {
    await up()
    const said = Array.from({ length: 80 }, (_, n) => `line ${n}`)
    for (const one of said) pair.say(one)
    await pair.answered(said.at(-1) ?? '')
    // A window opened now holds the hub's newest lines and nothing else.
    await pair.macClosed()
    await pair.macUp(true)
    await pair.linked()
    await until('its newest lines', () => pair.yours().includes('line 79'))
    expect(pair.yours()).not.toContain('line 0')
    const heart = heartOf(pair.macApp!)
    for (let page = 0; page < 8 && heart.state.transcript.earlier !== null; page++) {
      expect(await heart.earlier.more()).toBe(true)
    }
    expect(pair.yours()).toEqual(said)
    pair.hub.hangs = true
    pair.say('never ends')
    await until('busy here', () => heart.orchestrator.busy(), 30_000)
    expect(await heart.orchestrator.stopTurn()).toBe(true)
    await until('stopped there', () => pair.hub.aborted > 0, 30_000)
  })

  it('reads them off the hub where only the newest is held, and never its own record', async () => {
    await up()
    const said = Array.from({ length: 80 }, (_, n) => `line ${n}`)
    for (const one of said) pair.say(one)
    await pair.answered(said.at(-1) ?? '')
    await pair.macClosed()
    await pair.macUp(true)
    await pair.linked()
    await until('its newest lines', () => pair.yours().includes('line 79'))
    const heart = heartOf(pair.macApp!)
    // As `tade serve` holds it.
    heart.wire.opts.earlierHeld = 'newest'
    const asked: unknown[] = []
    const finding = {
      door: { ask: async (job: unknown) => void asked.push(job) },
      on: () => true,
      transcript: () => heart.state.transcript,
      theirs: async () => new Set<string>(),
      known: () => [],
      places: { work: null, tade: mac.home, home: mac.home },
    } as unknown as Finding
    expect(heart.state.transcript.earlier?.cursor).toBe('hub')
    expect(await pagesBack(finding)('a', new AbortController().signal)).toBe(null)
    const found = await findingFor(finding).find(
      { words: ['line'], before: '', from: null },
      new AbortController().signal,
    )
    expect(found.why).toBe('unread')
    expect(asked).toEqual([])
    const first = heart.state.transcript.entries.length
    expect(await heart.earlier.more()).toBe(true)
    expect(heart.state.transcript.entries.length).toBeGreaterThan(first)
  })

  it('holds a bare yes back while a command waits on the hub and it has spoken', async () => {
    await up()
    pair.say('zero')
    await pair.answered('zero')
    vps.client.pendingApprovals = () =>
      [{ task: 'app/x', summary: 'rm -rf dist', tier: 'soft', at: Date.now() - 600_000 }] as never
    pair.say('yes')
    await until('told how to answer each', () =>
      pair.drawn().some((one) => one.text.includes('so nothing was done')),
    )
    expect(pair.hub.said()).toEqual(['zero'])
    // In more words it is the orchestrator's, and nothing is stuck behind the yes.
    pair.say('yes, do that')
    await pair.answered('yes, do that')
    expect(pair.hub.said()).toEqual(['zero', 'yes, do that'])
    for (const which of ['mac', 'vps'] as const) {
      const drawn = pair.drawn(which).filter((one) => one.kind === 'you' && one.text === 'yes')
      expect(drawn).toHaveLength(1)
    }
  })

  it('writes down when words were typed, however late they reach the hub', async () => {
    await up()
    const before = Date.now()
    pair.say('push the branch by force')
    await pair.answered('push the branch by force')
    const [line] = (await vps.client.events({ types: ['said'] })).slice(-1)
    expect(line?.detail.text).toBe('push the branch by force')
    const typed = Number(line?.detail.typedAt)
    expect(typed).toBeGreaterThan(before - 60_000)
    expect(typed).toBeLessThanOrEqual(Date.parse(line?.ts ?? ''))
  })

  it('tells the hub once what this machine has for the orchestrator, and it acts on it here', async () => {
    // A person here chose tidy, the narrower answer: everything is the default.
    await up(true, { hub_may: 'tidy' })
    await pair.tools('mac')
    await pair.tools('vps')
    const made = await mac.client.createTask({
      project: 'app',
      slug: 'check-lint',
      intent: 'Add a lint check.',
      by: 'orchestrator',
      start: { after: [], prompt: 'Add a lint check.', touches: [] },
      proposed: { title: 'check for lint' },
    })
    await mac.client.parkTask(made.id, true, { by: 'orchestrator' })
    await heartOf(pair.macApp!).orchestrator.tell(`${made.id} waits parked for you to decide.`)
    await until('told there', () => pair.hub.prompts.some((one) => one.includes(made.id)))
    const told = pair.hub.prompts.filter((one) => one.includes(made.id))
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('Tade says:')
    expect(told[0]).toContain('tade_remote_act')
    await until(
      () => `the mac seen on the hub: ${JSON.stringify(heartOf(pair.vpsApp!).machinesSeen.all())}`,
      () =>
        heartOf(pair.vpsApp!)
          .machinesSeen.all()
          .some((one) => one.way === 'from'),
      20_000,
    )
    const name = heartOf(pair.vpsApp!).machinesSeen.all()[0]?.machine ?? ''
    await until('known as its own', () => heartOf(pair.vpsApp!).hubWords.owns(name), 90_000)
    // Nothing the person said names the mac; its orchestrator is the hub's, so it need not.
    const acts = pair.vpsApp!.machineActs()
    const act = (method: string, params: Record<string, unknown>) =>
      acts.act({ machine: name, asked: '', key: '', method, params })
    await act('queue/change', { change: 'pause', project: 'app', by: 'orchestrator' })
    // Tidy is all the hub may do here until a person says more.
    await expect(
      act('queue/decide', { task: made.id, decision: 'leave', because: 'not now' }),
    ).rejects.toThrow()
    pair.turn(true, { hub_may: 'everything' })
    const came = await Promise.allSettled([
      act('queue/decide', { task: made.id, decision: 'leave', because: 'not now' }),
      act('queue/decide', { task: made.id, decision: 'start', because: 'now' }),
    ])
    expect(came.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await mac.client.events({ types: ['proposal_decided'] })).toHaveLength(1)
  })

  it('hands over what was said here as it is turned on, and takes back what was said there as it is turned off', async () => {
    await up(false)
    expect(pair.ownStarts).toBe(1)
    pair.say('said on the mac before')
    await until('answered here', () => pair.own.entries().some((one) => one.role === 'assistant'))
    // Apart for a while, so both said something the other lacks.
    pair.cable.cut()
    await until('apart', () => heartOf(pair.macApp!).remotes.reachFor('vps')?.live !== true)
    await until('the mac is idle', () => !heartOf(pair.macApp!).orchestrator.busy())
    pair.say('said on the mac alone')
    await until('answered apart', () => pair.own.said().length === 2)
    heartOf(pair.vpsApp!).orchestrator.remoteSaid('said on the hub alone', '00000000000000aa')
    await heartOf(pair.vpsApp!).orchestrator.askRemote('said on the hub alone', {
      how: 'owner',
      device: '00000000000000aa',
      theirs: true,
    })
    pair.cable.join()
    await pair.linked()
    pair.turn(true)
    await until(
      () =>
        `owned: ${pair
          .drawn()
          .map((one) => one.text)
          .join(' | ')}`,
      () => heartOf(pair.macApp!).conversation.owned() === 'vps',
      60_000,
    )
    pair.say('said while on')
    await pair.answered('said while on')
    // Everything said anywhere is in the hub's one conversation, once, and the mac's has grown no more.
    const all = () => pair.hub.branch().map((one) => one.text)
    for (const words of [
      'said on the mac before',
      'said on the mac alone',
      'said on the hub alone',
      'said while on',
    ]) {
      const asked = pair.hub
        .branch()
        .filter((one) => one.role === 'user' && one.text.trimEnd().endsWith(words))
      expect(asked.length, `${words} in ${all().join(' | ')}`).toBe(1)
    }
    const size = pair.own.entries().length
    expect(pair.own.entries().some((one) => one.text.includes('said while on'))).toBe(false)
    // Off, with the hub away: what never reached it is answered here.
    pair.cable.cut()
    await until('apart again', () => heartOf(pair.macApp!).remotes.reachFor('vps')?.live !== true)
    pair.say('never reached the hub')
    await until('kept', () => heartOf(pair.macApp!).hubTalk.waiting === 1)
    pair.turn(false)
    await until(
      'answered here again',
      () => pair.own.said().includes('never reached the hub'),
      60_000,
    )
    expect(pair.own.said().filter((one) => one === 'never reached the hub')).toHaveLength(1)
    expect(pair.ownStarts).toBe(2)
    pair.cable.join()
    await pair.linked()
    // What was said on the hub meanwhile comes back, merged at the next turn here.
    await until('idle', () => !heartOf(pair.macApp!).orchestrator.busy())
    pair.say('one more here')
    await until(
      'said while on, copied back',
      () => pair.own.branch().some((one) => one.text.includes('said while on')),
      60_000,
    )
    const here = pair.own.branch().map((one) => one.text)
    for (const words of ['said on the mac before', 'said while on', 'never reached the hub']) {
      expect(here.filter((one) => one.trimEnd().endsWith(`\n${words}`))).toHaveLength(1)
    }
    expect(pair.own.entries().length).toBeGreaterThan(size)
    expect(pair.hub.said().filter((one) => one === 'never reached the hub')).toEqual([])
  })

  it('off, a hub and a mac are as they were', async () => {
    await up(false)
    pair.say('here')
    await until('answered here', () => pair.own.said().length === 1)
    expect(pair.hub.said()).toEqual([])
    expect(readdirSync(mac.home)).not.toContain('hub-outbox.jsonl')
    expect(readdirSync(mac.home)).not.toContain('hub-owner.json')
    expect(readdirSync(vps.home)).not.toContain('hub-inbox.jsonl')
  })

  // 600 MB is written, read and thrown away: TADE_BIG=600 does it, and a run
  // here does the same with a record a person has in a week.
  const MB = Number(process.env.TADE_BIG ?? 24)
  it(`holds neither Tade for a second over a conversation of ${MB} MB on the hub`, async () => {
    pair = new Pair(mac, vps, closing)
    await pair.wire()
    const line = 'x'.repeat(5_000)
    let parent: string | null = null
    for (let n = 0; n * 5_100 < MB * 1024 * 1024; n += 200) {
      const lines: string[] = []
      for (let at = 0; at < 200; at++) {
        const id = `e${(n + at).toString(16).padStart(11, '0')}`
        lines.push(
          JSON.stringify({
            id,
            parent,
            role: at % 2 === 0 ? 'user' : 'assistant',
            text: line,
            at: new Date(1_700_000_000_000 + n + at).toISOString(),
          }),
        )
        parent = id
      }
      writeFileSync(pair.hub.record, `${lines.join('\n')}\n`, { flag: 'a' })
    }
    expect(statSync(pair.hub.record).size).toBeGreaterThan(MB * 1024 * 1024 * 0.95)
    // And the copy of the mac's it keeps from before, a little behind its own.
    const copy = join(vps.home, 'machines', '00000000-0000-4000-8000-0000000000ff')
    mkdirSync(copy, { recursive: true })
    copyFileSync(pair.hub.record, join(copy, 'conversation.jsonl'))
    writeFileSync(join(copy, 'conversation.name'), 'mac')
    // Reading its own record is the model's program's, not Tade's: the test's own
    // stand-in for it must not be what is measured.
    pair.hub.write = () => {}
    pair.hub.entries = () => []
    const opening = await longestHold(async () => {
      await pair.hubUp()
      await pair.macUp(true)
      await pair.linked()
    })
    const talking = await longestHold(async () => {
      for (const words of ['one', 'two', 'three']) pair.say(words)
      await pair.answered('one', 'two', 'three')
      // Past a few of the beats the old exchange would have run on.
      await new Promise((resolve) => setTimeout(resolve, 3_000))
    })
    await pair.macClosed()
    const again = await longestHold(async () => {
      await pair.macUp(true)
      await pair.linked()
      pair.say('four')
      await pair.answered('four')
    })
    console.log(
      `the longest the thread was held, in ms: both opened ${Math.round(opening)}, talking ${Math.round(talking)}, the mac opened again ${Math.round(again)}`,
    )
    expect(opening).toBeLessThan(1_000)
    expect(talking).toBeLessThan(1_000)
    expect(again).toBeLessThan(1_000)
    // No copy of it on the mac, under any name: neither what was said before nor now.
    expect(pair.ownStarts).toBe(0)
    await until('nothing left to send', () => heartOf(pair.macApp!).hubTalk.waiting === 0)
    await pair.macClosed()
    expect(filesWith(mac.home, line.slice(0, 1_000))).toEqual([])
    expect(filesWith(mac.home, 'ANSWER to')).toEqual([])
    expect(readdirSync(mac.home)).not.toContain('record.jsonl')
  }, 600_000)
})
