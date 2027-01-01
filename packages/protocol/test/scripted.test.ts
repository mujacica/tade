import { expect, it } from 'vitest'
import { proofOf } from '../src/client.ts'
import {
  ASKED_IN,
  ATTACHED,
  attachedPicture,
  CHECK_ROWS_SAID,
  CHECKED_AGO_MS,
  CLASHED,
  clientConformance,
  DOCUMENT_WORDS_SAID,
  FIGURED,
  FINISHED,
  FOOT_SAID,
  GLANCED_PLAN,
  HUNKED_KEY,
  HUNKED_LINES,
  HUNKED_LONG,
  HUNKED_LONG_PATH,
  HUNKED_PATH,
  HUNKED_SAID,
  JOB_DETAIL,
  JOB_SAID,
  makeLinkClient,
  SETTING_KEY,
  SETTING_QUIET,
  STARTED,
  serverConformance,
  startSizesFor,
  TALKED,
  THREAD_FILE_ID,
  THREADED_CHANNEL,
  THREADED_TITLE,
  TOOL_CALLED,
  VITALS_SAID,
  WAITED_MS,
} from '../src/conformance.ts'
import { sessionProof } from '../src/frames.ts'
import type { GlanceTask } from '../src/glance.ts'
import { makeDeviceKey } from '../src/keys.ts'
import { askToLink, pollOnce } from '../src/linking.ts'
import { diffAdding, SCRIPTED_LANE, ScriptedServer } from '../src/scripted.ts'
import { SCRIPTED_AGENT, ScriptedThreads } from '../src/scripted-threads.ts'
import { ThreadsSaid } from '../src/threads.ts'
import { TODOS_READ_PAGE } from '../src/todos.ts'

/** A glance with nothing on it, for a test to add to. */
const emptyGlance = () => ({
  projects: [],
  projectsMore: 0,
  tasks: [],
  tasksMore: 0,
  queue: [],
  queueMore: 0,
})

/** An unfinished task on a scripted glance. */
const glancedTask = (over: Partial<GlanceTask> & { task: string }): GlanceTask => ({
  project: 'demo',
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
  ...over,
})

// The scripted server passes the server suite — which is how the suite is
// known to ask for nothing a server cannot do — and the one client passes the
// client suite against it.

