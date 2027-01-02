import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readRuns } from '@tade/checks-core'
import { ConfigSchema, recordsDir, type TaskId, taskDir } from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import { makeCollector, type StatusCollector } from '@tade/status'
import {
  AUTH_BYTES,
  appendPush,
  generateVapid,
  P256DH_BYTES,
  type PlainPage,
  scriptedPusher,
} from '@tade/web'
import { BATCH_BY, EventLog, readTaskFile, Workbench } from '@tade/workbench'
import type { BoxedAgents } from '@tade/workbench/boxed'
import { recordConfigChanges } from '@tade/workbench/config-changes'
import { awaitTask, requestTask } from '@tade/workbench/task-requests'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { stringify } from 'yaml'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { CI_WORKFLOW, ciWorkflow } from '../../../test/fixtures/workflow.ts'
import {
  Heart,
  NOBODY_TO_TELL,
  type Said,
  saidLine,
  saidSince,
  WHILE_STARTING,
} from '../src/heart.ts'
import type { McpServerShown } from '../src/panels/extensions/state.ts'
import type { Entry, ThinkerEvent } from '../src/transcript.ts'
import type { AppOptions } from '../src/wire/context.ts'
import { ThreadArchive } from '../src/wire/thread-archive.ts'
import { act, COOKIE, DEVICE, freePort, paired } from './wire/away-harness.ts'
import { SPAWNING_MS, until } from './wire/harness.ts'

// The part of the window that runs with no screen (`heart.ts`), on its own:
// a real workbench over a real repository, and no terminal anywhere. What the
// window draws of the same work is held by the window's own tests — `queue`,
// `schedules`, `intake` under `test/wire` — which run through this part too.

const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src')

/**
 * What loads a relative file: an import or a re-export that is not type-only,
 * and an import for its effect. One statement each, never across two — with no
 * semicolons to stop at, a pattern that may cross a line runs from one
 * statement into the next and follows a type-only import it was never in.
 */
const LOADS = [
  /^import (?!type )(?:[\w$]+\s*,\s*)?(?:\{[^}]*\}|\* as [\w$]+|[\w$]+) from '(\.[^']+)'/gm,
  /^import '(\.[^']+)'/gm,
  /^export (?!type )(?:\{[^}]*\}|\*(?: as [\w$]+)?) from '(\.[^']+)'/gm,
]

/** Every file of this package the heart reaches, following relative imports from `heart.ts`. */
function reached(): Set<string> {
  const seen = new Set<string>()
  const walk = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const loads of LOADS)
      for (const found of text.matchAll(loads)) walk(resolve(dirname(file), found[1] ?? ''))
  }
  walk(join(src, 'heart.ts'))
  return seen
}

describe('the heart reaches nothing that takes a terminal', () => {
  it('loads neither the window nor the screen it paints, and makes no terminal anywhere', () => {
    const files = reached()
    expect(files.has(join(src, 'heart.ts'))).toBe(true)
    // What it is there to run, so the walk is known to have walked.
    for (const one of [
      'live.ts',
      'wire/queue.ts',
      'wire/schedules.ts',
      'wire/intake.ts',
      'wire/orchestrator.ts',
      'wire/web.ts',
      'wire/web-push.ts',
      'wire/settings.ts',
    ])
      expect(files.has(join(src, one))).toBe(true)
    // The face, the files that take the terminal — the window and its paint —
    // and the screen a form borrows it for.
    for (const one of [
      'app.ts',
      'wire/paint.ts',
      'wire/keyboard.ts',
      'wire/mouse.ts',
      'wire/screens.ts',
      'screen.ts',
    ])
      expect(files.has(join(src, one))).toBe(false)
    const takes =
      /import \{[^}]*\b(ProcessTerminal|TuiAltScreen|TUI)\b[^}]*\} from '@earendil-works\/pi-tui'/
    for (const file of files) expect(readFileSync(file, 'utf8')).not.toMatch(takes)
  })
})

