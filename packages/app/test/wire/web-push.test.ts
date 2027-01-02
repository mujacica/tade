import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  attentionFor,
  type Config,
  ConfigSchema,
  placesFrom,
  type TadeEvent,
  threadsFrom,
} from '@tade/core'
import { ACTIVITIES_MOST } from '@tade/protocol/push-tokens'
import {
  type ApnsKey,
  apnsBackgroundPayloadOf,
  apnsBadgePayloadOf,
  apnsPayloadOf,
  appendPush,
  deskAt,
  type FoundNow,
  generateVapid,
  HAPPENINGS,
  LIVE_LOUD_PER_HOUR,
  LIVE_START_AGAIN_MS,
  type LiveItem,
  type LiveTask,
  type Notice,
  type RepliedNow,
  readPushes,
  type ScriptedPusher,
  scriptedApns,
  scriptedPusher,
  signingFrom,
  type TaskNow,
} from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { repliedNowOf } from '../../src/wire/thread-more.ts'
import {
  BADGE_RETRY_FIRST_MS,
  BADGE_RETRY_MAX_MS,
  NO_APNS_KEY,
  pushFor,
  TRIES,
  WebPush,
} from '../../src/wire/web-push.ts'

// The window's half of notifications, driven against a push service that is
// not one.
//
// Every test here is a thing that would otherwise be found on somebody's
// phone: a window that came back and sent six notifications about last night,
// a dead endpoint posted to on every beat for an hour, a phone somebody signed
// out that went on being told, a notification sent twice because a beat
// arrived while the last one was in flight.
//
// **No sockets, and no credential anybody owns.** The key is generated here
// and written into the harness's own config; `scriptedPusher` records what
// would have gone out. `packages/web/test/push-out.test.ts` is where the
// protocol itself is checked, and real delivery to a real device is a manual
// step (`packages/web/test/browser-plan.ts`).

const DEVICE = '00112233445566aa'
const OTHER = '00112233445566bb'
const ENDPOINT = 'https://web.push.apple.com/QDzVM4rMVZ1l0bT8VvPaDQ'
const KEYS = { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) }

const homes: string[] = []

afterEach(() => {
  homes.length = 0
})

interface Over {
  /** What the config says. `push` on and a key already written, by default. */
  web?: Record<string, unknown>
  key?: string | null
  devices?: { id: string; revoked: string | null }[]
  lastInputAt?: number | null
  localHour?: number
  answers?: number[]
  attention?: { budget?: number; quiet?: string }
  /** Devices that have already asked to be told, written **before** `open`. */
  asked?: readonly string[]
  /** Statuses the APNs sender answers, in order (Apple's table; `200` past the end). */
  apnsAnswers?: number[]
  /** Devices with a socket open that post their own notifications. */
  posting?: readonly string[]
}

/**
 * The whole of the push half, with the world a test wants in front of it.
 *
 * `asked` is written **before** `open`, which is the order the window has: the
 * listener reads the subscriptions when it comes up, and a test that wrote one
 * afterwards would be testing a window that had not read its own file.
 */
async function made(over: Over = {}) {
  const home = await mkdtemp(join(tmpdir(), 'tade-push-'))
  homes.push(home)
  for (const device of over.asked ?? []) await subscribed(home, device)
  const key = over.key === undefined ? generateVapid().privateKey : over.key
  let config: Config = ConfigSchema.parse({
    surfaces: {
      web: {
        enabled: true,
        install: true,
        push: true,
        ...(key === null ? {} : { push_key: key }),
        attention: over.attention ?? {},
        ...(over.web ?? {}),
      },
    },
  })
  const told: { type: string; detail: Record<string, string | number | boolean> }[] = []
  const written: { key: string; value: string }[] = []
  const pusher = scriptedPusher(over.answers ?? [])
  const apns = scriptedApns(over.apnsAnswers ?? [])
  const apnsKeys: ApnsKey[] = []
  let tasks: readonly TaskNow[] = []
  let found: readonly FoundNow[] = []
  let replied: readonly RepliedNow[] = []
  const cleared: { device: string; threads: readonly string[] }[] = []
  const posted: { device: string; notice: Notice }[] = []
  let liveTasks: readonly LiveTask[] = []
  let liveItems: readonly LiveItem[] = []
  let liveLines = new Map<string, { added: number; removed: number }>()
  const linesAsked: string[][] = []
  let now = 1_000_000
  const push = new WebPush({
    home: () => home,
    config: () => config,
    attention: () => attentionFor('push', config.surfaces.web.attention),
    tasks: () => tasks,
    found: () => found,
    replied: () => replied,
    ...(over.posting
      ? {
          posts: {
            devices: () => over.posting ?? [],
            post: (device, notice) => {
              posted.push({ device, notice })
              return 1
            },
            clear: (device, threads) => void cleared.push({ device, threads }),
          },
        }
      : {}),
    liveTasks: () => liveTasks,
    liveItems: () => liveItems,
    address: (key) => (key === 'asked:q-files' ? '/i/asked%3Aq-files' : null),
    liveLines: (followed) => {
      linesAsked.push([...followed])
      return liveLines
    },
    devices: () => over.devices ?? [{ id: DEVICE, revoked: null }],
    reach: (device) =>
      (over.devices ?? [{ id: DEVICE, revoked: null }]).some(
        (one) => one.id === device && one.revoked === null,
      )
        ? { device }
        : null,
    opens: (device) =>
      (over.devices ?? [{ id: DEVICE, revoked: null }]).some((one) => one.id === device)
        ? 'https://tade.example.com/'
        : null,
    lastInputAt: () => over.lastInputAt ?? null,
    writeKey: async (one, value) => {
      written.push({ key: one, value })
      // The real door reads the config back and hands it round, so the harness
      // does too: a key written and not visible would make the next beat mint
      // a second one, which is the worse failure.
      config = ConfigSchema.parse({
        ...JSON.parse(JSON.stringify(config)),
        surfaces: {
          ...JSON.parse(JSON.stringify(config.surfaces)),
          web: { ...JSON.parse(JSON.stringify(config.surfaces.web)), push_key: value },
        },
      })
    },
    tell: (one) => told.push(one),
    now: () => now,
    localHour: () => over.localHour ?? 14,
    pusher: () => pusher as ScriptedPusher,
    apns: (key) => {
      apnsKeys.push(key)
      return apns
    },
  })
  return {
    push,
    home,
    told,
    written,
    pusher,
    apns,
    apnsKeys,
    config: () => config,
    /** Change the config, as Settings would. */
    configure: (web: Record<string, unknown>) => {
      config = ConfigSchema.parse({
        ...JSON.parse(JSON.stringify(config)),
        surfaces: {
          ...JSON.parse(JSON.stringify(config.surfaces)),
          web: { ...JSON.parse(JSON.stringify(config.surfaces.web)), ...web },
        },
      })
    },
    /** The tasks this beat sees. */
    sees: (next: readonly TaskNow[]) => {
      tasks = next
    },
    /** What the automations have found, this beat. */
    finds: (next: readonly FoundNow[]) => {
      found = next
    },
    /** Each thread's newest reply, this beat. */
    repliesSee: (next: readonly RepliedNow[]) => {
      replied = next
    },
    cleared,
    posted,
    /** The tasks this beat's Live Activities see. */
    livesSee: (next: readonly LiveTask[]) => {
      liveTasks = next
    },
    /** The lines counted for the followed tasks, and which tasks each beat asked about. */
    linesSee: (next: Record<string, { added: number; removed: number }>) => {
      liveLines = new Map(Object.entries(next))
    },
    linesAsked,
    /** What waits on the person this beat, as the summary and a notification read it. */
    itemsSee: (next: readonly LiveItem[]) => {
      liveItems = next
    },
    /** Move the clock on, which is the only thing a beat reads it for. */
    at: (next: number) => {
      now = next
    },
    /**
     * Beat, and let whatever it started finish.
     *
     * `done` is what to wait **for** where a beat starts a file write: a fixed
     * number of ticks is a number about the runner, and this suite spawns real
     * processes, so on a loaded machine the tick that was enough yesterday is
     * not enough today. Paced by the thing being counted, which is the rule
     * everywhere else in this repository.
     */
    beat: async (done?: () => boolean | Promise<boolean>) => {
      push.beat()
      await settle(done)
    },
  }
}

/**
 * Let what a beat started finish.
 *
 * With nothing to wait for it drains the microtasks and one turn of the loop,
 * which is what a beat that sends nothing needs. With a condition it waits for
 * that, up to a second — long enough for a starved machine and short enough
 * that a test which is wrong fails rather than hanging.
 */
async function settle(done?: () => boolean | Promise<boolean>): Promise<void> {
  for (let at = 0; at < 8; at++) await Promise.resolve()
  await new Promise((go) => setTimeout(go, 0))
  if (done === undefined) return
  for (let at = 0; at < 100; at++) {
    if (await done()) return
    await new Promise((go) => setTimeout(go, 10))
  }
}

function task(over: Partial<TaskNow> = {}): TaskNow {
  return {
    id: 'shop/refunds',
    project: 'shop',
    state: 'working',
    waiting: false,
    finished: false,
    queue: '',
    title: 'Make the refunds work',
    ...over,
  }
}

/** A device that has already asked to be told. */
async function subscribed(home: string, device = DEVICE): Promise<void> {
  await appendPush(home, {
    kind: 'subscribed',
    device,
    at: new Date(1_000).toISOString(),
    endpoint: ENDPOINT,
    ...KEYS,
  })
}

