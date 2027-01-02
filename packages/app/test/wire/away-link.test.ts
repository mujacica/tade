import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import type { EventFilter, LaneId, TadeEvent } from '@tade/core'
import {
  NEW_AGENT,
  noSpend,
  ScheduleDoes,
  TADE,
  TODO_READS,
  taskDocumentsDir,
  threadAgentOf,
  todosFrom,
  writeSetting,
} from '@tade/core'
import { objectIn, textOf, workIn } from '@tade/harnesses-core'
import {
  ASKED_IN,
  ATTACHED,
  attachedPicture,
  CARDED_ACCOUNT,
  CARDED_GROUP,
  CARDED_PROJECT,
  CHECK_ROWS_SAID,
  CHECKED_AGO_MS,
  COMMIT_SUBJECT_SAID,
  COMMITTED_MOST,
  DOCUMENT_WORDS_SAID,
  FINISHED,
  FOOT_SAID,
  GLANCED_PLAN,
  GLANCED_UNREAD,
  GLANCED_USD,
  HUNKED_KEY,
  HUNKED_LINES,
  HUNKED_LONG,
  HUNKED_LONG_PATH,
  HUNKED_PATH,
  HUNKED_SAID,
  PAGED_NOTE,
  SETTING_KEY,
  SETTING_QUIET,
  SIDED_LONG_PATH,
  SIDED_PATH,
  SIDED_SAID,
  SIDED_SCHEDULE,
  STARTED,
  serverConformance,
  THREAD_FILE_ID,
  THREADED_CHANNEL,
  THREADED_TITLE,
  TOOL_CALLED,
  VITALS_SAID,
} from '@tade/protocol/conformance'
import { type Item, LINK_PATH, PROTOCOL, sessionProof } from '@tade/protocol/frames'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { askToLink, pollOnce } from '@tade/protocol/linking'
import { JobSaid } from '@tade/protocol/pages'
import type { Asker } from '@tade/protocol/serve'
import { TODOS_READ_PAGE } from '@tade/protocol/todos'
import { ShareStore, WorkKept } from '@tade/web'
import { postedOf } from '@tade/web/noticed'
import type { WorkSource } from '@tade/workbench'
import { ThreadAsks } from '@tade/workbench/thread-asks'
import { ThreadWords } from '@tade/workbench/thread-words'
import { afterEach, describe, expect, it } from 'vitest'
import { gitEnv, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { colourWith } from '../../src/highlight.ts'
import type { ServerHeld } from '../../src/servers.ts'
import { emptyTranscript, fromThinker, type ThinkerEvent, tadeDid } from '../../src/transcript.ts'
import { AccountsHere } from '../../src/wire/accounts-here.ts'
import { askableIn } from '../../src/wire/askable.ts'
import { AwayBackend, LINK_DEVICES_FILE } from '../../src/wire/away-link.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { requireHighlighter } from '../../src/wire/highlighter.ts'
import { ProjectsHere } from '../../src/wire/projects-here.ts'
import { ThreadModelChange } from '../../src/wire/thread-model-change.ts'
import { fileNamed, ThreadMore } from '../../src/wire/thread-more.ts'
import { ThreadReads } from '../../src/wire/thread-reads.ts'
import { commandSaid } from '../../src/wire/thread-say.ts'
import { ThreadTalk } from '../../src/wire/thread-talk.ts'
import { Threads } from '../../src/wire/threads.ts'
import type { TalkWith } from '../../src/wire/web-asking.ts'
import type { AwayDeps } from '../../src/wire/web-deps.ts'
import { keptFiles } from '../../src/wire/web-files.ts'
import { runWorkJob } from '../../src/wire/work.ts'
import type { WorkDoor } from '../../src/wire/work-door.ts'
import { closeAll, type Machine, machine, paired, revOf, sendTo, waitFor } from './away-harness.ts'
import { realWriteKey } from './away-settings.ts'

// The laptop's Away speaking `tade/1`: held to the protocol's own server suite
// through a real Away listener, a real workbench and its journal — the same
// suite a Tade Server is held to (`server/test/link.test.ts`), so a native
// client has one protocol whichever machine it talks to. And what only a
// laptop's door is: a code approved at the window, and a session only on this
// machine's own door until a login from away is built.

afterEach(closeAll)

/** A proxy's name this machine is reached by, which is not this machine's own door. */
const PROXIED = 'mac.example.ts.net'

/** A real picture, one pixel: what the gallery's preview is made small from. */
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/**
 * A `fetch` that names `host` in its `Host` header, as a proxy in front of the
 * loopback listener does: `fetch` itself will not send one it did not choose.
 */
function asHost(host: string): typeof fetch {
  return (input, init) =>
    new Promise((resolve, reject) => {
      const sent = request(
        String(input),
        {
          method: init?.method ?? 'GET',
          headers: { ...(init?.headers as Record<string, string>), host },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => {
            const headers = new Headers()
            for (const [name, value] of Object.entries(res.headers)) {
              if (typeof value === 'string') headers.set(name, value)
            }
            resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers }))
          })
        },
      )
      sent.on('error', reject)
      sent.end(typeof init?.body === 'string' ? init.body : undefined)
    })
}

/** The laptop's own approve: the AWAY panel's yes for the code that is waiting. */
async function approve(one: Machine, code: string): Promise<void> {
  const until = Date.now() + 5_000
  const held = one.away as unknown as { linking: { code: string } | null }
  while (held.linking?.code !== code) {
    if (Date.now() > until) throw new Error(`the window was never asked about ${code}`)
    await new Promise((done) => setTimeout(done, 10))
  }
  await one.away.decide(true)
}

/** Its device revoked at the machine, as the panel's Sign out does. */
async function revoke(one: Machine, device: string): Promise<void> {
  await one.away.carry(`away-revoke:${device}`)
}

/**
 * An agent's record, one line of its words in it, read through the window's own work thread: what a
 * `work` read answers, where the Mac app and a phone draw an agent's screen from.
 */
function agentRecord(): { work: WorkDoor; agentWork: (task: string) => Promise<WorkSource> } {
  const file = join(tmp('tade-away-link-work-'), 'record.jsonl')
  writeFileSync(file, `${JSON.stringify({ text: 'The migration is written; its tests pass.' })}\n`)
  const kept = new WorkKept()
  const work: WorkDoor = {
    ask: (job, signal) =>
      runWorkJob(
        job,
        {
          adapter: () => ({
            work: (_task, _cwd, ask) =>
              workIn(file, ask, {
                read: (line) => {
                  const text = textOf(objectIn(line)?.text)
                  return text === null
                    ? null
                    : [{ kind: 'reply', at: 0, message: null, text, part: null }]
                },
              }),
            workThreads: async () => [],
          }),
          wait: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 20))),
          now: () => Date.now(),
          text: null,
          kept,
        },
        () => signal.aborted,
      ),
  }
  const agentWork = async (task: string): Promise<WorkSource> => ({
    harness: 'pi',
    task,
    cwd: '/work/app',
    options: { runDir: 'r', socketDir: 's', approvals: 'bypass' },
    everyMs: 250,
    can: {} as WorkSource['can'],
  })
  return { work, agentWork }
}

/**
 * The orchestrator's own questions the Inbox holds beside `q-route`, each
 * naming no task: what the `questioning` hook puts between two beats.
 */
const askedHere = new WeakMap<Machine, { key: string; id: string }[]>()

/** A machine with acting and talking on, listening, and a question waiting on the person. */
async function laptop(
  over: {
    busy?: () => boolean
    stop?: () => Promise<boolean>
    talks?: AwayDeps['talks']
    talkWith?: AwayDeps['talkWith']
    jobOpened?: AwayDeps['jobOpened']
    sharing?: AwayDeps['sharing']
    link?: AwayDeps['link']
  } = {},
): Promise<Machine> {
  const one: Machine = await machine({
    threads: (wire) => threadsFor(wire),
    // Settings' Accounts, Projects and Groups, by the window's own halves (`card-reads.ts`).
    cards: (wire) => ({
      accounts: new AccountsHere(wire, {
        use: () => {},
        reread: () => {},
        moveThinker: () => {},
        setTade: async () => 'Tade runs as it.',
      }),
      // What a link wrote is taken up as the window takes it (`Settings.use`), so a look after reads it.
      projects: new ProjectsHere(wire, {
        use: () => {
          wire.opts.config = wire.opts.client.config
        },
      }),
    }),
    // Its agents' own records, read as its Away page reads them (`work`).
    ...agentRecord(),
    talking: true,
    writesSaid: true,
    pushes: true,
    rail: true,
    linked: true,
    ...over,
    // The sizes a start may take, as the protocol's suite reads them off a look.
    sizes: { small: 'server-flash', medium: 'server-sol', large: 'server-opus' },
    inbox: () => ({
      waiting: [
        // Read at the call, after `one` is made: the questions put to it since.
        ...(askedHere.get(one) ?? []).map((asked) => ({
          key: asked.key,
          rev: `person:${asked.id}`,
          kind: 'asked' as const,
          group: 'asks' as const,
          owner: 'person' as const,
          project: '',
          task: null,
          since: Date.now(),
          says: 'How should the place menu work on narrow screens?',
          options: ['Bottom tab bar', 'Side rail'],
          recommended: 0,
          asked: asked.id,
          seen: false,
          doc: null,
        })),
        {
          key: 'asked:q-route',
          rev: 'r1',
          kind: 'asked',
          group: 'asks',
          owner: 'person',
          project: 'app',
          task: 'app/migration',
          since: Date.now(),
          says: 'Which model route?',
          options: ['A', 'B'],
          recommended: null,
          asked: 'q-route',
          seen: false,
          doc: null,
        },
      ],
      answered: [],
    }),
  })
  await one.away.open()
  return one
}

/**
 * The window's own Threads place and its talk, over a harness's wiring: what
 * `heart.ts` hands Away, with a thread agent stood in for (a topic's agent
 * here is a lane the harness says runs or does not) and the orchestrator
 * answering nothing.
 */
