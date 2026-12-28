import { mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import {
  declarationProblems,
  LIMITS_SUPPORT,
  namesAnInstaller,
  type TaskId,
  THINKING_LEVELS,
} from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type HarnessFeature,
  modelsOffered,
  type PlanLimits,
  resumeOffer,
  SUPPORT,
  WORKER_ENV,
  type WorkerAdapter,
  WorkerNotFoundError,
  type WorkerSpec,
} from './port.ts'
import {
  FOUND_KINDS,
  foundBy,
  isThread,
  NO_WORK,
  WORK_CAN,
  type WorkCan,
  type WorkEvent,
  type WorkPage,
} from './work.ts'

// The shared suite every WorkerAdapter must pass, pi included.
//
// It asserts what Tade relies on without running a model: that what a harness
// says it can do is said in words a person can read, that the line written
// down to come back to an agent never carries its first instruction, that a
// task's conversation is named the same way every time, and that letting go
// of an agent never ends it. What a harness does with a real turn is its own
// test's business, against a fake provider.
//
// Nothing in the suite starts an agent or reaches the network.

export interface HarnessConformanceOptions {
  /**
   * A fresh adapter whose own records — sessions, transcripts — are empty,
   * so "no conversation yet" is true of every task the suite names.
   */
  make(): WorkerAdapter | Promise<WorkerAdapter>
  /** A directory the agent would work in, made fresh for each test. */
  cwd(): string | Promise<string>
  /**
   * An adapter whose plan, asked, answers — against a stand-in, never the
   * service — for a harness that can be asked (`spend.limits: 'anytime'`), so
   * what it hears is held to the shape a fresh one's nothing never shows.
   */
  asked?(): WorkerAdapter | Promise<WorkerAdapter>
  /**
   * For a harness that gives each session a temporary folder (`scratch`): make
   * the one it would give this task's session in `cwd`, where an adapter from
   * `make` looks, and say where that is.
   */
  scratched?(task: TaskId, cwd: string): string | Promise<string>
  /**
   * Write a record of this task's agent where an adapter from `make` looks: one
   * of everything it declares (`capabilities.work`) — something sent, something
   * said, a call with its answer — and, when asked, more of it after that, the
   * way the harness writes it down.
   */
  worked(task: TaskId, cwd: string): Promise<{ grow(): Promise<void> }>
  /**
   * For a harness that reads back which files an agent wrote (`wrote`): write a
   * record of this task's agent writing `file` in `cwd`, where an adapter from
   * `make` looks, the way the harness writes it down.
   */
  wroteIn?(task: TaskId, cwd: string, file: string): Promise<void>
}

/** Which kinds of event each thing a harness may declare is. */
const WORK_KINDS: Readonly<Record<WorkEvent['kind'], WorkCan | null>> = {
  sent: 'messages',
  reply: 'messages',
  thought: 'thinking',
  call: 'calls',
  result: 'calls',
  progress: 'progress',
  helper: 'helpers',
  todo: 'todo',
  question: 'questions',
  answered: 'questions',
  turn: null,
  note: null,
}

/** How much of a plan is used: only percentages of windows, each by its length, shortest first. */
function expectPlan(limits: PlanLimits): void {
  expect(Number.isFinite(limits.at)).toBe(true)
  for (const window of limits.windows) {
    // Each by how long it is, which is never negative: zero is "not said".
    expect(Number.isFinite(window.minutes)).toBe(true)
    expect(window.minutes).toBeGreaterThanOrEqual(0)
    expect(Number.isFinite(window.used)).toBe(true)
    expect(window.used).toBeGreaterThanOrEqual(0)
    expect(Number.isFinite(window.resetsAt)).toBe(true)
  }
  const lengths = limits.windows.map((window) => window.minutes)
  expect(lengths).toEqual([...lengths].sort((a, b) => a - b))
}