describe('what a beat costs when nobody turned it on', () => {
  it('does nothing at all with the setting off: no file, no clock, no key', async () => {
    const it_ = await made({ web: { push: false }, asked: [DEVICE] })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat()
    await it_.beat()
    expect(it_.pusher.sent).toEqual([])
    expect(it_.written).toEqual([])
  })

  it('does nothing with notifications on and nothing subscribed', async () => {
    const it_ = await made()
    await it_.push.open()
    it_.sees([task()])
    await it_.beat()
    it_.sees([task({ waiting: true })])
    await it_.beat()
    expect(it_.pusher.sent).toEqual([])
  })

  it('offers no key to a page while the setting is off', async () => {
    const it_ = await made({ web: { push: false } })
    expect(it_.push.key()).toBe('')
  })
})

describe('nothing is caught up', () => {
  it('sends nothing on the first beat, whatever was already true', async () => {
    // A window that has just opened has no previous beat to differ from, which
    // is the whole of `PUSH_IS_WHILE_OPEN`'s *nothing is caught up*: a laptop
    // shut overnight does not wake up and send six notifications about last
    // night.
    const it_ = await made({ asked: [DEVICE] })
    await it_.push.open()
    it_.sees([task({ waiting: true }), task({ id: 'shop/two', state: 'failed' })])
    await it_.beat()
    expect(it_.pusher.sent).toEqual([])
    // And the beat after it sends only what has changed since.
    it_.sees([task({ waiting: true }), task({ id: 'shop/two', state: 'failed' })])
    await it_.beat()
    expect(it_.pusher.sent).toEqual([])
  })

  it('starts from now again after the setting is turned off and on', async () => {
    const it_ = await made({ asked: [DEVICE] })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat()
    it_.sees([task({ waiting: true })])
    // Off, and the last beat's facts go with it.
    const was = it_.config()
    Object.assign(was.surfaces.web, { push: false })
    await it_.beat()
    Object.assign(was.surfaces.web, { push: true })
    // Back on: the transition that happened while it was off is not news.
    await it_.beat()
    expect(it_.pusher.sent).toEqual([])
  })
})

describe('one notification, sent', () => {
  it('sends a generic payload to a subscribed device, and writes it down', async () => {
    const it_ = await made({ web: { push_details: false }, asked: [DEVICE] })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat()
    it_.sees([task({ waiting: true })])
    await it_.beat(() => it_.pusher.sent.length === 1)
    expect(it_.pusher.sent).toHaveLength(1)
    const sent = it_.pusher.sent[0]
    // The page a tap opens, which makes it a Declarative Web Push message too.
    expect(sent?.to).toEqual({ endpoint: ENDPOINT, ...KEYS, opens: 'https://tade.example.com/' })
    expect(sent?.notice.body).toBe('[Approve] An agent')
    // Nothing of the work, and nothing of the work in the journal line either.
    const line = it_.told.find((one) => one.type === 'web_pushed')
    expect(line?.detail).toMatchObject({ device: DEVICE, about: 'wants', changes: 1, status: 201 })
    expect(JSON.stringify(it_.told)).not.toContain('refunds')
  })

  it('names the work only where the setting says so', async () => {
    // Every paired device reads what work is called, so the setting is the
    // whole of it.
    for (const [details, body] of [
      [false, '[Approve] An agent'],
      [true, '[Approve] Make the refunds work'],
    ] as const) {
      const it_ = await made({ web: { push_details: details }, asked: [DEVICE] })
      await it_.push.open()
      it_.sees([task()])
      await it_.beat()
      it_.sees([task({ waiting: true })])
      await it_.beat(() => it_.pusher.sent.length === 1)
      expect(it_.pusher.sent[0]?.notice.body, `${details}`).toBe(body)
    }
  })

  it('sends one to each subscribed device, and none to a device that is not', async () => {
    const it_ = await made({
      devices: [
        { id: DEVICE, revoked: null },
        { id: OTHER, revoked: null },
      ],
      asked: [DEVICE, OTHER],
    })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat()
    it_.sees([task({ state: 'failed' })])
    await it_.beat(() => it_.pusher.sent.length === 2)
    expect(it_.pusher.sent.map((one) => one.to.endpoint)).toHaveLength(2)
  })
})

describe('a question files come with', () => {
  const question = (key: string): LiveItem => ({
    ...{ key, kind: 'asked', from: 'plan', machine: 'laptop', says: 'Which cut?' },
    ...{ task: 'shop/plan', rev: 'r1', options: [], recommended: null, asked: 'q' },
  })
  it.each([
    ['asked:q-files', '/i/asked%3Aq-files'],
    ['asked:q-plain', '/t/shop/plan'],
  ])('opens a browser where they are drawn: %s', async (key, opens) => {
    const it_ = await made({ web: { push_details: true } })
    await it_.push.open()
    await it_.push
      .half()
      .subscribe({ endpoint: ENDPOINT, ...KEYS }, { how: 'remote', device: DEVICE })
    await it_.beat()
    it_.itemsSee([question(key)])
    await it_.beat(() => it_.pusher.sent.length >= 1)
    expect(it_.pusher.sent[0]?.notice.opens).toBe(opens)
  })
})

describe('which happenings a device chose (tade/1’s happenings)', () => {
  it('sends a device only what it chose, keeps the choice across a reopen, and says it back', async () => {
    const it_ = await made({
      devices: [
        { id: DEVICE, revoked: null },
        { id: OTHER, revoked: null },
      ],
      asked: [DEVICE, OTHER],
    })
    await it_.push.open()
    expect(it_.push.happeningsOf(DEVICE)).toEqual([...HAPPENINGS])
    expect(await it_.push.asked(DEVICE, { kind: 'happenings', wants: ['wants'] })).toMatchObject({
      did: true,
    })
    expect(await it_.push.asked(DEVICE, { kind: 'happenings', wants: ['wants'] })).toMatchObject({
      did: false,
    })
    // Somebody not paired chooses nothing.
    expect(await it_.push.asked('00112233445566cc', { kind: 'happenings', wants: [] })).toBe(
      'that device is no longer paired',
    )
    it_.sees([task()])
    await it_.beat()
    it_.sees([task({ state: 'failed' })])
    // Red: only the device that never chose is told.
    await it_.beat(() => it_.pusher.sent.length === 1)
    await settle()
    expect(it_.pusher.sent).toHaveLength(1)
    // Read again from the file, as a window that opened again would.
    await it_.push.open()
    expect(it_.push.happeningsOf(DEVICE)).toEqual(['wants'])
    expect(it_.push.happeningsOf(OTHER)).toEqual([...HAPPENINGS])
  })
})

describe('what an automation found (THREADS.md §3.8)', () => {
  const finding = (over: Partial<FoundNow> = {}): FoundNow => ({
    key: 'sentry-errors\nSHOP-1A',
    project: 'shop',
    title: 'TypeError in checkout',
    proposed: false,
    loud: false,
    ...over,
  })
  const start = async (over: Over = {}) => {
    const it_ = await made({ asked: [DEVICE], ...over })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat()
    return it_
  }

  it('sends nothing for a finding that only tells: its thread counts it, and nothing else', async () => {
    const it_ = await start()
    it_.finds([finding()])
    await it_.beat()
    await it_.beat()
    expect(it_.pusher.sent).toEqual([])
  })

  it('sends one for a finding whose automation was made loud, once', async () => {
    const it_ = await start({ web: { push_details: false } })
    it_.finds([finding({ loud: true })])
    await it_.beat(() => it_.pusher.sent.length === 1)
    await it_.beat()
    expect(it_.pusher.sent).toHaveLength(1)
    expect(it_.pusher.sent[0]?.notice.body).toBe('[Proposal] An automation')
    expect(JSON.stringify(it_.pusher.sent)).not.toContain('TypeError')
  })

  it('sends one for a finding that proposes work, however quiet its automation is', async () => {
    const it_ = await start({ web: { push_details: true } })
    it_.finds([finding({ proposed: true })])
    await it_.beat(() => it_.pusher.sent.length === 1)
    const notice = it_.pusher.sent[0]?.notice
    expect(notice?.body).toBe('[Proposal] TypeError in checkout')
    // A finding is no task: nothing to open but the page.
    expect(notice?.opens).toBeUndefined()
  })

  it('keeps a loud one inside the quiet hours and the hourly budget', async () => {
    const quiet = await start({ attention: { quiet: '09:00-17:00' }, localHour: 12 })
    quiet.finds([finding({ loud: true })])
    await quiet.beat()
    expect(quiet.pusher.sent).toEqual([])
    const spent = await start({ attention: { budget: 1 } })
    spent.sees([task({ waiting: true })])
    await spent.beat(() => spent.pusher.sent.length === 1)
    spent.finds([finding({ loud: true })])
    await spent.beat()
    expect(spent.pusher.sent).toHaveLength(1)
  })

  it('learns what was already found on the first beat, and says none of it', async () => {
    const it_ = await made({ asked: [DEVICE] })
    await it_.push.open()
    it_.finds([finding({ loud: true })])
    await it_.beat()
    await it_.beat()
    expect(it_.pusher.sent).toEqual([])
  })
})

const APNS_WEB = {
  apns_key: generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString(),
  apns_key_id: 'ABCDE12345',
  apns_team_id: 'TEAM123456',
  apns_topic: 'sh.tade.mobile',
}