const held = new WeakMap<Wiring, Threads>()
/** Whether the orchestrator answers nothing now, by its wiring (`answering.failing`). */
const failing = new WeakSet<Wiring>()
/** The agent at work here, to be mentioned in a thread. */
const AT_WORK = 'app/ci-cache'
function threadsFor(wire: Wiring): AwayDeps['threads'] {
  const threads = new Threads(wire, {
    waiting: () => [],
    archiveWaiting: () => [],
    words: null,
  })
  held.set(wire, threads)
  // What the window's beat hands it as the journal is written (`heart.ts`'s subscription).
  wire.opts.client.subscribe((event) => threads.heard(event))
  const words = new ThreadWords(wire.opts.home, (input) => wire.opts.client.log.append(input))
  const agents = new Map<string, { running: boolean; told?: boolean; turns?: number }>()
  const asks = new ThreadAsks({
    home: wire.opts.home,
    append: (input) => wire.opts.client.log.append(input),
    whose: () => ({}),
    trouble: (_task, why) => {
      throw new Error(why)
    },
  })
  const talk = new ThreadTalk({
    threads,
    words,
    log: wire.opts.client.log,
    tasks: () => [],
    askable: async ({ thread }) => {
      const own = thread === null ? null : threadAgentOf(thread)
      const one = thread === null ? undefined : threads.shown()?.fold.byKey.get(thread)
      return askableIn({
        config: wire.opts.config,
        owner: TADE,
        agents: [{ task: AT_WORK, state: 'working' }],
        own:
          own === null
            ? { id: NEW_AGENT, state: null }
            : { id: own, state: agents.has(thread ?? '') ? 'idle' : null },
        inThread: new Set(one?.answered ?? []),
      })
    },
    asks,
    freely: async () => true,
    since: () => null,
    filePath: async () => null,
    lost: () => {},
    projects: () => Object.keys(wire.opts.config.projects),
    // The agent at work answers what it is told in the thread that asked, as its turn ends.
    steer: async (task) => {
      asks.began(task)
      asks.ended(task, 'Half way.')
      return 'told'
    },
    ask: async (words) => {
      if (failing.has(wire)) throw new Error('ECONNRESET')
      return `heard: ${words}`
    },
    said: () => {},
    agentIn: async (thread) => {
      const one = agents.get(thread)
      return one === undefined ? null : one.running ? 'running' : 'stopped'
    },
    startAgent: async (thread) => {
      agents.set(thread, { running: true })
      return { agent: `here/${thread.slice('topic:'.length)}`, harness: 'pi', cwd: '~' }
    },
  })
  // Threads' second shape, as `heart.ts` hands it: the config as it is, and a model change
  // applied between turns (`ThreadModelChange`) — here every stood-in agent is idle.
  const models = new ThreadModelChange({
    tell: (detail, by) => threads.told('thread_model', detail, by),
    standing: async (thread) =>
      agents.get(thread)?.running ? 'idle' : agents.has(thread) ? 'stopped' : 'none',
    restart: async () => {},
    subscribe: (fn) => wire.opts.client.log.subscribe(fn, { types: ['turn_done'] }),
    agentOf: (thread) => (thread.startsWith('topic:') ? `here/${thread.slice(6)}` : null),
    warn: () => {},
  })
  const more = new ThreadMore({
    home: wire.opts.home,
    config: () => wire.opts.config,
    thinksAt: () => [],
    told: (thread) => threads.placesTold()?.threads.get(thread),
    pending: (thread) => models.pending(thread),
    channelMuted: () => false,
    changeModel: (thread, told, by) => models.change(thread, told, by),
    channelModelSet: async () => 'set',
    calledState: () => 'working',
    jobOf: () => ({ title: null, doing: null, model: null }),
    liveIn: () => ({ called: 'working', doing: null, worked: null }),
    // A handed file by its id, out of where devices' files are kept, as `heart.ts` looks it up.
    fileOf: async (id) => {
      const path = await keptFiles(wire.opts.home).path(id)
      return path === null ? null : { ...fileNamed(path), path }
    },
    // A stood-in agent's state word, what it knows and its fresh start: the window's own shapes.
    doingOf: (thread) => {
      const one = agents.get(thread.key)
      if (!one?.running) return null
      return thread.waiting > 0 ? 'Waits for you' : 'Thinking'
    },
    knows: async (thread) => {
      const one = agents.get(thread)
      return {
        conversation: one
          ? { harness: 'pi', kept: true, told: one.told ?? false, turns: one.turns ?? 0, since: 0 }
          : null,
        notes: [{ text: 'Answer in short sentences.', from: null }],
        summaries: [],
        summary: null,
        fresh: one ? null : 'it has no agent to start fresh yet',
      }
    },
    fresh: async (thread) => {
      agents.set(thread, { running: true, told: true, turns: 0 })
      return 'started fresh'
    },
  })
  const reads = new ThreadReads({
    threads,
    waiting: () => [],
    schedules: () => [],
    known: () => [],
    agents: async () =>
      new Map(
        [...agents].map(([topic, one]) => [
          topic,
          {
            id: `here/${topic.slice('topic:'.length)}`,
            running: one.running,
            // Started on words, so in its first turn for as long as it runs here.
            turning: one.running,
            harness: 'pi',
            cwd: '~',
            since: null,
          },
        ]),
      ),
    words: () => [],
    start: (req) => talk.start(req),
    retry: (thread, line, by) => talk.retry(thread, line, by),
    ahead: (id, line) => talk.ahead(id, line),
    askable: (at) => talk.known(at),
    startAgent: async (thread) => {
      const back = agents.has(thread)
      agents.set(thread, { running: true })
      return { agent: `here/${thread.slice('topic:'.length)}`, back }
    },
    stopAgent: async (thread) => {
      agents.set(thread, { running: false })
    },
    now: () => Date.now(),
    more,
  })
  return {
    reads,
    acting: reads.acting(),
    secondShape: true,
    askedIn: (id, thread, seq) => threads.askedIn(id, thread, seq),
    namesFile: (id) =>
      threads
        .shown()
        ?.fold.threads.some((one) =>
          one.lines.some((line) => line.files?.some((file) => file.id === id)),
        ) ?? false,
    say: async (thread, text, key, device, files, to) => {
      try {
        // A thread's own command at the machine, as `heart.ts` routes it (`commandSaid`).
        const said = { thread, text, key, device, files: files?.length ?? 0 }
        if ((await commandSaid(threads, talk, said)) !== null) return null
        await talk.say(thread, text, {
          from: { device, key },
          files: (files ?? []).map((one) => ({ ...one, ...fileNamed(one.path) })),
          ...(to ? { to } : {}),
        })
        return null
      } catch (err) {
        return String(err)
      }
    },
  }
}

// Code is coloured with the machine's highlight.js, as the heart registers it (`spans`).
colourWith(requireHighlighter)