/** Features that must say why whenever they are anything short of full. */
const PARTIAL: Array<[HarnessFeature, (adapter: WorkerAdapter) => boolean]> = [
  ['permissionGate', (a) => !a.capabilities.permissionGate],
  ['steer', (a) => a.capabilities.steer !== 'live'],
  ['queue', (a) => a.capabilities.queue !== 'live'],
  ['abort', (a) => a.capabilities.abort !== 'live'],
  ['model', (a) => a.capabilities.model !== 'live'],
  ['thinking', (a) => a.capabilities.thinking !== 'live'],
  ['rename', (a) => a.capabilities.rename !== 'live'],
  ['images', (a) => a.capabilities.images !== 'inline'],
  ['done', (a) => !a.capabilities.done],
  ['resume', (a) => !a.capabilities.resume],
  // A harness that cannot pick a cut-off turn back up is one whose agents sit
  // at a prompt after every sleep, and what a person gets instead of a nudge
  // is this sentence — so there has to be one.
  ['continues', (a) => !a.capabilities.continues],
  // What a person reads when an agent between turns shows as waiting on them
  // while something it started is still running.
  ['background', (a) => !a.capabilities.background],
  ['nativeExtensions', (a) => !a.capabilities.nativeExtensions],
  ['skills', (a) => !a.capabilities.skills],
  ['tools', (a) => !a.capabilities.tools],
  ['mcp', (a) => !a.capabilities.mcp],
  ['headless', (a) => !a.capabilities.headless],
  ['withoutOwnTools', (a) => !a.capabilities.withoutOwnTools],
  ['accounts', (a) => !a.capabilities.accounts],
  ['spend', (a) => a.capabilities.spend.usd !== 'exact' || !a.capabilities.spend.tokens],
  // Anything less than being askable whenever has to say so in words, because
  // that sentence is exactly what the window shows in place of a number: a
  // harness that only speaks while an agent runs has nothing to show until one
  // has, and "nothing yet" must never be read as "nothing used".
  ['limits', (a) => a.capabilities.spend.limits !== 'anytime'],
  // What a person reads when Tade could not keep the orchestrator's context
  // short, or had to compact it to bring what it was told up to date.
  ['compact', (a) => a.capabilities.compact !== 'live'],
  ['pins', (a) => a.capabilities.pins],
  // Why nothing temporary goes when one of its tasks is removed.
  ['scratch', (a) => !a.capabilities.scratch],
  // What a page says in place of a list, a thought or a helper it cannot draw.
  ...WORK_CAN.map((can): [HarnessFeature, (adapter: WorkerAdapter) => boolean] => [
    `work.${can}`,
    (a) => !a.capabilities.work[can],
  ]),
]

let counter = 0