describe('what is said where nothing draws it', () => {
  const tade = (text: string, at = 0): Said => ({ kind: 'tade', text, at })

  it('is each line the conversation gained, once, and never what it already had', () => {
    const one = tade('one')
    const two = tade('two')
    const asked: Entry = { kind: 'you', text: 'hi', images: [], at: 0, from: 'device 00aa' }
    expect(saidSince([], [one])).toEqual([one])
    expect(saidSince([one], [one, asked, two])).toEqual([asked, two])
    const same = [one]
    expect(saidSince(same, same)).toEqual([])
    // The oldest falling off the front is not a line said.
    expect(saidSince([one, two], [two])).toEqual([])
    // Nor is what was read back out of the record and put above: it was said long ago.
    const before = tade('read back')
    expect(saidSince([one, two], [before, one, two])).toEqual([])
    expect(saidSince([one, two], [before, one, two, asked])).toEqual([asked])
  })

  it('is a reply that came whole above a line said while it was being written', () => {
    const arriving: Entry = {
      kind: 'said',
      text: 'On i',
      streaming: true,
      by: 'orchestrator',
      at: 1,
    }
    const whole: Entry = { ...arriving, text: 'On it.', streaming: false }
    const between = tade('refunds is done', 2)
    expect(saidSince([arriving, between], [whole, between])).toEqual([whole])
  })

  it("is the orchestrator's words once they are whole, and a tool once it has answered", () => {
    const arriving: Entry = {
      kind: 'said',
      text: 'On i',
      streaming: true,
      by: 'orchestrator',
      at: 0,
    }
    const whole: Entry = { ...arriving, text: 'On it.', streaming: false }
    const running: Entry = {
      kind: 'tool',
      id: 'call_1',
      tool: 'tade_queue',
      detail: '',
      state: 'running',
      result: '',
      progress: null,
      at: 0,
    }
    const answered: Entry = { ...running, state: 'ok' }
    // Neither is said while it is still moving: a reply a word at a time, or a
    // tool that has not answered, would be a line per piece of it.
    expect(saidSince([], [arriving, running])).toEqual([])
    expect(saidSince([arriving, running], [whole, answered])).toEqual([whole, answered])
    // A suggestion is something to click, and there is nothing to click.
    const offer: Entry = { kind: 'suggestion', text: 'ask', ask: 'what did it find?', at: 0 }
    expect(saidSince([], [offer])).toEqual([])
  })

  it('is a tool that answered above a later line, as it answers, and not again', () => {
    const call = (id: string, state: 'running' | 'ok'): Entry => ({
      kind: 'tool',
      id,
      tool: `tool_${id}`,
      detail: '',
      state,
      result: '',
      progress: null,
      at: 0,
    })
    // Two calls side by side; the second answers first, then the first answers in place.
    const both = [call('a', 'running'), call('b', 'ok')]
    const settledA = [call('a', 'ok'), both[1] as Entry]
    expect(saidSince(both, settledA)).toEqual([settledA[0]])
    expect(saidSince(settledA, settledA)).toEqual([])
    expect(saidSince(settledA, [...settledA, tade('next')])).toEqual([tade('next')])
    // A settled call read back out of the record above was never running here.
    expect(saidSince(both, [call('old', 'ok'), ...both])).toEqual([])
  })

  it('is written with its time, trouble marked as the conversation marks it, and made printable', () => {
    const at = new Date(2026, 9, 17, 9, 5).getTime()
    expect(saidLine(tade('started app/refunds: it was ready', at))).toBe(
      '09:05 started app/refunds: it was ready',
    )
    expect(saidLine({ kind: 'problem', text: `a ticket \x1b[31mred\x1b[0m`, at })).toBe(
      '09:05 ✗ a ticket ␛red␛',
    )
  })

  it('says who said it where it was not Tade, on one line', () => {
    const at = new Date(2026, 9, 17, 9, 5).getTime()
    expect(
      saidLine({
        kind: 'said',
        text: 'Parked it.\nIt waits for you.',
        streaming: false,
        by: 'orchestrator',
        at,
      }),
    ).toBe('09:05 orchestrator: Parked it. It waits for you.')
    expect(
      saidLine({ kind: 'you', text: 'park the flaky one', images: [], at, from: 'device 00aa' }),
    ).toBe('09:05 device 00aa: park the flaky one')
    const tool = {
      kind: 'tool',
      id: 'call_1',
      tool: 'tade_proposal_decide',
      detail: 'app/bring-in-shed',
      result: '',
      progress: null,
      at,
    } as const
    expect(saidLine({ ...tool, state: 'ok' })).toBe(
      '09:05 orchestrator ran tade_proposal_decide app/bring-in-shed: done',
    )
    expect(saidLine({ ...tool, state: 'failed', result: 'not yours to start' })).toBe(
      '09:05 orchestrator ran tade_proposal_decide app/bring-in-shed: failed — not yours to start',
    )
  })
})