serverConformance('a laptop’s Away', async () => {
  // The orchestrator, once it is thinking: what is said to it begins a turn
  // that only a stop ends, each said as the window's subject says it moved.
  let thinks = false
  let busy = false
  const one = await laptop({
    busy: () => busy,
    stop: async () => {
      busy = false
      one.away.talkMoved()
      return true
    },
  })
  const url = `http://127.0.0.1:${one.port}`
  return {
    url,
    lane: null,
    // Its terminals: a real shell in the project, the task's agent a real one, at this machine's own door.
    shells: {
      project: 'app',
      agent: async () => {
        const id = `${one.task}/agent` as LaneId
        if (one.client.lane(id)?.alive !== true)
          await one.client.spawn({
            id,
            task: one.task as never,
            kind: 'agent',
            cwd: one.root,
            command: '/bin/sh',
            args: [],
            cols: 80,
            rows: 24,
            title: 'an agent',
          })
        return { id, since: one.client.lane(id)?.startedAt ?? 0 }
      },
      secret: {
        typed: 'AWS_SECRET_ACCESS_KEY=abcdEFGH1234abcdEFGH1234abcd""EFGH1234abcd',
        never: 'abcdEFGH1234abcdEFGH1234abcdEFGH1234abcd',
      },
      acting: async (on) => {
        await realWriteKey(one.wire)('surfaces.web.acting', on, String(!on))
        one.away.actingChanged()
      },
      lines: async () =>
        (await one.client.events({ types: ['web_did'] })).map((event) => event.detail),
      terminalHere: true,
    },
    approve: (code) => approve(one, code),
    happen: async () => {
      await one.client.log.append({
        type: 'task_named',
        task: one.task,
        detail: { name: 'the migration' },
      })
    },
    happenMany: async (count, bytes) => {
      await Promise.all(
        Array.from({ length: count }, () =>
          one.client.log.append({
            type: 'task_named',
            task: one.task,
            detail: { name: 'the migration', ...(bytes > 0 ? { words: 'x'.repeat(bytes) } : {}) },
          }),
        ),
      )
    },
    conversed: async (lines) => {
      for (const line of lines) await one.client.log.append({ ...line, task: null })
    },
    // The sockets `tade/1` holds open at this machine's Away, as the panel draws them live.
    connected: () =>
      (one.away as unknown as { link: { connected(): string[] } | null }).link?.connected() ?? [],
    parkable: async () => {
      await one.refresh()
      return { task: one.task, was: revOf(one, one.task) }
    },
    // Its agent at work, told from a device what it handed over (`steerFiles`): as its Away's verb does.
    steering: async () => {
      one.running(one.task)
      await one.refresh()
      return {
        task: one.task,
        was: revOf(one, one.task),
        told: () =>
          one.told
            .filter((said) => said.task === one.task)
            .map((said) => ({ said: said.said, pictures: said.pictures ?? 0 })),
      }
    },
    revoke: (device) => revoke(one, device),
    // Away is a window's: stopping it and opening it again on the same home is a restart.
    restart: async () => {
      await one.away.stop()
      await one.away.open()
    },
    // The history is lost: the machine's journal begins a new epoch, as a fold or a restore does.
    loseHistory: async () => {
      const client = one.client as unknown as { machine: { epoch: { id: string; at: string } } }
      client.machine.epoch = { id: 'f00df00df00df00d', at: new Date().toISOString() }
    },
    // A question waits on the person: the glance says its task, with its revision.
    waiting: async () => {
      one.running(one.task)
      one.waiting(one.task, 'req-1')
      await one.refresh()
      return one.task
    },
    // Where a phone is pushed: among Away's own subscriptions, none once it is revoked.
    pushTokens: async (device) => one.away.pushTokens(device),
    // An approval comes to wait on the person between two beats: the window's
    // own beat decides a notice and posts it down the device's socket.
    noticing: async () => {
      one.running(one.task)
      await one.refresh()
      one.waiting(one.task, `req-${Date.now()}`)
      await one.refresh()
    },
    // The orchestrator's own question comes to wait between two beats: the
    // window's beat tells the device of it, as a question, by the item alone.
    questioning: async () => {
      await one.refresh()
      askedHere.set(one, [{ key: 'asked:conf-q', id: 'conf-q' }])
      await one.refresh()
    },
    repliesRead: async (device, threads) => {
      // The door the push beat itself clears through (`WebPush.clearRead`).
      const { push } = one.away as unknown as {
        push: { deps: { posts: { clear: (to: string, threads: readonly string[]) => void } } }
      }
      push.deps.posts.clear(device, threads)
    },
    // A reply notice through the same postedOf mapping and link door the beat uses.
    replied: async (device) => {
      const link = (
        one.away as unknown as {
          link: {
            server: { notify: (to: string, notice: ReturnType<typeof postedOf>) => number }
          } | null
        }
      ).link
      if (link === null) throw new Error('not posting')
      link.server.notify(
        device,
        postedOf({
          title: 'Tade',
          body: '[Reply] Fan noise · #general: mds_stores…',
          tag: 'tade',
          category: 'replied',
          thread: 'topic:fan-noise',
        }),
      )
    },
    // A channel the person made, and a topic they started in it: the lines its buttons write.
    threading: async () => {
      const topic = `topic:${Math.random().toString(16).slice(2, 10)}`
      await one.client.log.append({
        type: 'place_made',
        task: null,
        detail: {
          place: `channel:${THREADED_CHANNEL}`,
          name: THREADED_CHANNEL,
          said: THREADED_CHANNEL,
          by: 'you',
        },
      })
      await one.client.log.append({
        type: 'thread_started',
        task: null,
        detail: {
          thread: topic,
          home: `channel:${THREADED_CHANNEL}`,
          title: THREADED_TITLE,
          said: 'what goes in it?',
          by: 'you',
        },
      })
      await held.get(one.wire)?.ready()
      return { topic }
    },
    answering: async () => ({
      agent: AT_WORK,
      elsewhere: 'northwind',
      failing: (on) => {
        if (on) failing.add(one.wire)
        else failing.delete(one.wire)
      },
    }),
    // Its own agent waited on CI and the wait settled: the settling line says how long (#109).
    threadWaiting: async (topic) => {
      const agent = threadAgentOf(topic)
      if (agent === null) throw new Error(`${topic} has no agent of its own`)
      await one.client.log.append({
        type: 'agent_waiting',
        task: agent,
        detail: { id: 'w-ci-1', for: 'ci', branch: 'main' },
      })
      await one.client.log.append({
        type: 'ci_settled',
        task: agent,
        detail: { wait: 'w-ci-1', state: 'passed' },
      })
      await held.get(one.wire)?.ready()
    },
    // A line said with a picture a device handed over: kept where devices' files are, by its id.
    threadPicturing: async (topic) => {
      const folder = join(one.wire.opts.home, 'orchestrator', 'attachments')
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, `${THREAD_FILE_ID}-${ATTACHED.name}`), attachedPicture())
      await new ThreadWords(one.wire.opts.home, (input) => one.client.log.append(input)).say(
        topic,
        'this one',
        {
          key: `k${Date.now()}`,
          surface: 'device',
          files: [{ id: THREAD_FILE_ID, name: ATTACHED.name, picture: true }],
        },
      )
      await held.get(one.wire)?.ready()
    },
    // Quiet past its days, as the window's hourly sweep finds it: Tade's told line.
    quieting: async (topic) => {
      await held.get(one.wire)?.told('thread_archived', { thread: topic, auto: true }, 'tade')
    },
    // A watch the person made loud finds something between two beats: the window's own beat
    // decides a notice of it and posts it down the device's socket.
    finding: async () => {
      await one.client.setSchedule(
        {
          id: 'sentry-errors',
          name: 'Sentry errors',
          project: 'app',
          said: 'tell me on my phone',
          when: { every: '15m' },
          does: ScheduleDoes.parse({
            kind: 'watch',
            watch: 'sentry.new-errors',
            found: 'ask',
            loud: true,
          }),
          missed: 'once',
          by: 'you',
          created: new Date().toISOString(),
        },
        'you',
      )
      await one.refresh()
      one.finds('sentry-errors', {
        at: Date.now(),
        key: 'SHOP-1A',
        title: 'TypeError in checkout',
        task: null,
        told: 'orchestrator',
        problem: null,
      })
      await one.refresh()
    },
    thinking: async () => {
      thinks = true
      one.client.subscribe(
        () => {
          if (!thinks || busy) return
          busy = true
          one.away.talkMoved()
        },
        { types: ['said'] },
      )
    },
    // The person's words to the orchestrator with a picture: on the window's conversation, as a
    // pasted picture is, and the `said` line the keyboard writes for them.
    attaching: async () => {
      const at = Date.now()
      const kept = join(one.home, 'orchestrator', 'attachments')
      mkdirSync(kept, { recursive: true })
      const path = join(kept, ATTACHED.name)
      writeFileSync(path, attachedPicture())
      const was = one.transcript()
      one.moved({
        ...was,
        entries: [
          ...was.entries,
          { kind: 'you', text: ATTACHED.words, images: [path], at, from: 'you' },
        ],
      })
      await one.client.log.append({
        type: 'said',
        task: null,
        detail: { text: ATTACHED.words, typedAt: at },
      })
    },
    // The orchestrator reached for a tool and it failed: in the window's transcript, as it settles.
    toolCalled: async () => {
      const was = one.transcript()
      const at = Date.now()
      one.moved({
        ...was,
        entries: [
          ...was.entries,
          {
            kind: 'tool',
            id: `call-${at}`,
            tool: TOOL_CALLED.tool,
            detail: '',
            input: TOOL_CALLED.input,
            state: 'failed',
            result: TOOL_CALLED.answer,
            progress: null,
            at,
            done: at + TOOL_CALLED.took,
          },
        ],
      })
    },
    // Two tasks finished, as the window marks them, and the glance's projection made again.
    finishing: async () => {
      for (const [task, said] of [
        [FINISHED.task, FINISHED.said],
        [FINISHED.quiet, ''],
      ] as const) {
        const slug = task.slice(FINISHED.project.length + 1)
        await one.client.createTask({ project: FINISHED.project, slug, intent: slug })
        await one.client.markDone(task, { by: 'you', summary: said })
        one.watch(task)
      }
      await one.refresh()
    },
    // A task the person made, and one its agent found and left, as the workbench writes who made it.
    starting: async () => {
      for (const [task, by] of [
        [STARTED.first, 'you'],
        [STARTED.next, `agent:${STARTED.first}`],
      ] as const) {
        const slug = task.slice(STARTED.project.length + 1)
        await one.client.createTask({
          project: STARTED.project,
          slug,
          intent: slug,
          by,
          // Its waits stay in its task file once it starts; nothing here holds it in the queue.
          ...(task === STARTED.next
            ? {
                start: {
                  after: [{ task: STARTED.first, why: STARTED.why }],
                  prompt: slug,
                  touches: [],
                },
              }
            : {}),
        })
        one.watch(task)
      }
      await one.refresh()
    },
    // A thread begun by asking Tade, a question in it and a note, as `ThreadTalk` writes them.
    askingInThread: async () => {
      const thread = 'topic:askedin1'
      await one.client.log.append({
        type: 'thread_started',
        task: null,
        detail: {
          thread,
          home: 'channel:general',
          title: ASKED_IN.title,
          said: ASKED_IN.began,
          to: [TADE],
          by: 'you',
        },
      })
      for (const [text, to] of [
        [ASKED_IN.after, [TADE]],
        [ASKED_IN.note, []],
      ] as const)
        await one.client.log.append({
          type: 'said',
          task: null,
          detail: { text, thread, key: text, surface: 'tade', to },
        })
      return { thread }
    },
    // Queued work in app, and a task that has not started yet, with the size it would start on.
    standing: async () => {
      // The task every machine here begins with has its lane, so only the new one has a start to size.
      one.lane(one.task, true)
      await one.client.createTask({ project: 'app', slug: 'next', intent: 'next', size: 'large' })
      one.watch('app/next')
      one.queued('app/next')
      await one.refresh()
      return 'app'
    },
    // The first task's checks as its ACTIONS tab last read them: the hook, the related tests, a CI step.
    checking: async () => {
      const at = Date.now() - CHECKED_AGO_MS
      one.checkedRows(
        one.task,
        CHECK_ROWS_SAID.map((said) => ({
          id: said.id,
          kind: said.kind,
          title: null,
          run: null,
          state: said.state,
          required: said.kind !== 'related',
          skip: said.kind === 'ci' ? 'it deploys' : null,
          chosen: null,
          needs: [],
          summary: null,
          seconds: said.state === 'not run' ? null : 4,
          startedAt: null,
          at: said.state === 'not run' ? null : at,
          commit: said.state === 'not run' ? null : 'abc1234',
          carried: false,
          counts: [],
          places: [],
          more: 0,
          tail: [],
        })),
        'unknown',
      )
      await one.refresh()
      return { task: one.task }
    },
    // A Tade Server this laptop is linked to, whose own glance said a task there waits on the person:
    // its tile on the rail and its glance are the window's one fold of it (`wire/places.ts`).
    elsewhere: async () => {
      one.railIs([
        {
          id: 'here',
          name: 'This laptop',
          kind: 'this',
          state: 'live',
          asOf: null,
          said: null,
          inbox: 0,
          rev: null,
          verbs: [],
          projects: [],
        },
        {
          id: 'ipax',
          name: 'ipax',
          kind: 'server',
          state: 'live',
          asOf: null,
          said: null,
          inbox: 1,
          rev: null,
          verbs: [],
          projects: [],
        },
      ])
      one.serversAre([
        {
          name: 'ipax',
          glance: {
            at: Date.now(),
            said: {
              projects: [],
              projectsMore: 0,
              tasks: [
                {
                  task: 'vrolta/ios-build',
                  project: 'vrolta',
                  title: 'iOS build',
                  mark: 'needs-you',
                  reason: 'asks which team',
                  wantsYou: true,
                  question: true,
                  stalled: false,
                  parked: false,
                  checks: 'pass',
                  approval: null,
                  movedAt: '2026-12-27T09:00:00.000Z',
                  rev: 'r7',
                },
              ],
              tasksMore: 0,
              queue: [],
              queueMore: 0,
            },
          },
        } as unknown as ServerHeld,
      ])
      return { place: 'ipax', task: 'vrolta/ios-build', partial: false }
    },
    // The window's own config: details off, quiet hours, and an APNs key kept beside them —
    // read back through the rows its Settings draws.
    setting: async () => {
      const held = one.wire.opts.config
      one.wire.opts.config = {
        ...held,
        surfaces: {
          ...held.surfaces,
          web: {
            ...held.surfaces.web,
            push_details: false,
            apns_key: SETTING_KEY,
            attention: { ...held.surfaces.web.attention, quiet: SETTING_QUIET },
          },
        },
      }
    },
    // An account and a project it may link, and a key kept beside them: the card pages' (`cards`).
    carding: async () => {
      const held = one.wire.opts.config
      const config = {
        ...held,
        accounts: {
          ...held.accounts,
          [CARDED_ACCOUNT]: {
            harness: held.orchestrator.harness,
            kind: 'subscription',
            share: true,
          },
        },
        projects: {
          ...held.projects,
          // Linked to it, so a link has a model and thinking to change (`linkEdits`), in a group.
          [CARDED_PROJECT]: {
            ...(held.projects.app as (typeof held.projects)[string]),
            links: [{ account: CARDED_ACCOUNT }],
            group: CARDED_GROUP,
          },
        },
        groups: { ...held.groups, [CARDED_GROUP]: { title: 'Retail' } },
        surfaces: { ...held.surfaces, web: { ...held.surfaces.web, apns_key: SETTING_KEY } },
      } as typeof held
      // In the file too, since a link is changed there by the one writer (`linking.ts`).
      const file = join(one.home, 'config.yaml')
      writeSetting(file, `accounts.${CARDED_ACCOUNT}`, config.accounts[CARDED_ACCOUNT])
      writeSetting(file, `projects.${CARDED_PROJECT}`, config.projects[CARDED_PROJECT])
      writeSetting(file, `groups.${CARDED_GROUP}`, config.groups[CARDED_GROUP])
      one.wire.opts.config = config
      ;(one.client as unknown as { config: typeof held }).config = config
    },
    // The first task in a worktree of its own: one file gained lines, a key among them, and one
    // file gained more than a read carries — uncommitted, as an agent leaves them.
    hunking: async () => {
      const tree = join(one.home, 'trees', 'hunked')
      execFileSync('git', ['-C', one.root, 'worktree', 'add', '-q', '-b', 'hunked', tree])
      mkdirSync(join(tree, 'src'), { recursive: true })
      const lines = [
        HUNKED_SAID,
        `const token = '${HUNKED_KEY}'`,
        ...Array.from({ length: HUNKED_LINES - 2 }, (_, n) => `// step ${n}`),
      ]
      writeFileSync(join(tree, HUNKED_PATH), `${lines.join('\n')}\n`)
      writeFileSync(
        join(tree, HUNKED_LONG_PATH),
        `${Array.from({ length: HUNKED_LONG }, (_, n) => `export const n${n} = ${n}`).join('\n')}\n`,
      )
      one.worksIn(one.task, tree, null)
      return { task: one.task }
    },
    // The project's own checkout: a file uncommitted, a key on one line, a long file, a commit, and a schedule
    // that ran once — what the side opens in place (`sides`).
    siding: async () => {
      mkdirSync(join(one.root, 'src'), { recursive: true })
      execFileSync('git', ['-C', one.root, 'commit', '--allow-empty', '-q', '-m', 'side: begin'], {
        env: gitEnv(),
      })
      writeFileSync(
        join(one.root, SIDED_PATH),
        `${SIDED_SAID}\nconst token = '${HUNKED_KEY}'\nexport const more = 1\n`,
      )
      writeFileSync(
        join(one.root, SIDED_LONG_PATH),
        `${Array.from({ length: 2_000 }, (_, n) => `export const n${n} = ${n}`).join('\n')}\n`,
      )
      // A watch that found something: its Open goes to that finding's thread.
      await one.client.setSchedule(
        {
          id: SIDED_SCHEDULE,
          name: 'Nightly side',
          project: 'app',
          said: 'every night, look around',
          when: { every: '15m' },
          does: ScheduleDoes.parse({ kind: 'watch', watch: 'sentry.new-errors', found: 'ask' }),
          missed: 'once',
          by: 'you',
          created: new Date().toISOString(),
        },
        'you',
      )
      await one.refresh()
      one.finds(SIDED_SCHEDULE, {
        at: Date.now(),
        key: 'SHOP-2B',
        title: 'TypeError in refunds',
        task: null,
        told: 'orchestrator',
        problem: null,
      })
      await one.refresh()
      return { project: 'app' }
    },
    // Commits in the project's checkout carrying the first task's trailer, read as its Desk lists them.
    committing: async () => {
      for (let n = 1; n <= COMMITTED_MOST; n++) {
        execFileSync(
          'git',
          [
            '-C',
            one.root,
            'commit',
            '--allow-empty',
            '-q',
            '-m',
            `${COMMIT_SUBJECT_SAID} ${n}\n\nTade-Task: ${one.task}`,
          ],
          { env: gitEnv() },
        )
      }
      await one.refresh()
      return { task: one.task, none: 'app/nothing-yet' }
    },
    // The first task's agent, running, its record holding what it said: read as its Away page reads it.
    working: async () => {
      one.running(one.task)
      await one.refresh()
      return one.task
    },
    // A document app/plan handed over, waiting on the person, and the first task's agent saying what it runs on.
    documenting: async () => {
      const repeats = 600
      const task = 'app/plan'
      const path = join(taskDocumentsDir(one.home, task), 'plan.md')
      mkdirSync(join(path, '..'), { recursive: true })
      const words = `${DOCUMENT_WORDS_SAID}\n`.repeat(repeats)
      writeFileSync(path, words)
      // A file beside it that nobody handed over.
      writeFileSync(join(path, '..', 'fix.patch'), '+a\n')
      await one.client.log.append({
        type: 'document_ready',
        task,
        detail: {
          produces: path,
          bytes: Buffer.byteLength(words),
          documentTitle: 'The refunds plan',
          asked: 'A or B?',
          waits: true,
        },
      })
      one.running(one.task)
      one.runsOn(
        one.task,
        {
          model: VITALS_SAID.model,
          thinking: VITALS_SAID.thinking,
          contextTokens: 40_000,
          contextPercent: 20,
        },
        { input: VITALS_SAID.input, output: VITALS_SAID.output },
      )
      await one.refresh()
      return {
        document: { task, project: 'app', name: 'plan.md', title: 'The refunds plan', repeats },
        beside: 'fix.patch',
        agent: one.task,
      }
    },
    // Pictures beside a task's documents, as its Documents gallery draws them.
    galleried: async () => {
      const task = 'app/plan'
      const dir = taskDocumentsDir(one.home, task)
      mkdirSync(join(dir, 'shots'), { recursive: true })
      writeFileSync(join(dir, 'shot.png'), PICTURE)
      for (const n of [1, 2, 3, 4, 5]) writeFileSync(join(dir, 'shots', `${n}.png`), PICTURE)
      await one.refresh()
      return { project: 'app', task, picture: 'shot.png', set: { name: 'shots', pictures: 5 } }
    },
    // More than one page of asked work in this laptop's own journal, and one closed-project row.
    todoing: async () => {
      one.wire.opts.configExists = true
      for (let n = 0; n < TODOS_READ_PAGE + 3; n++) {
        await one.client.log.append({
          type: 'task_created',
          task: `app/todo-${n}`,
          detail: { intent_spoken: `Do row ${n}` },
        })
      }
      await one.client.log.append({
        type: 'task_created',
        task: 'closed/old',
        detail: { intent_spoken: 'Old work' },
      })
      await one.refresh()
      const events = await one.client.eventsAway({ types: [...TODO_READS] })
      const open = new Set(Object.keys(one.wire.opts.config.projects))
      const items = todosFrom(events, open)
      return { all: items.length, leftOut: todosFrom(events).length - items.length }
    },
    // An agent removed with a file main never had: kept by the workbench itself, as any removal is.
    keeping: async () => {
      const made = await one.client.createTask({
        project: 'app',
        slug: 'refunds',
        intent: 'Fix the refunds',
        workspace: 'worktree',
      })
      writeFileSync(join(made.worktree, 'refunds.md'), 'half done\n')
      await one.client.removeTask({
        root: one.root,
        worktree: made.worktree,
        branch: made.branch,
        task: made.id,
        force: true,
      })
      await one.refresh()
      return { item: made.id, task: made.id }
    },
    // This laptop's rail with a Tade Server it is linked to, and what its foot draws:
    // a plan read, one nobody could read, and what a key billed today.
    glancing: async () => {
      one.railIs([
        {
          id: 'here',
          name: 'This laptop',
          kind: 'this',
          state: 'live',
          asOf: null,
          said: null,
          inbox: 1,
          rev: null,
          verbs: [],
          projects: [],
        },
        {
          id: 'hetzner',
          name: 'hetzner',
          kind: 'server',
          state: 'stale',
          asOf: Date.parse('2026-12-27T09:00:00Z'),
          said: 'linking',
          inbox: null,
          rev: null,
          verbs: [],
          projects: [],
        },
      ])
      one.plansAre([
        {
          harness: GLANCED_PLAN.harness,
          account: null,
          can: 'anytime',
          pays: 'plan',
          why: null,
          said: {
            at: Date.now(),
            windows: [
              {
                label: GLANCED_PLAN.label,
                used: GLANCED_PLAN.used,
                resetsAt: Date.parse(GLANCED_PLAN.resetsAt),
              },
            ],
          },
        },
        // Signed in, and nothing said of its plan yet: a sentence, never 0%.
        {
          harness: GLANCED_UNREAD,
          account: null,
          can: 'anytime',
          pays: 'plan',
          why: null,
          said: null,
        },
      ])
      one.spentToday({
        ...noSpend(),
        tokens: 9_000,
        usd: GLANCED_USD,
        usdExact: GLANCED_USD,
        hasCost: true,
        tokensOnPlan: 4_000,
        usdOnPlan: 3.5,
      })
      await one.refresh()
      return { elsewhere: 'hetzner' }
    },
    // What its strip says: the machine as it last looked, Jev's line, the orchestrator's model,
    // today's turns at list and one plan — each handed to the Away as the window hands them.
    footing: async () => {
      one.footIs(
        {
          at: new Date().toISOString(),
          cores: 10,
          cpu: FOOT_SAID.cpu,
          load: 2,
          memory: FOOT_SAID.memory,
          tade: null,
          disk: { ...FOOT_SAID.disk, volumes: 1 },
          trail: { cpu: [], memory: [] },
        },
        [{ extension: 'jev', text: FOOT_SAID.jev, tone: 'quiet' }],
      )
      const config = one.wire.opts.config
      one.wire.opts.config = {
        ...config,
        orchestrator: { ...config.orchestrator, provider: 'anthropic', model: FOOT_SAID.model },
      }
      one.plansAre([
        {
          harness: GLANCED_PLAN.harness,
          account: null,
          can: 'anytime',
          pays: 'plan',
          why: null,
          said: {
            at: Date.now(),
            windows: [
              {
                label: GLANCED_PLAN.label,
                used: GLANCED_PLAN.used,
                resetsAt: Date.parse(GLANCED_PLAN.resetsAt),
              },
            ],
          },
        },
      ])
      one.spentToday({
        ...noSpend(),
        tokens: 9_000,
        tokensOnPlan: 9_000,
        usdAtList: FOOT_SAID.atList,
      })
      await one.refresh()
    },
    // A note about app: what its checkout and notes say.
    peeking: async () => {
      one.client.remember('refunds go out on fridays', 'app', 'you')
      return 'app'
    },
    // The rest it reads for a device (`page-reads.ts`): a note, the window's settings groups, a
    // key that no answer may carry; and a task named, which moves what a glance shows.
    pages: async () => {
      one.client.remember(PAGED_NOTE, null, 'you')
      const held = one.wire.opts.config
      one.wire.opts.config = {
        ...held,
        surfaces: { ...held.surfaces, web: { ...held.surfaces.web, apns_key: SETTING_KEY } },
      }
      await one.refresh()
      return {
        move: async () => {
          await one.client.log.append({
            type: 'task_named',
            task: one.task,
            detail: { name: `moved ${Date.now()}` },
          })
          await one.refresh()
          one.away.beat()
        },
      }
    },
    close: async () => {
      await closeAll()
    },
  }
})