describe('a reply in a followed thread', () => {
  const T0 = Date.parse('2027-01-01T09:00:00.000Z')
  const at = (seq: number, type: string, detail: Record<string, unknown>) =>
    ({
      seq,
      ts: new Date(T0 + seq * 1_000).toISOString(),
      type,
      urgency: 'routine',
      task: null,
      run: null,
      detail,
    }) as TadeEvent
  const began = [
    at(1, 'thread_started', {
      thread: 'topic:fan',
      home: 'channel:general',
      title: 'Fan noise',
      by: 'you',
    }),
  ]
  const answered = [
    ...began,
    at(2, 'said_back', { thread: 'topic:fan', text: 'mds_stores is reindexing' }),
  ]
  const more = [...answered, at(3, 'said_back', { thread: 'topic:fan', text: 'Done now.' })]
  /** The journal as every surface folds it, and what the beat is handed of it. */
  const now = (lines: TadeEvent[]) => {
    const places = placesFrom(lines)
    const { threads } = threadsFrom(lines, { places, now: T0 + 60_000 })
    return repliedNowOf(threads, {
      config: ConfigSchema.parse({}),
      told: (thread) => places.threads.get(thread),
      channelMuted: () => false,
      channelName: (channel) => channel.slice('channel:'.length),
      open: () => false,
      wordsAt: () => null,
    })
  }
  const seen = (line: number, surface: string) =>
    at(9, 'thread_seen', { thread: 'topic:fan', upTo: T0 + line * 1_000, line, surface, by: 'you' })

  it('sends one whose link opens the thread, where its first unread line is', async () => {
    const it_ = await made({ asked: [DEVICE] })
    await it_.push.open()
    it_.repliesSee(now(began))
    await it_.beat()
    it_.repliesSee(now(answered))
    await it_.beat(() => it_.pusher.sent.length > 0)
    const notice = it_.pusher.sent[0]?.notice
    expect(notice?.body).toContain('mds_stores is reindexing')
    expect(notice?.body.startsWith('[Reply] ')).toBe(true)
    expect(notice?.opens).toBe('/c/topic%3Afan')
    expect(deskAt(decodeURIComponent(notice?.opens ?? ''))).toBe('/?v=threads&at=topic:fan')
    const { threads } = threadsFrom(answered, { places: placesFrom(answered), now: T0 + 60_000 })
    expect(threads[0]?.fresh[0]?.seq).toBe(2)
  })

  it('names no thread, on the screen or in its link, with details off', async () => {
    const it_ = await made({ asked: [DEVICE], web: { push_details: false } })
    await it_.push.open()
    it_.repliesSee(now(began))
    await it_.beat()
    it_.repliesSee(now(answered))
    await it_.beat(() => it_.pusher.sent.length > 0)
    expect(it_.pusher.sent[0]?.notice.body).toBe('[Reply] A thread')
    expect(it_.pusher.sent[0]?.notice.opens).toBeUndefined()
  })

  it('is not sent for a reply read already, on whichever device', async () => {
    const it_ = await made({ asked: [DEVICE] })
    await it_.push.open()
    it_.repliesSee(now(began))
    await it_.beat()
    it_.repliesSee(now([...answered, seen(2, 'window')]))
    await it_.beat()
    expect(it_.pusher.sent).toHaveLength(0)
  })

  it('is taken away from the others once read on one: a phone silently, an app on its socket', async () => {
    const token = 'cd'.repeat(32)
    const it_ = await made({
      web: APNS_WEB,
      devices: [
        { id: DEVICE, revoked: null },
        { id: OTHER, revoked: null },
      ],
      posting: [OTHER],
    })
    await it_.push.open()
    await it_.push
      .half()
      .register({ service: 'apns', token, sandbox: true }, { how: 'remote', device: DEVICE })
    it_.repliesSee(now(began))
    await it_.beat()
    it_.repliesSee(now(answered))
    await it_.beat(() => it_.apns.sent.length > 0)
    expect(it_.posted).toHaveLength(1)
    // Another arrives, and the first alone is read: what is on the screen is still true.
    it_.repliesSee(now([...more, seen(2, 'device')]))
    await it_.beat()
    expect([it_.cleared, it_.apns.backgrounds]).toEqual([[], []])
    it_.repliesSee(now([...more, seen(3, 'device')]))
    await it_.beat(() => it_.apns.backgrounds.length > 0)
    expect(it_.cleared).toEqual([{ device: OTHER, threads: ['topic:fan'] }])
    expect(it_.apns.backgrounds.map((one) => one.read)).toEqual([['topic:fan']])
    // Once: nothing is left on them to take away.
    await it_.beat()
    expect(it_.cleared).toHaveLength(1)
    expect(it_.apns.backgrounds).toHaveLength(1)
  })
})

describe('what stops one', () => {
  const start = async (over: Over = {}) => {
    const it_ = await made({ asked: [DEVICE], ...over })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat()
    it_.sees([task({ waiting: true })])
    return it_
  }

  it('sends nothing while somebody is at the keyboard', async () => {
    const it_ = await start({ lastInputAt: 1_000_000 - 1_000 })
    await it_.beat()
    expect(it_.pusher.sent).toEqual([])
  })

  it('sends nothing inside the quiet hours a person wrote for the earbud', async () => {
    const it_ = await start({ attention: { quiet: '09:00-17:00' }, localHour: 12 })
    await it_.beat()
    expect(it_.pusher.sent).toEqual([])
  })

  it('sends one thing once, however many beats it stays true for', async () => {
    const it_ = await start()
    await it_.beat(() => it_.pusher.sent.length === 1)
    await it_.beat()
    await it_.beat()
    expect(it_.pusher.sent).toHaveLength(1)
  })

  it('stops at the hourly budget, and sends again an hour later', async () => {
    const it_ = await start({ attention: { budget: 1 } })
    await it_.beat(() => it_.pusher.sent.length === 1)
    expect(it_.pusher.sent).toHaveLength(1)
    // A second, different transition inside the hour: over the budget.
    it_.sees([task({ waiting: true, state: 'failed' })])
    await it_.beat()
    expect(it_.pusher.sent).toHaveLength(1)
    // An hour on, the first one has fallen out of the window.
    it_.at(1_000_000 + 3_600_001)
    it_.sees([task({ waiting: true, state: 'failed', finished: true })])
    await it_.beat(() => it_.pusher.sent.length === 2)
    expect(it_.pusher.sent).toHaveLength(2)
  })

  it('sends nothing to a device that was signed out, and writes the row off', async () => {
    // **With no network.** What a phone holds is checked here, so one that is
    // off, lost or on another continent stops being told because of this.
    const it_ = await made({
      devices: [{ id: DEVICE, revoked: 'revoked at the machine' }],
      asked: [DEVICE],
    })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat()
    it_.sees([task({ waiting: true })])
    await it_.beat(async () => (await readPushes(it_.home)).pushes[0]?.forgotten !== null)
    expect(it_.pusher.sent).toEqual([])
    const { pushes } = await readPushes(it_.home)
    expect(pushes[0]?.forgotten).toBe('signed out')
  })
})

describe('who is in front of which screen', () => {
  const both = [
    { id: DEVICE, revoked: null },
    { id: OTHER, revoked: null },
  ]
  /** Two phones, each told through its own push service, and one thing that wants you. */
  async function two() {
    const it_ = await made({ devices: both, asked: [DEVICE] })
    await appendPush(it_.home, {
      kind: 'subscribed',
      device: OTHER,
      at: new Date(1_000).toISOString(),
      endpoint: `${ENDPOINT}-other`,
      ...KEYS,
    })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat()
    return it_
  }

  it('sends nothing to the phone whose own page is in front of somebody, and as ever to the other', async () => {
    // `looking.ts`: about that device and nothing else — so a copied session
    // saying it can quiet only what its own device is sent.
    const it_ = await two()
    it_.push.looking(DEVICE, 1_000_000 - 1_000)
    it_.sees([task({ waiting: true })])
    await it_.beat(() => it_.pusher.sent.length === 1)
    await it_.beat()
    expect(it_.pusher.sent.map((one) => one.to.endpoint)).toEqual([`${ENDPOINT}-other`])
  })

  it('stops quieting it once nobody has touched that page for the window a keypress counts', async () => {
    const it_ = await two()
    it_.push.looking(DEVICE, 1_000_000 - 3 * 60_000)
    it_.sees([task({ waiting: true })])
    await it_.beat(() => it_.pusher.sent.length === 2)
    expect(it_.pusher.sent).toHaveLength(2)
  })

  it('counts a key pressed in this window for every device', async () => {
    // Somebody at the keyboard is not buzzed on their phone.
    const home = await mkdtemp(join(tmpdir(), 'tade-push-'))
    await subscribed(home)
    const config = ConfigSchema.parse({
      surfaces: { web: { enabled: true, push: true, push_key: generateVapid().privateKey } },
    })
    const pusher = scriptedPusher([])
    // As the projection has a task: an approval rather than `waiting`.
    const row = (over: Record<string, unknown> = {}) => {
      const { waiting: _, ...one } = task()
      return { ...one, approval: null, ...over }
    }
    let tasks: readonly unknown[] = [row()]
    // Midday here, outside the quiet hours a push reads by the local hour.
    const now = new Date(2026, 9, 17, 12).getTime()
    const state: { lastKeyAt: number | null } = { lastKeyAt: now - 1_000 }
    const phone = {
      id: DEVICE,
      revoked: null,
      host: 'tade.example.com',
    }
    const push = pushFor(
      { opts: { home, config }, state, now: () => now },
      { writeKey: async () => {}, pusher: () => pusher },
      {
        tasks: () => tasks as never,
        devices: () => [phone as never],
        tell: () => {},
      },
    )
    await push.open()
    push.beat()
    await settle()
    tasks = [row({ approval: { tool: 'bash' } })]
    push.beat()
    await settle()
    expect(pusher.sent).toEqual([])
    // Gone from the keyboard for longer than a keypress counts: the phone is told.
    state.lastKeyAt = now - 3 * 60_000
    tasks = [row({ approval: { tool: 'bash' }, state: 'failed' })]
    push.beat()
    await settle(() => pusher.sent.length === 1)
    expect(pusher.sent).toHaveLength(1)
  })
})