serverConformance('scripted', async () => {
  const server = new ScriptedServer()
  await server.start()
  return {
    url: server.url,
    lane: SCRIPTED_LANE,
    approve: async (code) => {
      const claimed = server.link.claim(code)
      if (!claimed) throw new Error(`no code ${code}`)
      await claimed.finish(true)
    },
    happen: async () => {
      server.backend.happen()
    },
    happenMany: async (count, bytes) => {
      for (let i = 0; i < count; i++)
        server.backend.happen('demo/two', 'notable', 'x'.repeat(bytes))
    },
    conversed: async (lines) => server.backend.conversed('u_1', lines),
    connected: () => server.link.connected(),
    parkable: async () => {
      const task = 'demo/one'
      return { task, was: `r${server.backend.tasks.get(task)!.rev}` }
    },
    // Its agent on `demo/one`, told from a device with what it handed over (`steerFiles`).
    steering: async () => {
      const task = 'demo/one'
      return {
        task,
        was: `r${server.backend.tasks.get(task)!.rev}`,
        told: () => server.backend.steered.filter((one) => one.task === task),
      }
    },
    revoke: async (device) => {
      await server.link.revoke(device)
    },
    thinking: async () => {
      server.backend.thinking = true
    },
    // A company orchestrator beside its own, listed on a glance with today's tokens by model.
    talking: async () => {
      server.backend.talks = [TALKED.id]
      server.backend.glanced = {
        ...(server.backend.glanced ?? emptyGlance()),
        talks: [
          { id: null, name: 'Tade', busy: false, fresh: false, projects: [], projectsMore: 0 },
          {
            id: TALKED.id,
            name: TALKED.name,
            busy: false,
            fresh: false,
            projects: [TALKED.project],
            projectsMore: 0,
          },
        ],
        models: { rows: [{ model: TALKED.model, tokens: 4_200 }], others: null },
      }
    },
    // One background job its orchestrator left running, on a glance, which `quit` stops.
    jobbing: async () => {
      const at = '2026-12-28T09:00:00.000Z'
      server.backend.jobs.set(JOB_SAID.id, { what: JOB_SAID.what, kind: JOB_SAID.kind, at })
      server.backend.glanced = {
        ...(server.backend.glanced ?? emptyGlance()),
        jobs: [...server.backend.jobs].map(([id, one]) => ({ id, ...one })),
      }
    },
    // A job running with its last line, and one that ended, for a device that reads `jobsDetail`.
    jobsDetailing: async () => {
      const at = '2026-12-28T09:00:00.000Z'
      server.backend.jobs.set(JOB_DETAIL.running.id, {
        what: JOB_DETAIL.running.what,
        kind: JOB_DETAIL.running.kind,
        at,
      })
      server.backend.glanced = {
        ...(server.backend.glanced ?? emptyGlance()),
        jobs: [{ ...JOB_DETAIL.running, at, last: JOB_DETAIL.last }],
        jobsEnded: [
          {
            ...JOB_DETAIL.ended,
            at: '2026-12-28T08:20:00.000Z',
            endedAt: '2026-12-28T08:50:00.000Z',
          },
        ],
      }
    },
    // An agent at work with its figures, and a two-piece chain behind it, as the window's tree.
    // A person's line to their own orchestrator said with a picture, and the small one a machine
    // would have made of it, since a scripted server decodes no picture.
    attaching: async () => {
      server.backend.attached('u_1', ATTACHED.words, [
        {
          name: ATTACHED.name,
          type: 'image/png',
          bytes: attachedPicture(),
          thumb: { type: 'image/png', bytes: attachedPicture(480, 120), width: 480, height: 120 },
        },
      ])
    },
    // Two agents in one shared checkout that both wrote one file, as the forecast says them.
    clashing: async () => {
      const row = (task: string, other: string) => ({
        task,
        project: CLASHED.project,
        title: null,
        mark: 'working' as const,
        reason: 'agent running',
        wantsYou: false,
        question: false,
        stalled: false,
        parked: false,
        checks: 'unknown' as const,
        approval: null,
        movedAt: null,
        rev: `r-${task}`,
        conflicts: [{ kind: 'hunks' as const, with: other, files: [CLASHED.file] }],
      })
      const glanced = server.backend.glanced ?? emptyGlance()
      server.backend.glanced = {
        ...glanced,
        tasks: [
          ...glanced.tasks.filter((one) => one.project !== CLASHED.project),
          row(CLASHED.agent, CLASHED.other),
          row(CLASHED.other, CLASHED.agent),
        ],
      }
    },
    // Two tasks that finished, one with words said.
    finishing: async () => {
      const glanced = server.backend.glanced ?? emptyGlance()
      const over = { project: FINISHED.project, mark: 'done' as const }
      server.backend.glanced = {
        ...glanced,
        tasks: [
          ...glanced.tasks,
          glancedTask({ ...over, task: FINISHED.task, finishSaid: FINISHED.said }),
          glancedTask({ ...over, task: FINISHED.quiet }),
        ],
      }
    },
    // A task a person started, and one its agent did.
    starting: async () => {
      const glanced = server.backend.glanced ?? emptyGlance()
      const row = (task: string, origin: GlanceTask['origin'], createdAt: string) =>
        glancedTask({
          project: STARTED.project,
          task,
          origin,
          createdAt,
          ...(task === STARTED.next
            ? { waitsOn: [{ task: STARTED.first, why: STARTED.why }] }
            : {}),
        })
      server.backend.glanced = {
        ...glanced,
        tasks: [
          ...glanced.tasks,
          row(STARTED.first, { kind: 'you', name: 'you' }, '2026-12-27T09:00:00.000Z'),
          row(STARTED.next, { kind: 'agent', name: STARTED.first }, '2026-12-27T09:05:00.000Z'),
        ],
      }
    },
    askingInThread: async () => {
      const thread = 'topic:asked-in'
      const place = { key: thread, channel: '#general', title: ASKED_IN.title }
      server.backend.askedInThread('u_1', ASKED_IN.began, { ...place, fresh: true })
      server.backend.askedInThread('u_1', ASKED_IN.after, { ...place, fresh: false })
      return { thread }
    },
    figuring: async () => {
      const by = { kind: 'orchestrator' as const, name: 'orchestrator' }
      const waits = (on: string) => ({ kind: 'waiting' as const, on: [on] })
      server.backend.glanced = {
        ...(server.backend.glanced ?? emptyGlance()),
        tasks: [
          {
            task: FIGURED.agent,
            project: FIGURED.project,
            title: null,
            mark: 'working',
            reason: 'agent running',
            wantsYou: false,
            question: false,
            stalled: false,
            parked: false,
            checks: 'unknown',
            approval: null,
            movedAt: null,
            rev: 'r-schema',
            figures: {
              tokens: FIGURED.tokens,
              usd: { n: 0.62, mark: '' },
              worked: { ms: 934_000, since: null, floor: false },
              doing: 'Running the tests',
            },
          },
        ],
        queue: [
          {
            task: FIGURED.front,
            project: FIGURED.project,
            state: waits(FIGURED.agent),
            order: null,
            place: 0,
            waitsOn: [{ task: FIGURED.agent, why: null }],
            tree: { parent: null, depth: 1, ahead: 1, by, told: FIGURED.told, at: 0 },
            page: {
              madeAt: FIGURED.madeAt,
              persona: FIGURED.persona,
              finished: [],
              needs: [FIGURED.needs],
              notBefore: null,
              runs: { size: 'large', model: 'claude-opus-5-5' },
              rev: 'w1',
            },
          },
          {
            task: FIGURED.behind,
            project: FIGURED.project,
            state: waits(FIGURED.front),
            order: null,
            place: 1,
            waitsOn: [{ task: FIGURED.front, why: null }],
            tree: { parent: FIGURED.front, depth: 2, ahead: 1, by, told: null, at: 1 },
            page: { finished: [], needs: [], notBefore: null },
          },
        ],
      }
    },
    // Scripted holds no orchestrator to clean a call from: its line, as a real one makes it.
    toolCalled: async () => {
      server.backend.toolCalled('u_1', {
        tool: TOOL_CALLED.tool,
        brief: `"deploy --token [key] ${'refunds '.repeat(30)}`.slice(0, 159) + '…',
        outcome: 'failed',
        preview: `${TOOL_CALLED.begins} [key] ${'because '.repeat(30)}`.slice(0, 99) + '…',
        took: TOOL_CALLED.took,
      })
    },
    pushTokens: async (device) => [...(server.backend.pushTokens.get(device)?.values() ?? [])],
    // Scripted holds no beat to decide one: the notice its Tade would, handed to the door a beat posts through.
    noticing: async (device) => {
      server.link.notify(device, {
        happening: 'wants',
        title: 'Tade',
        says: 'Work wants your answer',
        tag: 'tade',
        category: 'approval',
      })
    },
    // The orchestrator's own question, which names no task: the notice its Tade's beat would post.
    questioning: async (device) => {
      server.link.notify(device, {
        happening: 'wants',
        title: 'Tade',
        says: 'Work asks you something',
        tag: 'tade',
        category: 'asked',
      })
    },
    repliesRead: async (device, threads) => {
      server.link.clear(device, threads)
    },
    // A thread's reply, with the key its Reply action answers in.
    replied: async (device) => {
      server.link.notify(device, {
        happening: 'replied',
        title: 'Tade',
        says: 'Fan noise · #general: mds_stores…',
        tag: 'tade',
        category: 'replied',
        thread: 'topic:fan-noise',
      })
    },
    // A channel the person made, and a topic started in it.
    threading: async () => {
      const home = server.backend.threads.channel(THREADED_CHANNEL)
      const topic = `topic:t${Math.random().toString(16).slice(2, 9)}`
      server.backend.threads.file(topic, {
        home,
        title: THREADED_TITLE,
        lines: ['what goes in it?'],
      })
      return { topic }
    },
    answering: async () => ({
      agent: SCRIPTED_AGENT,
      elsewhere: 'northwind',
      failing: (on) => {
        server.backend.threads.failing = on
      },
    }),
    quieting: async (topic) => {
      server.backend.threads.sweep(topic)
    },
    threadWaiting: async (topic) => {
      server.backend.threads.settled(topic, WAITED_MS)
    },
    threadPicturing: async (topic) => {
      server.backend.threads.said(topic, 'this one', [
        { id: THREAD_FILE_ID, name: ATTACHED.name, picture: true },
      ])
      const thumb = attachedPicture(240, 60)
      server.backend.pictures.set(THREAD_FILE_ID, {
        type: 'image/png',
        bytes: attachedPicture(),
        thumb: { type: 'image/png', bytes: thumb, width: 240, height: 60 },
      })
    },
    // A loud automation's finding: no task, so nothing to open.
    finding: async (device) => {
      server.link.notify(device, {
        happening: 'found',
        title: 'Tade',
        says: 'Something is new from an automation',
        tag: 'tade',
        category: 'proposal',
      })
    },
    // A document waiting on the person, long enough to be read in pieces, and an agent's vitals on a glance.
    documenting: async () => {
      const repeats = 600
      const words = `${DOCUMENT_WORDS_SAID}\n`.repeat(repeats)
      server.backend.documents.set('demo/plan\nplan.md', {
        words,
        said: {
          task: 'demo/plan',
          name: 'plan.md',
          title: 'The refunds plan',
          at: '2026-12-27T09:00:00.000Z',
          state: 'written',
          bytes: words.length,
          waiting: true,
          decided: null,
          asked: 'A or B?',
          summary: null,
          rev: 'd1.u',
        },
      })
      server.backend.documents.set('demo/plan\nfix.patch', {
        words: '+a\n',
        said: {
          task: 'demo/plan',
          name: 'fix.patch',
          title: null,
          at: '2026-12-27T08:00:00.000Z',
          state: 'written',
          bytes: 3,
          waiting: false,
          decided: null,
          asked: null,
          summary: null,
          rev: 'd0.u',
          loose: true,
        },
      })
      server.backend.glanced = {
        projects: [],
        projectsMore: 0,
        tasks: [
          {
            task: 'demo/run',
            project: 'demo',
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
            task: 'demo/plan',
            project: 'demo',
            name: 'plan.md',
            title: 'The refunds plan',
            asked: 'A or B?',
            bytes: words.length,
            at: '2026-12-27T09:00:00.000Z',
            rev: 'd1.u',
          },
        ],
        documentsMore: 0,
      }
      return {
        document: {
          task: 'demo/plan',
          project: 'demo',
          name: 'plan.md',
          title: 'The refunds plan',
          repeats,
        },
        beside: 'fix.patch',
        agent: 'demo/run',
      }
    },
    // Pictures beside a task's documents: one alone, and a folder of five drawn as one tile.
    galleried: async () => {
      const picture = (name: string, set?: { name: string; pictures: number }) => ({
        words: '',
        small: {
          type: 'image/png',
          bytes: 4,
          data: Buffer.from('png!').toString('base64'),
          width: 2,
          height: 2,
          why: null,
        },
        said: {
          task: 'demo/plan',
          name,
          title: null,
          at: '2026-12-27T07:00:00.000Z',
          state: 'written' as const,
          bytes: 4,
          waiting: false,
          decided: null,
          asked: null,
          summary: null,
          rev: `p.${name}`,
          loose: true as const,
          ...(set ? { set } : {}),
        },
      })
      const set = { name: 'shots', pictures: 5 }
      server.backend.documents.set('demo/plan\nshot.png', picture('shot.png'))
      server.backend.documents.set('demo/plan\nshots/1.png', picture('shots/1.png', set))
      return { project: 'demo', task: 'demo/plan', picture: 'shot.png', set }
    },
    filmed: async (film) => {
      const said = {
        task: 'demo/plan',
        name: 'tour.mp4',
        title: null,
        at: '2026-12-27T06:00:00.000Z',
        state: 'written' as const,
        bytes: film.bytes.length,
        waiting: false,
        decided: null,
        asked: null,
        summary: null,
        rev: 'f1.u',
      }
      server.backend.documents.set('demo/plan\ntour.mp4', { said, words: '', film })
      return { task: 'demo/plan', name: 'tour.mp4' }
    },
    versioned: async ([was, now]) => {
      const said = {
        task: 'demo/plan',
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
      server.backend.documents.set('demo/plan\ntwice.md', { said, words: now, versions })
      return { task: 'demo/plan', name: 'twice.md' }
    },
    // More than one page of to-do rows, read from `here` a frame at a time.
    todoing: async () => {
      const all = TODOS_READ_PAGE + 3
      server.backend.todos.push(
        ...Array.from({ length: all }, (_, n) => ({
          task: `demo/todo-${n}`,
          project: 'demo',
          asked: `Do row ${n}`,
          at: '2026-12-31T09:00:00.000Z',
          marks: ['asked'],
          open: true,
          confirmed: false,
          rev: `t${n}.asked`,
          part: 'yours' as const,
        })),
      )
      server.backend.todoLeftOut = 2
      return { all, leftOut: 2 }
    },
    // A to-do whose agent was removed with work main lacked.
    keeping: async () => {
      const task = 'demo/kept'
      server.backend.todos.push({
        task,
        project: 'demo',
        asked: 'Fix the refunds',
        at: '2026-12-31T09:00:00.000Z',
        marks: ['removed', 'not built', 'work kept'],
        open: true,
        confirmed: false,
        rev: 'kept.removed',
        work: [
          {
            task,
            project: 'demo',
            stage: 'removed',
            summary: '',
            tested: null,
            reviewed: null,
            from: null,
            kept: '2 uncommitted files and 1 commit, 12 KB',
          },
        ],
      })
      return { item: task, task }
    },
    // What its strip says: Scripted holds no window, so the foot a real one's glance carries.
    footing: async () => {
      server.backend.glanced = {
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
          away: { on: true, devices: 1 },
          model: FOOT_SAID.model,
          thinking: null,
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
      }
    },
    waiting: async () => {
      server.backend.glanced = {
        projects: [
          {
            name: 'demo',
            open: true,
            tasks: 1,
            wantsYou: 1,
            working: 0,
            queued: 0,
            limit: 1,
            paused: null,
          },
        ],
        projectsMore: 0,
        tasks: [
          {
            task: 'demo/run',
            project: 'demo',
            title: null,
            mark: 'needs-you',
            reason: 'a command waits on your yes',
            wantsYou: true,
            question: false,
            stalled: false,
            parked: false,
            checks: 'unknown',
            approval: {
              id: 'a1',
              tool: 'bash',
              since: '2026-12-10T07:00:00.000Z',
              command: 'ls',
              notShown: 0,
            },
            asked: null,
            movedAt: null,
            rev: 'r1',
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
            // Its first option changes a setting, which only an `asksSets` device reads.
            sets: [
              {
                was: 'open:0a1b2c3d',
                changes: [
                  { path: 'agents.model', says: 'Model: sol → opus', reach: 'every new agent' },
                ],
              },
              { was: 'open', changes: [] },
            ],
          },
        ],
        askedMore: 0,
      }
      return 'demo/run'
    },
    // A task whose hook passed a while ago, whose related tests failed, and a CI step not run here.
    checking: async () => {
      const at = new Date(Date.now() - CHECKED_AGO_MS).toISOString()
      server.backend.glanced = {
        projects: [],
        projectsMore: 0,
        tasks: [
          glancedTask({
            task: 'demo/checked',
            checks: 'unknown',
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
          }),
        ],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
      }
      return { task: 'demo/checked' }
    },
    // A task on a linked server, as that server's own glance said it: every field known.
    elsewhere: async () => {
      server.backend.glanced = {
        projects: [],
        projectsMore: 0,
        tasks: [glancedTask({ task: 'demo/run' })],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
        places: [
          {
            id: 'here',
            name: 'scripted',
            kind: 'this',
            link: 'live',
            asOf: null,
            said: null,
            wantsYou: 0,
            working: 1,
          },
          {
            id: 'ipax',
            name: 'ipax',
            kind: 'server',
            link: 'live',
            asOf: null,
            said: null,
            wantsYou: 1,
            working: 0,
          },
        ],
        placesMore: 0,
        elsewhere: [
          {
            ...glancedTask({ task: 'vrolta/ios-build', project: 'vrolta' }),
            mark: 'needs-you',
            wantsYou: true,
            question: true,
            machine: 'ipax',
          },
        ],
        elsewhereMore: 0,
      }
      return { place: 'ipax', task: 'vrolta/ios-build', partial: false }
    },
    // Its notifications' details off, quiet hours, and a key it keeps beside them, never read.
    setting: async () => {
      server.backend.settings.set('surfaces.web.push_details', {
        value: 'false',
        fallback: 'true',
        was: 's0details',
      })
      server.backend.settings.set('surfaces.web.attention.quiet', {
        value: SETTING_QUIET,
        fallback: 'none',
        was: 's0quiet',
      })
      server.backend.settings.set('surfaces.web.apns_key', {
        value: SETTING_KEY,
        fallback: '',
        was: 's0key',
      })
    },
    // A file that gained a key among its lines, and one longer than a read carries.
    hunking: async () => {
      const lines = [
        HUNKED_SAID,
        `const token = '${HUNKED_KEY}'`,
        ...Array.from({ length: HUNKED_LINES - 2 }, (_, n) => `// step ${n}`),
      ]
      server.backend.diffs.set(`demo/run\n${HUNKED_PATH}`, diffAdding(HUNKED_PATH, lines))
      server.backend.diffs.set(
        `demo/run\n${HUNKED_LONG_PATH}`,
        diffAdding(
          HUNKED_LONG_PATH,
          Array.from({ length: HUNKED_LONG }, (_, n) => `export const n${n} = ${n}`),
        ),
      )
      return { task: 'demo/run' }
    },
    peeking: async () => {
      server.backend.peeked.set('demo', {
        project: 'demo',
        task: null,
        where: null,
        base: null,
        changes: [],
        changesMore: 0,
        files: null,
        filesMore: 0,
        marks: {},
        notes: [{ text: 'ship on fridays', cut: 0, at: '2026-12-13T09:00:00.000Z' }],
        notesMore: 0,
        retired: [],
        retiredMore: 0,
        unread: null,
      })
      return 'demo'
    },
    standing: async () => {
      server.backend.standings.set('demo', {
        project: 'demo',
        queued: [],
        queuedMore: 0,
        schedules: [
          {
            id: 'nightly',
            name: 'nightly',
            kind: 'agent',
            when: 'every night at 2',
            paused: false,
            next: null,
            clock: 's0.n0',
            timer: 't1',
          },
        ],
        schedulesMore: 0,
        checks: null,
        checksSaid: null,
        startSizes: [startSizesFor('demo/next')],
        queue: { paused: false, rev: 'q0.n0' },
        schedulesRev: 'c0123456789ab',
      })
      return 'demo'
    },
    restart: () => server.restart(),
    loseHistory: async () => {
      server.backend.loseHistory()
      await server.restart()
    },
    node: (device) => server.backend.nodes.get(device) ?? null,
    places: {
      held: (device) => server.backend.places.get(device) ?? null,
      reported: (device) => server.backend.placeReports.get(device),
      shares: (device) => server.backend.placeShareLists.get(device),
      picks: {
        person: async (name) => {
          const id = `u_${server.backend.people.length + 2}`
          server.backend.people.push({ id, name })
          return id
        },
        // What a person was handed, by its task's own name: the plainest Shared with you.
        sharedWith: async (user) =>
          server.backend.picked
            .filter((one) => one.to === user)
            .map((one) => {
              const task =
                [...server.backend.placeShareLists.get(one.device)!].find(
                  (share) => share.id === one.share,
                )?.task ?? ''
              return task.slice(task.indexOf('/') + 1)
            }),
      },
    },
    agentTools: {
      answerWith: (answer) => {
        server.backend.answerCalls = answer
      },
      told: (lane) => server.backend.doings.get(lane),
    },
    close: () => server.stop(),
  }
})

clientConformance('LinkClient', makeLinkClient)

it('names every scripted thread from its key’s own prefix', () => {
  const threads = new ScriptedThreads()
  const keys = {
    task: 'task:demo/run',
    effort: 'effort:weekly',
    finding: 'finding:nightly:SEARCH-4F2',
    review: 'review:demo/12',
    run: 'run:nightly:2026-12-28',
    asked: 'asked:q1',
    topic: 'topic:k7f2',
    general: 'general:here',
  } as const
  for (const key of Object.values(keys)) threads.file(key)
  const read = threads.read({
    name: 'threads',
    task: 'here',
    n: null,
    query: 'channel=channel%3Ageneral',
  })
  const said = ThreadsSaid.parse(JSON.parse(read.body ?? '{}'))
  for (const [kind, key] of Object.entries(keys))
    expect(said.threads.find((one) => one.key === key)?.kind, key).toBe(kind)
})

it('signs the words the frames say a session proof is', () => {
  expect(proofOf('https://a.example', 'd1', 'n1')).toBe(
    sessionProof('https://a.example', 'd1', 'n1'),
  )
})

// A code is claimed before the passkey is looked at, and the device is enrolled
// only after — a write to disk on a real server. A device polling in between was
// told its code was gone, and `tade server link` gave up on an approval that went
// through (server.test.ts, red on ubuntu). Whatever is being decided is still
// waiting; only the decision ends it.
it('tells a device polling while its code is being decided to keep waiting', async () => {
  const server = new ScriptedServer()
  await server.start()
  try {
    const ask = () =>
      askToLink({ url: server.url, key: makeDeviceKey().publicKey, label: 'x', kind: 'local' })
    const yes = await ask()
    const approving = server.link.claim(yes.user_code)
    expect(await pollOnce(server.url, yes.device_code)).toEqual({ waiting: true })
    await approving?.finish(true)
    expect(await pollOnce(server.url, yes.device_code)).toMatchObject({ linked: { user: 'u_1' } })

    const no = await ask()
    const refusing = server.link.claim(no.user_code)
    expect(await pollOnce(server.url, no.device_code)).toEqual({ waiting: true })
    await refusing?.finish(false)
    expect(await pollOnce(server.url, no.device_code)).toEqual({ ended: 'expired_or_refused' })
  } finally {
    await server.stop()
  }
})