describe('tade/1 at a laptop’s Away: what only a laptop’s door is', () => {
  it('keeps the Mac app’s loopback once its code is approved here, and nothing wider', async () => {
    // The Mac app on this Mac (THREADS.md §6.3): a `local` device asking at
    // this machine's own door, approved in the window — the person's act there.
    const one = await machine({ realKeys: true })
    // The harness's file names no port, and a key written for real reads the
    // file back: what this machine listens on is written there first.
    await realWriteKey(one.wire)('surfaces.web.port', one.port, '7654')
    await realWriteKey(one.wire)('surfaces.web.enabled', true, 'false')
    await one.away.open()
    const url = `http://127.0.0.1:${one.port}`
    expect(one.wire.opts.config.surfaces.web.this_mac).toBe(false)
    // A phone approved here turns nothing on.
    await linkedKey(one, url)
    expect(one.wire.opts.config.surfaces.web.this_mac).toBe(false)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'Mac', kind: 'local' })
    await approve(one, given.user_code)
    expect('linked' in (await pollOnce(url, given.device_code))).toBe(true)
    await until(() => one.wire.opts.config.surfaces.web.this_mac, 'this_mac written')
    expect(readFileSync(join(one.home, 'config.yaml'), 'utf8')).toContain('this_mac: true')
    // Written down as the person's act at the window, beside the file.
    let paths: unknown[] = []
    await until(
      () => paths.includes('surfaces.web.this_mac'),
      'its config_changed line',
      () =>
        one.client.events({ types: ['config_changed'] }).then((lines) => {
          paths = lines.map((line) => (line.detail as { path?: string }).path)
        }),
    )
    expect(one.news.some((said) => said.includes('127.0.0.1 alone'))).toBe(true)
    // Away turned off: the Mac app's door stays, on loopback alone, and still
    // answers a link route.
    await realWriteKey(one.wire)('surfaces.web.enabled', false, 'true')
    // What `Settings.use` does after a write in the window; this harness's door follows nothing.
    one.away.follow()
    const held = one.away as unknown as {
      server: { bound: string[] } | null
      turning: Promise<void>
    }
    await held.turning
    await until(() => (held.server?.bound.length ?? 0) > 0, 'the loopback listener up again')
    for (const address of held.server?.bound ?? []) expect(address).toMatch(/^(127\.|\[?::1)/)
    const asked = await post(url, '/v1/sessions/challenge', { device: 'd_nobody' })
    expect(asked.status).not.toBe(0)
  })

  it('keeps nothing for a `local` device approved from off this machine’s door', async () => {
    // A proxy's name on the loopback listener (`trusted_hosts`, as Tailscale
    // serve or Caddy reach it) is a door away from this machine (`thisMachine`):
    // a laptop asking there is somebody else's, never the Mac app on this Mac.
    const one = await machine({ realKeys: true })
    await realWriteKey(one.wire)('surfaces.web.port', one.port, '7654')
    await realWriteKey(one.wire)('surfaces.web.enabled', true, 'false')
    await realWriteKey(one.wire)('surfaces.web.trusted_hosts', [PROXIED], '')
    await one.away.open()
    const url = `http://127.0.0.1:${one.port}`
    const proxied = asHost(PROXIED)
    const key = makeDeviceKey()
    const given = await askToLink({
      url,
      key: key.publicKey,
      label: 'Mac',
      kind: 'local',
      fetch: proxied,
    })
    const held = one.away as unknown as { linking: { here: boolean } | null }
    await until(() => held.linking !== null, 'the window asked')
    expect(held.linking?.here).toBe(false)
    await approve(one, given.user_code)
    expect('linked' in (await pollOnce(url, given.device_code, proxied))).toBe(true)
    expect(one.wire.opts.config.surfaces.web.this_mac).toBe(false)
    expect(readFileSync(join(one.home, 'config.yaml'), 'utf8')).not.toContain('this_mac')
    expect(one.news.some((said) => said.includes('127.0.0.1 alone'))).toBe(false)
  })

  it('asks the person at the window for a code, and a no links nothing', async () => {
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    const key = makeDeviceKey()
    const given = await askToLink({
      url,
      key: key.publicKey,
      label: 'Amir’s iPhone',
      kind: 'phone',
    })
    const held = one.away as unknown as { linking: { code: string; label: string } | null }
    await until(() => held.linking !== null, 'the window asked')
    expect(held.linking).toMatchObject({ code: given.user_code, label: 'Amir’s iPhone' })
    expect(one.news.some((said) => said.includes('wants to link over tade/1'))).toBe(true)
    await one.away.decide(false)
    expect(await pollOnce(url, given.device_code)).toEqual({ ended: 'expired_or_refused' })
  })

  it('lets Away’s own button answer a tade/1 code, not only a browser pairing', async () => {
    const one = await machine()
    await paired(one.home, one.port)
    await one.away.open()
    const url = `http://127.0.0.1:${one.port}`
    const key = makeDeviceKey()
    const given = await askToLink({
      url,
      key: key.publicKey,
      label: 'Amir’s iPhone',
      kind: 'phone',
    })
    const held = one.away as unknown as { linking: { at: number } | null }
    await until(() => held.linking !== null, 'Away showed the code ask')
    const looking = await sendTo(one.port, '/api/away', {})
    expect(looking.status).toBe(200)
    const asking = looking.body.asking as { label: string; at: number } | null
    expect(asking).toMatchObject({ label: 'Amir’s iPhone' })
    if (asking === null) throw new Error('Away drew no asking device')
    const stale = await sendTo(one.port, '/api/away', {
      press: 'allow',
      at: asking.at - 1,
      allow: true,
    })
    expect(stale.body.cannot).toBe('another device is asking now')
    const answered = await sendTo(one.port, '/api/away', {
      press: 'allow',
      at: asking.at,
      allow: true,
    })
    expect(answered.status).toBe(200)
    expect(answered.body).toMatchObject({ cannot: null, problem: null, asking: null })
    expect('linked' in (await pollOnce(url, given.device_code))).toBe(true)
  })

  it('lists a linked device among Away’s, and its socket ends when it is signed out there', async () => {
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    const { device, token } = await linked(one, url)
    const facts = (
      one.away as unknown as { panelFacts(): { devices: { id: string }[] } }
    ).panelFacts()
    expect(facts.devices.map((each) => each.id)).toContain(device)
    const ws = await hello(url, token)
    await revoke(one, device)
    expect(await ended(ws)).toContain('revoked')
    const paired = await waitFor(one.client, 'web_paired')
    expect(paired.at(-1)?.detail).toMatchObject({ device, code: 'tade/1' })
  })

  it('lets the app that started it in by its key, and not once the person took it off', async () => {
    const one = await laptop()
    const { publicKey } = makeDeviceKey()
    const device = await one.away.letInParent(publicKey, 'This Mac')
    expect(device).not.toBeNull()
    expect(await one.away.letInParent(publicKey, 'This Mac')).toBe(device)
    await revoke(one, String(device))
    expect(await one.away.letInParent(publicKey, 'This Mac')).toBeNull()
    // Another key is another device, which the person can see and take off too.
    const other = await one.away.letInParent(makeDeviceKey().publicKey, 'This Mac')
    expect(other).not.toBe(device)
  })

  it('carries an act as a page’s, with the journal saying which device did it', async () => {
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    const { device, token } = await linked(one, url)
    const ws = await hello(url, token)
    await one.refresh()
    ws.send(
      JSON.stringify({
        t: 'act',
        id: 'a1',
        verb: 'park',
        body: {
          task: one.task,
          was: revOf(one, one.task),
          key: 'abcdefgh12345678',
          rev: 0,
          parked: true,
        },
      }),
    )
    const acted = await frame(ws, (got) => got.t === 'acted')
    expect(acted).toMatchObject({ refused: null, again: false, outcome: { did: true } })
    const did = await waitFor(one.client, 'web_did')
    expect(did.at(-1)?.detail).toMatchObject({ device, tool: 'park', why: 'done' })
    ws.close()
  })

  it('answers a peek whose reader throws with a refusal, and keeps the socket open', async () => {
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    const { token } = await linked(one, url)
    const ws = await hello(url, token)
    const live = one.wire.live
    if (live === null) throw new Error('the window has no Live')
    live.filesUnread = () => {
      throw new Error('the listing could not be read')
    }

    ws.send(
      JSON.stringify({
        t: 'peek',
        id: 'k-throws',
        ask: { project: 'app', task: null, open: null },
      }),
    )

    const refused = await frame(ws, (got) => got.t === 'refused' && got.id === 'k-throws')
    expect(refused.why).toBe(
      'it could not say what app’s checkout holds: the listing could not be read',
    )
    expect(ws.readyState).toBe(WebSocket.OPEN)
    ws.close()
  })

  it('says the Mac app posts its own notices only while a socket that said notices is open', async () => {
    // The window's OSC 777 steps aside for it (`notify.ts`): one wait said once.
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    expect(one.away.macPosts()).toBe(false)
    const { token } = await linked(one, url)
    const quiet = await hello(url, token)
    expect(one.away.macPosts()).toBe(false)
    const mac = await hello(url, token, { streams: true, notices: true })
    expect(one.away.macPosts()).toBe(true)
    mac.close()
    for (let tries = 0; tries < 100 && one.away.macPosts(); tries++)
      await new Promise((done) => setTimeout(done, 10))
    expect(one.away.macPosts()).toBe(false)
    quiet.close()
  })

  it('makes, says and takes back a document’s link over tade/1, and says where links go', async () => {
    const standing = { enabled: true, days: 7, comments: true }
    const store = new ShareStore({ home: tmp('tade-link-shares-') })
    const one = await laptop({
      sharing: {
        store,
        standing: () => standing,
        shareable: async (what) =>
          what.document === 'plan.md'
            ? null
            : `${what.task} has no document called ${what.document}.`,
        send: async () => null,
      },
      link: () => ({ base: 'https://tade.example.com', m: 'm1' }),
    })
    const url = `http://127.0.0.1:${one.port}`
    const { token } = await linked(one, url)
    const ws = await hello(url, token)
    const welcome = await frame(ws, (got) => got.t === 'welcome')
    expect(welcome.caps).toMatchObject({
      documentShares: true,
      documentDownloads: true,
      linkAddress: true,
    })
    const act = async (id: string, body: object) => {
      ws.send(JSON.stringify({ t: 'act', id, verb: 'share', body }))
      return frame(ws, (got) => got.t === 'acted' && got.id === id)
    }
    const read = async (id: string, name: string, task: string, query: string) => {
      ws.send(JSON.stringify({ t: 'read', id, place: 'here', ask: { name, task, n: null, query } }))
      return frame(ws, (got) => got.t === 'readed' && got.id === id)
    }
    const make = { key: 'k'.repeat(16), press: 'make', task: 'app/a', document: 'plan.md' }
    const made = await act('s1', make)
    expect(made).toMatchObject({ refused: null, outcome: { did: true } })
    const { id, link } = made.made as { id: string; link: string }
    // No Server and no public name: it opens at the address the device came in at.
    expect(link.startsWith(`${url}/s#`)).toBe(true)
    expect(store.live().map((share) => share.id)).toEqual([id])
    const look = await read('r1', 'document share', 'app/a', 'name=plan.md')
    expect(JSON.parse(String(look.body)).shares.map((row: { id: string }) => row.id)).toEqual([id])
    expect(String(look.body)).not.toContain(link.split('#')[1])
    const none = await act('s2', { ...make, key: 'n'.repeat(16), document: 'gone.md' })
    expect(none).toMatchObject({
      outcome: { did: false, said: 'app/a has no document called gone.md.' },
    })
    expect(none.made).toBeUndefined()
    expect(await act('s3', { key: 'r'.repeat(16), press: 'revoke', id })).toMatchObject({
      outcome: { did: true },
    })
    expect(store.live()).toEqual([])
    const address = await read('r2', 'link address', 'here', '')
    expect(JSON.parse(String(address.body))).toEqual({ base: 'https://tade.example.com', m: 'm1' })
    ws.close()
  })

  it('switches a link and hands it to a linked Server’s person over tade/1, never writing the link', async () => {
    const store = new ShareStore({ home: tmp('tade-link-hands-') })
    const given: { to: string; name: string; until: string }[] = []
    const one = await laptop({
      sharing: {
        store,
        standing: () => ({ enabled: true, days: 7, comments: true }),
        shareable: async () => null,
        send: async () => null,
        picksAt: () => 'ipax',
        people: async (_id, to) => {
          if (to !== null) given.push({ to, name: 'Ana', until: '2027-01-08T00:00:00.000Z' })
          const said = to === null ? null : 'Shared with Ana.'
          return { people: [{ id: 'u_2', name: 'Ana' }], more: 0, given: [...given], said }
        },
      },
    })
    const url = `http://127.0.0.1:${one.port}`
    const { token } = await linked(one, url)
    const ws = await hello(url, token, { shareEdits: true })
    const welcome = await frame(ws, (got) => got.t === 'welcome')
    expect(welcome.caps).toMatchObject({ documentShares: true, shareEdits: true })
    const act = async (id: string, body: object) => {
      ws.send(JSON.stringify({ t: 'act', id, verb: 'share', body }))
      return frame(ws, (got) => got.t === 'acted' && got.id === id)
    }
    const make = { key: 'k'.repeat(16), press: 'make', task: 'app/a', document: 'plan.md' }
    const { id, link } = (await act('s1', make)).made as { id: string; link: string }
    const ask = { name: 'document share', task: 'app/a', n: null, query: 'name=plan.md' }
    ws.send(JSON.stringify({ t: 'read', id: 'r1', place: 'here', ask }))
    const look = await frame(ws, (got) => got.t === 'readed' && got.id === 'r1')
    expect(JSON.parse(String(look.body)).picks).toBe('ipax')
    const set = { key: 's'.repeat(16), press: 'set', id, comments: false }
    expect(await act('s2', set)).toMatchObject({ outcome: { did: true, said: 'Read-only now.' } })
    expect(store.byId(id)?.comments).toBe(false)
    const hand = { key: 'h'.repeat(16), press: 'people', id, to: 'u_2' }
    expect(await act('s3', hand)).toMatchObject({
      outcome: { did: true, said: 'Shared with Ana.' },
      there: { server: 'ipax', given: [{ to: 'u_2', name: 'Ana' }] },
    })
    // An act is answered before its line is on disk, but its line is queued first: once one
    // appended here is written, every line of an act already answered is.
    await one.client.log.append({ type: 'said', detail: { text: 'after the shares' } })
    const lines = (await one.client.events({ types: ['web_did'] })).map((event) => event.detail)
    expect(lines.map((line) => line.tool)).toEqual(['share make', 'share set', 'share people'])
    expect(JSON.stringify(lines)).not.toContain(link.split('#')[1])
    ws.close()
  })

  it('opens a background job over tade/1, its output read then and no key in it', async () => {
    const key = 'sk-ant-api03-QpZ7xT2mVb9LcR4nWd8KsY1gHf6JtE3u'
    const asked: unknown[] = []
    const one = await laptop({
      jobOpened: async (id, ask) => {
        asked.push({ id, ...ask })
        if (id !== 'j-0a1b2c') return null
        return {
          job: {
            id,
            kind: 'command',
            what: 'the tests',
            command: 'pnpm test',
            agent: null,
            task: null,
            asked: null,
            cwd: '/work/app',
            at: 0,
            limit: 1_800,
            ended: null,
          },
          command: 'pnpm test --run the-whole-line',
          out: {
            before: '',
            text: `one\ntoken ${key}\n`,
            open: 'thr',
            after: '',
            from: 0,
            next: 60,
            size: 63,
            more: false,
          },
        }
      },
    })
    const url = `http://127.0.0.1:${one.port}`
    const { token } = await linked(one, url)
    const ws = await hello(url, token)
    const welcome = await frame(ws, (got) => got.t === 'welcome')
    expect((welcome.caps as Record<string, boolean>).jobOpen).toBe(true)
    // The glance that lists the jobs opens none of them.
    ws.send(JSON.stringify({ t: 'glance', id: 'g1' }))
    await frame(ws, (got) => got.id === 'g1')
    expect(asked).toEqual([])
    const read = async (id: string, query: string) => {
      const ask = { name: 'job', task: 'here', n: null, query }
      ws.send(JSON.stringify({ t: 'read', id, place: 'here', ask }))
      return frame(ws, (got) => got.t === 'readed' && got.id === id)
    }
    const got = await read('j1', 'id=j-0a1b2c')
    expect(got.body).not.toContain(key)
    const said = JobSaid.parse(JSON.parse(String(got.body)))
    expect(said).toMatchObject({ command: 'pnpm test --run the-whole-line', limit: 1_800 })
    expect(said.out).toMatchObject({ says: 'words', open: 'thr', from: 0, next: 60 })
    expect(asked).toEqual([{ id: 'j-0a1b2c' }])
    const none = await read('j2', 'id=j-ffffff&from=4')
    expect(none).toMatchObject({ body: null, refused: 'this job is not listed any more' })
    ws.close()
  })

  it('writes a setting read over tade/1 with the was the read said, and refuses a was that is not', async () => {
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    const { token } = await linked(one, url)
    const ws = await hello(url, token)
    const read = async (id: string) => {
      ws.send(
        JSON.stringify({
          t: 'read',
          id,
          place: 'here',
          ask: { name: 'settings', task: 'here', n: null, query: '' },
        }),
      )
      const got = (await frame(ws, (one) => one.t === 'readed' && one.id === id)) as {
        body: string
      }
      const said = JSON.parse(got.body) as {
        settings: { path: string; value: string; was: string }[]
      }
      return said.settings.find((each) => each.path === 'surfaces.web.push_details')
    }
    const set = async (id: string, was: string, value: string) => {
      ws.send(
        JSON.stringify({
          t: 'act',
          id,
          verb: 'set',
          body: {
            machine: 'here',
            setting: 'surfaces.web.push_details',
            value,
            was,
            key: `settings${id}0000`,
            rev: 0,
          },
        }),
      )
      return frame(ws, (got) => got.t === 'acted' && got.id === id)
    }
    const before = await read('r1')
    const next = before?.value === 'true' ? 'false' : 'true'
    // A screen drawn at another value is refused, never applied, and says what holds now.
    expect(await set('a0', 's000000000000', next)).toMatchObject({
      refused: null,
      outcome: { did: false, rev: before?.was },
    })
    expect((await read('r0'))?.value).toBe(before?.value)
    expect(await set('a1', before?.was ?? '', next)).toMatchObject({
      refused: null,
      outcome: { did: true },
    })
    const after = await read('r2')
    expect(after?.value).toBe(next)
    expect(after?.was).not.toBe(before?.was)
    ws.close()
  })

  it('refuses a code over plain http off this machine, and a session minted elsewhere', async () => {
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    // A browser page on another origin is refused before the protocol hears it.
    const foreign = await fetch(new URL('/v1/devices/link', url), {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ key: makeDeviceKey().publicKey, label: 'x', kind: 'phone' }),
    })
    expect(foreign.status).toBe(403)
    // A form can never be one of its requests.
    const form = await fetch(new URL('/v1/devices/link', url), {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}',
    })
    expect(form.status).toBe(403)
    // A session signed for another origin is no session here.
    const { device, privateKey } = await linkedKey(one, url)
    const nonce = (await post(url, '/v1/sessions/challenge', { device })).json.nonce as string
    const minted = await post(url, '/v1/sessions', {
      device,
      nonce,
      signature: signWith(privateKey, sessionProof('https://elsewhere.example', device, nonce)),
    })
    expect(minted.status).toBe(401)
  })

  it('takes a native client’s bearer session for a verb, a one-shot act, and nothing after a revoke', async () => {
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    const { device, token } = await linked(one, url)
    await one.refresh()
    const park = (key: string, parked: boolean) => ({
      task: one.task,
      was: revOf(one, one.task),
      key,
      rev: 0,
      parked,
    })
    const bearer = { authorization: `Bearer ${token}` }
    // A verb on Away's own route: no cookie, no Origin, no CSRF token.
    const acted = await post(url, '/api/act/park', park('bearerkey0000001', true), bearer)
    expect(acted.status).toBe(200)
    expect(acted.json).toMatchObject({ did: true })
    const did = await waitFor(one.client, 'web_did')
    expect(did.at(-1)?.detail).toMatchObject({ device, tool: 'park', why: 'done' })
    // A read is no bearer session's: it acts by a verb alone.
    const read = await fetch(new URL('/api/snapshot', url), { headers: bearer })
    expect(read.status).toBe(401)
    // A token that is not one is no session.
    const forged = { authorization: `Bearer ${'x'.repeat(43)}` }
    expect((await post(url, '/api/act/park', park('bearerkey0000002', false), forged)).status).toBe(
      401,
    )
    // The one-shot act a notification's action sends, on the protocol's own path.
    await one.refresh()
    const once = await post(
      url,
      '/v1/act',
      { verb: 'park', body: park('bearerkey0000003', false) },
      bearer,
    )
    expect(once.status).toBe(200)
    expect(once.json).toMatchObject({ refused: null, outcome: { did: true } })
    // Revoked at the machine: its session acts on nothing, either way.
    await revoke(one, device)
    await one.refresh()
    expect((await post(url, '/api/act/park', park('bearerkey0000004', true), bearer)).status).toBe(
      401,
    )
    const after = await post(
      url,
      '/v1/act',
      { verb: 'park', body: park('bearerkey0000005', true) },
      bearer,
    )
    expect(after.status).toBe(401)
  })

  it('serves nothing of the protocol once Away stops, and keeps its devices for the next', async () => {
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    const { device } = await linkedKey(one, url)
    await one.away.stop()
    await one.away.open()
    const asked = await post(url, '/v1/sessions/challenge', { device })
    expect(asked.status).toBe(200)
    rmSync(join(one.home, LINK_DEVICES_FILE))
  })

  it('ends in words a turn left open, and one still open as Away stops, so no stop names it', async () => {
    let busy = false
    const one = await laptop({ busy: () => busy })
    const turns = async () =>
      (await one.client.events({ types: ['orchestrator_turn'] })).map((one) => one.detail)
    busy = true
    one.away.talkMoved()
    await waitFor(one.client, 'orchestrator_turn')
    await one.away.stop()
    expect(await turns()).toEqual([
      { conversation: 'orchestrator:u_1', busy: true },
      { conversation: 'orchestrator:u_1', busy: false, why: 'this machine’s Away stopped' },
    ])
    // Tade closed mid-turn: its line is the newest, and opening Away again ends it.
    await one.client.log.append({
      type: 'orchestrator_turn',
      task: null,
      detail: { conversation: 'orchestrator:u_1', busy: true },
    })
    busy = false
    await one.away.open()
    const deadline = Date.now() + 5_000
    while ((await turns()).length < 4 && Date.now() < deadline)
      await new Promise((done) => setTimeout(done, 10))
    expect((await turns()).at(-1)).toEqual({
      conversation: 'orchestrator:u_1',
      busy: false,
      why: 'Tade closed during the turn',
    })
  })
})