describe('the heart, with no screen', () => {
  let repo: ReturnType<typeof mkrepo>
  let home: string
  let client: Workbench
  let heart: Heart | null = null
  let said: Said[] = []

  beforeEach(async () => {
    repo = mkrepo()
    repo.commit('first')
    home = repo.home
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    client = await Workbench.open({ home })
    said = []
  })

  afterEach(async () => {
    const [was, workbench] = [heart, client]
    heart = null
    await was?.stop().catch(() => {})
    await workbench?.close().catch(() => {})
  })

  const alone = async (over: Partial<AppOptions> = {}): Promise<Heart> => {
    heart = await Heart.alone(
      {
        client,
        config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
        home,
        cwd: repo.root,
        ...over,
      },
      (line) => said.push(line),
    )
    return heart
  }
  const sayings = () => said.flatMap((line) => (line.kind === 'tool' ? [] : [line.text]))

  /** The catalogue's Sentry server, on, brokered as the extension it is made into. */
  const sentryOn = async () => {
    const settings = {
      projects: { app: { root: repo.root } },
      mcp: { servers: { sentry: { enabled: true } } },
    }
    writeFileSync(join(home, 'config.yaml'), stringify(settings))
    const config = ConfigSchema.parse(settings)
    const search = {
      name: 'mcp_sentry_search_issues',
      description: 'Search issues.',
      parameters: { type: 'object' as const, properties: {} },
      for: ['agent' as const, 'orchestrator' as const],
      run: async () => ({ text: 'two issues' }),
    }
    const extensions = await ExtensionHost.load({
      brokered: [
        { name: 'mcp-sentry', title: 'Sentry (MCP)', description: 'Sentry.', tools: [search] },
      ],
      config: { extensions: config.extensions, projects: config.projects },
      home,
      env: {},
    })
    return { settings, config, extensions, search }
  }

  /** A server switched from a terminal while the heart holds the journal: the line waits in the spool. */
  const switchedThere = async (settings: object, name: string, on: boolean) => {
    writeFileSync(
      join(home, 'config.yaml'),
      stringify({ ...settings, mcp: { servers: { [name]: { enabled: on } } } }),
    )
    const change = {
      path: `mcp.servers.${name}.enabled`,
      was: String(!on),
      now: String(on),
      by: 'cli',
    }
    expect(await recordConfigChanges(home, [change])).toBe('spool')
    return change
  }

  // `tade mcp disable` on the server: the beat writes its line down and takes
  // the server off the way the Extensions page's own switch does — then and
  // there, not at a restart — and the orchestrator is started again on what it
  // can still call.
  it('keeps, in a cleanup of finished agents, a task its Inbox still has a question about', async () => {
    // On 25 Dec a finished task went, folder and shots and all, six minutes
    // after the done-gate's red verdict on it was put to the person.
    const worktree = repo.addTask('plans', { project: 'app', intent: 'order the plans' })
    repo.addTask('other', { project: 'app', intent: 'something else' })
    const one = await alone()
    await client.log.append({ type: 'task_done', task: 'app/plans', detail: { by: 'agent' } })
    await client.log.append({
      type: 'question_asked',
      task: 'app/plans',
      detail: {
        id: 'done-gate:r1',
        question: 'app/plans: the done-gate found 1 not done',
        options: ['Send it back to the agent', 'Overrule it', 'Leave it'],
        to: 'person',
        by: 'tade',
      },
    })
    await one.live?.refresh()
    expect(one.keptFromSweep('app/plans')).toMatch(/Inbox item open: app\/plans: the done-gate/)
    expect(one.keptFromSweep('app/other')).toBeNull()
    const [answer] = await one.removeAgents(['app/plans'])
    expect(answer).toMatch(/^kept: /)
    expect(existsSync(worktree)).toBe(true)
    expect(await client.events({ types: ['task_removed'] })).toEqual([])
    // What nothing holds goes, and its line says the orchestrator's cleanup took it.
    const [went] = await one.removeAgents(['app/other'])
    expect(went).toBeNull()
    const [gone] = await client.events({ types: ['task_removed'], task: 'app/other' })
    expect(gone?.detail).toMatchObject({ by: 'orchestrator', why: 'tade_run_cleanup' })
  }, 30_000)

  it('keeps real work in a cleanup, and removes a clean worktree that is only behind', async () => {
    const behind = repo.addTask('behind', { project: 'app' })
    const unique = repo.addTask('unique', { project: 'app' })
    const dirty = repo.addTask('dirty', { project: 'app' })
    repo.commit('main moved on', { 'main.ts': 'theirs\n' })
    repo.commit('unique work', { 'unique.ts': 'mine\n' }, unique)
    repo.write({ 'notes.txt': 'not committed\n' }, dirty)
    const one = await alone()
    await one.live?.refresh()

    const answers = await one.removeAgents(['app/behind', 'app/unique', 'app/dirty'])
    expect(answers[0]).toBeNull()
    expect(answers[1]).toMatch(/^kept: main doesn't have [0-9a-f]{9} \(unique work\)$/)
    expect(answers[2]).toBe('kept: it has 1 uncommitted change')
    expect(existsSync(behind)).toBe(false)
    expect(existsSync(unique)).toBe(true)
    expect(existsSync(dirty)).toBe(true)
  }, 30_000)

  it('keeps a project in step with origin by itself, and writes it down', async () => {
    // Origin is a clone a commit ahead, as a push from anywhere else leaves it.
    const there = join(tmp('tade-there-'), 'repo')
    runGit(repo.root, 'clone', '-q', repo.root, there)
    writeFileSync(join(there, 'origin.ts'), 'from origin\n')
    runGit(there, 'add', '-A')
    runGit(there, 'commit', '-q', '-m', 'on origin')
    const theirs = runGit(there, 'rev-parse', 'HEAD').trim()
    repo.git('remote', 'add', 'origin', there)
    const was = repo.head()
    const one = await alone()
    // Its own beat, with nobody asking: `origin` is the default.
    await until(
      'the move',
      async () => (await client.events({ types: ['project_synced'] })).length > 0,
    )
    expect(repo.head()).toBe(theirs)
    const synced = await client.events({ types: ['project_synced'] })
    expect(synced).toHaveLength(1)
    expect(synced[0]?.detail).toMatchObject({
      project: 'app',
      from: 'origin',
      was,
      now: theirs,
      files: ['origin.ts'],
    })
    // And asked now, the same rules say there is nothing to do.
    expect(await one.configTools().syncProject({ project: 'app' })).toContain('main is in step')
  })

  it('writes the person’s own words down as theirs, with no keyboard to do it', async () => {
    // Their own device's line, or one typed on this machine's tab from
    // another of theirs, reaches the orchestrator as `theirSaid`: under
    // `tade serve` that was dropped, so no setting could ever be named.
    const one = await alone()
    one.orchestrator.theirSaid('watch the rehearsal requests on app')
    await until('the said line', async () =>
      (await client.events({ types: ['said'] })).some(
        (line) => line.detail.text === 'watch the rehearsal requests on app',
      ),
    )
  })

  it('starts Tade again when the orchestrator is asked to, through whatever keeps it', async () => {
    // `tade serve` handed the orchestrator's tools a heart with no update
    // tools, so `tade_reload` only ever said `tade app` does it.
    let restarted = 0
    const one = await alone({
      reloadWindow: async () => {
        restarted += 1
      },
    })
    await client.log.append({ type: 'said', task: null, detail: { text: 'restart tade' } })
    expect(await one.updateTools().reload({ said: 'restart tade' })).toContain(
      'Reloading in a moment',
    )
    await until('the restart', async () => restarted === 1)
  })

  it('turns a server off that a terminal turned off, on its next beat, with no screen', async () => {
    const { settings, config, extensions, search } = await sentryOn()
    const ended: (boolean | undefined)[] = []
    let restarted = 0
    await alone({
      config,
      extensions,
      endServers: async (servers) => void ended.push(servers.sentry?.enabled),
      restartThinker: async () => {
        restarted++
      },
    })
    expect(extensions.specs('orchestrator')).toHaveLength(1)
    const change = await switchedThere(settings, 'sentry', false)
    await until('the server off', () => extensions.specs('orchestrator').length === 0)
    await expect(
      extensions.call(search.name, {}, { caller: { kind: 'orchestrator' } }),
    ).rejects.toThrow('Sentry (MCP) is off: turned off')
    // Its session ended with it, rather than when Tade stops.
    expect(ended).toContain(false)
    await until('the orchestrator started again on what is left', () => restarted === 1)
    const lines = (await client.events({ types: ['config_changed'] })).map(({ detail }) => detail)
    expect(lines).toContainEqual(expect.objectContaining(change))
  })

  // `tade mcp enable` on the server: taken as the page takes it, which is to
  // connect the next time Tade starts and never now — and the log says so,
  // since there is no page to say it on.
  it('says in the log that a server a terminal turned on connects the next time Tade starts', async () => {
    const settings = {
      projects: { app: { root: repo.root } },
      mcp: { servers: { sentry: { enabled: false } } },
    }
    writeFileSync(join(home, 'config.yaml'), stringify(settings))
    const config = ConfigSchema.parse(settings)
    const extensions = await ExtensionHost.load({
      config: { extensions: config.extensions, projects: config.projects },
      home,
      env: {},
    })
    const running = await alone({ config, extensions })
    await switchedThere(settings, 'sentry', true)
    await until('the log says when it connects', () =>
      sayings().includes(
        'sentry was turned on from a terminal — it connects the next time Tade starts',
      ),
    )
    // Taken, and nothing connected meanwhile: turning one on is never a hot reload.
    expect(running.wire.opts.config.mcp.servers.sentry?.enabled).toBe(true)
    expect(extensions.list().some((one) => one.name === 'mcp-sentry')).toBe(false)
  })

  // `tade config` over SSH, on a box whose only window is `tade serve`: any
  // setting a terminal changes is taken on the beat, as a window takes one of
  // its own — here where the workbench starts the next agent — and not only
  // a server's switch.
  it('takes a setting a terminal changed, on its next beat, with no screen', async () => {
    const settings = { projects: { app: { root: repo.root } }, agents: { workspace: 'worktree' } }
    await alone()
    expect(client.config.agents.workspace).toBe('checkout')
    writeFileSync(join(home, 'config.yaml'), stringify(settings))
    const change = { path: 'agents.workspace', was: '', now: 'worktree', by: 'cli' }
    expect(await recordConfigChanges(home, [change])).toBe('spool')
    await until('the workbench told', () => client.config.agents.workspace === 'worktree')
    const lines = (await client.events({ types: ['config_changed'] })).map(({ detail }) => detail)
    expect(lines).toContainEqual(expect.objectContaining(change))
  })

  // `tade task create --start` on the server: the beat makes it, numbered by
  // the journal's one writer, answers the terminal, and the queue starts it.
  it('makes a task a terminal asked for, on its next beat, and the queue starts it', async () => {
    await alone()
    const id = await requestTask(home, {
      project: 'app',
      slug: 'hello',
      intent: 'say hello from the server',
      start: true,
    })
    const answer = await awaitTask(home, id, { takeMs: 20_000, makeMs: 20_000, everyMs: 50 })
    expect(answer).toMatchObject({ ok: true, id: 'app/hello' })
    const [created] = await client.events({ types: ['task_created'] })
    expect(created?.detail).toMatchObject({ intent_spoken: 'say hello from the server', by: 'you' })
    await until(
      'the queue started it',
      () => client.runs().some((run) => run.task === 'app/hello'),
      SPAWNING_MS,
    )
  })

  // What a server most needs after a restart: closing let go of the lanes
  // rather than writing them off, so the registry says alive and the driver
  // cannot hand the lane back. That is `lost`, and the one thing opening is
  // allowed to start.
  it('opens again an agent that was working when it closed, where it left off', async () => {
    const worktree = repo.addTask('refunds', { project: 'app', intent: 'refunds double-charge' })
    await client.startAgent({ task: 'app/refunds' as TaskId, cwd: worktree, prompt: '' })
    await client.close()
    client = await Workbench.open({ home })
    expect(client.lanes().find((lane) => lane.task === 'app/refunds')?.lost).toBe(true)
    await alone()
    const agents = () => client.lanes().filter((lane) => lane.kind === 'agent')
    await until(
      'it back where it left off',
      () => agents().some((lane) => lane.task === 'app/refunds' && lane.alive),
      SPAWNING_MS,
    )
    // Only that one, and nothing invented beside it.
    expect(agents().map((lane) => lane.task)).toEqual(['app/refunds'])
    expect(await client.events({ types: ['task_created'] })).toEqual([])
  })

  // A server's agents run in boxes on its nodes, which outlive its Tade; the
  // one thing that took them back up after a restart was the queue, by
  // mistake: it read only `run_started`, which a box never writes, so every
  // boxed task stayed queued — finished ones too — and each restart "started"
  // them again, reopening finished ones (13 Dec). Coming back is not a start.
  it('takes back up a server’s boxed agents once a node links, once each, and queues none of them', async () => {
    await client.close()
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\n    max_parallel: 1\n`,
    )
    const journal = await EventLog.open({ path: join(home, 'events.jsonl') })
    onTestFinished(() => journal.close())
    let nowhere: string | null = 'waiting for a node to link'
    const started: string[] = []
    const reopened: string[] = []
    const where = (task: string) => ({ node: 'n', box: `b-${task}`, lane: `${task}/agent` })
    const agents: BoxedAgents = {
      start: async (agent) => {
        started.push(agent.task)
        return where(agent.task)
      },
      stop: async () => true,
      nowhere: () => nowhere,
      holds: async () => true,
      reopen: async (agent) => {
        reopened.push(agent.task)
        return where(agent.task)
      },
    }
    client = await Workbench.open({ home, held: { journal, agents } })
    const plan = await client.planTasks({
      project: 'app',
      said: '',
      agents: ['working', 'finished', 'next'].map((name) => ({
        name,
        said: name,
        prompt: `do ${name}`,
        after: [],
        touches: [],
      })),
    })
    const [working, finished, next] = plan.made.map((task) => task.id)
    if (!working || !finished || !next) throw new Error('the plan made nothing')
    // As the server's last run left them: one at work in its box, one finished
    // in its box, and one that never started — every task file still saying `start`.
    await client.log.append({ type: 'box_started', task: working, detail: where(working) })
    await client.log.append({ type: 'box_started', task: finished, detail: where(finished) })
    await client.markDone(finished, { by: 'you' })

    const running = await alone({
      config: ConfigSchema.parse({ projects: { app: { root: repo.root, max_parallel: 1 } } }),
    })
    await until('the first look', () => running.live?.hasLooked === true)
    const live = running.live
    if (!live) throw new Error('no look')
    // Two more looks with no node to ask: nothing is taken up, nothing started.
    await live.refresh()
    await live.refresh()
    expect(reopened).toEqual([])
    expect(live.queued.map((item) => item.task)).toEqual([next])

    nowhere = null
    await live.refresh()
    await until('the working one taken back up', () =>
      client.runs().some((run) => run.task === working),
    )
    // Once, whatever the looks after it: never the finished one, and never as a start.
    await running.advanceQueue()
    await live.refresh()
    await running.advanceQueue()
    expect(reopened).toEqual([working])
    // Its slot is the project's one, so the work that never started waits for room.
    expect(started).toEqual([])
    expect(await client.events({ types: ['queue_started'] })).toEqual([])
    expect(client.runs().map((run) => run.task)).toEqual([working])
  })

  // An agent started with no words has no branch until it changes something,
  // and then one named for what it did — whichever door started it.
  it('gives a branch to an agent that started without one, at its first change', async () => {
    await client.close()
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\nagents:\n  workspace: worktree\n`,
    )
    client = await Workbench.open({ home })
    await alone({
      config: ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        agents: { workspace: 'worktree' },
      }),
    })
    const task = await client.createTask({
      project: 'app',
      slug: 'agent-1',
      intent: '',
      detached: true,
      by: 'you',
    })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    expect(await client.events({ types: ['task_named'] })).toEqual([])
    writeFileSync(join(task.worktree, 'refunds.ts'), 'export const once = true\n')
    await until(
      'the branch named',
      async () => (await client.events({ types: ['task_named'] })).length === 1,
      SPAWNING_MS,
    )
    const [named] = await client.events({ types: ['task_named'] })
    expect(named).toMatchObject({ task: 'app/agent-1', detail: { branch: 'tade/agent-1' } })
  })

  it('starts queued work by its own rule on the beat, and says why in the log', async () => {
    const running = await alone()
    await until('the first look', () => running.live?.hasLooked === true)
    const answer = await running.queueTools().plan({
      project: 'app',
      said: 'charge once, then give refunds back',
      agents: [
        { name: 'charge-once', said: 'charge once', prompt: '', after: [], touches: ['charge.ts'] },
        {
          name: 'refund-back',
          said: 'then give refunds back',
          prompt: '',
          after: [{ agent: 'charge-once', why: 'both change charge.ts' }],
          touches: ['charge.ts'],
        },
      ],
    })
    expect(answer).toContain('Started charge-once.')
    expect(answer).toContain('Queued refund-back (after app/charge-once).')

    // Nobody asks and nothing draws: the first finishing is what starts the second.
    await client.markDone('app/charge-once', { by: 'you' })
    await until(
      'the second started',
      () => client.runs().some((run) => run.task === 'app/refund-back'),
      SPAWNING_MS,
    )
    await until('it said so', () =>
      sayings().includes('started app/refund-back: Tade started it: app/charge-once has finished'),
    )
    // Said once, though it was news for an orchestrator as well: there is none
    // here, and the conversation already said it in the same words.
    expect(sayings().filter((text) => text.startsWith(NOBODY_TO_TELL))).toEqual([])
    expect(
      sayings().filter((text) => text.includes('refund-back: Tade started it: app/charge-once')),
    ).toHaveLength(1)
  })

  it('runs a schedule that came due, and says what was only for the orchestrator', async () => {
    let clock = Date.now()
    const running = await alone({ now: () => clock })
    await running.queueTools().schedule({
      name: 'Morning brief',
      project: 'app',
      said: 'in a moment, tell me what happened',
      when: { at: new Date(clock + 60_000).toISOString() },
      ask: 'Say what the agents did, and what needs the person first.',
    })
    clock += 61_000
    await until(
      'it ran',
      async () => (await client.events({ types: ['schedule_fired'] })).length === 1,
    )
    await until('the log says so', () =>
      sayings().includes('Morning brief ran: the orchestrator is asked'),
    )
    // There is no orchestrator here: what it would have been asked is not let
    // go in silence.
    await until('what it was asked, said', () =>
      sayings().some(
        (text) =>
          text.startsWith(NOBODY_TO_TELL) &&
          text.includes('Say what the agents did, and what needs the person first.'),
      ),
    )
  })

  it('looks with a watch on its clock and parks what it finds for the orchestrator', async () => {
    let clock = Date.now()
    const found: { key: string; title: string }[] = []
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining.',
          watches: [
            {
              id: 'rain',
              title: 'Rain',
              means: 'Looks for rain, and starts an agent to bring the washing in.',
              every: '1h',
              check: async () => ({ found }),
              agent: (finding) => ({
                title: `bring in ${finding.key}`,
                prompt: `It is raining: ${finding.title}.`,
              }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    await alone({ extensions, now: () => clock })
    // Turned on as a person's press turns it on: the orchestrator's tool would
    // need their words naming it (`mayWatch`), and there is nobody to say them.
    await client.setSchedule(
      {
        id: 'rain',
        name: 'Rain',
        project: 'app',
        said: 'watch for rain and bring the washing in',
        when: { every: '1h' },
        does: { kind: 'watch', watch: 'weather.rain', input: {}, found: 'agent', most: 2 },
        missed: 'once',
        by: 'you',
        created: new Date(clock).toISOString(),
      },
      'you',
    )
    found.push({ key: 'shed', title: 'rain over the shed' })
    clock += 3_600_000 + 1_000
    await until('it looked and made the work', async () =>
      (await client.events({ types: ['watch_checked'] })).some(
        (event) => (event.detail as { found?: number }).found === 1,
      ),
    )
    await until('the work parked', async () =>
      Boolean((await readTaskFile(home, 'app/bring-in-shed'))?.parked),
    )
    // Nothing starts what was made for somebody to decide, and nobody is here to.
    expect(client.runs()).toEqual([])
    await until('the log names it for the orchestrator', () =>
      sayings().some(
        (text) => text.startsWith(NOBODY_TO_TELL) && text.includes('app/bring-in-shed'),
      ),
    )
  })

  it('runs the full checks once a batch on its beat, and says a red one is for the orchestrator', async () => {
    repo.commit('the gate', {
      [CI_WORKFLOW]: ciWorkflow([{ id: 'tests', run: 'test ! -e broken' }]),
    })
    const head = repo.commit('work of b\n\nTade-Task: app/b', { broken: 'yes' })
    const projects = { app: { root: repo.root, checks: { full: 'batched' } } }
    writeFileSync(join(home, 'config.yaml'), stringify({ projects }))
    // A minute a second: HEAD has settled by the beat after the first look.
    const started = Date.now()
    await alone({
      config: ConfigSchema.parse({ projects }),
      now: () => started + (Date.now() - started) * 60,
    })
    await until(
      'a batch ran at HEAD, with nobody asking',
      async () =>
        (await readRuns(recordsDir(home, 'app', null))).some(
          (run) => run.by === BATCH_BY && run.commit === head && run.state === 'failed',
        ),
      SPAWNING_MS,
    )
    const proposal = `app/red-full-run-${head.slice(0, 7)}`
    await until('one proposal parked', async () =>
      Boolean((await readTaskFile(home, proposal))?.parked),
    )
    // Nothing starts what the orchestrator decides, and there is none here to decide it.
    expect(client.runs()).toEqual([])
    await until('the log says it is for the orchestrator', () =>
      sayings().some(
        (text) =>
          text.startsWith(NOBODY_TO_TELL) &&
          text.includes(`The full checks of app went red at ${head.slice(0, 8)}`),
      ),
    )
  })

  it('tells the orchestrator what waits on it with nobody looking, and builds no away collections for it', async () => {
    // On 26 Dec what tells the orchestrator again (`undecided.ts`) folded the
    // whole Inbox every beat through the away view's rows, so the collections
    // a page reads — every check record — were built with no page open.
    repo.addTask('fix-it', { project: 'app', intent: 'round half up', parked: true })
    // Watched from before it opens: its one sweep may be over by the time the line below is written.
    const swept = vi.spyOn(ThreadArchive.prototype, 'sweep')
    onTestFinished(() => swept.mockRestore())
    const one = await alone()
    await client.log.append({
      type: 'leftovers_reported',
      task: 'app/finder',
      detail: {
        items: [
          {
            task: 'app/fix-it',
            title: 'left: fix-it',
            where: 'a.ts:1',
            why: 'later',
            sure: 'likely',
          },
        ],
      },
    })
    // biome-ignore lint/suspicious/noExplicitAny: the private build, counted
    const built = vi.spyOn(one.away as any, 'collections')
    for (let n = 0; n < 3; n++) await one.live?.refresh()
    await until('the leftover waits on the orchestrator', () =>
      one.decisions.forOrchestrator().some((item) => item.key === 'proposal:app/fix-it'),
    )
    await until('the archive swept', () => swept.mock.calls.length > 0)
    for (let n = 0; n < 3; n++) await one.live?.refresh()
    // The hourly archive still sweeps once, but its read of what waits never builds a page's collections.
    expect(swept).toHaveBeenCalledTimes(1)
    expect(built).not.toHaveBeenCalled()
  }, 30_000)

  it('folds what was handed over from outside, with nothing drawing the inbox', async () => {
    repo.addTask('refunds', { project: 'app', intent: 'refunds double-charge on retries' })
    const running = await alone()
    const where = {
      item: 'cli:req-1',
      source: 'cli',
      external_id: 'req-1',
      revision: '1',
      project: 'app',
      requester: 'kim',
      hash: 'sha256:aaa',
      ref: 'req-1.0001.json',
      url: 'https://example.invalid/req-1',
      watch: 'intake.cli',
      schedule: 'intake-cli',
    }
    await client.log.append({ type: 'intake_received', detail: where })
    await client.log.append({
      type: 'intake_accepted',
      task: 'app/refunds',
      detail: {
        ...where,
        grant: 'surfaces.intake.sources.cli',
        mode: 'propose',
        template: 'bug',
        version: 3,
      },
    })
    // Folded on the beat into the factory floor the away view reads.
    await until('the floor rebuilt from it', () =>
      JSON.stringify(running.intake.factory()).includes('cli:req-1'),
    )
  })

  it('listens for a paired phone and tells it when work finishes, with nobody at a screen', async () => {
    repo.addTask('refunds', { project: 'app', intent: 'refunds double-charge on retries' })
    const port = await freePort()
    await paired(home, port)
    // Written before the listener comes up, which is when a window reads them.
    await appendPush(home, {
      kind: 'subscribed',
      device: DEVICE,
      at: new Date().toISOString(),
      endpoint: 'https://web.push.apple.com/QDzVM4rMVZ1l0bT8VvPaDQ',
      p256dh: Buffer.alloc(P256DH_BYTES, 4).toString('base64url'),
      auth: Buffer.alloc(AUTH_BYTES, 7).toString('base64url'),
    })
    const pusher = scriptedPusher([])
    // Local midday: the quiet hours are the night's, and a phone told nothing
    // then is the right answer to a different question.
    const midday = new Date()
    midday.setHours(12, 0, 0, 0)
    // The heart's own collector, counted as each look lands.
    let looks = 0
    const own = makeCollector('here')
    onTestFinished(() => own.close())
    const status: StatusCollector = {
      id: own.id,
      collect: async (ask) => {
        const answer = await own.collect(ask)
        looks += 1
        return answer
      },
      close: () => own.close(),
    }
    const running = await alone({
      status,
      config: ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        surfaces: {
          web: {
            enabled: true,
            port,
            install: true,
            push: true,
            push_key: generateVapid().privateKey,
          },
        },
      }),
      pusher: () => pusher,
      now: () => midday.getTime(),
    })
    // The listener came up with the heart: there is no window to have opened it.
    expect(running.away.facts().remote).toEqual({ on: true, devices: 0 })
    // A notification is a transition, so a beat has to have seen the work
    // first, and it has to be a beat of the push half's with the subscription
    // read — which is when the listener is up, and `alone` returns. A look can
    // land while it is still coming up (on Linux, where git is quick, the first
    // one does), and the half remembers nothing of a beat with nothing
    // subscribed. Two looks from here: the first may have been asked before
    // the listener was up, and the second is asked only once the first is in.
    const from = looks
    await until(
      () => `two looks after the listener came up, and ${looks - from} landed`,
      () => looks >= from + 2,
      SPAWNING_MS,
    )
    expect(running.state.panes.some((pane) => pane.task === 'app/refunds')).toBe(true)
    // And it answers the phone what a window would.
    const read = await get(port, '/api/snapshot')
    expect(read.status).toBe(200)
    expect(read.text).toContain('app/refunds')
    await client.markDone('app/refunds', { by: 'you' })
    const done = looks
    await until(
      () =>
        `the phone was told, and ${pusher.sent.length} were sent in ${looks - done} looks since the work was finished`,
      () => pusher.sent.length === 1,
      SPAWNING_MS,
    )
    expect(pusher.sent[0]?.notice.body).toBe('[Finished] An agent')
  })

  it('tells the orchestrator what came due once it runs, and writes down what it said and did', async () => {
    let clock = Date.now()
    const running = await alone({ now: () => clock })
    const schedule = (name: string, ask: string) =>
      running.queueTools().schedule({
        name,
        project: 'app',
        said: `in a moment, ${ask.toLowerCase()}`,
        when: { at: new Date(clock + 60_000).toISOString() },
        ask,
      })

    // Before it runs, what a schedule asks of it is written down — and kept
    // for it, so that one coming up hears it.
    await schedule('Morning brief', 'Say what the agents did.')
    clock += 61_000
    await until('said for an orchestrator that is not running', () =>
      sayings().some(
        (text) => text.startsWith(NOBODY_TO_TELL) && text.includes('Say what the agents did.'),
      ),
    )

    // Now one runs: told after its turn as the real one is, and answering
    // through its events, which is all a window ever reads of it.
    const told: string[] = []
    const listeners: ((event: ThinkerEvent) => void)[] = []
    running.attachThinker({
      ask: async () => '',
      tell: async (text) => {
        told.push(text)
        for (const heard of listeners) {
          heard({ type: 'tool', id: 'call_1', tool: 'tade_queue', input: {} })
          heard({ type: 'tool_done', id: 'call_1', ok: true, text: 'nothing is queued' })
          heard({ type: 'message', text: 'Nothing is waiting on you.' })
          heard({ type: 'idle' })
        }
      },
      onEvent: (listener) => {
        listeners.push(listener)
        return () => {}
      },
    })
    expect(sayings()).toContain('orchestrator ready')
    // Nobody types here to carry what it missed with their next words, so it
    // is told at once, with what came while it was starting as its news.
    await until('told what it missed', () => told.length === 1)
    expect(told[0]).toContain(WHILE_STARTING)
    expect(told[0]).toContain('Say what the agents did.')
    // And what it did and said is the log's, where a window would have drawn it.
    await until('its words in the log', () =>
      said.some((line) => line.kind === 'said' && line.text === 'Nothing is waiting on you.'),
    )
    const lines = said.map(saidLine)
    expect(lines.some((line) => line.endsWith('orchestrator ran tade_queue: done'))).toBe(true)
    expect(lines.some((line) => line.endsWith('orchestrator: Nothing is waiting on you.'))).toBe(
      true,
    )

    // Running, what comes due is told it then and there.
    const before = said.length
    await schedule('Evening brief', 'Say what is left.')
    clock += 61_000
    await until('it was told', () => told.some((text) => text.includes('Say what is left.')))
    expect(told).toHaveLength(2)
    // Running, nothing more is said as being for one that is not.
    expect(said.slice(before).filter((line) => saidLine(line).includes(NOBODY_TO_TELL))).toEqual([])
  })

  it('hands what came with a phone’s words to an agent started while they are answered', async () => {
    const running = await alone()
    const listeners: ((event: ThinkerEvent) => void)[] = []
    running.attachThinker({
      ask: async () => '',
      askFrom: async (_text, _arm, _images, began = () => {}) => began(),
      onEvent: (listener) => {
        listeners.push(listener)
        return () => {}
      },
    })
    const from = tmp('tade-attached-')
    const shot = join(from, 'shot.png')
    const notes = join(from, 'notes.txt')
    writeFileSync(shot, 'not really a picture')
    writeFileSync(notes, 'the header is off')
    await running.orchestrator.askRemote('fix this', { how: 'local' }, [shot, notes])

    const handed = await running.handOff('app/header')
    const dir = join(taskDir(home, 'app/header'), 'attachments')
    expect(handed.note).toContain(`Attachments are in ${dir}/: shot.png, notes.txt.`)
    expect(handed.images).toHaveLength(1)
    expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe('the header is off')

    // Theirs only until it has answered: nothing goes with what is started next.
    for (const heard of listeners) heard({ type: 'idle' })
    expect(await running.handOff('app/next')).toEqual({ note: '', images: [] })
  })

  it('answers the Desk’s Tool servers page itself, and begins a sign-in through the door it is handed', async () => {
    const port = await freePort()
    await paired(home, port)
    const begun: string[] = []
    let signedIn = false
    const figma = (): McpServerShown => ({
      name: 'figma',
      title: 'Figma',
      description: 'Designs',
      workflow: [],
      on: true,
      from: 'yours',
      decided: true,
      problem: null,
      how: 'https://mcp.figma.com/mcp',
      install: null,
      note: null,
      asked: null,
      tools: [],
      dropped: [],
      fetches: false,
      auth: 'oauth',
      signedIn,
    })
    await alone({
      config: ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        surfaces: { web: { enabled: true, port, acting: true } },
      }),
      plain: {
        tools: {
          shown: async () => ({ extensions: [], servers: [figma()], written: [] }),
          connect: async (name) => {
            begun.push(name)
            return `Open https://figma.example/authorize?state=abc in a browser to finish signing in to Figma`
          },
        },
      },
    })
    // The page is this heart's own: the row is drawn, with Connect on it and
    // no switch — the door handed over turns nothing on or off, so that press
    // is not drawn (`offeredBy`).
    const page = await get(port, '/api/plain/extensions?at=one/server/figma')
    expect(page.status).toBe(200)
    const presses = pressesOf(page.text)
    expect(presses.map((press) => press.words)).toEqual(['Connect'])
    const connect = presses[0]
    expect(connect).toMatchObject({ verb: 'connect', typed: { name: 'figma' }, was: 'unsigned' })
    // The press reaches the door through the heart's own acting, and answers
    // what the door said.
    let n = 0
    const key = () => `heartconnect${String(++n).padStart(4, '0')}`
    const sent = await act(port, 'connect', {
      machine: 'here',
      name: 'figma',
      was: connect?.was ?? '',
      key: key(),
      rev: 0,
    })
    expect(sent.status).toBe(200)
    expect(sent.body).toMatchObject({ did: true })
    expect(String(sent.body.said)).toContain('https://figma.example/authorize')
    expect(begun).toEqual(['figma'])
    // A screen that moved on is answered before the door is asked again.
    const stale = await act(port, 'connect', {
      machine: 'here',
      name: 'figma',
      was: 'signed',
      key: key(),
      rev: 0,
    })
    expect(stale.status).toBe(409)
    expect(begun).toEqual(['figma'])
    // Once a sign-in is kept, the row offers nothing to connect.
    signedIn = true
    const after = await get(port, '/api/plain/extensions?at=one/server/figma')
    expect(pressesOf(after.text)).toEqual([])
  })

  it('says the Tool servers page is off, and refuses a sign-in, when no door is handed over', async () => {
    const port = await freePort()
    await paired(home, port)
    await alone({
      config: ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        surfaces: { web: { enabled: true, port, acting: true } },
      }),
    })
    const page = await get(port, '/api/plain/extensions?at=servers')
    expect(page.status).toBe(200)
    expect(JSON.parse(page.text)).toMatchObject({ why: 'off' })
    const sent = await act(port, 'connect', {
      machine: 'here',
      name: 'figma',
      was: 'unsigned',
      key: 'heartconnect0001',
      rev: 0,
    })
    expect(sent.status).toBe(404)
  })
})

/** Every press of a page's answer, its parts' and its rows'. */
const pressesOf = (text: string) =>
  (JSON.parse(text) as PlainPage).parts.flatMap((part) => [
    ...part.presses,
    ...part.rows.flatMap((row) => row.presses),
  ])

/** One read, as a paired phone makes it. */
function get(port: number, path: string): Promise<{ status: number; text: string }> {
  return new Promise((done, failed) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'GET',
        headers: {
          host: `127.0.0.1:${port}`,
          cookie: COOKIE,
          'sec-fetch-site': 'same-origin',
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          done({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }),
        )
      },
    )
    req.on('error', failed)
    req.end()
  })
}
