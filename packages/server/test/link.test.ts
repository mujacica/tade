import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { connect } from 'node:net'
import { join } from 'node:path'
import { taskDir } from '@tade/core/home'
import { PREVIEW_MAX } from '@tade/core/pure'
import { LinkClient, LOGIN_LAPSED, SESSION_REFUSED, TerminalRefused } from '@tade/protocol/client'
import {
  CHECK_ROWS_SAID,
  CHECKED_AGO_MS,
  DOCUMENT_WORDS_SAID,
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
  serverConformance,
  startSizesFor,
  THREADED_CHANNEL,
  THREADED_TITLE,
  TOOL_CALLED,
  VITALS_SAID,
} from '@tade/protocol/conformance'
import type { DocumentSaid } from '@tade/protocol/documents'
import { sessionProof, TOOL_PREVIEW_MOST } from '@tade/protocol/frames'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { askToLink, pollOnce, waitToBeLinked } from '@tade/protocol/linking'
import { NOTICE_HAPPENINGS } from '@tade/protocol/notices'
import {
  diffAdding,
  readCommitsOf,
  readDocumentsOf,
  readHunksOf,
  readPagesOf,
  readSettingsOf,
  readTreesOf,
} from '@tade/protocol/scripted'
import { SCRIPTED_AGENT, ScriptedThreads } from '@tade/protocol/scripted-threads'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { itSetgid, publicDir } from '../../web/test/setgid.ts'
import { NOT_ON_THE_SERVER_YET, serverTaskRev } from '../src/acting.ts'
import { bumpEpoch } from '../src/home.ts'
import type { Lanes } from '../src/link.ts'
import { Server } from '../src/server.ts'

// Tade Server's end of `tade/1`, held to the protocol's server suite — the
// restart step above all: the epoch is the home's, so a device that comes back
// resumes rather than starting over — and to what only a real server does: the
// owner's passkey made with the setup link, a browser signed in with it, link
// codes approved and devices revoked with it, every conversation kept.

/** The person, with their passkey, at the desk. */
class Person {
  readonly passkey = new SoftAuthenticator(-7)
  readonly url: string
  constructor(url: string) {
    this.url = url
  }

  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
  async post(path: string, body: unknown, token?: string): Promise<{ status: number; json: any }> {
    const response = await fetch(new URL(path, this.url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })
    return { status: response.status, json: await response.json().catch(() => null) }
  }

  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
  private ceremony(options: any) {
    return {
      challenge: options.challenge as string,
      origin: new URL(this.url).origin,
      rpId: (options.rp?.id ?? options.rpId) as string,
    }
  }

  /** Wizard step 1: the owner's passkey, with the secret from the setup link. */
  async makePasskey(home: string): Promise<void> {
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
    const asked = await this.post('/v1/owner/passkey/options', { setup })
    expect(asked.status).toBe(200)
    const made = await this.post('/v1/owner/passkey', {
      setup,
      ceremony: asked.json.ceremony,
      credential: this.passkey.make(this.ceremony(asked.json.options)),
    })
    expect(made.json).toEqual({ ok: true })
  }

  /** Prove the passkey for one act the server set a challenge for. */
  async prove(
    path: string,
    challenge: string,
    extra: Record<string, unknown> = {},
    token?: string,
  ) {
    const asked = await this.post(challenge, {}, token)
    if (asked.status !== 200) return asked
    this.passkey.counter++
    return this.post(
      path,
      {
        ceremony: asked.json.ceremony,
        assertion: this.passkey.prove({
          ...this.ceremony(asked.json.options),
          counter: this.passkey.counter,
        }),
        ...extra,
      },
      token,
    )
  }

  async approve(code: string): Promise<void> {
    const done = await this.prove(
      `/v1/devices/link/${code}/approve`,
      `/v1/devices/link/${code}/challenge`,
    )
    expect(done.status).toBe(201)
  }

  /**
   * A browser logged in with the passkey: its own device key, and a session —
   * `device`, where it is one already, logged in again rather than enrolled.
   */
  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
  async logIn(key = makeDeviceKey(), device?: string): Promise<any> {
    const done = await this.prove('/v1/desk/passkey', '/v1/desk/passkey/options', {
      key: key.publicKey,
      label: 'a browser',
      ...(device ? { device } : {}),
    })
    expect(done.status).toBe(201)
    return done.json
  }

  /** Sign a browser in: its own device key, and a session. */
  async signIn(): Promise<string> {
    return (await this.logIn()).token as string
  }

  /** A device revoked from the desk: an act of the signed-in session, as its confirm sheet sends it. */
  async revoke(device: string): Promise<void> {
    const done = await this.post(`/v1/devices/${device}/revoke`, {}, await this.signIn())
    expect(done.status).toBe(200)
  }
}

function writeTask(home: string, id: string): void {
  const dir = taskDir(home, id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    `id: ${id}\nproject: ${id.split('/')[0]}\nintent_spoken: fix the refund webhook\ncreated: 2026-12-09T08:00:00.000Z\nparked: false\n`,
  )
}

let made = 0

/** A comment on a review — once a verb a server asked a passkey for on the press — with a fresh key. */
function comment(words = 'looks right') {
  return {
    project: 'pay',
    was: 'r1',
    key: `proof${String(++made).padStart(8, '0')}`,
    rev: 0,
    review: 12,
    thread: 't1',
    as: 'a-reviewer',
    words,
  }
}

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

async function openServer(home: string, port = 0, lanes?: Lanes): Promise<Server> {
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port, ...(lanes ? { lanes } : {}) },
  })
  running.push(server)
  return server
}

/**
 * An agent's lane in a box, as a node hands one over: what it printed so far,
 * then what is typed echoed back, a line at a time — enough of a shell for a
 * device's cleaned rows to show what was typed, and a key typed never.
 */
function boxedAgent(lane: string): Lanes {
  let shown = 'agent ready\r\n$ '
  const watchers = new Set<(data: Uint8Array) => void>()
  const say = (text: string) => {
    shown += text
    for (const one of watchers) one(new TextEncoder().encode(text))
  }
  return {
    boxes: async () => [{ task: lane.replace(/\/agent$/, ''), lanes: [{ lane, alive: true }] }],
    open: async (name, _mode, bytes) => {
      if (name !== lane) return `there is no lane ${name}`
      queueMicrotask(() => bytes(new TextEncoder().encode(shown)))
      watchers.add(bytes)
      let line = ''
      return {
        write: (data) => {
          for (const ch of new TextDecoder().decode(data)) {
            if (ch !== '\r') {
              line += ch
              say(ch)
              continue
            }
            // `echo a; echo b`, as a shell runs it: each echoed on a line of its own.
            const out = line
              .split(';')
              .map((one) =>
                one
                  .trim()
                  .replace(/^echo /, '')
                  .replaceAll('""', ''),
              )
              .join('\r\n')
            say(`\r\n${out}\r\n$ `)
            line = ''
          }
        },
        resize: () => {},
        close: () => watchers.delete(bytes),
      }
    },
  }
}