describe('tade/1 at a laptop’s Away: Tade’s replies on the person’s conversation', () => {
  /** A reply of the orchestrator's, settled in the window's transcript, as its subject says it moved. */
  const replied = (one: Machine, text: string) => {
    const was = one.transcript()
    one.moved({
      ...was,
      entries: [
        ...was.entries,
        { kind: 'said', text, streaming: false, by: 'orchestrator', at: Date.now() },
      ],
    })
  }
  const file = (one: Machine) => join(one.home, 'users', 'u_1', 'orchestrator', 'messages.jsonl')

  it('carries a reply after the person’s line, in order, its words from the file and a key taken out', async () => {
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    const { token } = await linked(one, url)
    const ws = await hello(url, token)
    const conversation = 'orchestrator:u_1'
    ws.send(
      JSON.stringify({ t: 'sub', id: 's1', stream: `conversation/${conversation}`, from: null }),
    )
    await frame(ws, (got) => got.t === 'caught')
    await one.client.log.append({ type: 'said', task: null, detail: { text: 'what is running?' } })
    const key = `sk-${'a1B2c3D4'.repeat(4)}`
    replied(one, `two agents; the key is ${key}`)
    const back = await frame(
      ws,
      (got) => (got.item as { type?: string } | undefined)?.type === 'said_back',
    )
    const items = ws.got
      .filter((got) => (got as { t: string }).t === 'ev')
      .map((got) => (got as { item: { type: string; seq: number; message?: unknown } }).item)
      .filter((item) => item.type === 'said' || item.type === 'said_back')
    expect(items.map((item) => item.type)).toEqual(['said', 'said_back'])
    expect(items[0]!.seq).toBeLessThan(items[1]!.seq)
    const message = (back.item as { message: { role: string; author: string; text: string } })
      .message
    expect(message).toMatchObject({ conversation, role: 'tade', author: conversation })
    expect(message.text).toContain('two agents')
    expect(message.text).not.toContain(key)
    // Stored as it was carried: the key never reached the file, nor the journal any words.
    expect(readFileSync(file(one), 'utf8')).not.toContain(key)
    const [line] = await one.client.events({ types: ['said_back'] })
    expect(line?.detail).toMatchObject({ conversation, n: 1 })
    expect(line?.detail.text).toBeUndefined()
    // Said once: the conversation moving again writes nothing more.
    one.away.talkMoved()
    await new Promise((done) => setTimeout(done, 50))
    expect(await one.client.events({ types: ['said_back'] })).toHaveLength(1)
    ws.close()
  })

  it('carries words written before a call once, to a device that joins while it thinks on', async () => {
    const one = await laptop()
    const url = `http://127.0.0.1:${one.port}`
    const { token } = await linked(one, url)
    const words = 'The cause is clear.'
    const step = (event: ThinkerEvent) =>
      one.moved(fromThinker(one.transcript(), event, Date.now()))
    step({ type: 'delta', text: 'The cause ' })
    one.moved(tadeDid(one.transcript(), 'refunds is done', Date.now()))
    step({ type: 'delta', text: 'is clear.' })
    step({ type: 'message', text: words })
    step({ type: 'tool', id: 'c1', tool: 'tade_plan', input: {} })
    await waitFor(one.client, 'said_back')
    // Joins mid-turn, reading from the start.
    const ws = await hello(url, token)
    ws.send(
      JSON.stringify({ t: 'sub', id: 's1', stream: 'conversation/orchestrator:u_1', from: null }),
    )
    await frame(ws, (got) => got.t === 'caught')
    step({ type: 'tool_done', id: 'c1', ok: true, text: 'planned' })
    step({ type: 'message', text: 'Planned.' })
    await frame(
      ws,
      (got) =>
        (got.item as { message?: { text?: string } } | undefined)?.message?.text === 'Planned.',
    )
    const said = readFileSync(file(one), 'utf8')
      .trim()
      .split('\n')
      .map((line) => (JSON.parse(line) as { text: string }).text)
    expect(said).toEqual([words, 'Planned.'])
    ws.close()
  })

  it('copies this machine as a device reads it, once, for a gate to serve: the conversation, a key taken out', async () => {
    const one = await laptop()
    await one.client.log.append({ type: 'said', task: null, detail: { text: 'what is running?' } })
    const key = `sk-${'a1B2c3D4'.repeat(4)}`
    replied(one, `two agents; the key is ${key}`)
    // The reply is written after the turn: waited for, never slept on.
    await waitFor(one.client, 'said_back')
    const copy = await one.away.frozen()
    expect(copy).not.toBeNull()
    const lines = (copy?.lines ?? []) as {
      type: string
      seq: number
      message?: { text: string | null }
    }[]
    const talk = lines.filter((item) => item.type === 'said' || item.type === 'said_back')
    expect(talk.map((item) => item.message?.text?.slice(0, 10))).toEqual([
      'what is ru',
      'two agents',
    ])
    expect(JSON.stringify(copy)).not.toContain(key)
    // Oldest first, each line once, though it is on two of the person's streams.
    expect(lines.map((item) => item.seq)).toEqual(
      [...new Set(lines.map((item) => item.seq))].sort((a, b) => a - b),
    )
    // A glance and each project's standing, as `glance` and `look` say them.
    expect(copy?.glance).toBeDefined()
    expect(Object.keys(copy?.standings ?? {})).toEqual(Object.keys(one.wire.opts.config.projects))
    // Copied, not followed: a line written after is not in it.
    // A word no field is called: the Inbox's rows carry a `later` of their own.
    await one.client.log.append({ type: 'said', task: null, detail: { text: 'written-after' } })
    expect(JSON.stringify(copy)).not.toContain('written-after')
  })

  it('writes nothing while tade/1 is closed, and nothing said before it opened', async () => {
    const one = await machine({ talking: true })
    replied(one, 'said with nothing listening')
    await one.away.open()
    one.away.talkMoved()
    await new Promise((done) => setTimeout(done, 50))
    expect(await one.client.events({ types: ['said_back'] })).toEqual([])
    expect(existsSync(file(one))).toBe(false)
    await one.away.stop()
    replied(one, 'said after it closed')
    await new Promise((done) => setTimeout(done, 50))
    expect(await one.client.events({ types: ['said_back'] })).toEqual([])
  })
})