describe('what a push service says back', () => {
  const start = async (answers: number[]) => {
    const it_ = await made({ answers, asked: [DEVICE] })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat()
    return it_
  }

  it('forgets a subscription the service says is gone, and never posts to it again', async () => {
    const it_ = await start([410])
    it_.sees([task({ waiting: true })])
    await it_.beat(async () => (await readPushes(it_.home)).pushes[0]?.forgotten !== null)
    expect(it_.pusher.sent).toHaveLength(1)
    const { pushes } = await readPushes(it_.home)
    expect(pushes[0]?.forgotten).toBe('gone at the push service')
    // A dead endpoint must not be posted to on every beat until somebody
    // notices.
    it_.sees([task({ waiting: true, state: 'failed' })])
    await it_.beat()
    expect(it_.pusher.sent).toHaveLength(1)
  })

  it('retries by the next transition rather than by a timer, and stops after a few', async () => {
    // A `later` is dropped and its key is **not** marked, so the next
    // transition on that task notifies — a retry paced by what happens, which
    // is the only kind a window with no scheduler can honestly offer.
    const it_ = await start([503, 503, 503, 503])
    for (const [at, over] of [
      [1, { waiting: true }],
      [2, { waiting: true, state: 'failed' as const }],
      [3, { waiting: true, state: 'failed' as const, finished: true }],
      [4, { waiting: true, state: 'failed' as const, finished: true, queue: 'held' }],
    ] as const) {
      it_.sees([task(over)])
      await it_.beat(() => it_.pusher.sent.length >= Math.min(at, TRIES))
      expect(it_.pusher.sent.length, `beat ${at}`).toBe(Math.min(at, TRIES))
    }
  })

  it('tries a device it had stopped trying once its page says it is still there', async () => {
    // Left alone after `TRIES` failures *until the phone subscribes again* —
    // and a visit that sends the same subscription is the phone saying so.
    const it_ = await start([503, 503, 503, 201])
    for (const [at, over] of [
      [1, { waiting: true }],
      [2, { waiting: true, state: 'failed' as const }],
      [3, { waiting: true, state: 'failed' as const, finished: true }],
    ] as const) {
      it_.sees([task(over)])
      await it_.beat(() => it_.pusher.sent.length >= at)
    }
    it_.sees([task({ waiting: true, state: 'failed', finished: true, queue: 'held' })])
    await it_.beat()
    expect(it_.pusher.sent).toHaveLength(TRIES)
    await it_.push
      .half()
      .subscribe({ endpoint: ENDPOINT, ...KEYS }, { how: 'remote', device: DEVICE })
    it_.sees([task({ waiting: false, state: 'failed', finished: true, queue: 'held' })])
    await it_.beat()
    it_.sees([task({ waiting: true, state: 'failed', finished: true, queue: 'held' })])
    await it_.beat(() => it_.pusher.sent.length > TRIES)
    expect(it_.pusher.sent.length).toBe(TRIES + 1)
  })

  it('says a refusal in a warning a person can act on, and never retries it', async () => {
    const it_ = await start([401])
    it_.sees([task({ waiting: true })])
    await it_.beat(() => it_.told.some((one) => one.type === 'warning'))
    const warning = it_.told.find((one) => one.type === 'warning')
    expect(String(warning?.detail.message)).toContain('refused')
    expect(String(warning?.detail.message)).toContain('signing key')
  })

  it('survives a sender that threw, and says so', async () => {
    const it_ = await start([])
    it_.pusher.throwOnce('the socket exploded')
    it_.sees([task({ waiting: true })])
    await it_.beat(() => it_.told.some((one) => one.type === 'warning'))
    const warning = it_.told.find((one) => one.type === 'warning')
    expect(String(warning?.detail.message)).toContain('the socket exploded')
    // And a beat after it still works.
    it_.sees([task({ waiting: true, state: 'failed' })])
    await it_.beat(() => it_.pusher.sent.length === 1)
    expect(it_.pusher.sent).toHaveLength(1)
  })
})

describe('the signing key', () => {
  it('generates one the first time it is needed, and writes it where keys live', async () => {
    const it_ = await made({ key: null, asked: [DEVICE] })
    await it_.push.open()
    it_.sees([task()])
    // The beat that finds no key mints one and sends nothing; the next one
    // sends.
    await it_.beat(() => it_.written.length === 1)
    expect(it_.written).toHaveLength(1)
    expect(it_.written[0]?.key).toBe('surfaces.web.push_key')
    expect(() => signingFrom(it_.written[0]?.value ?? '')).not.toThrow()
    expect(it_.pusher.sent).toEqual([])
    // And the key the page is offered is the **public** half, derived.
    expect(it_.push.key()).toBe(signingFrom(it_.written[0]?.value ?? '').publicKey)
  })

  it('mints one and only one, however many beats go by before it lands', async () => {
    // Two keys would be the worse failure: the second makes every
    // subscription the first signed unusable.
    const it_ = await made({ key: null, asked: [DEVICE] })
    await it_.push.open()
    it_.sees([task()])
    it_.push.beat()
    it_.push.beat()
    it_.push.beat()
    await settle(() => it_.written.length > 0)
    expect(it_.written).toHaveLength(1)
  })

  it('says a key somebody pasted is unusable, once, and mints nothing over it', async () => {
    // A key that is set and unreadable is not a key to replace behind
    // somebody's back: they pasted something, they are told, and clearing it
    // is theirs.
    const it_ = await made({ key: 'not-a-key', asked: [DEVICE] })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat(() => it_.told.length > 0)
    await it_.beat()
    expect(it_.written).toEqual([])
    const said = it_.told.filter((one) => String(one.detail.message ?? '').includes('not a usable'))
    expect(said).toHaveLength(1)
    expect(String(said[0]?.detail.message)).toContain('surfaces.web.push_key')
    expect(it_.push.key()).toBe('')
  })

  it('never puts the key in anything it writes down', async () => {
    const it_ = await made({ key: null, asked: [DEVICE] })
    await it_.push.open()
    it_.sees([task()])
    await it_.beat(() => it_.written.length === 1)
    const key = it_.written[0]?.value ?? 'nothing'
    expect(JSON.stringify(it_.told)).not.toContain(key)
  })

  it('reads the environment over the config, like every other key', async () => {
    const mine = generateVapid()
    const had = process.env.TADE_PUSH_KEY
    process.env.TADE_PUSH_KEY = mine.privateKey
    try {
      const it_ = await made({ key: generateVapid().privateKey })
      expect(it_.push.key()).toBe(mine.publicKey)
    } finally {
      if (had === undefined) delete process.env.TADE_PUSH_KEY
      else process.env.TADE_PUSH_KEY = had
    }
  })
})