serverConformance('Tade Server', async () => {
  const home = tmp('tade-server-link-')
  writeTask(home, 'pay/fix-refund')
  const lanes = boxedAgent('pay/fix-refund/agent')
  let server = await openServer(home, 0, lanes)
  const port = server.port!
  const url = `http://127.0.0.1:${port}`
  const person = new Person(url)
  await person.makePasskey(home)
  const kept = new Map<string, Map<string, string>>()
  // Which transitions each device chose, as the person's Tade keeps it beside its tokens.
  const chose = new Map<string, readonly string[]>()
  /** The threads the person's Tade holds, once `threading` made them. */
  let threads: ScriptedThreads | null = null
  server.pushes.hold('u_1', async (device, ask) => {
    const held = kept.get(device) ?? new Map<string, string>()
    kept.set(device, held)
    if (ask.kind === 'forget') held.clear()
    else if (ask.kind === 'ended') held.delete(`activity:${ask.task ?? ''}`)
    else if (ask.kind === 'happenings') {
      const was = chose.get(device)
      const wants = NOTICE_HAPPENINGS.filter((what) => ask.wants.includes(what))
      chose.set(device, wants)
      if (was !== undefined && was.join() === wants.join())
        return { did: false, rev: '', said: 'as it was' }
    } else {
      const what =
        ask.kind === 'register'
          ? 'alert'
          : ask.kind === 'start'
            ? 'start'
            : `activity:${ask.task ?? ''}`
      if (held.get(what) === ask.token) return { did: false, rev: '', said: 'as it was' }
      held.set(what, ask.token)
    }
    return { did: true, rev: '', said: 'kept' }
  })
  const reopen = async () => {
    await server.close()
    running.splice(running.indexOf(server), 1)
    server = await openServer(home, port, lanes)
  }
  return {
    url,
    lane: null,
    // Its agents' lanes as cleaned rows: a phone or a browser is never sent their bytes, and opens
    // no terminal of its own — the suite links a device as `local`, a person's own Tade.
    shells: {
      project: 'pay',
      opens: false,
      agent: async () => {
        const listed = await server.shellsFor('u_1')
        const one = listed.shells.find((row) => row.id === 'pay/fix-refund/agent')
        if (one === undefined) throw new Error('the agent’s lane was not listed')
        return { id: one.id, since: one.since }
      },
      secret: {
        typed: 'AWS_SECRET_ACCESS_KEY=abcdEFGH1234abcdEFGH1234abcd""EFGH1234abcd',
        never: 'abcdEFGH1234abcdEFGH1234abcdEFGH1234abcd',
      },
      lines: async () =>
        (await server.journal.read({ types: ['web_did'] }))
          .filter((one) => String(one.detail.tool ?? '').startsWith('shell '))
          .map((one) => one.detail),
      terminalHere: true,
    },
    approve: (code) => person.approve(code),
    happen: async () => {
      await server.append({
        type: 'task_named',
        actor: 'agent:pay/fix-refund',
        for: 'u_1',
        task: 'pay/fix-refund',
      })
    },
    happenMany: async (count, bytes) => {
      await Promise.all(
        Array.from({ length: count }, () =>
          server.append({
            type: 'task_named',
            actor: 'agent:pay/fix-refund',
            for: 'u_1',
            task: 'pay/fix-refund',
            ...(bytes > 0 ? { detail: { words: 'x'.repeat(bytes) } } : {}),
          }),
        ),
      )
    },
    conversed: async (lines) => {
      for (const line of lines)
        await server.append({ ...line, actor: 'orchestrator:u_1', for: 'u_1', task: null })
    },
    connected: () => server.linked?.connected() ?? [],
    parkable: async () => ({
      task: 'pay/fix-refund',
      was: (await serverTaskRev(home, 'pay/fix-refund'))!,
    }),
    revoke: (device) => person.revoke(device),
    // The person's Tade, keeping where their phones are pushed, as `server-tade.ts`
    // holds it: under the device that asked, and pushed only while it is linked here.
    pushTokens: async (device) => {
      const linked = server.linked?.devicesOf('u_1').find((one) => one.id === device)
      if (linked === undefined || linked.revoked) return []
      return [...(kept.get(device)?.values() ?? [])]
    },
    // The person's Tade, deciding a notice on its beat, as `server-tade.ts`'s
    // `postsThere` hands it down: only to a device of theirs with a socket that said `notices`.
    noticing: async (device) => {
      const mine = server.linked?.devicesOf('u_1').some((one) => one.id === device) === true
      if (!mine || !server.linked?.noticed().includes(device)) throw new Error('not posting')
      server.linked.notify(device, {
        happening: 'wants',
        title: 'Tade',
        says: 'pay/fix-refund wants your answer',
        tag: 'tade',
        category: 'approval',
        opens: '/t/pay/fix-refund',
        rev: 'r1',
      })
    },
    // The orchestrator's own question, which names no task (`postsThere`): no address, no revision.
    questioning: async (device) => {
      const mine = server.linked?.devicesOf('u_1').some((one) => one.id === device) === true
      if (!mine || !server.linked?.noticed().includes(device)) throw new Error('not posting')
      server.linked.notify(device, {
        happening: 'wants',
        title: 'Tade',
        says: 'Work asks you something',
        tag: 'tade',
        category: 'asked',
      })
    },
    repliesRead: async (device, threads) => {
      const mine = server.linked?.devicesOf('u_1').some((one) => one.id === device) === true
      if (!mine) throw new Error('not posting')
      server.linked?.clear(device, threads)
    },
    // A thread reply, with the key its Reply action answers in (`postsThere`).
    replied: async (device) => {
      const mine = server.linked?.devicesOf('u_1').some((one) => one.id === device) === true
      if (!mine || !server.linked?.noticed().includes(device)) throw new Error('not posting')
      server.linked.notify(device, {
        happening: 'replied',
        title: 'Tade',
        says: 'Fan noise · #general: mds_stores…',
        tag: 'tade',
        category: 'replied',
        thread: 'topic:fan-noise',
      })
    },
    // What its person's Tade decided for a loud automation's finding (`postsThere`): no task to open.
    finding: async (device) => {
      const mine = server.linked?.devicesOf('u_1').some((one) => one.id === device) === true
      if (!mine || !server.linked?.noticed().includes(device)) throw new Error('not posting')
      server.linked.notify(device, {
        happening: 'found',
        title: 'Tade',
        says: 'Something is new from an automation',
        tag: 'tade',
        category: 'proposal',
      })
    },
    // The person's Tade, thinking: what is said to it begins a turn that only a stop ends.
    thinking: async () => {
      const held = server.turns.hold('u_1', async () => {
        held.moved(false)
        return true
      })
      server.conversations.onSaid((event) => {
        if (event.detail.conversation === 'orchestrator:u_1') held.moved(true)
      })
    },
    // The person's Tade, saying a tool its orchestrator reached for, as `server-tade.ts` does.
    toolCalled: async () => {
      await server.conversations.tool(
        'u_1',
        {
          tool: TOOL_CALLED.tool,
          input: TOOL_CALLED.input,
          state: 'failed',
          result: TOOL_CALLED.answer,
          at: 1_000,
          done: 1_000 + TOOL_CALLED.took,
        },
        [TOOL_CALLED.key],
        { work: null, tade: home, home: null },
      )
    },
    // The person's Tade, reading where its projects stand: one piece queued in pay.
    standing: async () => {
      server.looks.hold('u_1', async (project) =>
        project !== 'pay'
          ? `there is no project called ${project} here`
          : {
              project,
              queued: [
                { task: 'pay/next', told: 'refunds', cut: 0, after: [], parked: false, rev: 'w1' },
              ],
              queuedMore: 0,
              schedules: [],
              schedulesMore: 0,
              checks: null,
              checksSaid: 'its checks could not be read there',
              startSizes: [startSizesFor('pay/next')],
            },
      )
      return 'pay'
    },
    // The person's Tade, reading what an agent of its own said (`work`).
    working: async () => {
      server.holdReads('u_1', async (ask) => ({
        body: JSON.stringify({ events: [{ n: 0, kind: 'said', task: ask.task }], earlier: null }),
        refused: null,
      }))
      return 'pay/next'
    },
    // The person's Tade, reading a task's newest commits as its Away's Desk lists them.
    committing: async () => {
      // And what a project's work has come to and usage over a window, by the same held Tade.
      server.holdReads('u_1', async (ask) =>
        ask.name === 'tree' || ask.name === 'usage'
          ? readTreesOf(ask, 'pay/run')
          : readCommitsOf(ask, 'pay/run'),
      )
      return { task: 'pay/run', none: 'pay/next' }
    },
    // The person's Tade, with a task whose checks its ACTIONS tab last read: the hook, the related
    // tests and a CI step, each as its own row.
    checking: async () => {
      const at = new Date(Date.now() - CHECKED_AGO_MS).toISOString()
      server.glances.hold('u_1', async () => ({
        projects: [],
        projectsMore: 0,
        tasks: [
          {
            task: 'pay/checked',
            project: 'pay',
            title: null,
            mark: 'working',
            reason: 'working',
            wantsYou: false,
            question: false,
            stalled: false,
            parked: false,
            checks: 'unknown',
            approval: null,
            asked: null,
            movedAt: null,
            rev: 'r1',
            machine: 'here',
            checkRows: CHECK_ROWS_SAID.map((one) => ({
              id: one.id,
              kind: one.kind,
              title: null,
              state: one.state,
              required: one.kind !== 'related',
              skip: one.kind === 'ci' ? 'it deploys' : null,
              at: one.state === 'not run' ? null : at,
              seconds: one.state === 'not run' ? null : 4,
              carried: false,
            })),
          },
        ],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
      }))
      return { task: 'pay/checked' }
    },
    // The person's Tade says its own tasks; another place's are the hub's: the suite links a laptop
    // as a place, and its report's task is on the glance as a partial row.
    elsewhere: async () => {
      server.glances.hold('u_1', async () => ({
        projects: [],
        projectsMore: 0,
        tasks: [],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
      }))
      return null
    },
    // The person's Tade, holding its threads: a channel the person made and a topic in it,
    // read through its reads, pressed through its thread verbs, and said in by its words.
    threading: async () => {
      const held = new ScriptedThreads()
      threads = held
      const heard = new Set<string>()
      const home = held.channel(THREADED_CHANNEL)
      const topic = `topic:t${Math.random().toString(16).slice(2, 9)}`
      held.file(topic, { home, title: THREADED_TITLE, lines: ['what goes in it?'] })
      server.holdReads('u_1', async (ask) => held.read(ask))
      const acted = (verb: string) => async (call: object) => {
        const done = held.act(verb, { machine: 'here', key: 'k'.repeat(12), rev: 0, ...call })
        if (done === 'malformed' || done === null) throw new Error('malformed')
        return done
      }
      server.holdThreads('u_1', {
        acting: {
          thread: acted('thread'),
          channel: acted('channel'),
          threadagent: acted('threadagent'),
          channelanswers: acted('channelanswers'),
          // Taken apart by the verb already: put back as the scripted threads take it.
          catchup: ({ act: change, ...rest }) => {
            const { upTo, from, ...who } = rest as { upTo?: number; from?: number }
            const line = upTo ?? from
            return acted('catchup')({
              change,
              was: '-',
              ...who,
              ...(line === undefined ? {} : { line }),
            })
          },
        },
        // Once per key, as a Tade's own words in a thread are (`saidInThread`).
        say: async (thread, text, key, _device, to) => {
          if (heard.has(key)) return { seq: 1, again: true }
          if (!held.said(thread, text, undefined, to)) return 'there is no such thread'
          heard.add(key)
          return { seq: 1, again: false }
        },
      })
      return { topic }
    },
    // Whom that Tade asks in those threads, and how they answer.
    answering: async () => ({
      agent: SCRIPTED_AGENT,
      elsewhere: 'northwind',
      failing: (on) => {
        if (threads) threads.failing = on
      },
    }),
    // The person's Tade, holding its notifications' details off, quiet hours, and a key beside them.
    setting: async () => {
      const rows = new Map([
        ['surfaces.web.push_details', { value: 'false', fallback: 'true', was: 's0details' }],
        [
          'surfaces.web.attention.quiet',
          { value: SETTING_QUIET, fallback: 'none', was: 's0quiet' },
        ],
        ['surfaces.web.apns_key', { value: SETTING_KEY, fallback: '', was: 's0key' }],
      ])
      server.holdReads('u_1', async (ask, by) =>
        readSettingsOf(rows, ask, chose.get(by) ?? NOTICE_HAPPENINGS),
      )
    },
    // The person's Tade, reading a file's diff in a task's work as its side reads it.
    hunking: async () => {
      const lines = [
        HUNKED_SAID,
        `const token = '${HUNKED_KEY}'`,
        ...Array.from({ length: HUNKED_LINES - 2 }, (_, n) => `// step ${n}`),
      ]
      const diffs = new Map([
        [`pay/run\n${HUNKED_PATH}`, diffAdding(HUNKED_PATH, lines)],
        [
          `pay/run\n${HUNKED_LONG_PATH}`,
          diffAdding(
            HUNKED_LONG_PATH,
            Array.from({ length: HUNKED_LONG }, (_, n) => `export const n${n} = ${n}`),
          ),
        ],
      ])
      server.holdReads('u_1', async (ask) => readHunksOf(diffs, ask))
      return { task: 'pay/run' }
    },
    filmed: async (film) => {
      const said: DocumentSaid = {
        task: 'pay/plan',
        name: 'tour.mp4',
        title: null,
        at: '2026-12-27T06:00:00.000Z',
        state: 'written',
        bytes: film.bytes.length,
        waiting: false,
        decided: null,
        asked: null,
        summary: null,
        rev: 'f1.u',
      }
      const held = new Map([['pay/plan\ntour.mp4', { said, words: '', film }]])
      server.holdReads('u_1', async (ask) => readDocumentsOf(held, ask))
      return { task: 'pay/plan', name: 'tour.mp4' }
    },
    versioned: async ([was, now]) => {
      const said = {
        task: 'pay/plan',
        name: 'twice.md',
        title: null,
        at: '2026-12-27T06:00:00.000Z',
        state: 'written' as const,
        bytes: now.length,
        waiting: false,
        decided: null,
        asked: null,
        summary: null,
        rev: 'f1.u',
      }
      const version = (n: number, text: string) => ({
        said: { id: `${n}-a`, n, at: said.at, bytes: text.length, said: 'A or B?' },
        words: text,
      })
      const versions = [version(2, now), version(1, was)]
      const held = new Map([['pay/plan\ntwice.md', { said, words: now, versions }]])
      server.holdReads('u_1', async (ask) => readDocumentsOf(held, ask))
      return { task: 'pay/plan', name: 'twice.md' }
    },
    // The person's Tade, holding a document in pay that waits on them, and an agent saying what it runs on.
    documenting: async () => {
      const repeats = 600
      const words = `${DOCUMENT_WORDS_SAID}\n`.repeat(repeats)
      const said = {
        task: 'pay/plan',
        name: 'plan.md',
        title: 'The refunds plan',
        at: '2026-12-27T09:00:00.000Z',
        state: 'written' as const,
        bytes: words.length,
        waiting: true,
        decided: null,
        asked: 'A or B?',
        summary: null,
        rev: 'd1.u',
      }
      const beside = {
        task: 'pay/plan',
        name: 'fix.patch',
        title: null,
        at: '2026-12-27T08:00:00.000Z',
        state: 'written' as const,
        bytes: 3,
        waiting: false,
        decided: null,
        asked: null,
        summary: null,
        rev: 'd0.u',
        loose: true as const,
      }
      const held = new Map<string, { said: DocumentSaid; words: string }>([
        ['pay/plan\nplan.md', { said, words }],
        ['pay/plan\nfix.patch', { said: beside, words: '+a\n' }],
      ])
      server.holdReads('u_1', async (ask) => readDocumentsOf(held, ask))
      server.glances.hold('u_1', async () => ({
        projects: [],
        projectsMore: 0,
        tasks: [
          {
            task: 'pay/run',
            project: 'pay',
            title: null,
            mark: 'working',
            reason: 'working',
            wantsYou: false,
            question: false,
            stalled: false,
            parked: false,
            checks: 'unknown',
            approval: null,
            asked: null,
            movedAt: null,
            rev: 't2',
            vitals: {
              model: VITALS_SAID.model,
              thinking: VITALS_SAID.thinking,
              context: { tokens: 40_000, percent: 20 },
              tokens: { input: VITALS_SAID.input, output: VITALS_SAID.output },
            },
          },
        ],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
        documents: [
          {
            task: 'pay/plan',
            project: 'pay',
            name: 'plan.md',
            title: 'The refunds plan',
            asked: 'A or B?',
            bytes: words.length,
            at: said.at,
            rev: said.rev,
          },
        ],
        documentsMore: 0,
      }))
      return {
        document: { task: 'pay/plan', project: 'pay', name: 'plan.md', title: said.title, repeats },
        beside: 'fix.patch',
        agent: 'pay/run',
      }
    },
    // The person's Tade, saying what its strip shows, as its own Away's glance says it.
    footing: async () => {
      server.glances.hold('u_1', async () => ({
        projects: [],
        projectsMore: 0,
        tasks: [],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
        foot: {
          cpu: FOOT_SAID.cpu,
          memory: FOOT_SAID.memory,
          disk: FOOT_SAID.disk,
          away: { on: true, devices: 0 },
          model: FOOT_SAID.model,
          thinking: 'high',
          atList: { usd: FOOT_SAID.atList, floor: false },
          plan: {
            name: 'default',
            label: GLANCED_PLAN.label,
            used: GLANCED_PLAN.used,
            resetsAt: GLANCED_PLAN.resetsAt,
            remembered: false,
          },
          jev: {
            reviews: FOOT_SAID.reviews,
            findings: FOOT_SAID.findings,
            said: FOOT_SAID.jev,
            tone: 'quiet',
          },
        },
      }))
    },
    // The person's Tade, saying how its sign-ins' plans stand and what a key billed today. Its
    // rail is the server's: the suite links a laptop as a place, and it is on the glance.
    glancing: async () => {
      server.glances.hold('u_1', async () => ({
        projects: [],
        projectsMore: 0,
        tasks: [],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
        // What that Tade's own Away says of its rail, which knows nothing of the server's laptops.
        places: [
          {
            id: 'here',
            name: 'its own name',
            kind: 'this',
            link: 'live',
            asOf: null,
            said: null,
            wantsYou: 0,
            working: 0,
          },
        ],
        placesMore: 0,
        limits: [
          {
            id: `${GLANCED_PLAN.harness}/0`,
            harness: GLANCED_PLAN.harness,
            account: null,
            pays: 'plan',
            windows: [
              {
                label: GLANCED_PLAN.label,
                used: GLANCED_PLAN.used,
                resetsAt: GLANCED_PLAN.resetsAt,
              },
            ],
            at: '2026-12-27T10:00:00.000Z',
            cannotTell: null,
            remembered: false,
            reset: [],
          },
          {
            id: `${GLANCED_UNREAD}/0`,
            harness: GLANCED_UNREAD,
            account: null,
            pays: 'plan',
            windows: [],
            at: null,
            cannotTell: 'has not said how much of the plan is used yet',
            remembered: false,
            reset: [],
          },
        ],
        limitsMore: 0,
        spend: {
          since: '2026-12-27T00:00:00.000Z',
          usd: GLANCED_USD,
          mark: '',
          floor: false,
          tokens: 9_000,
          tokensOnPlan: 4_000,
        },
      }))
      return { elsewhere: null }
    },
    // The person's Tade, saying what pay's checkout and notes hold: one note.
    peeking: async () => {
      server.looks.holdPeek('u_1', async (ask) =>
        ask.project !== 'pay'
          ? `there is no project called ${ask.project} here`
          : {
              project: ask.project,
              task: ask.task,
              where: null,
              base: null,
              changes: null,
              changesMore: 0,
              files: null,
              filesMore: 0,
              marks: {},
              notes: [
                { text: 'refunds go out on fridays', cut: 0, at: '2026-12-13T09:00:00.000Z' },
              ],
              notesMore: 0,
              retired: [],
              retiredMore: 0,
              unread: null,
            },
      )
      return 'pay'
    },
    // The person's Tade, saying what waits on them: one task in pay asks a question.
    waiting: async () => {
      server.glances.hold('u_1', async () => ({
        projects: [
          {
            name: 'pay',
            open: true,
            tasks: 1,
            wantsYou: 1,
            working: 0,
            queued: 0,
            limit: null,
            paused: null,
          },
        ],
        projectsMore: 0,
        tasks: [
          {
            task: 'pay/refunds',
            project: 'pay',
            title: 'Refunds',
            mark: 'needs-you',
            reason: 'asked a question',
            wantsYou: true,
            question: true,
            stalled: false,
            parked: false,
            checks: 'unknown',
            approval: null,
            asked: null,
            movedAt: null,
            rev: 't1',
          },
        ],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
        // A question its orchestrator put to the person, which only an `asks` device reads.
        asked: [
          {
            id: 'q-route',
            question: 'Which model route?',
            options: ['A', 'B'],
            recommended: 0,
            project: '',
            task: null,
            since: '2026-12-10T07:00:00.000Z',
          },
        ],
        askedMore: 0,
      }))
      return 'pay/refunds'
    },
    node: (device) => server.nodes.of(device),
    places: {
      held: (device) => server.hubNow?.sessionOf(device) ?? null,
      reported: (device) => server.hubNow?.reportOf(device),
      shares: (device) => server.hubNow?.sharesKept(device),
      picks: {
        // Somebody else on the server: a team, and a member who took their invite.
        person: async (name) => {
          if (server.team.mode !== 'team') await server.team.setMode('u_1', 'team')
          const invited = await server.team.invite('u_1', { role: 'member', name })
          return (await server.team.accept(invited.secret)).id
        },
        sharedWith: async (user) => (await server.shareDoor.withYou(user)).map((one) => one.task),
      },
    },
    agentTools: {
      answerWith: (answer) => {
        server.nodes.answerCalls(answer)
      },
      told: (lane) => server.nodes.doings().find((one) => `${one.task}/agent` === lane) ?? null,
    },
    restart: reopen,
    loseHistory: async () => {
      await server.close()
      running.splice(running.indexOf(server), 1)
      await bumpEpoch(home)
      server = await openServer(home, port)
    },
    // The person's Tade, reading the rest for a device (`readsHere`'s page half): a note and a
    // settings group; and nudging its person's devices when a glance moves, as `server-tade.ts`'s
    // `nudgesThere` does on its beat.
    pages: async () => {
      const notes = [{ text: PAGED_NOTE, at: '2026-12-30T09:00:00.000Z' }]
      server.holdReads('u_1', async (ask) => readPagesOf(notes, ask))
      server.glances.hold('u_1', async () => ({
        projects: [],
        projectsMore: 0,
        tasks: [],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
      }))
      return {
        move: async () => {
          server.linked?.changed('u_1')
        },
      }
    },
    close: async () => {
      await server.close()
      running.splice(running.indexOf(server), 1)
    },
  }
})