/** Wait for something the window does a moment later. */
async function until(
  test: () => boolean,
  what: string,
  look: () => Promise<void> = async () => {},
): Promise<void> {
  const deadline = Date.now() + 5_000
  await look()
  while (!test()) {
    if (Date.now() > deadline) throw new Error(`never: ${what}`)
    await new Promise((done) => setTimeout(done, 10))
    await look()
  }
}

/** A device linked at the window, and its key. */
async function linkedKey(
  one: Machine,
  url: string,
): Promise<{ device: string; privateKey: string }> {
  const key = makeDeviceKey()
  const given = await askToLink({ url, key: key.publicKey, label: 'phone', kind: 'phone' })
  await approve(one, given.user_code)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked once approved')
  return { device: polled.linked.device, privateKey: key.privateKey }
}

/** A device linked, with a session minted on this machine's own door. */
async function linked(one: Machine, url: string): Promise<{ device: string; token: string }> {
  const { device, privateKey } = await linkedKey(one, url)
  const nonce = (await post(url, '/v1/sessions/challenge', { device })).json.nonce as string
  const minted = await post(url, '/v1/sessions', {
    device,
    nonce,
    signature: signWith(privateKey, sessionProof(new URL(url).origin, device, nonce)),
  })
  expect(minted.status).toBe(201)
  return { device, token: minted.json.token as string }
}