describe('a device asking to be told', () => {
  const half = async (over: Over = {}) => {
    const it_ = await made(over)
    await it_.push.open()
    return { ...it_, half: it_.push.half() }
  }

  it('writes the row under the session’s own device, and says the host', async () => {
    const it_ = await half()
    const out = await it_.half.subscribe(
      { endpoint: ENDPOINT, ...KEYS },
      { how: 'remote', device: DEVICE },
    )
    expect(out.did).toBe(true)
    expect(out.said).toContain('web.push.apple.com')
    const text = await readFile(join(it_.home, 'web-pushes.jsonl'), 'utf8')
    expect(JSON.parse(text.trim())).toMatchObject({ kind: 'subscribed', device: DEVICE })
  })

  it('refuses a device that is no longer paired', async () => {
    const it_ = await half({ devices: [] })
    await expect(
      it_.half.subscribe({ endpoint: ENDPOINT, ...KEYS }, { how: 'remote', device: DEVICE }),
    ).rejects.toThrow('no longer paired')
  })

  it('refuses a turn at the keyboard, which has no device to write a row under', async () => {
    // There is no control at the machine that subscribes a phone, so a local
    // `From` has no device id — and `paired` then refuses it, rather than a
    // row being written under an empty one.
    const it_ = await half()
    await expect(
      it_.half.subscribe({ endpoint: ENDPOINT, ...KEYS }, { how: 'local' }),
    ).rejects.toThrow('no longer paired')
  })

  it('refuses an endpoint the sender would refuse, at the moment of the write', async () => {
    const it_ = await half()
    await expect(
      it_.half.subscribe(
        { endpoint: 'https://127.0.0.1/x', ...KEYS },
        { how: 'remote', device: DEVICE },
      ),
    ).rejects.toThrow('endpoint')
  })

  it('replaces whatever that device said before', async () => {
    const it_ = await half()
    const from = { how: 'remote', device: DEVICE } as const
    await it_.half.subscribe({ endpoint: ENDPOINT, ...KEYS }, from)
    await it_.half.subscribe({ endpoint: `${ENDPOINT}-new`, ...KEYS }, from)
    const { pushes } = await readPushes(it_.home)
    expect(pushes).toHaveLength(1)
    expect(pushes[0]).toMatchObject({ service: 'web', endpoint: `${ENDPOINT}-new` })
  })

  it('writes nothing for the same subscription told again on a visit, and a row where it moved', async () => {
    // The page sends what its browser holds every time
    // it is opened, so a visit is not a change — and a browser that renewed
    // its subscription without saying so is, which iOS does.
    const it_ = await half()
    const from = { how: 'remote', device: DEVICE } as const
    await it_.half.subscribe({ endpoint: ENDPOINT, ...KEYS }, from)
    const again = await it_.half.subscribe({ endpoint: ENDPOINT, ...KEYS }, from)
    expect(again.did).toBe(false)
    const lines = async () =>
      (await readFile(join(it_.home, 'web-pushes.jsonl'), 'utf8')).trim().split('\n')
    expect(await lines()).toHaveLength(1)
    const renewed = { endpoint: ENDPOINT, ...KEYS, auth: 'B'.repeat(22) }
    expect((await it_.half.subscribe(renewed, from)).did).toBe(true)
    expect(await lines()).toHaveLength(2)
    expect((await readPushes(it_.home)).pushes[0]).toMatchObject({ auth: 'B'.repeat(22) })
  })

  it('forgets its own, and says so where there was nothing to forget', async () => {
    const it_ = await half()
    const from = { how: 'remote', device: DEVICE } as const
    expect((await it_.half.forget(from)).did).toBe(false)
    await it_.half.subscribe({ endpoint: ENDPOINT, ...KEYS }, from)
    expect((await it_.half.forget(from)).did).toBe(true)
    const { pushes } = await readPushes(it_.home)
    expect(pushes[0]?.forgotten).toBe('taken back on the device')
  })

  it('reads the setting at the call rather than when the listener came up', async () => {
    const it_ = await half()
    expect(it_.half.unlocked()).toBe(true)
    Object.assign(it_.config().surfaces.web, { push: false })
    expect(it_.half.unlocked()).toBe(false)
  })

  it('says how many lines of the list could not be read', async () => {
    const home = await mkdtemp(join(tmpdir(), 'tade-push-'))
    homes.push(home)
    await writeFile(join(home, 'web-pushes.jsonl'), 'not json\n{"kind":"nope"}\n')
    const it_ = await made()
    homes.push(it_.home)
    const second = new WebPush({
      home: () => home,
      config: it_.config,
      attention: () => attentionFor('push', {}),
      tasks: () => [],
      devices: () => [],
      reach: () => null,
      lastInputAt: () => null,
      writeKey: () => Promise.resolve(),
      tell: (one) => it_.told.push(one),
      now: () => 1_000,
    })
    await second.open()
    expect(String(it_.told[0]?.detail.message)).toContain('2 line(s)')
  })
})

describe('a native app told through APNs', () => {
  const TOKEN = 'cd'.repeat(32)
  const p8 = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString()
  const APNS = {
    apns_key: p8,
    apns_key_id: 'ABCDE12345',
    apns_team_id: 'TEAM123456',
    apns_topic: 'sh.tade.mobile',
  }
  const from = { how: 'remote', device: DEVICE } as const

  /** A window whose one device registered a token, beaten until it is told about an approval. */
  async function toldOnce(over: Over = {}) {
    const { apnsAnswers, ...rest } = over
    const it_ = await made({ web: APNS, ...rest })
    await it_.push.open()
    await it_.push.half().register({ service: 'apns', token: TOKEN, sandbox: true }, from)
    it_.sees([task({ rev: 'r6' })])
    it_.itemsSee([])
    await it_.beat(() => it_.apns.badges.length >= 1)
    // The first sight sends its own silent nought. These answers belong to
    // the visible alert this helper is about, not to that initial count.
    it_.apns.answers.push(...(apnsAnswers ?? []))
    it_.sees([task({ waiting: true, rev: 'r7' })])
    it_.itemsSee([
      {
        key: 'approval:shop/refunds:a1',
        kind: 'approval',
        from: 'refunds',
        machine: 'laptop',
        says: 'git push origin main',
        task: 'shop/refunds',
        rev: 'r7',
        options: [],
        recommended: null,
        asked: null,
      },
    ])
    await it_.beat(() => it_.apns.sent.length >= 1)
    return it_
  }

  it('registers a token beside the subscriptions, bound to the device, and a visit writes nothing', async () => {
    const it_ = await made()
    await it_.push.open()
    const half = it_.push.half()
    const out = await half.register({ service: 'apns', token: TOKEN, sandbox: false }, from)
    expect(out).toMatchObject({ did: true, said: 'will be told through APNs' })
    const again = await half.register({ service: 'apns', token: TOKEN, sandbox: false }, from)
    expect(again.did).toBe(false)
    const text = await readFile(join(it_.home, 'web-pushes.jsonl'), 'utf8')
    expect(text.trim().split('\n')).toHaveLength(1)
    expect((await readPushes(it_.home)).pushes).toMatchObject([
      { service: 'apns', device: DEVICE, token: TOKEN, sandbox: false, forgotten: null },
    ])
    // The same refusals as a subscription: an unpaired device, a turn at the keyboard.
    await expect(
      half.register({ service: 'apns', token: TOKEN, sandbox: false }, { how: 'local' }),
    ).rejects.toThrow('no longer paired')
  })

  it('replaces a browser subscription with the token: a device is told one way', async () => {
    const it_ = await made({ asked: [DEVICE] })
    await it_.push.open()
    await it_.push.half().register({ service: 'apns', token: TOKEN, sandbox: false }, from)
    const { pushes } = await readPushes(it_.home)
    expect(pushes).toHaveLength(1)
    expect(pushes[0]?.service).toBe('apns')
  })

  it('sends the notice through APNs with its category, to the token’s own host', async () => {
    const it_ = await toldOnce({ web: { ...APNS, push_details: false } })
    expect(it_.apns.sent).toHaveLength(1)
    expect(it_.apns.sent[0]?.to).toEqual({ service: 'apns', token: TOKEN, sandbox: true })
    const notice = it_.apns.sent[0]?.notice
    if (notice === undefined) throw new Error('no APNs notice')
    expect(notice).toEqual({
      title: 'Tade',
      body: '[Approve] An agent',
      tag: 'tade',
      category: 'approval',
      badge: 1,
    })
    expect(apnsPayloadOf(notice).aps).toMatchObject({ badge: 1, sound: 'default' })
    expect(apnsPayloadOf(notice).tade).toBeUndefined()
    expect(it_.pusher.sent).toEqual([])
    expect(it_.apnsKeys[0]?.topic).toBe('sh.tade.mobile')
    expect(it_.told.find((one) => one.type === 'web_pushed')?.detail).toMatchObject({ status: 200 })
  })

  it('carries the work’s address and revision with details on, so an action can act', async () => {
    const it_ = await toldOnce()
    const notice = it_.apns.sent[0]?.notice
    expect(notice?.opens).toBe('/t/shop/refunds')
    expect(notice?.rev).toBe('r7')
  })

  it('hands Apple the Inbox item the notice names, with its own words and answers', async () => {
    const item: LiveItem = {
      key: 'approval:shop/refunds:a1',
      kind: 'approval',
      from: 'refunds',
      machine: 'laptop',
      says: 'git push origin main',
      task: 'shop/refunds',
      rev: 'r7',
      options: [],
      recommended: null,
      asked: null,
    }
    const it_ = await made({ web: APNS })
    it_.itemsSee([item])
    await it_.push.open()
    await it_.push.half().register({ service: 'apns', token: TOKEN, sandbox: true }, from)
    it_.sees([task({ rev: 'r6' })])
    await it_.beat()
    it_.sees([task({ waiting: true, rev: 'r7' })])
    await it_.beat(() => it_.apns.sent.length >= 1)
    expect(it_.apns.sent[0]?.notice).toMatchObject({ opens: '/t/shop/refunds', item })
  })

  it('hands no item with details off, whatever waits', async () => {
    const it_ = await made({ web: { ...APNS, push_details: false } })
    it_.itemsSee([
      {
        key: 'k',
        kind: 'approval',
        from: 'refunds',
        machine: 'laptop',
        says: 'x',
        task: 'shop/refunds',
        rev: 'r7',
        options: [],
        recommended: null,
        asked: null,
      },
    ])
    await it_.push.open()
    await it_.push.half().register({ service: 'apns', token: TOKEN, sandbox: true }, from)
    it_.sees([task({ rev: 'r6' })])
    await it_.beat()
    it_.sees([task({ waiting: true, rev: 'r7' })])
    await it_.beat(() => it_.apns.sent.length >= 1)
    expect(it_.apns.sent[0]?.notice).not.toHaveProperty('item')
  })

  it('forgets a token Apple calls Unregistered, and sends it nothing again', async () => {
    const it_ = await toldOnce({ apnsAnswers: [410] })
    await settle(async () => (await readPushes(it_.home)).pushes[0]?.forgotten !== null)
    expect((await readPushes(it_.home)).pushes[0]?.forgotten).toBe('gone at the push service')
    it_.sees([task({ waiting: true, state: 'failed' })])
    await it_.beat()
    expect(it_.apns.sent).toHaveLength(1)
  })

  it('sends nothing and fails nothing with no APNs key, and the browser goes on', async () => {
    const it_ = await made({
      devices: [
        { id: DEVICE, revoked: null },
        { id: OTHER, revoked: null },
      ],
      asked: [OTHER],
    })
    await it_.push.open()
    await it_.push.half().register({ service: 'apns', token: TOKEN, sandbox: false }, from)
    it_.sees([task()])
    await it_.beat()
    it_.sees([task({ waiting: true })])
    await it_.beat(() => it_.pusher.sent.length === 1)
    expect(it_.pusher.sent).toHaveLength(1)
    expect(it_.apns.sent).toEqual([])
    expect(it_.apnsKeys).toEqual([])
    // Nothing failed, and why the phone hears nothing while its app is closed is said once.
    const warnings = it_.told.filter((one) => one.type === 'warning')
    expect(warnings).toHaveLength(1)
    expect(String(warnings[0]?.detail.message)).toContain(NO_APNS_KEY)
    await it_.beat()
    expect(it_.told.filter((one) => one.type === 'warning')).toHaveLength(1)
  })

  it('says once, in its own words, that a key set wrong cannot be used', async () => {
    const it_ = await made({ web: { ...APNS, apns_key: 'c2VjcmV0LW5vdC1hLWtleQ' } })
    await it_.push.open()
    await it_.push.half().register({ service: 'apns', token: TOKEN, sandbox: false }, from)
    it_.sees([task()])
    await it_.beat()
    await it_.beat()
    const warnings = it_.told.filter((one) => one.type === 'warning')
    expect(warnings).toHaveLength(1)
    expect(String(warnings[0]?.detail.message)).toContain('not a .p8 private key')
    expect(JSON.stringify(it_.told)).not.toContain('c2VjcmV0')
  })

  it('reads the key from $TADE_APNS_KEY first, which wins over the file', async () => {
    const had = process.env.TADE_APNS_KEY
    process.env.TADE_APNS_KEY = p8
    try {
      const it_ = await toldOnce({ web: { ...APNS, apns_key: 'not a key' } })
      expect(it_.apns.sent).toHaveLength(1)
    } finally {
      if (had === undefined) delete process.env.TADE_APNS_KEY
      else process.env.TADE_APNS_KEY = had
    }
  })
})