describe('Tade Server’s link', () => {
  it('cuts a tool line’s preview where the away page cuts it', () => {
    expect(TOOL_PREVIEW_MOST).toBe(PREVIEW_MAX)
  })

  /** A server on a clock the test moves, so minutes of its limits pass without a sleep. */
  async function onClock(home: string) {
    const clock = { now: Date.parse('2026-12-11T12:00:00Z') }
    const server = await Server.open({
      home,
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
      clock: () => clock.now,
    })
    running.push(server)
    return { url: `http://127.0.0.1:${server.port}`, clock }
  }

  it('attests to the owner’s authenticated device when relaying reload, never to a guest’s', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const person = new Person(url)
    await person.makePasskey(home)
    await server.team.setMode(server.owner, 'team')
    const guest = await server.team.accept(
      (await server.team.invite(server.owner, { role: 'member' })).secret,
    )

    const localKey = makeDeviceKey()
    const laptop = await server.linked!.enrol(server.owner, {
      key: localKey.publicKey,
      label: 'laptop',
      kind: 'local',
    })
    const ownerKey = makeDeviceKey()
    const owner = await person.logIn(ownerKey)
    const guestKey = makeDeviceKey()
    const other = await server.linked!.enrol(guest.id, {
      key: guestKey.publicKey,
      label: 'guest',
      kind: 'local',
    })
    const ran: unknown[] = []
    const place = new LinkClient({
      url,
      device: laptop.id,
      sign: (text) => signWith(localKey.privateKey, text),
      place: {
        act: async (verb, body, by, owner) => {
          ran.push({ verb, body, by, owner })
          return {
            again: false,
            refused: null,
            outcome: { did: true, rev: '0', said: 'reloading' },
          }
        },
      },
    })
    const browser = new LinkClient({
      url,
      device: owner.device,
      sign: (text) => signWith(ownerKey.privateKey, text),
    })
    const guestClient = new LinkClient({
      url,
      device: other.id,
      sign: (text) => signWith(guestKey.privateKey, text),
    })
    const clients = [place, browser, guestClient]
    for (const client of clients) client.connect()
    try {
      await Promise.all(clients.map((client) => client.ready()))
      const body = {
        machine: 'here',
        was: '0',
        rev: 0,
        stops: 0,
        confirm: true,
        key: 'reload-relay-0001',
      }
      const remote = { ...body, place: laptop.id }
      expect(await guestClient.act('reload', remote)).toMatchObject({
        outcome: null,
        refused: 'only the owner may reload Tade from Away',
      })
      expect(await guestClient.act('reload', { ...remote, owner: true })).toMatchObject({
        outcome: null,
        refused: 'malformed',
      })
      expect(await browser.act('reload', remote)).toMatchObject({
        refused: null,
        outcome: { did: true, said: 'reloading' },
      })
      expect(ran).toEqual([{ verb: 'reload', body, by: owner.device, owner: true }])
    } finally {
      await Promise.all(clients.map((client) => client.close()))
    }
  })

  it('refuses a proof signed for the loopback address where its origin is public, and remembers it until one is good', async () => {
    // ipax: a node dialling http://127.0.0.1:7480 signed for that, and a server behind
    // https://next… checks against its own origin. What it remembers is what lets the desk say
    // the node is running and refused rather than "start tade-node".
    const clock = { now: Date.parse('2026-12-11T12:00:00Z') }
    const server = await Server.open({
      home: tmp('tade-server-origin-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0, origin: 'https://next.tade.example' },
      clock: () => clock.now,
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port}`
    const key = makeDeviceKey()
    const device = await server.linked!.enrol(server.owner, {
      key: key.publicKey,
      label: 'ipax',
      kind: 'node',
    })
    const person = new Person(url)
    const mint = async (origin: string) => {
      const asked = await person.post('/v1/sessions/challenge', { device: device.id })
      expect(asked.status).toBe(200)
      const nonce = asked.json.nonce as string
      const signature = signWith(
        key.privateKey,
        `tade/1 session\n${origin}\n${device.id}\n${nonce}`,
      )
      return person.post('/v1/sessions', { device: device.id, nonce, signature })
    }
    expect(server.linked!.refusedAt(device.id)).toBeNull()
    const loopback = await mint(url)
    expect(loopback).toMatchObject({ status: 401, json: { why: 'bad_signature' } })
    expect(server.linked!.refusedAt(device.id)).toBe(clock.now)
    clock.now += 1_000
    expect((await mint('https://next.tade.example')).status).toBe(201)
    expect(server.linked!.refusedAt(device.id)).toBeNull()
  })

  it('lets a device poll as told for three minutes and still links it, its person’s approve let through', async () => {
    const home = tmp('tade-server-link-')
    const { url, clock } = await onClock(home)
    const person = new Person(url)
    await person.makePasskey(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    expect(given.interval).toBe(5)
    const pressAt = clock.now + 180_000
    let polls = 0
    const slowed: number[] = []
    const linked = await waitToBeLinked(url, given, {
      now: () => clock.now,
      wait: async (ms) => {
        polls++
        clock.now += ms
        // The person presses at three minutes: thirty-six polls in, twelve to every minute.
        if (clock.now === pressAt) await person.approve(given.user_code)
      },
      slowed: (every) => slowed.push(every),
    })
    expect(linked).toMatchObject({ user: 'u_1' })
    expect(polls).toBe(36)
    expect(slowed).toEqual([])
  })

  it('holds a poll loop to a poll a second, says when to come back, and keeps asking apart', async () => {
    const home = tmp('tade-server-link-')
    const { url, clock } = await onClock(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    for (let i = 0; i < 60; i++)
      expect(await pollOnce(url, given.device_code)).toEqual({ waiting: true })
    const held = await fetch(`${url}/v1/devices/link/poll`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ device_code: given.device_code }),
    })
    expect(held.status).toBe(429)
    expect(held.headers.get('retry-after')).toBe('60')
    expect(await held.json()).toEqual({ why: 'slow_down' })
    // A refused poll is not counted, so waiting what it was told is enough.
    expect(await pollOnce(url, given.device_code)).toEqual({ slowDown: 60_000 })
    clock.now += 30_000
    expect(await pollOnce(url, given.device_code)).toEqual({ slowDown: 30_000 })
    clock.now += 30_000
    expect(await pollOnce(url, given.device_code)).toEqual({ waiting: true })

    // Polls never spent the asks' ten a minute (the first ask is a minute old now); ten more do.
    for (let i = 0; i < 10; i++)
      await askToLink({ url, key: makeDeviceKey().publicKey, label: 'laptop', kind: 'local' })
    await expect(
      askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' }),
    ).rejects.toThrow(/429: too many tries from here; wait a minute/)
    clock.now += 60_000
    await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
  })

  /** Caddy's version 2 PROXY header, for an IPv4 client. */
  function proxyHeader(from: string): Buffer {
    const head = Buffer.from('0d0a0d0a000d0a515549540a2111000c', 'hex')
    const body = Buffer.alloc(12)
    for (const [at, part] of from.split('.').entries()) body[at] = Number(part)
    return Buffer.concat([head, body])
  }

  /** Ask for a code through the socket Caddy reaches, as Caddy does: the header, then the request. */
  function askViaCaddy(socket: string, from: string): Promise<number> {
    const body = JSON.stringify({ key: makeDeviceKey().publicKey, label: 'phone', kind: 'local' })
    return new Promise((done, failed) => {
      const req = request(
        {
          path: '/v1/devices/link',
          method: 'POST',
          headers: {
            host: 'next.tade.example',
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(body)),
          },
          createConnection: () => {
            const made = connect(socket)
            made.write(proxyHeader(from))
            return made
          },
        },
        (res) => {
          res.resume()
          res.on('end', () => done(res.statusCode ?? 0))
        },
      )
      req.on('error', failed)
      req.end(body)
    })
  }

  itSetgid(
    'counts the asks by each client behind Caddy, as the PROXY header on its socket says',
    async () => {
      const home = tmp('tade-server-link-')
      const socket = join(await publicDir(), 'caddy.sock')
      const server = await Server.open({
        home,
        socket: false,
        journal: { batch: { events: 64, ms: 1 } },
        link: { port: 0, public: socket },
      })
      running.push(server)
      for (let i = 0; i < 10; i++) expect(await askViaCaddy(socket, '203.0.113.7')).toBe(201)
      expect(await askViaCaddy(socket, '203.0.113.7')).toBe(429)
      // On loopback all of these were one address, and this one was shut out with the guesser.
      expect(await askViaCaddy(socket, '198.51.100.9')).toBe(201)
      const url = `http://127.0.0.1:${server.port}`
      await askToLink({ url, key: makeDeviceKey().publicKey, label: 'laptop', kind: 'local' })
    },
  )

  it('does not start where the socket’s directory is open to more than Caddy', async () => {
    const socket = join(await publicDir(0o755), 'caddy.sock')
    await expect(
      Server.open({
        home: tmp('tade-server-link-'),
        socket: false,
        journal: { batch: { events: 64, ms: 1 } },
        link: { port: 0, public: socket },
      }),
    ).rejects.toThrow(/is open to every user on this machine.*the install makes it with --caddy/)
  })

  it('refuses a second owner passkey, a setup link used once, and a code approved with somebody else’s passkey', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const owner = new Person(url)
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
    await owner.makePasskey(home)
    expect((await owner.post('/v1/owner/passkey/options', { setup })).status).toBe(403)

    const stranger = new Person(url)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    const refused = await stranger.prove(
      `/v1/devices/link/${given.user_code}/approve`,
      `/v1/devices/link/${given.user_code}/challenge`,
    )
    expect(refused.status).toBe(403)
    // One code, one attempt: gone now, whoever tries.
    expect(await pollOnce(url, given.device_code)).toEqual({ ended: 'expired_or_refused' })
    const again = await owner.prove(
      `/v1/devices/link/${given.user_code}/approve`,
      `/v1/devices/link/${given.user_code}/challenge`,
    )
    expect(again.status).toBe(404)
    // The refusal is written down beside the answer, not before it: paced by the line itself.
    const deadline = Date.now() + 10_000
    let lines = await server.journal.read({ types: ['web_denied'] })
    while (lines.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      lines = await server.journal.read({ types: ['web_denied'] })
    }
    expect(lines.length).toBeGreaterThan(0)
  })

  it('signs the browser that made the owner’s passkey in with it, so the desk asks for no second press', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const owner = new Person(url)
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
    const asked = await owner.post('/v1/owner/passkey/options', { setup })
    const key = makeDeviceKey()
    const made = await owner.post('/v1/owner/passkey', {
      setup,
      ceremony: asked.json.ceremony,
      credential: owner.passkey.make({
        challenge: asked.json.options.challenge,
        origin: new URL(url).origin,
        rpId: asked.json.options.rp.id,
      }),
      key: key.publicKey,
      label: 'Chrome on macOS',
    })
    expect(made.status).toBe(201)
    expect(made.json).toMatchObject({ ok: true, user: 'u_1' })
    // A browser of the owner's, with a session the desk's own routes take.
    const devices = await fetch(`${url}/v1/devices`, {
      headers: { authorization: `Bearer ${made.json.token}` },
    })
    expect(await devices.json()).toEqual([
      expect.objectContaining({ id: made.json.device, label: 'Chrome on macOS', kind: 'browser' }),
    ])
  })

  it('keeps every conversation, and a client carries one on and reads it back after a restart', async () => {
    const home = tmp('tade-server-link-')
    writeTask(home, 'pay/fix-refund')
    let server = await openServer(home)
    const port = server.port!
    const url = `http://127.0.0.1:${port}`
    const person = new Person(url)
    await person.makePasskey(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    await person.approve(given.user_code)
    const polled = await pollOnce(url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')

    // The orchestrator answers through the conversations, as the orchestrator's own task will wire it.
    server.conversations.onSaid((event, text) => {
      if (event.detail.conversation === 'orchestrator:u_1')
        void server.conversations.reply('orchestrator:u_1', `on it: ${text}`, {
          author: 'orchestrator:u_1',
          for: 'u_1',
          surface: String(event.detail.surface),
        })
    })
    await server.conversations.thread('pay/fix-refund', {
      author: 'bea',
      surface: 'slack',
      text: 'is this the flaky one?',
      external: '1733.12',
      for: 'u_1',
      actor: 'integration:slack',
    })
    await server.conversations.reply(
      'agent:pay/fix-refund',
      'I found the race in RefundWebhook.handle',
      {
        author: 'agent:pay/fix-refund',
        for: 'u_1',
        surface: 'server',
      },
    )

    const client = new LinkClient({
      url,
      device: polled.linked.device,
      sign: (text) => signWith(key.privateKey, text),
    })
    client.connect()
    await client.ready()
    const heard: Array<{ seq: number; who: string; text: string | null; surface: string }> = []
    client.subscribe('conversation/orchestrator:u_1', null, {
      item: (item) =>
        heard.push({
          seq: item.seq,
          who: item.message!.role,
          text: item.message!.text,
          surface: item.message!.surface,
        }),
    })
    await client.say('orchestrator:u_1', 'fix the refund webhook')
    const until = async (what: () => boolean) => {
      const end = Date.now() + 5_000
      while (!what()) {
        if (Date.now() > end) throw new Error('timed out')
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }
    await until(() => heard.length === 2)
    expect(heard.map((one) => [one.who, one.text, one.surface])).toEqual([
      ['person', 'fix the refund webhook', 'local'],
      ['tade', 'on it: fix the refund webhook', 'local'],
    ])
    // The journal holds that Tade answered, never its words.
    const back = await server.journal.read({ types: ['said_back'] })
    expect(JSON.stringify(back)).not.toContain('on it:')

    const thread: string[] = []
    client.subscribe('thread/pay/fix-refund', null, {
      item: (item) =>
        thread.push(`${item.message!.author}@${item.message!.surface}: ${item.message!.text}`),
    })
    await client.say('thread:pay/fix-refund', 'yes, the one on main')
    await until(() => thread.length === 2)
    expect(thread).toEqual(['bea@slack: is this the flaky one?', 'u_1@local: yes, the one on main'])

    const agent: string[] = []
    client.subscribe('conversation/agent:pay/fix-refund', null, {
      item: (item) => agent.push(`${item.message!.role}: ${item.message!.text}`),
    })
    await client.say('agent:pay/fix-refund', 'run it twenty times first')
    await until(() => agent.length === 2)
    expect(agent).toEqual([
      'agent: I found the race in RefundWebhook.handle',
      'person: run it twenty times first',
    ])

    // Restarted: the conversations read back the same, and the stream resumes rather than starting over.
    const sub = client.subscribe('conversations', null, { item: () => {} })
    await until(() => sub.cursor !== null)
    const before = heard.length
    await server.close()
    running.splice(running.indexOf(server), 1)
    server = await openServer(home, port)
    server.conversations.onSaid((event, text) => {
      if (event.detail.conversation === 'orchestrator:u_1')
        void server.conversations.reply('orchestrator:u_1', `on it: ${text}`, {
          author: 'orchestrator:u_1',
          for: 'u_1',
          surface: String(event.detail.surface),
        })
    })
    await client.ready()
    await client.say('orchestrator:u_1', 'and after a restart?')
    await until(() => heard.length === before + 2)
    expect(new Set(heard.map((one) => one.seq)).size).toBe(heard.length)
    expect(heard.at(-1)?.text).toBe('on it: and after a restart?')
    await client.close()
  })

  it('opens a lane’s terminal where something runs lanes, and says why not where nothing does', async () => {
    const typed: string[] = []
    const lanes: Lanes = {
      open: async (lane, _mode, bytes) => {
        if (lane !== 'pay/fix-refund/agent') return `there is no lane ${lane}`
        queueMicrotask(() => bytes(new TextEncoder().encode('ready\r\n')))
        return {
          write: (data) => {
            typed.push(new TextDecoder().decode(data))
            bytes(data)
          },
          resize: () => {},
          close: () => {},
        }
      },
    }
    const home = tmp('tade-server-link-')
    const server = await openServer(home, 0, lanes)
    const url = `http://127.0.0.1:${server.port}`
    const person = new Person(url)
    await person.makePasskey(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    await person.approve(given.user_code)
    const polled = await pollOnce(url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    const client = new LinkClient({
      url,
      device: polled.linked.device,
      sign: (text) => signWith(key.privateKey, text),
    })
    client.connect()
    await client.ready()
    expect(client.welcome?.caps.terminal).toBe(true)
    const lane = 'pay/fix-refund/agent'
    const watcher = await client.open(lane, 'watch', { bytes: () => {} })
    watcher.close()
    let shown = ''
    const terminal = await client.open(lane, 'take', {
      bytes: (data) => (shown += new TextDecoder().decode(data)),
    })
    // Characters, an arrow, a function key, an Alt-letter and an emoji: twelve keys.
    const typedText = 'hunter2\r\x1b[A\x1bOP\x1bb👋'
    terminal.write(new TextEncoder().encode(typedText))
    const end = Date.now() + 5_000
    let lines = (await server.journal.read({ types: ['web_did'] })).filter(
      (one) => one.detail.about === lane,
    )
    while (!shown.includes('hunter2') || lines.length < 3) {
      if (Date.now() > end) throw new Error('timed out')
      await new Promise((resolve) => setTimeout(resolve, 10))
      lines = (await server.journal.read({ types: ['web_did'] })).filter(
        (one) => one.detail.about === lane,
      )
    }
    expect(typed).toEqual([typedText])
    expect(lines.map((one) => one.detail)).toEqual([
      expect.objectContaining({
        device: polled.linked.device,
        tool: 'shell open',
        about: lane,
        state: 'opened',
        why: 'done',
      }),
      expect.objectContaining({
        device: polled.linked.device,
        tool: 'shell take',
        about: lane,
        state: 'taken',
        why: 'done',
      }),
      expect.objectContaining({
        device: polled.linked.device,
        tool: 'shell type',
        about: lane,
        keys: 12,
        state: 'typed',
        why: 'done',
      }),
    ])
    expect(lines[0]?.detail).not.toHaveProperty('keys')
    expect(lines[1]?.detail).not.toHaveProperty('keys')
    for (const line of lines)
      expect(line).toMatchObject({ actor: 'u_1', for: 'u_1', task: 'pay/fix-refund', lane })
    expect(JSON.stringify(await server.journal.read({}))).not.toContain('hunter2')
    await client.close()
  })

  it('asks people.yaml at every terminal open, and refuses a project in words', async () => {
    const lane = 'pay/fix-refund/agent'
    const opened: string[] = []
    const lanes: Lanes = {
      open: async (name) => {
        opened.push(name)
        return { write: () => {}, resize: () => {}, close: () => {} }
      },
    }
    const server = await openServer(tmp('tade-server-link-'), 0, lanes)
    await server.team.setMode(server.owner, 'team')
    const guest = await server.team.accept(
      (await server.team.invite(server.owner, { role: 'member' })).secret,
    )
    // An empty entry restricts pay to its owner and admins, without naming the guest.
    await server.team.grant(server.owner, 'pay', guest.id, null)
    const key = makeDeviceKey()
    const device = await server.linked!.enrol(guest.id, {
      key: key.publicKey,
      label: 'guest',
      kind: 'local',
    })
    const client = new LinkClient({
      url: `http://127.0.0.1:${server.port}`,
      device: device.id,
      sign: (text) => signWith(key.privateKey, text),
    })
    client.connect()
    try {
      await client.ready()
      const refused = await client.open(lane, 'watch', { bytes: () => {} }).then(
        () => null,
        (error: unknown) => error,
      )
      expect(refused).toBeInstanceOf(TerminalRefused)
      expect(String(refused)).toContain(`${lane} is in a project you are not granted`)
      expect(opened).toEqual([])

      // The same socket asks again: a read grant is enough to see the lane.
      await server.team.grant(server.owner, 'pay', guest.id, 'read')
      const terminal = await client.open(lane, 'watch', { bytes: () => {} })
      terminal.close()
      expect(opened).toEqual([lane])
    } finally {
      await client.close()
    }
  })
})

describe('a terminal with no node yet, on a Tade Server', () => {
  it('refuses it coded no_node to a device that reads codes, and in words alone to one that does not', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const person = new Person(url)
    await person.makePasskey(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    await person.approve(given.user_code)
    const polled = await pollOnce(url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    const client = new LinkClient({
      url,
      device: polled.linked.device,
      sign: (text) => signWith(key.privateKey, text),
    })
    client.connect()
    await client.ready()
    expect(client.welcome?.caps.terminal).toBe(false)
    const refused = await client.open('pay/fix-refund/agent', 'take', { bytes: () => {} }).then(
      () => null,
      (error: unknown) => error,
    )
    expect(refused).toBeInstanceOf(TerminalRefused)
    expect(refused).toMatchObject({ code: 'no_node' })
    await client.close()
  })
})

describe('the two doors, on a Tade Server', () => {
  it('runs local Tade’s acts on its device key alone: no passkey per press, and no page to press one on', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const person = new Person(url)
    await person.makePasskey(home)
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    await person.approve(given.user_code)
    const polled = await pollOnce(url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    const client = new LinkClient({
      url,
      device: polled.linked.device,
      sign: (text) => signWith(key.privateKey, text),
    })
    client.connect()
    await client.ready()
    try {
      // Verbs a server once asked the passkey for on the press reach the act itself: with no
      // Tade of the owner's holding the server, it answers what only it can, in a sentence.
      for (const [verb, body] of [
        ['comment', comment()],
        ['set', { machine: 'here', was: 'r', key: 'k7654321', rev: 0, setting: 'a.b', value: 'c' }],
      ] as const) {
        const acted = await client.act(verb, body)
        expect(acted.refused, verb).toBeNull()
        expect(acted.outcome?.said, verb).toBe(NOT_ON_THE_SERVER_YET)
      }
    } finally {
      await client.close()
    }
    expect((await fetch(`${url}/prove`)).status).toBe(404)
    expect((await person.post('/v1/acts/proof/look', { ceremony: 'c'.repeat(16) })).status).toBe(
      404,
    )
  })

  it('gives a browser sessions for passkey_hours from its login, then none until its passkey logs that same browser in', async () => {
    const home = tmp('tade-server-link-')
    writeFileSync(join(home, 'config.yaml'), 'surfaces:\n  web:\n    passkey_hours: 2\n')
    let now = Date.parse('2026-12-16T12:00:00Z')
    const open = async () => {
      const one = await Server.open({
        home,
        socket: false,
        journal: { batch: { events: 64, ms: 1 } },
        link: { port: 0 },
        clock: () => now,
      })
      running.push(one)
      return one
    }
    let server = await open()
    let url = `http://127.0.0.1:${server.port}`
    const person = new Person(url)
    await person.makePasskey(home)
    const key = makeDeviceKey()
    const first = await person.logIn(key)
    // The page's own way to a session: its device key signs, for as long as the login lasts.
    const mint = async () => {
      const at = new Person(url)
      const asked = await at.post('/v1/sessions/challenge', { device: first.device })
      return at.post('/v1/sessions', {
        device: first.device,
        nonce: asked.json.nonce,
        signature: signWith(
          key.privateKey,
          sessionProof(new URL(url).origin, first.device, asked.json.nonce),
        ),
      })
    }
    const devices = async (token: string) =>
      (await fetch(`${url}/v1/devices`, { headers: { authorization: `Bearer ${token}` } })).status

    now += 90 * 60_000
    const inside = await mint()
    expect(inside.status).toBe(201)
    // Never past the login: half an hour of it is left, so that is all a session gets.
    expect(Date.parse(inside.json.until)).toBe(Date.parse('2026-12-16T14:00:00Z'))
    expect(await devices(inside.json.token)).toBe(200)

    now += 30 * 60_000
    expect(await mint()).toEqual({ status: 401, json: { why: SESSION_REFUSED.login } })
    expect(await devices(inside.json.token)).toBe(401)
    // The page's link says why it is offline, in the words the desk puts the passkey up for.
    const told: Array<string | null> = []
    const client = new LinkClient({
      url,
      device: first.device,
      sign: (text) => signWith(key.privateKey, text),
      onState: (state, why) => {
        if (state === 'offline') told.push(why)
      },
      backoff: () => 60_000,
    })
    client.connect()
    try {
      const deadline = Date.now() + 10_000
      while (told.length === 0 && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 10))
      expect(told).toEqual([LOGIN_LAPSED])
    } finally {
      await client.close()
    }

    // The passkey logs this same browser in again: no second device.
    const again = await person.logIn(makeDeviceKey(), first.device)
    expect(again.device).toBe(first.device)
    expect((await mint()).status).toBe(201)
    const listed = (await (
      await fetch(`${url}/v1/devices`, { headers: { authorization: `Bearer ${again.token}` } })
    ).json()) as { id: string }[]
    expect(listed.map((one) => one.id)).toEqual([first.device])

    // A restart signs nobody out: the login is kept in the home.
    await server.close()
    running.splice(running.indexOf(server), 1)
    server = await open()
    url = `http://127.0.0.1:${server.port}`
    expect((await mint()).status).toBe(201)
  })

  it('logs in only a browser of the passkey’s own user, and enrols a new one for anything else', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const person = new Person(url)
    await person.makePasskey(home)
    // A local device is no browser to log in: its key alone is its door.
    const key = makeDeviceKey()
    const given = await askToLink({ url, key: key.publicKey, label: 'laptop', kind: 'local' })
    await person.approve(given.user_code)
    const polled = await pollOnce(url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    const browser = await person.logIn(makeDeviceKey(), polled.linked.device)
    expect(browser.device).not.toBe(polled.linked.device)
    // A revoked browser is no way back in either.
    await person.post(`/v1/devices/${browser.device}/revoke`, {}, browser.token)
    const fresh = await person.logIn(makeDeviceKey(), browser.device)
    expect(fresh.device).not.toBe(browser.device)
  })
})

describe('the desk', () => {
  it('serves its page, the protocol’s own client with its types taken off, and the passkey ceremonies', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const page = await fetch(`${url}/`)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toMatch(/script-src 'self'/)
    expect(await page.text()).toContain('<script type="module" src="/desk/desk.js">')
    const client = await (await fetch(`${url}/desk/client.js`)).text()
    expect(client).toContain('export class LinkClient')
    expect(client).not.toMatch(/^import type/m)
    expect(client).not.toMatch(/private readonly/)
    // It imports nothing at all: the desk serves this one file, so a value import
    // (`place.ts`'s `fitPlaceReport` once) is a 404 and the page never runs.
    expect(client).not.toMatch(/^\s*(import|export)\b[^\n]*\bfrom\s*['"]/m)
    expect(client).not.toMatch(/^\s*import\s*['"(]/m)
    // It runs as it is served: a module a browser can load.
    const loaded = await import(`data:text/javascript,${encodeURIComponent(client)}`)
    expect(typeof loaded.LinkClient).toBe('function')
    const passkey = await (await fetch(`${url}/desk/passkey.js`)).text()
    expect(passkey).toContain('export function answerOf')
    const desk = await (await fetch(`${url}/desk/desk.js`)).text()
    expect(desk).toContain("from '/desk/client.js'")
    // The guided Setup's two modules, by name, as the page imports them.
    expect(desk).toContain("from '/desk/setup-view.js'")
    const view = await (await fetch(`${url}/desk/setup-view.js`)).text()
    expect(view).toContain('export function setupScreens')
    expect(view).toContain("from '/desk/setup-flow.js'")
    expect(await (await fetch(`${url}/desk/setup-flow.js`)).text()).toContain(
      'export function explain',
    )
    expect((await fetch(`${url}/desk/setup-other.js`)).status).toBe(404)
    expect((await fetch(`${url}/v1/devices`)).status).toBe(401)
  })

  it('draws in its stylesheet’s classes: its script writes no inline style for the page to beat with !important', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    const desk = await (await fetch(`${url}/desk/desk.js`)).text()
    expect(desk).not.toMatch(/\bstyle\s*:/)
    expect(desk).not.toMatch(/\.style\b/)
    const html = await (await fetch(`${url}/`)).text()
    // `[hidden]` is the one rule that must win over whatever a class says about display.
    const important = html.split('\n').filter((line) => line.includes('!important'))
    expect(important).toEqual(['[hidden] { display: none !important; }'])
  })

  it('serves every font its tokens name, and nothing else under its fonts', async () => {
    const home = tmp('tade-server-link-')
    const server = await openServer(home)
    const url = `http://127.0.0.1:${server.port}`
    // The page links the away view's tokens, and they name the fonts.
    expect(await (await fetch(`${url}/`)).text()).toContain('href="/desk/tokens.css"')
    const tokens = await fetch(`${url}/desk/tokens.css`)
    expect(tokens.headers.get('content-type')).toBe('text/css; charset=utf-8')
    const css = await tokens.text()
    const named = [...css.matchAll(/url\((\/desk\/fonts\/[^)]+)\)/g)].map((one) => one[1])
    expect(named).toHaveLength(3)
    for (const path of named) {
      const font = await fetch(`${url}${path}`)
      expect(font.status).toBe(200)
      expect(font.headers.get('content-type')).toBe('font/woff2')
      // A woff2 file starts with its signature, `wOF2`.
      expect(
        Buffer.from(await font.arrayBuffer())
          .subarray(0, 4)
          .toString('latin1'),
      ).toBe('wOF2')
    }
    expect((await fetch(`${url}/desk/fonts/..%2F..%2Fpasskey.js`)).status).toBe(404)
    expect((await fetch(`${url}/desk/fonts/other.woff2`)).status).toBe(404)
  })
})