async function post(
  url: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
): Promise<{ status: number; json: any }> {
  const answer = await fetch(new URL(path, url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  return { status: answer.status, json: await answer.json().catch(() => null) }
}

/** A socket as a device holds it: what it was sent, in order. */
type Held = WebSocket & { got: unknown[] }

/** A socket, welcomed. */
async function hello(
  url: string,
  token: string,
  caps: Record<string, boolean> = { streams: true },
): Promise<Held> {
  const at = new URL(LINK_PATH, url)
  at.protocol = 'ws:'
  const ws = new WebSocket(at) as Held
  ws.got = []
  ws.onmessage = (message) => {
    if (typeof message.data === 'string') ws.got.push(JSON.parse(message.data))
  }
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve()
    ws.onerror = () => reject(new Error('the socket would not open'))
  })
  ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, session: token, caps, why: {} }))
  await frame(ws, (got) => got.t === 'welcome')
  return ws
}

/** The first frame that answers. */
async function frame(
  ws: Held,
  wanted: (got: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 5_000
  for (;;) {
    const found = ws.got.find((one) => wanted(one as Record<string, unknown>))
    if (found !== undefined) return found as Record<string, unknown>
    if (Date.now() > deadline) throw new Error('the frame never came')
    await new Promise((done) => setTimeout(done, 10))
  }
}

/** Why a socket ended: its last `bye`, as it said it. */
async function ended(ws: Held): Promise<string> {
  const bye = await frame(ws, (got) => got.t === 'bye')
  return String(bye.why)
}

describe('tade/1 at a laptop’s Away: a company’s orchestrator', () => {
  /** A laptop with Tade's own orchestrator and Acme's, whose words land in Acme's own record. */
  async function companies(): Promise<{
    one: Machine
    heard: string[]
    reply: (text: string) => void
  }> {
    const heard: string[] = []
    let transcript = emptyTranscript()
    let away: Machine['away'] | null = null
    const acme: TalkWith = {
      transcript: () => transcript,
      earlier: async () => true,
      asked: async () => [],
      theirs: async () => new Set(),
      talk: {
        arm: () => ({ how: 'local' }),
        busy: () => false,
        whose: () => '',
        askRemote: async (words) => void heard.push(words),
        stopTurn: async () => true,
        remoteSaid: () => {},
        // The person's own words to Acme, as the window writes them (`forOrchestrator`).
        theirSaid: (text) =>
          void one.client.log.append({
            type: 'said',
            task: null,
            detail: { text, with: 'acme' },
          }),
      },
    }
    const one: Machine = await laptop({
      talks: () => [
        { id: null, name: 'Tade', busy: false, last: null, fresh: false, projects: ['app'] },
        { id: 'acme', name: 'Acme', busy: false, last: null, fresh: false, projects: [] },
      ],
      talkWith: (id) => (id === 'acme' ? acme : null),
    })
    away = one.away
    return {
      one,
      heard,
      reply: (text) => {
        transcript = {
          ...transcript,
          entries: [
            ...transcript.entries,
            { kind: 'said', text, streaming: false, by: 'orchestrator', at: Date.now() },
          ],
        }
        away?.talkMoved('acme')
      },
    }
  }

  it('lists it on a glance, carries words to it and its replies back on its own conversation, never on Tade’s', async () => {
    const { one, heard, reply } = await companies()
    const url = `http://127.0.0.1:${one.port}`
    const { token } = await linked(one, url)
    const ws = await hello(url, token, { streams: true, says: true, talks: true })
    const welcome = await frame(ws, (got) => got.t === 'welcome')
    expect((welcome.caps as { talks?: boolean }).talks).toBe(true)
    await one.refresh()
    ws.send(JSON.stringify({ t: 'glance', id: 'g1' }))
    const glanced = await frame(ws, (got) => got.t === 'glanced')
    const talks = (glanced.glance as { talks?: { id: string | null; name: string }[] }).talks
    expect(talks?.map((each) => each.name)).toEqual(['Tade', 'Acme'])
    const company = 'orchestrator:u_1~acme'
    for (const [id, stream] of [
      ['s1', `conversation/${company}`],
      ['s2', 'conversation/orchestrator:u_1'],
    ] as const) {
      ws.send(JSON.stringify({ t: 'sub', id, stream, from: null }))
      await frame(ws, (got) => got.t === 'caught' && got.sub === id)
    }
    // One that is not here is refused in words, and the socket stays.
    const say = (id: string, conversation: string, text: string) =>
      ws.send(JSON.stringify({ t: 'say', id, conversation, text, key: `k${id}${'x'.repeat(10)}` }))
    say('y0', 'orchestrator:u_1~nobody', 'hi')
    expect((await frame(ws, (got) => got.t === 'refused' && got.id === 'y0')).why).toBeTruthy()
    say('y1', company, 'how is acme?')
    const saidAt = await frame(ws, (got) => got.t === 'said' && got.id === 'y1')
    expect(heard).toEqual(['how is acme?'])
    const seq = (saidAt.at as { seq: number }).seq
    const on = (sub: string) =>
      ws.got
        .filter((got) => (got as { t: string }).t === 'ev' && (got as { sub: string }).sub === sub)
        .map((got) => (got as { item: Item }).item)
    await frame(
      ws,
      (got) => got.t === 'ev' && got.sub === 's1' && (got.at as { seq: number }).seq === seq,
    )
    expect(on('s1').at(-1)?.message).toMatchObject({ conversation: company, text: 'how is acme?' })
    reply('acme is green')
    const back = await frame(
      ws,
      (got) => got.t === 'ev' && got.sub === 's1' && (got.item as Item).type === 'said_back',
    )
    expect((back.item as Item).message).toMatchObject({
      conversation: company,
      role: 'tade',
      text: 'acme is green',
    })
    // Its own file, beside Tade's, and none of it on Tade's own stream.
    expect(
      readFileSync(
        join(one.home, 'users', 'u_1', 'orchestrator', 'acme', 'messages.jsonl'),
        'utf8',
      ),
    ).toContain('acme is green')
    expect(on('s2').some((item) => item.type === 'said' || item.type === 'said_back')).toBe(false)
    expect(ws.got.some((got) => (got as { t: string }).t === 'bye')).toBe(false)
    ws.close()
  })
})

describe('tade/1 at a laptop’s Away: a device’s words in a thread', () => {
  const asker: Asker = { user: 'u_1', device: '0123456789abcdef', kind: 'phone' }
  const THREAD = 'topic:fan-noise'

  /** A `said` line of a thread's words, as `ThreadWords.say` writes one. */
  function saidLine(seq: number, thread: string, key: string): TadeEvent {
    return {
      seq,
      ts: new Date(0).toISOString(),
      type: 'said',
      urgency: 'notable',
      task: null,
      lane: null,
      run: null,
      detail: { thread, key, text: 'is it the fans?' },
    }
  }

  /**
   * A backend over a stand-in journal: `read` answers what is already written, and the words
   * a device says write `written` — when given — to whoever listens, as the window's journal would.
   */
  function threadBackend(journal: {
    read: (filter: EventFilter) => Promise<TadeEvent[]>
    written?: TadeEvent
  }): { backend: AwayBackend; told: string[] } {
    const listeners = new Set<(event: TadeEvent) => void>()
    const told: string[] = []
    const backend = new AwayBackend({
      home: tmp('tade-away-thread-'),
      passkeyMs: () => 0,
      epoch: () => 'epoch',
      journal: {
        read: journal.read,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      },
      server: () => null,
      own: () => null,
      asked: () => {},
      threadSay: async (thread, text, key) => {
        told.push(`${thread} ${key} ${text}`)
        const written = journal.written
        if (written !== undefined) for (const fn of listeners) fn(written)
        return null
      },
    })
    return { backend, told }
  }

  it('answers new words with the line they wrote, past a line another key wrote before', async () => {
    const { backend, told } = threadBackend({
      // Said before in this thread under another key, and in another thread under this one.
      read: async () => [saidLine(3, THREAD, 'other-key'), saidLine(4, 'topic:else', 'k-1')],
      written: saidLine(9, THREAD, 'k-1'),
    })
    expect(await backend.say(asker, `thread:${THREAD}`, 'is it the fans?', 'k-1')).toEqual({
      seq: 9,
      again: false,
    })
    expect(told).toEqual([`${THREAD} k-1 is it the fans?`])
  })

  it('answers the same key again at once with the line the first time wrote', async () => {
    // Nothing new is written (`ThreadWords.say` keeps one line a key), so the answer is the old one.
    const { backend } = threadBackend({
      read: async () => [saidLine(2, THREAD, 'other-key'), saidLine(7, THREAD, 'k-1')],
    })
    const asked = Date.now()
    expect(await backend.say(asker, `thread:${THREAD}`, 'is it the fans?', 'k-1')).toEqual({
      seq: 7,
      again: true,
    })
    // At once: never left to wait out the five seconds a new line is listened for.
    expect(Date.now() - asked).toBeLessThan(4_000)
  })

  it('says the words were taken where the journal could not be read to say where', async () => {
    const { backend, told } = threadBackend({
      read: async () => {
        throw new Error('no index')
      },
    })
    expect(await backend.say(asker, `thread:${THREAD}`, 'is it the fans?', 'k-1')).toBe(
      'said, though the journal could not be read to say where: no index',
    )
    expect(told).toEqual([`${THREAD} k-1 is it the fans?`])
  })
})