describe('a native app pushed over tade/1: its token and its Live Activities', () => {
  const p8 = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString()
  const APNS = {
    apns_key: p8,
    apns_key_id: 'ABCDE12345',
    apns_team_id: 'TEAM123456',
    apns_topic: 'sh.tade.mobile',
  }
  const token = (n: number) => n.toString(16).padStart(2, '0').repeat(32)
  const live = (over: Partial<LiveTask> = {}): LiveTask => ({
    id: 'shop/refunds',
    mark: 'working',
    reason: 'agent running',
    since: 1_000,
    ...over,
  })

  async function phone(over: Over = {}) {
    const devices = over.devices ?? [{ id: DEVICE, revoked: null }]
    const it_ = await made({ web: APNS, devices, ...over })
    await it_.push.open()
    return { ...it_, devices }
  }

  it('registers, forgets and refuses as the device that asked, and keeps no token past a revoke', async () => {
    const it_ = await phone()
    const said = await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: true,
    })
    expect(said).toMatchObject({ did: true })
    await it_.push.asked(DEVICE, { kind: 'start', token: token(2), sandbox: true })
    await it_.push.asked(DEVICE, { kind: 'activity', task: null, token: token(3), sandbox: true })
    expect(it_.push.tokensFor(DEVICE).sort()).toEqual([token(1), token(2), token(3)])
    // The file holds tokens and Tade's words, and what a journal line says is never one.
    expect(JSON.stringify(it_.told)).not.toContain(token(1))
    // Somebody not paired is refused in words.
    expect(await it_.push.asked(OTHER, { kind: 'start', token: token(4), sandbox: false })).toBe(
      'that device is no longer paired',
    )
    // Revoked: nothing is pushed to it, and its rows are written off on the next beat.
    it_.devices[0] = { id: DEVICE, revoked: '2026-12-27T00:00:00.000Z' }
    expect(it_.push.tokensFor(DEVICE)).toEqual([])
    await it_.beat(async () => (await readPushes(it_.home)).lives.length === 0)
    const read = await readPushes(it_.home)
    expect(read.lives).toEqual([])
    expect(read.pushes[0]?.forgotten).toBe('signed out')
  })

  it('refuses every ask with notifications off', async () => {
    const it_ = await phone({ web: { ...APNS, push: false } })
    expect(await it_.push.asked(DEVICE, { kind: 'forget' })).toContain('surfaces.web.push')
  })

  it('sends an alert to the registered token', async () => {
    const it_ = await phone()
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    it_.sees([task()])
    await it_.beat()
    it_.sees([task({ waiting: true })])
    await it_.beat(() => it_.apns.sent.length >= 1)
    expect(it_.apns.sent[0]?.to.token).toBe(token(1))
  })

  it('shows the summary only while something waits, from the first wait to the last answer', async () => {
    const it_ = await phone()
    await it_.push.asked(DEVICE, { kind: 'start', token: token(2), sandbox: false })
    const working = [live(), live({ id: 'shop/other' })]
    it_.livesSee(working)
    await it_.beat()
    await it_.beat()
    expect(it_.apns.lived).toEqual([])
    it_.livesSee([live({ mark: 'needs-you' }), live({ id: 'shop/other' })])
    await it_.beat(() => it_.apns.lived.length >= 1)
    expect(it_.apns.lived[0]?.to.token).toBe(token(2))
    expect(it_.apns.lived[0]?.push).toEqual({
      event: 'start',
      badge: 0,
      state: { mark: 'needs-you', reason: '', since: null, waiting: 1, working: 1 },
    })
    await it_.push.asked(DEVICE, { kind: 'activity', task: null, token: token(3), sandbox: false })
    await it_.beat()
    it_.livesSee(working)
    await it_.beat(() => it_.apns.lived.length >= 2)
    expect(it_.apns.lived[1]?.push.event).toBe('end')
    expect(it_.apns.lived[1]?.to.token).toBe(token(3))
  })

  it('updates a followed agent’s activity when it moves, then ends it when its work is finished', async () => {
    const it_ = await phone({ web: { ...APNS, push_details: false } })
    await it_.push.asked(DEVICE, {
      kind: 'activity',
      task: 'shop/refunds',
      token: token(5),
      sandbox: false,
    })
    it_.livesSee([live()])
    await it_.beat()
    it_.livesSee([live({ mark: 'needs-you', reason: 'wants approval: Bash' })])
    await it_.beat(() => it_.apns.lived.length >= 1)
    expect(it_.apns.lived[0]?.push).toEqual({
      event: 'update',
      badge: 0,
      // No clause without details: only the mark and since when.
      state: { mark: 'needs-you', reason: '', since: 1_000, waiting: 1, working: 0 },
      loud: true,
    })
    it_.livesSee([live({ mark: 'done' })])
    await it_.beat(() => it_.apns.lived.length >= 2)
    expect(it_.apns.lived[1]?.push.event).toBe('end')
    // Ended, its token is let go and pushed nothing more.
    await settle(async () => (await readPushes(it_.home)).lives.length === 0)
    expect((await readPushes(it_.home)).lives).toEqual([])
  })

  it('says a followed agent’s lines added and removed, counted only for the agents followed', async () => {
    const it_ = await phone({ web: { ...APNS, push_details: false } })
    await it_.push.asked(DEVICE, {
      kind: 'activity',
      task: 'shop/refunds',
      token: token(5),
      sandbox: false,
    })
    it_.livesSee([live({ files: 3 }), live({ id: 'shop/other' })])
    await it_.beat()
    expect(it_.linesAsked.at(-1)).toEqual(['shop/refunds'])
    it_.linesSee({ 'shop/refunds': { added: 212, removed: 38 } })
    it_.at(1_000_000 + 61_000)
    await it_.beat(() => it_.apns.lived.length >= 1)
    expect(it_.apns.lived[0]?.push).toMatchObject({
      event: 'update',
      state: { mark: 'working', files: 3, added: 212, removed: 38 },
    })
  })

  it('goes quiet past the hour’s loud budget, and follows at most so many agents', async () => {
    const it_ = await phone()
    await it_.push.asked(DEVICE, {
      kind: 'activity',
      task: 'shop/refunds',
      token: token(6),
      sandbox: false,
    })
    it_.livesSee([live()])
    await it_.beat()
    // Each beat flips the followed agent's mark: news every time, loud until the budget is spent.
    for (let n = 0; n <= LIVE_LOUD_PER_HOUR; n++) {
      it_.livesSee([live({ mark: n % 2 === 0 ? 'needs-you' : 'working' })])
      await it_.beat(() => it_.apns.lived.length > n)
    }
    const loud = it_.apns.lived.map((one) => one.push.event === 'update' && one.push.loud)
    expect(loud.filter(Boolean)).toHaveLength(LIVE_LOUD_PER_HOUR)
    expect(loud.at(-1)).toBe(false)
    for (let n = 1; n < ACTIVITIES_MOST; n++)
      await it_.push.asked(DEVICE, {
        kind: 'activity',
        task: `shop/t${n}`,
        token: token(10 + n),
        sandbox: false,
      })
    expect(
      await it_.push.asked(DEVICE, {
        kind: 'activity',
        task: 'shop/more',
        token: token(99),
        sandbox: false,
      }),
    ).toContain(`at most ${ACTIVITIES_MOST}`)
  })

  it('starts the summary again only after a pause, and never where one already runs', async () => {
    const it_ = await phone()
    await it_.push.asked(DEVICE, { kind: 'start', token: token(2), sandbox: false })
    const begin = async () => {
      it_.livesSee([])
      await it_.beat()
      it_.livesSee([live({ mark: 'needs-you' })])
      await it_.beat()
    }
    it_.livesSee([])
    await it_.beat()
    it_.livesSee([live({ mark: 'needs-you' })])
    await it_.beat(() => it_.apns.lived.length >= 1)
    await begin()
    expect(it_.apns.lived).toHaveLength(1)
    it_.at(1_000_000 + LIVE_START_AGAIN_MS)
    await begin()
    await settle(() => it_.apns.lived.length >= 2)
    expect(it_.apns.lived).toHaveLength(2)
    // The phone says its summary runs: while something waits, nothing is started over it.
    await it_.push.asked(DEVICE, { kind: 'activity', task: null, token: token(3), sandbox: false })
    it_.at(1_000_000 + 3 * LIVE_START_AGAIN_MS)
    await it_.beat()
    expect(it_.apns.lived).toHaveLength(2)
    // Once nothing waits it is ended, and the next wait starts one again. The
    // start owed while the old activity ends goes on the first beat after its
    // token is let go — a file write, so waited for rather than counted in beats.
    await begin()
    await settle(() => !it_.push.tokensFor(DEVICE).includes(token(3)))
    await it_.beat(() => it_.apns.lived.length >= 4)
    expect(it_.apns.lived.slice(2).map((one) => [one.push.event, one.to.token])).toEqual([
      ['end', token(3)],
      ['start', token(2)],
    ])
  })

  // The 29 Dec question: the orchestrator's own `tade_ask`, no task, while the app was closed.
  const QUESTION: LiveItem = {
    key: 'asked:df8e7323',
    kind: 'asked',
    from: 'tade',
    machine: 'laptop',
    says: 'How should the place menu work on narrow screens?',
    task: null,
    rev: null,
    options: ['Bottom tab bar', 'Side rail'],
    recommended: 0,
    asked: 'df8e7323',
    changes: false,
  }

  it('keeps the refresh badge-free and sends badge-only alerts as the Inbox count falls', async () => {
    const it_ = await phone({ web: { ...APNS, push_details: false } })
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    const second = { ...QUESTION, key: 'asked:q2', asked: 'q2', says: 'And the Duo?' }
    it_.sees([task()])
    it_.itemsSee([QUESTION, second])
    await it_.beat(() => it_.apns.badges.length >= 1)
    expect(it_.apns.backgrounds).toEqual([])
    expect(it_.apns.badges.map((one) => one.badge)).toEqual([2])
    // One answer elsewhere lowers the icon to the one still waiting, with details off.
    it_.itemsSee([second])
    await it_.beat(() => it_.apns.badges.length >= 2)
    const first = it_.apns.badges[1]
    if (first === undefined) throw new Error('no badge push')
    expect(first.to).toEqual({ service: 'apns', token: token(1), sandbox: false })
    expect(first.badge).toBe(1)
    expect(apnsBadgePayloadOf(first.badge)).toEqual({ aps: { badge: 1 } })
    const refresh = it_.apns.backgrounds[0]
    if (refresh === undefined) throw new Error('no background push')
    expect(apnsBackgroundPayloadOf(refresh.badge)).toEqual({
      aps: { 'content-available': 1 },
      tade: { answered: true },
    })
    // The last answer sends nought, which iOS uses to clear the icon.
    it_.itemsSee([])
    await it_.beat(() => it_.apns.badges.length >= 3)
    const last = it_.apns.badges[2]
    if (last === undefined) throw new Error('no clearing badge push')
    expect(last.badge).toBe(0)
    expect(apnsBadgePayloadOf(last.badge)).toEqual({ aps: { badge: 0 } })
    expect(apnsBackgroundPayloadOf(last.badge).aps).not.toHaveProperty('badge')
    expect(apnsBackgroundPayloadOf(last.badge).aps).not.toHaveProperty('sound')
    expect(it_.apns.sent).toEqual([])
    // The same empty Inbox sends neither another refresh nor another badge.
    await it_.beat()
    expect(it_.apns.backgrounds).toHaveLength(2)
    expect(it_.apns.badges).toHaveLength(3)
  })

  it('sends nought when the last item is answered after an alert carried one', async () => {
    const it_ = await phone()
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    it_.sees([task()])
    it_.itemsSee([])
    await it_.beat(() => it_.apns.badges.length >= 1)
    expect(it_.apns.badges.map((one) => one.badge)).toEqual([0])
    it_.itemsSee([QUESTION])
    await it_.beat(() => it_.apns.sent.length >= 1)
    expect(it_.apns.sent[0]?.notice.badge).toBe(1)
    expect(it_.apns.badges.map((one) => one.badge)).toEqual([0])
    it_.itemsSee([])
    await it_.beat(() => it_.apns.badges.length >= 2)
    expect(it_.apns.badges.map((one) => one.badge)).toEqual([0, 0])
  })

  it('sends badge-only updates inside quiet hours and retries after the wait', async () => {
    const it_ = await phone({ attention: { quiet: '09:00-17:00' }, localHour: 12 })
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    it_.sees([task()])
    it_.itemsSee([])
    await it_.beat(() => it_.apns.badges.length >= 1)
    it_.apns.answers.push(500)
    it_.itemsSee([QUESTION])
    await it_.beat(() => it_.apns.badges.length >= 2)
    expect(it_.apns.sent).toEqual([])
    expect(it_.apns.badges[1]).toMatchObject({ badge: 1, answer: { kind: 'later' } })
    await it_.beat()
    expect(it_.apns.badges).toHaveLength(2)
    it_.at(1_000_000 + BADGE_RETRY_FIRST_MS)
    await it_.beat(() => it_.apns.badges.length >= 3)
    expect(it_.apns.badges[2]).toMatchObject({ badge: 1, answer: { kind: 'sent' } })
    it_.itemsSee([])
    await it_.beat(() => it_.apns.badges.length >= 4)
    expect(it_.apns.badges[3]?.badge).toBe(0)
    expect(it_.apns.sent).toEqual([])
  })

  it('never lets an earlier badge send land after a later one', async () => {
    const it_ = await phone({ attention: { quiet: '09:00-17:00' }, localHour: 12 })
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    it_.sees([task()])
    it_.itemsSee([])
    await it_.beat(() => it_.apns.badges.length >= 1)
    it_.itemsSee([QUESTION])
    await it_.beat(() => it_.apns.badges.length >= 2)

    const sendBadge = it_.apns.badge.bind(it_.apns)
    let started = false
    let release: (() => void) | undefined
    it_.apns.badge = (to, count) => {
      if (count !== 0 || started) return sendBadge(to, count)
      started = true
      return new Promise((resolve) => {
        release = () => resolve(sendBadge(to, count))
      })
    }
    it_.itemsSee([])
    await it_.beat(() => started)
    it_.itemsSee([QUESTION])
    await it_.beat()
    expect(it_.apns.badges).toHaveLength(2)
    if (release === undefined) throw new Error('the first badge send did not start')
    release()
    await settle(() => it_.apns.badges.length >= 4)
    expect(it_.apns.badges.map((one) => one.badge)).toEqual([0, 1, 0, 1])
  })

  it('sends nought once for a token at start, and not again on the next beat', async () => {
    const it_ = await phone()
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    it_.sees([task()])
    it_.itemsSee([])
    await it_.beat(() => it_.apns.badges.length >= 1)
    expect(it_.apns.badges.map((one) => one.badge)).toEqual([0])
    await it_.beat()
    expect(it_.apns.badges.map((one) => one.badge)).toEqual([0])
  })

  it('counts an alert carrying a new token’s first count as that send', async () => {
    const it_ = await phone({ asked: [DEVICE] })
    it_.sees([task()])
    it_.itemsSee([])
    await it_.beat()
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    it_.itemsSee([QUESTION])
    await it_.beat(() => it_.apns.sent.length >= 1)
    expect(it_.apns.sent[0]?.notice.badge).toBe(1)
    expect(it_.apns.badges).toEqual([])
  })

  it('spaces repeated failures, says their run once and keeps trying nought', async () => {
    const it_ = await phone({ attention: { quiet: '09:00-17:00' }, localHour: 12 })
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    it_.sees([task()])
    it_.itemsSee([])
    it_.apns.answers.push(500, 500, 500, 500, 500, 500, 500)
    let at = 1_000_000
    const move = (ms: number) => {
      at += ms
      it_.at(at)
    }
    await it_.beat(() => it_.apns.badges.length >= 1)
    await it_.beat()
    expect(it_.apns.badges).toHaveLength(1)
    move(BADGE_RETRY_FIRST_MS)
    await it_.beat(() => it_.apns.badges.length >= 2)
    await it_.beat()
    expect(it_.apns.badges).toHaveLength(2)
    // The second wait is twice the first, so half of it is still too soon.
    move(BADGE_RETRY_FIRST_MS)
    await it_.beat()
    expect(it_.apns.badges).toHaveLength(2)
    move(BADGE_RETRY_FIRST_MS)
    await it_.beat(() => it_.apns.badges.length >= 3)
    move(4 * BADGE_RETRY_FIRST_MS)
    await it_.beat(() => it_.apns.badges.length >= 4)
    move(8 * BADGE_RETRY_FIRST_MS)
    await it_.beat(() => it_.apns.badges.length >= 5)
    move(16 * BADGE_RETRY_FIRST_MS)
    await it_.beat(() => it_.apns.badges.length >= 6)
    // The sixth failure reaches the cap; the clear is still tried after it.
    move(BADGE_RETRY_MAX_MS)
    await it_.beat(() => it_.apns.badges.length >= 7)
    expect(it_.apns.badges.map((one) => one.badge)).toEqual([0, 0, 0, 0, 0, 0, 0])
    expect(
      it_.told.filter((one) => one.detail.badge === 0 && one.detail.status === 500),
    ).toHaveLength(1)
  })

  it('tries a changed count at once, including a clear', async () => {
    const it_ = await phone({ attention: { quiet: '09:00-17:00' }, localHour: 12 })
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    it_.sees([task()])
    it_.itemsSee([])
    it_.apns.answers.push(500)
    await it_.beat(() => it_.apns.badges.length >= 1)
    expect(it_.apns.badges[0]).toMatchObject({ badge: 0, answer: { kind: 'later' } })
    it_.itemsSee([QUESTION])
    await it_.beat(() => it_.apns.badges.length >= 2)
    expect(it_.apns.badges[1]).toMatchObject({ badge: 1, answer: { kind: 'sent' } })
    it_.itemsSee([])
    await it_.beat(() => it_.apns.badges.length >= 3)
    expect(it_.apns.badges.map((one) => one.badge)).toEqual([0, 1, 0])
    expect(it_.apns.badges[2]).toMatchObject({ answer: { kind: 'sent' } })
  })

  it('alerts the phone for the orchestrator’s own question, with its category and answers', async () => {
    const it_ = await phone()
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    it_.sees([task()])
    await it_.beat()
    it_.itemsSee([QUESTION])
    await it_.beat(() => it_.apns.sent.length >= 1)
    expect(it_.apns.sent).toHaveLength(1)
    const sent = it_.apns.sent[0]?.notice
    if (sent === undefined) throw new Error('no APNs notice')
    expect(sent.category).toBe('asked')
    expect(sent.about).toBe(QUESTION.key)
    expect(sent.item).toMatchObject({ options: QUESTION.options, asked: 'df8e7323' })
    // One Inbox question, through the beat and scripted sender, to the bytes a device gets.
    expect(apnsPayloadOf(sent).aps).toMatchObject({
      alert: { title: 'tade asks · laptop', body: `[Question] ${QUESTION.says}` },
      badge: 1,
      sound: 'default',
      category: 'asked',
    })
    // Once told, the same question waiting on is not told again.
    await it_.beat()
    expect(it_.apns.sent).toHaveLength(1)
  })

  it('carries the same Inbox count to every paired device, with details off and no work named', async () => {
    const it_ = await phone({
      web: { ...APNS, push_details: false },
      devices: [
        { id: DEVICE, revoked: null },
        { id: OTHER, revoked: null },
      ],
    })
    await it_.push.asked(DEVICE, {
      kind: 'register',
      service: 'apns',
      token: token(1),
      sandbox: false,
    })
    await it_.push.asked(OTHER, {
      kind: 'register',
      service: 'apns',
      token: token(2),
      sandbox: false,
    })
    it_.sees([task()])
    it_.itemsSee([])
    await it_.beat()
    it_.itemsSee([QUESTION])
    await it_.beat(() => it_.apns.sent.length >= 2)
    const one = it_.apns.sent.find((sent) => sent.to.token === token(1))?.notice
    const other = it_.apns.sent.find((sent) => sent.to.token === token(2))?.notice
    if (one === undefined || other === undefined) throw new Error('not both devices were told')
    for (const notice of [one, other]) {
      expect(notice.badge).toBe(1)
      const payload = apnsPayloadOf(notice)
      expect(payload.aps).toMatchObject({ badge: 1, sound: 'default' })
      expect(payload.tade).toBeUndefined()
      expect(notice).not.toHaveProperty('item')
    }
  })

  it('sends a notification with sound for each Inbox kind that needs the person', async () => {
    const cases: {
      name: string
      item: LiveItem
      after: readonly TaskNow[]
      category: string
    }[] = [
      {
        name: 'question',
        item: QUESTION,
        after: [task({ rev: 'r6' })],
        category: 'asked',
      },
      {
        name: 'approval',
        item: {
          key: 'approval:shop/refunds:a1',
          kind: 'approval',
          from: 'refunds',
          machine: 'laptop',
          says: 'git push origin main',
          task: 'shop/refunds',
          rev: 'r7',
          options: [],
          recommended: null,
          asked: null,
        },
        after: [task({ waiting: true, rev: 'r7' })],
        category: 'approval',
      },
      {
        name: 'document',
        item: {
          key: 'document:shop/refunds:plan',
          kind: 'document',
          from: 'refunds',
          machine: 'laptop',
          says: 'Read the plan',
          task: 'shop/refunds',
          rev: 'r7',
          options: [],
          recommended: null,
          asked: null,
        },
        after: [task({ rev: 'r6' })],
        category: 'document',
      },
      {
        name: 'failed agent',
        item: {
          key: 'stuck:shop/refunds',
          kind: 'stuck',
          from: 'refunds',
          machine: 'laptop',
          says: 'The agent failed',
          task: 'shop/refunds',
          rev: 'r7',
          options: [],
          recommended: null,
          asked: null,
        },
        after: [task({ state: 'failed', rev: 'r7' })],
        category: 'stuck',
      },
      {
        name: 'blocked agent',
        item: {
          key: 'blocked:shop/refunds',
          kind: 'blocked',
          from: 'refunds',
          machine: 'laptop',
          says: 'The agent is blocked',
          task: 'shop/refunds',
          rev: 'r7',
          options: [],
          recommended: null,
          asked: null,
        },
        after: [task({ state: 'blocked', rev: 'r7' })],
        category: 'blocked',
      },
    ]
    for (const one of cases) {
      const it_ = await phone()
      await it_.push.asked(DEVICE, {
        kind: 'register',
        service: 'apns',
        token: token(1),
        sandbox: false,
      })
      it_.sees([task({ rev: 'r6' })])
      it_.itemsSee([])
      await it_.beat()
      it_.sees(one.after)
      it_.itemsSee([one.item])
      await it_.beat(() => it_.apns.sent.length >= 1)
      expect(it_.apns.sent, one.name).toHaveLength(1)
      const sent = it_.apns.sent[0]?.notice
      if (sent === undefined) throw new Error(`no APNs notice for ${one.name}`)
      const payload = apnsPayloadOf(sent)
      expect(payload.aps, one.name).toMatchObject({
        badge: 1,
        sound: 'default',
        category: one.category,
      })
      expect(payload.aps, one.name).toHaveProperty('alert')
    }
  })

  it('counts a question with no task in the summary, and ends it the beat it is answered anywhere', async () => {
    const it_ = await phone()
    await it_.push.asked(DEVICE, { kind: 'activity', task: null, token: token(3), sandbox: false })
    it_.livesSee([live()])
    it_.itemsSee([QUESTION])
    await it_.beat()
    // A second question arrives: the count goes up, pushed loud at once.
    const second = { ...QUESTION, key: 'asked:q2', asked: 'q2', says: 'And the Duo?' }
    it_.itemsSee([QUESTION, second])
    await it_.beat(() => it_.apns.lived.length >= 1)
    expect(it_.apns.lived[0]?.push).toMatchObject({
      event: 'update',
      badge: 2,
      loud: true,
      state: { waiting: 2, top: { key: QUESTION.key } },
    })
    // One answered on another surface: the count goes down at once, never a minute later.
    it_.itemsSee([second])
    await it_.beat(() => it_.apns.lived.length >= 2)
    expect(it_.apns.lived[1]?.push).toMatchObject({
      event: 'update',
      badge: 1,
      state: { waiting: 1, top: { key: 'asked:q2' } },
    })
    // The last one answered: the summary ends — never “needs you 0”.
    it_.itemsSee([])
    await it_.beat(() => it_.apns.lived.length >= 3)
    expect(it_.apns.lived[2]?.push).toMatchObject({ event: 'end', badge: 0 })
    expect(
      it_.apns.lived.some((one) => one.push.state.waiting === 0 && one.push.event !== 'end'),
    ).toBe(false)
  })

  it('tells an activity the app started itself what this machine counts, once, quietly', async () => {
    // The app counts its tasks alone, so it started the summary at “◆ 0” over a
    // question that names no task; the next beat puts this machine's count on it.
    const it_ = await phone()
    it_.livesSee([live()])
    it_.itemsSee([QUESTION])
    await it_.beat()
    await it_.push.asked(DEVICE, { kind: 'activity', task: null, token: token(3), sandbox: false })
    await it_.beat(() => it_.apns.lived.length >= 1)
    expect(it_.apns.lived[0]?.push).toMatchObject({
      event: 'update',
      badge: 1,
      loud: false,
      state: { waiting: 1, top: { key: QUESTION.key } },
    })
    await it_.beat()
    expect(it_.apns.lived).toHaveLength(1)
  })

  it('lets go of an activity the phone ended, and of one Apple says is gone', async () => {
    const it_ = await phone({ apnsAnswers: [410] })
    await it_.push.asked(DEVICE, { kind: 'activity', task: null, token: token(6), sandbox: false })
    await it_.push.asked(DEVICE, {
      kind: 'activity',
      task: 'shop/refunds',
      token: token(7),
      sandbox: false,
    })
    expect(await it_.push.asked(DEVICE, { kind: 'ended', task: 'shop/refunds' })).toMatchObject({
      did: true,
    })
    it_.livesSee([live()])
    await it_.beat()
    it_.livesSee([live({ mark: 'needs-you' })])
    await it_.beat(() => it_.apns.lived.length >= 1)
    await settle(async () => (await readPushes(it_.home)).lives.length === 0)
    expect((await readPushes(it_.home)).lives).toEqual([])
  })
})