export function testHarness(name: string, options: HarnessConformanceOptions): void {
  describe(`${name} WorkerAdapter conformance`, () => {
    const made: WorkerAdapter[] = []

    const adapter = async (): Promise<WorkerAdapter> => {
      const one = await options.make()
      made.push(one)
      return one
    }

    const spec = async (over: Partial<WorkerSpec> = {}): Promise<WorkerSpec> => {
      const task = `conformance/t${++counter}-${process.pid}` as TaskId
      return {
        run: `${task}/agent`,
        task,
        cwd: await options.cwd(),
        prompt: '',
        ...over,
      }
    }

    afterEach(async () => {
      // Letting go, never ending: nothing here started a process to end.
      for (const one of made.splice(0)) await one.detach()
    })

    describe('what it says it can do', () => {
      it('declares every support level from the port', async () => {
        const { capabilities: can } = await adapter()
        for (const support of [
          can.steer,
          can.queue,
          can.abort,
          can.model,
          can.thinking,
          can.rename,
          can.compact,
        ]) {
          expect(SUPPORT).toContain(support)
        }
        expect(['inline', 'path', 'none']).toContain(can.images)
        expect(['exact', 'estimate', 'none']).toContain(can.spend.usd)
        expect(LIMITS_SUPPORT).toContain(can.spend.limits)
      })

      it('says how much of a plan is used only in percentages of a window, or not at all', async () => {
        const one = await adapter()
        const limits = one.limits()
        // Never asks anybody — the window reads this every frame — so a fresh
        // adapter has nothing to say, and says that rather than saying zero.
        if (one.capabilities.spend.limits === 'none') expect(limits).toBeNull()
        if (limits !== null) expectPlan(limits)
      })

      it('asks for its plan only where it says it can, within the time it is given, and keeps what it heard', async () => {
        const one = await adapter()
        const began = Date.now()
        const asked = await one.askLimits(2_000)
        // The queue waits on this before letting a start through, so a harness
        // that cannot answer must say so at once, and one that can, in time.
        expect(Date.now() - began).toBeLessThan(5_000)
        if (one.capabilities.spend.limits !== 'anytime') expect(asked).toBeNull()
        if (asked !== null) expect(one.limits()).toEqual(asked)
      })

      it.skipIf(!options.asked)(
        'says the plan it heard in the same shape, and keeps it',
        async () => {
          const one = await (options.asked as NonNullable<typeof options.asked>)()
          made.push(one)
          expect(one.capabilities.spend.limits).toBe('anytime')
          const asked = await one.askLimits(5_000)
          expect(asked, 'the stand-in answered, and the harness heard nothing').not.toBeNull()
          if (asked === null) return
          expect(asked.windows.length).toBeGreaterThan(0)
          expectPlan(asked)
          expect(one.limits()).toEqual(asked)
        },
      )

      it('says which provider it reaches, or that it routes', async () => {
        // A fact about the harness, because a route is only a wish: a route
        // asking for a router a harness cannot reach filed eleven thousand
        // Claude Code runs under OpenRouter. Null is the honest answer for a
        // harness that really routes, and is not the same as an empty name.
        const { provider } = await adapter()
        if (provider === null) return
        expect(typeof provider).toBe('string')
        expect(provider.trim()).toBe(provider)
        expect(provider.length).toBeGreaterThan(0)
      })

      it('declares the programs it needs in a way anything can look up and ask', async () => {
        // `probe` says whether the one here runs; this says what it is and
        // how to see its version, so keeping it current never means knowing
        // at a call site where this harness came from.
        expect(declarationProblems((await adapter()).programs)).toEqual([])
      })

      it('says why, in words, wherever it does something only partly', async () => {
        const one = await adapter()
        for (const [feature, partial] of PARTIAL) {
          if (!partial(one)) continue
          const why = one.capabilities.why[feature]
          expect(why, `${feature} is limited, and says nothing about why`).toBeTruthy()
          expect(why?.trim().length ?? 0).toBeGreaterThan(10)
        }
      })

      it('offers only thinking levels Tade knows, in order, when it can be told any', async () => {
        const { capabilities: can } = await adapter()
        for (const level of can.thinkingLevels) expect(THINKING_LEVELS).toContain(level)
        const order = can.thinkingLevels.map((level) => THINKING_LEVELS.indexOf(level))
        expect(order).toEqual([...order].sort((a, b) => a - b))
        if (can.thinking !== 'none') expect(can.thinkingLevels.length).toBeGreaterThan(0)
      })

      it('says who it is signed in as without throwing, and why not when it cannot', async () => {
        const status = await (await adapter()).account()
        expect(typeof status.signedIn).toBe('boolean')
        if (!status.signedIn && status.problem !== null)
          expect(status.problem.length).toBeGreaterThan(0)
        // When the sign-in runs out is a date the harness wrote down, or nothing.
        if (status.until !== undefined && status.until !== null)
          expect(Number.isFinite(status.until)).toBe(true)
      })

      it('offers a sign-in to run where a person can see it, never one that carries a secret', async () => {
        const one = await adapter()
        // Here, and on a machine with no screen — a server reached over SSH —
        // where what it offers is said for that.
        for (const sign of [
          one.signIn(),
          one.signIn({ browser: true }),
          one.signIn({ browser: false }),
        ]) {
          if (!sign) continue
          expect(sign.launch.command.length).toBeGreaterThan(0)
          expect(sign.launch.opening ?? []).toEqual([])
          expect(sign.how.length).toBeGreaterThan(10)
        }
      })

      it('says where it keeps conversations as absolute folders, asking nothing', async () => {
        // What a backup keeps beside Tade's home: a relative path would be
        // read from wherever the backup ran, and an empty one is the home.
        const records = (await adapter()).records?.() ?? []
        for (const folder of records) {
          expect(folder.startsWith('/')).toBe(true)
          expect(folder.length).toBeGreaterThan(1)
        }
      })

      it('probes without throwing, and says what is wrong when it cannot run', async () => {
        const probe = await (await adapter()).probe()
        expect(typeof probe.ok).toBe('boolean')
        if (!probe.ok) expect(probe.problems.length).toBeGreaterThan(0)
      })

      it('says what is wrong and never which installer fixes it', async () => {
        // A harness cannot know whether this is a Mac with Homebrew or a server
        // with apt: `brew install --cask` was said on Linux. The line for this
        // machine is setup's, out of the `install` in `programs`.
        const one = await adapter()
        const said = [...(await one.probe()).problems, (await one.account()).problem ?? '']
        expect(said.filter(namesAnInstaller)).toEqual([])
      })

      it('says what any tool does, including one it has never heard of', async () => {
        const one = await adapter()
        for (const tool of ['', 'nonsense_tool_x', 'Bash', 'bash', 'Edit', 'read']) {
          expect(['read', 'write', 'exec', 'other']).toContain(one.effectOf(tool))
        }
        expect(one.effectOf('nonsense_tool_x')).toBe('other')
      })

      it('lists models as provider/id, and answers any name without throwing', async () => {
        const one = await adapter()
        for (const model of await one.models()) {
          expect(model.id.startsWith(`${model.provider}/`)).toBe(true)
          expect(typeof model.subscription).toBe('boolean')
        }
        const found = await one.resolveModel('surely-not-a-model-anyone-offers')
        if (!found.ok) expect(found.reason.length).toBeGreaterThan(0)
      })

      it('keeps a list per account or says it keeps none, and settles any model without throwing', async () => {
        const one = await adapter()
        const list = one.modelList?.() ?? null
        if (list?.readAt === null) expect(list.models).toEqual([])
        const settled = await one.settleModel?.({ id: 'surely-not-a-model-anyone-offers' })
        if (settled && !settled.ok) expect(settled.reason.length).toBeGreaterThan(0)
      })

      it('says in its own words when it cannot say which models it runs', async () => {
        // Nothing may fall back to another harness's list, so an empty answer
        // has to carry a sentence instead — and a list has to carry none.
        const offered = await modelsOffered(await adapter())
        expect(offered.harness).toBe((await adapter()).id)
        expect(offered.why === null).toBe(offered.models.length > 0)
        if (offered.why !== null) expect(offered.why.trim().length).toBeGreaterThan(0)
      })
    })

    describe('the line that comes back to an agent', () => {
      it('never carries the opening instruction, which is said once', async () => {
        const one = await adapter()
        const told = await spec({ prompt: 'fix the flaky login test, it is urgent' })
        const launch = one.launchSpec(told)
        expect(launch.args.join('\n')).not.toContain(told.prompt)
        expect(launch.opening?.join('\n') ?? '').toContain(told.prompt)
      })

      it('says an opening that begins with "/" as words, never as one of its commands', async () => {
        // A queued task's prompt once began "/zatvoreni (apps/web/…) never…",
        // naming a route; Claude Code ran it as a command and the agent never
        // got its task. An opening is always words (`openingWords`).
        const one = await adapter()
        const told = await spec({ prompt: '/zatvoreni never looks up procedure numbers' })
        const opening = one.launchSpec(told).opening ?? []
        const said = opening.join('\n')
        expect(said).toContain('/zatvoreni')
        expect(said).toContain(' never looks up procedure numbers')
        if (one.capabilities.commands === null) return
        for (const part of opening) expect(part.trimStart().startsWith('/')).toBe(false)
      })

      it('names the commands a steer may run as bare names, never words', async () => {
        const { commands } = (await adapter()).capabilities
        for (const name of commands ?? []) expect(name).toMatch(/^[^\s/]+$/)
      })

      it('is the same line whether or not there is something to say first', async () => {
        const one = await adapter()
        const told = await spec({ prompt: 'start here' })
        const silent = { ...told, prompt: '' }
        expect(one.launchSpec(told).args).toEqual(one.launchSpec(silent).args)
        expect(one.launchSpec(silent).opening ?? []).toEqual([])
      })

      it('is the same line every time it is asked for, so it can be written down', async () => {
        const one = await adapter()
        const told = await spec({ prompt: 'again' })
        const first = one.launchSpec(told)
        const second = one.launchSpec(told)
        expect(second.command).toBe(first.command)
        expect(second.args).toEqual(first.args)
      })

      it('tells the agent where to report, which run it is and which task', async () => {
        const one = await adapter()
        const told = await spec()
        const { env } = one.launchSpec(told)
        expect(env[WORKER_ENV.socket]).toBeTruthy()
        expect(env[WORKER_ENV.run]).toBe(told.run)
        expect(env[WORKER_ENV.task]).toBe(told.task)
        expect(env[WORKER_ENV.approvals]).toMatch(/^(bypass|policy)$/)
      })
    })

    describe('conversations', () => {
      it('names a task the same way every time, and two tasks differently', async () => {
        const one = await adapter()
        const a = 'proj/fix-login' as TaskId
        const b = 'proj/fix-logout' as TaskId
        expect(one.conversationKey(a)).toBe(one.conversationKey(a))
        expect(one.conversationKey(a)).not.toBe(one.conversationKey(b))
        expect((await adapter()).conversationKey(a)).toBe(one.conversationKey(a))
      })

      it('has no conversation, and has spent nothing, for a task never started', async () => {
        const one = await adapter()
        const fresh = await spec()
        expect(await one.hasConversation(fresh.task, fresh.cwd)).toBe(false)
        const spent = await one.spent(fresh.task, fresh.cwd)
        expect(spent.messages).toBe(0)
        expect(spent.tokens).toBe(0)
        expect(spent.usd).toBe(0)
        expect(await one.history(fresh.task, fresh.cwd, { limit: 20 })).toEqual({
          items: [],
          earlier: null,
        })
        expect(await one.callAnswer(fresh.task, fresh.cwd, 'call_1')).toBeNull()
        expect(await one.work(fresh.task, fresh.cwd, { limit: 20 })).toEqual(NO_WORK)
        expect(await one.work(fresh.task, fresh.cwd, { limit: 20, after: -1 })).toEqual(NO_WORK)
        expect(await one.workThreads(fresh.task, fresh.cwd)).toEqual([])
        expect(await one.forgetRecord(fresh.task)).toBe(false)
      })

      it('keeps no conversation for a folder nothing ran in, and carries none it does not have', async () => {
        const one = await adapter()
        const fresh = await spec()
        expect(await one.sessions(fresh.cwd, [fresh.task])).toEqual([])
        expect(await one.carrySession('no-such-conversation', fresh.task, fresh.cwd)).toBe(false)
        // Nothing was carried, so there is still nothing to come back to.
        expect(await one.hasConversation(fresh.task, fresh.cwd)).toBe(false)
      })

      it('takes away nothing for a run it never launched, and launches one it forgot the same again', async () => {
        const one = await adapter()
        const never = await spec()
        expect(await one.forgetRuns([never.run])).toEqual([])
        const told = await spec()
        const first = one.launchSpec(told)
        // Whatever it wrote for that run, and only that run, may be what it takes.
        expect(
          (await one.forgetRuns([told.run, never.run])).filter((run) => run !== told.run),
        ).toEqual([])
        const again = one.launchSpec(told)
        expect(again.command).toBe(first.command)
        expect(again.args).toEqual(first.args)
      })

      it('names no temporary folder for a task that never had one', async () => {
        const one = await adapter()
        const fresh = await spec()
        expect(await one.scratch(fresh.task, fresh.cwd)).toBeNull()
      })

      it('names the one temporary folder of a task’s session, and never another’s or one above it', async () => {
        const one = await adapter()
        // Whoever declares it has to say how one is made, or nothing here holds it.
        expect(options.scratched !== undefined).toBe(one.capabilities.scratch)
        if (!options.scratched) return
        const mine = await spec()
        const other = { ...(await spec()), cwd: mine.cwd }
        const own = await realpath(await options.scratched(mine.task, mine.cwd))
        expect(await one.scratch(mine.task, mine.cwd)).toBe(own)
        expect(await one.scratch(other.task, mine.cwd)).toBeNull()
        const theirs = await realpath(await options.scratched(other.task, mine.cwd))
        expect(await one.scratch(other.task, mine.cwd)).toBe(theirs)
        expect(relative(own, theirs).startsWith('..')).toBe(true)
        expect(relative(theirs, own).startsWith('..')).toBe(true)
        // Where its session never was, it has none.
        expect(await one.scratch(mine.task, (await spec()).cwd)).toBeNull()
      })

      it('never names a link as a task’s temporary folder, wherever it points', async () => {
        if (!options.scratched) return
        const one = await adapter()
        const mine = await spec()
        const own = await options.scratched(mine.task, mine.cwd)
        const elsewhere = await options.cwd()
        await rm(own, { recursive: true })
        await symlink(elsewhere, own)
        await expect(one.scratch(mine.task, mine.cwd)).rejects.toThrow(own.split('/').at(-1))
      })

      it('reads back the files a task’s agent wrote, and none for a task that wrote none', async () => {
        const one = await adapter()
        // Whoever can say has to say how such a record is made, or nothing here holds it.
        expect(options.wroteIn !== undefined).toBe(one.wrote !== undefined)
        if (!one.wrote || !options.wroteIn) return
        const mine = await spec()
        const other = { ...(await spec()), cwd: mine.cwd }
        expect(await one.wrote(mine.task, mine.cwd)).toEqual([])
        await options.wroteIn(mine.task, mine.cwd, 'src/written.ts')
        const wrote = await (await adapter()).wrote?.(mine.task, mine.cwd)
        expect(wrote?.map((file) => file.path)).toEqual(['src/written.ts'])
        for (const file of wrote ?? []) {
          expect(Number.isFinite(file.at)).toBe(true)
          expect(file.at).toBeGreaterThan(0)
        }
        // Another task's agent in the same folder wrote nothing.
        expect(await one.wrote(other.task, other.cwd)).toEqual([])
      })

      it('says whether it can come back to a conversation, and in words when it cannot', async () => {
        const one = await adapter()
        const offered = resumeOffer(one.capabilities)
        expect(offered.shown).toBe(one.capabilities.resume)
        if (!offered.shown) expect(offered.note).toBe(one.capabilities.why.resume)
      })
    })

    describe('an agent’s own words and work', () => {
      /** Everything there is, from the beginning, a few at a time. */
      const all = async (one: WorkerAdapter, task: TaskId, cwd: string, limit: number) => {
        const events: WorkEvent[] = []
        let after = -1
        let record: string | null = null
        for (let turn = 0; turn < 10_000; turn++) {
          const page: WorkPage = await one.work(task, cwd, { limit, after, record })
          expect(page.reset).toBe(false)
          events.push(...page.events)
          expect(page.next).toBeGreaterThanOrEqual(after)
          after = page.next
          record = page.record
          if (!page.more) return { events, next: after, record }
        }
        throw new Error('it never came to the end')
      }

      it('holds what it was told, what it said and what it did, each kind declared', async () => {
        const told = await spec()
        await options.worked(told.task, told.cwd)
        const one = await adapter()
        const { events } = await all(one, told.task, told.cwd, 100)
        const kinds = new Set(events.map((event) => event.kind))
        for (const kind of kinds) {
          const can = WORK_KINDS[kind]
          if (can) expect(one.capabilities.work[can], `${kind}, not declared`).toBe(true)
        }
        // And nothing declared that the record handed over here does not hold.
        for (const can of WORK_CAN) {
          if (!one.capabilities.work[can]) continue
          if (can === 'parts') {
            const part = events.some((event) => event.kind === 'reply' && event.part !== null)
            expect(part, 'parts are declared, and no message comes in any').toBe(true)
            continue
          }
          const seen = [...kinds].some((kind) => WORK_KINDS[kind] === can)
          expect(seen, `${can} is declared, and nothing here is any`).toBe(true)
        }
        if (!one.capabilities.work.parts) {
          for (const event of events) {
            if (event.kind === 'reply' || event.kind === 'thought') expect(event.part).toBeNull()
          }
        }
        if (one.capabilities.work.calls) {
          const calls = events.flatMap((event) => (event.kind === 'call' ? [event.call] : []))
          const results = events.flatMap((event) => (event.kind === 'result' ? [event.call] : []))
          expect(results.length).toBeGreaterThan(0)
          for (const result of results) expect(calls).toContain(result)
        }
        expect(one.capabilities.work.everyMs).toBeGreaterThanOrEqual(250)
      })

      it('numbers every event once, in order, the same for everybody who asks', async () => {
        const told = await spec()
        await options.worked(told.task, told.cwd)
        const one = await adapter()
        const { events } = await all(one, told.task, told.cwd, 100)
        const numbers = events.map((event) => event.n)
        expect(numbers.length).toBeGreaterThan(3)
        expect(numbers.every((n) => Number.isSafeInteger(n) && n >= 0)).toBe(true)
        expect(numbers).toEqual([...new Set(numbers)].sort((a, b) => a - b))
        // Asked another way, and by another adapter, as after a restart.
        expect((await all(await adapter(), told.task, told.cwd, 1)).events).toEqual(events)
        const newest = await one.work(told.task, told.cwd, { limit: 1000 })
        expect(newest.events).toEqual(events)
        expect(newest.earlier).toBeNull()
      })

      it('pages back to the beginning with nothing lost and nothing twice', async () => {
        const told = await spec()
        await options.worked(told.task, told.cwd)
        const one = await adapter()
        const { events, record } = await all(one, told.task, told.cwd, 100)
        const back: WorkEvent[] = []
        let before: number | null = null
        for (let turn = 0; turn < 10_000; turn++) {
          const page: WorkPage = await one.work(told.task, told.cwd, { limit: 2, before, record })
          expect(page.reset).toBe(false)
          back.unshift(...page.events)
          before = page.earlier
          if (before === null) break
        }
        expect(back).toEqual(events)
        // Before any one event is everything up to it, and after it the rest.
        for (const [at, event] of events.entries()) {
          const earlier = await one.work(told.task, told.cwd, {
            limit: 1000,
            before: event.n,
            record,
          })
          expect(earlier.events).toEqual(events.slice(0, at))
          const later = await one.work(told.task, told.cwd, { limit: 1000, after: event.n, record })
          expect(later.events).toEqual(events.slice(at + 1))
        }
      })

      it('carries on by number when there is more, with nothing lost and nothing twice', async () => {
        const told = await spec()
        const record = await options.worked(told.task, told.cwd)
        const one = await adapter()
        const was = await all(one, told.task, told.cwd, 100)
        const quiet = await one.work(told.task, told.cwd, {
          limit: 10,
          after: was.next,
          record: was.record,
        })
        expect(quiet).toMatchObject({ events: [], more: false, reset: false, next: was.next })
        await record.grow()
        const more: WorkEvent[] = []
        let after = was.next
        for (let turn = 0; turn < 100; turn++) {
          const page: WorkPage = await (await adapter()).work(told.task, told.cwd, {
            limit: 1,
            after,
            record: was.record,
          })
          expect(page.reset).toBe(false)
          more.push(...page.events)
          after = page.next
          if (!page.more) break
        }
        expect(more.length).toBeGreaterThan(0)
        expect([...was.events, ...more]).toEqual(
          (await all(await adapter(), told.task, told.cwd, 100)).events,
        )
      })

      it('says a number that is not this record’s is not, rather than guessing a place', async () => {
        const told = await spec()
        await options.worked(told.task, told.cwd)
        const one = await adapter()
        const { next, record } = await all(one, told.task, told.cwd, 100)
        const refused = { reset: true, events: [], record, next }
        for (const ask of [
          { after: 3, record: 'another' },
          { before: 3, record: 'another' },
          { after: Number.MAX_SAFE_INTEGER, record },
          { before: Number.MAX_SAFE_INTEGER, record },
          { after: 1.5, record },
          { after: -7, record },
        ]) {
          expect(await one.work(told.task, told.cwd, { limit: 5, ...ask })).toMatchObject(refused)
        }
      })

      it('finds what was said and done by its words, newest first, and never what a call printed', async () => {
        const told = await spec()
        await options.worked(told.task, told.cwd)
        const one = await adapter()
        const { events } = await all(one, told.task, told.cwd, 100)
        // Every word of something it said, taken from what the record holds.
        const said = events.find((event) => event.kind === 'reply' || event.kind === 'sent')
        if (!said || (said.kind !== 'reply' && said.kind !== 'sent')) return
        const words = said.text.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 2)
        const found = await one.findWork(told.task, told.cwd, { words, limit: 50 })
        expect(found.length).toBeGreaterThan(0)
        expect(found.map((event) => event.n)).toContain(said.n)
        // The same events `work` numbers, each holding the words, and none an answer printed.
        for (const event of found) {
          expect(events).toContainEqual(event)
          expect(foundBy(event, words)).toBe(true)
          expect(FOUND_KINDS.has(event.kind)).toBe(true)
        }
        const numbers = found.map((event) => event.n)
        expect(numbers).toEqual([...numbers].sort((a, b) => b - a))
        // Bounded by what was asked, and carried on from a number.
        expect(await one.findWork(told.task, told.cwd, { words, limit: 1 })).toHaveLength(1)
        const last = numbers.at(-1) ?? 0
        const older = await one.findWork(told.task, told.cwd, { words, limit: 50, before: last })
        expect(older.every((event) => event.n < last)).toBe(true)
        expect(
          await one.findWork(told.task, told.cwd, { words: ['zzqx-never-said'], limit: 5 }),
        ).toEqual([])
        const fresh = await spec()
        expect(await one.findWork(fresh.task, fresh.cwd, { words, limit: 5 })).toEqual([])
      })

      it('reads the work of each helper it lists, and of nothing else by that name', async () => {
        const told = await spec()
        await options.worked(told.task, told.cwd)
        const one = await adapter()
        const threads = await one.workThreads(told.task, told.cwd)
        if (!one.capabilities.work.helpers) expect(threads).toEqual([])
        for (const thread of threads) {
          expect(isThread(thread.id)).toBe(true)
          const page = await one.work(told.task, told.cwd, { limit: 50, thread: thread.id })
          expect(page.events.length).toBeGreaterThan(0)
        }
        for (const id of ['nobody', '../../x', '/etc/passwd', '.']) {
          expect(await one.work(told.task, told.cwd, { limit: 5, thread: id })).toEqual(NO_WORK)
        }
      })
    })

    describe('supervising', () => {
      it('supervises a run it was told about, once', async () => {
        const one = await adapter()
        const told = await spec()
        const handle = await one.supervise(told)
        expect(handle.run).toBe(told.run)
        expect(handle.task).toBe(told.task)
        expect((await one.list()).map((h) => h.run)).toContain(told.run)
        await expect(one.supervise(told)).rejects.toThrow()
      })

      it('finds the skills of the projects it is asked about and no other, where it loads any', async () => {
        const one = await adapter()
        if (!one.capabilities.skills) return
        const mine = await options.cwd()
        const other = await options.cwd()
        for (const [cwd, name] of [
          [mine, 'add-berth'],
          [other, 'close-lock'],
        ] as const) {
          const dir = join(cwd, '.claude', 'skills', name)
          await mkdir(dir, { recursive: true })
          await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Does it.\n---\n`)
        }
        const told = await spec({ cwd: mine })
        const found = (await one.skills?.(told.run, [mine])) ?? []
        const projects = found.filter((skill) => skill.from === 'project')
        expect(projects.map(({ name, cwd, off }) => ({ name, cwd, off }))).toEqual([
          { name: 'add-berth', cwd: mine, off: null },
        ])
        expect(found.map((skill) => skill.name)).not.toContain('close-lock')
      })

      it('lets go of every run on detach, and can supervise it again after', async () => {
        const one = await adapter()
        const told = await spec()
        await one.supervise(told)
        await one.detach()
        expect(await one.list()).toEqual([])
        await one.supervise(told)
        expect((await one.list()).map((h) => h.run)).toContain(told.run)
      })

      it('unsubscribes a listener', async () => {
        const one = await adapter()
        const told = await spec()
        const stop = one.onSignal(told.run, () => {})
        expect(typeof stop).toBe('function')
        stop()
        stop()
      })

      it('says what a run it does not know is thinking with, rather than inventing one', async () => {
        const one = await adapter()
        await expect(one.modelOf('conformance/nobody/agent')).rejects.toBeInstanceOf(
          WorkerNotFoundError,
        )
      })

      it('says a run it does not know is not there', async () => {
        const one = await adapter()
        await expect(one.abort('conformance/nobody/agent')).rejects.toBeInstanceOf(
          WorkerNotFoundError,
        )
      })

      it('says a run it does not know has no conversation to compact', async () => {
        const one = await adapter()
        await expect(one.compact('conformance/nobody/agent')).rejects.toBeInstanceOf(
          WorkerNotFoundError,
        )
      })
    })
  })
}
