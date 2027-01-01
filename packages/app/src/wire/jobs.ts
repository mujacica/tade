import { type Job, type JobShown, jobLine, jobsCountSaid, jobsWithTade } from '@tade/core'
import type { ExtensionWorkbench } from '@tade/extensions-core'
import { inTime, type Outcome, type QuitCall } from '@tade/web'
import { stopThreadAgent, threadAgentIn } from '@tade/workbench'
import { helperTitle, type JobAsk, Jobs } from '@tade/workbench/jobs'
import type { Frame } from '../frame.ts'
import { backgroundPanel } from '../panels/background/state.ts'
import type { PanelInputs } from '../panels.ts'
import { type Actions, type Subject, type Submits, type Wiring, why } from './context.ts'
import type { Tellable } from './handed.ts'
import { JobOpen } from './job-open.ts'
import type { ThreadTalk } from './thread-talk.ts'
import { knownHere } from './web-lanes.ts'

// The orchestrator's background jobs, as the window holds them
// (`@tade/workbench`'s `jobs.ts` runs them, `@tade/core`'s `jobs.ts` folds
// them): what `tade_background` reaches, what the footer and the away view
// count, and what Tade closing ends.
//
// A helper is a topic in #general with an agent of its own, through the same
// two doors `tade_thread start` with `agent` goes through — the thread through
// `ThreadTalk`, the agent through `threadAgentIn` — so it is a thread agent
// like any other: drawn in Threads, typed to there, stopped from its tab.

/** How long reading a helper's last words may take before it is told without them. */
const WORDS_MS = 5_000

/** Said of a command on Windows, where the guard on what a job reads cannot be kept (`@tade/workbench`'s `jobs.ts`). */
const READS_UNSEEN =
  'On Windows Tade cannot see which files a job has open, so nothing stops a command that reads outside the projects: the limits on its time, memory and writing still hold.'

/** What `tade_background` asks of the window. */
export interface BackgroundTools {
  start(ask: Omit<JobAsk, 'by'>): Promise<string>
  stop(job: string): Promise<string>
  list(all: boolean): Promise<string>
}

export interface JobsWiring {
  wire: Wiring
  told: () => Tellable
  threadTalk: () => ThreadTalk
  /** A helper's own thread, opened in Threads. */
  openThread: (thread: string) => Promise<void> | void
  /** The system its jobs run on: this one, unless a test says another. */
  platform?: NodeJS.Platform
}

export class BackgroundJobs implements Subject {
  readonly jobs: Jobs
  private readonly deps: JobsWiring
  private readonly opened: JobOpen
  /** What agents are still to be told of jobs of theirs that ended, said on the beat. */
  private readonly owed: { task: string; text: string }[] = []
  private telling: Promise<void> | null = null

  constructor(deps: JobsWiring) {
    this.deps = deps
    const client = deps.wire.opts.client
    this.jobs = new Jobs({
      home: deps.wire.opts.home,
      log: client.log,
      get config() {
        return deps.wire.opts.config
      },
      startHelper: async (what, prompt) => {
        // Left out, the place is #general: what is nobody's project.
        const said = await deps
          .threadTalk()
          .tools()
          .act({ act: 'start', title: helperTitle(what) })
        const thread = /\((topic:[^)]+)\)/.exec(said)?.[1]
        if (!thread) throw new Error(`no thread was started for the helper: ${said}`)
        const { agent } = await threadAgentIn(client, thread, { prompt: helperPrompt(prompt) })
        return agent.task
      },
      stopHelper: async (agent) => {
        const topic = `topic:${agent.split('/')[1] ?? ''}`
        await stopThreadAgent(client, topic)
      },
      helperRunning: (agent) => client.lane(`${agent}/agent` as never)?.alive === true,
      helperWords: async (agent) => {
        const page = await inTime(client.agentHistory(agent, { limit: 12 }), WORDS_MS, null).catch(
          (err: unknown) => {
            deps.wire.note(err)
            return null
          },
        )
        if (!page) return null
        const replies: string[] = []
        for (let at = page.items.length - 1; at >= 0; at--) {
          const item = page.items[at]
          if (item?.kind !== 'reply') break
          if (item.text.trim()) replies.unshift(item.text.trim())
        }
        return replies.join('\n\n')
      },
      tell: (text) => {
        const told = deps.told()
        if (!told.started) return told.note(text)
        void told.tell(text).catch((err: unknown) => {
          // Kept as news for the next thing said, and the failure noted.
          told.note(text)
          deps.wire.note(err)
        })
      },
      tellTask: (task, text) => this.owed.push({ task, text }),
      warn: (text) => {
        void client.log
          .append({ type: 'warning', detail: { message: text } })
          .catch((err: unknown) => deps.wire.note(err))
      },
    })
    this.opened = new JobOpen(
      deps.wire,
      () => this.jobs,
      () => knownHere(deps.wire, deps.wire.opts.config),
    )
    this.jobs.onChange(() => deps.wire.draw())
    client.jobOf = (task) => this.jobs.ofTask(task)
  }

  /**
   * Tell each agent whose job ended, one at a time, opened again where it left
   * off if its lane has gone. Called on the look, once it is known where each works.
   */
  beat(): void {
    if (this.telling !== null || this.owed.length === 0 || !this.deps.wire.live?.tasks) return
    this.telling = this.tellOwed().finally(() => {
      this.telling = null
    })
  }

  private async tellOwed(): Promise<void> {
    const { wire } = this.deps
    const client = wire.opts.client
    for (let next = this.owed.shift(); next; next = this.owed.shift()) {
      const { task, text } = next
      try {
        if (!client.runs().some((run) => run.task === task)) {
          const cwd = wire.live?.worktreeOf(task)
          // Its task went while the job ran: nobody is left to tell.
          if (!cwd) continue
          await client.reopenAgent({ task: task as never, cwd, pastLimit: false })
        }
        await client.steerAgent(task, text)
      } catch (err) {
        wire.note(new Error(`${task} could not be told its job ended: ${why(err)}`))
      }
    }
  }

  /** What an extension starts for a task's agent, and how it ends one (`ExtensionWorkbench`). */
  forExtensions(): Required<Pick<ExtensionWorkbench, 'startJob' | 'stopJob'>> {
    return {
      startJob: async (task, ask) => {
        const job = await this.jobs.start({ ...ask, kind: 'command', task, by: task })
        return { id: job.id }
      },
      stopJob: async (task) => {
        const job = this.jobs.ofTask(task)
        if (!job) return false
        await this.jobs.stop(job.id, task)
        return true
      },
    }
  }

  /** What a task's agent left running, in words: what it is, and the last it printed. */
  doingOf(task: string): string | null {
    const job = this.jobs.ofTask(task)
    if (!job) return null
    const last = this.jobs.lastOf(job.id)
    return last === '' ? job.what : `${job.what}: ${last}`
  }

  /** What ends as Tade does: a task's own job goes on. */
  endsWithTade(): Job[] {
    return jobsWithTade(this.running())
  }

  /** What the orchestrator's `tade_background` does. */
  tools(): BackgroundTools {
    const windows = (this.deps.platform ?? process.platform) === 'win32'
    const unseen = (jobs: readonly Job[]) => windows && jobs.some((one) => one.kind === 'command')
    return {
      start: async (ask) => {
        const job = await this.jobs.start({ ...ask, by: 'orchestrator' })
        const where =
          job.kind === 'helper'
            ? `as ${job.agent}, in a thread of its own in #general; you are told what it found when its turn ends`
            : `in ${job.cwd}, stopped after ${Math.round((job.limit ?? 0) / 60)}m; you are told how it ended and the end of what it printed`
        return `started background job ${job.id} (${job.what}) ${where}. Your turn can end now: carry on with the person. tade_background stop with job ${job.id} ends it.${unseen([job]) ? ` ${READS_UNSEEN}` : ''}`
      },
      stop: async (job) => {
        const stopped = await this.jobs.stop(job, 'orchestrator')
        return `stopped ${stopped.id} (${stopped.what})`
      },
      list: async (all) => {
        const now = Date.now()
        const jobs = all ? this.jobs.all().slice(-20) : this.jobs.running()
        if (jobs.length === 0) return all ? 'no background jobs yet' : 'no background jobs running'
        const lines = jobs.map((one) => jobLine(one, now))
        return [...lines, ...(unseen(jobs) ? [READS_UNSEEN] : [])].join('\n')
      },
    }
  }

  /** Every journal line: a helper's turn ending is its end. */
  heard(event: Parameters<Jobs['heard']>[0]): void {
    this.jobs.heard(event)
  }

  /** What is running, for the footer, the away view and the glance. */
  running(): Job[] {
    return this.jobs.running()
  }

  /** What a list shows: what runs, then what ended lately, each with its last line (`jobsShown`). */
  shown(): JobShown[] {
    return this.jobs.shown(Date.now())
  }

  /** The footer's words: `2 in background`, or null. */
  said(): string | null {
    return jobsCountSaid(this.running().length)
  }

  /** The strip's count (`Frame.background`). */
  facts(): Partial<Frame> {
    return { background: this.running().length }
  }

  /** The strip's chip, pressed: the jobs in a modal in the middle of the window. */
  actions(): Actions {
    return {
      'background-jobs': () => {
        this.deps.wire.put({ ...this.deps.wire.state, panel: backgroundPanel() })
        this.deps.wire.draw()
      },
    }
  }

  /** What the modal lists, read live while it is open. */
  panel(): Frame['panel'] {
    return this.deps.wire.state.panel?.kind === 'background'
      ? { backgroundShown: this.shown(), backgroundOpen: this.opened.shown() }
      : {}
  }

  /** The jobs as the keyboard goes through them, and what the opened one can be asked. */
  inputs(): PanelInputs {
    const panel = this.deps.wire.state.panel
    if (panel?.kind !== 'background') return {}
    const backgroundRows = this.shown()
    if (panel.open === null) return { backgroundRows }
    return {
      backgroundRows,
      backgroundOn: {
        thread: this.opened.shown()?.job?.thread ?? null,
        running: this.running().some((one) => one.id === panel.open),
      },
    }
  }

  /** A press in the modal: one opened, more of it read, its thread gone to, or a Stop, the modal kept. */
  submits(): Submits {
    return {
      background: async (_panel, choice = '') => {
        const at = choice.indexOf(':')
        const [what, which] = [choice.slice(0, at), choice.slice(at + 1)]
        if (what === 'open') await this.opened.open(which)
        if (what === 'earlier') await this.opened.earlier(which)
        // `stop` notes what went wrong on screen itself; here it only must not throw.
        if (what === 'stop')
          await this.stop(which, 'you').catch((err: unknown) => this.deps.wire.note(err))
        if (what === 'thread') {
          this.deps.wire.put({ ...this.deps.wire.state, panel: null })
          await this.deps.openThread(which)
        }
        this.deps.wire.draw()
      },
    }
  }

  /**
   * Stop one from a device (`quit`): re-checked at the act, so a job that
   * ended since says so rather than stopping nothing.
   */
  async quitAs(call: QuitCall, by: string): Promise<Outcome> {
    const running = this.running().find((one) => one.id === call.job)
    if (!running || call.was !== 'running') {
      return {
        did: false,
        rev: running ? 'running' : 'ended',
        said: `${call.job} is not running any more.`,
      }
    }
    await this.jobs.stop(call.job, by)
    return { did: true, rev: 'ended', said: `Stopped ${running.what || call.job}.` }
  }

  /** Stop one from the window or a device, as `by`. */
  async stop(job: string, by: string): Promise<void> {
    try {
      await this.jobs.stop(job, by)
    } catch (err) {
      this.deps.wire.note(new Error(`could not stop ${job}: ${why(err)}`))
      throw err
    }
  }
}

/** What a helper is told first, beyond what it was asked to find out. */
function helperPrompt(prompt: string): string {
  return `${prompt}\n\nYou are a background helper Tade's orchestrator sent: find this out, then end your turn with what you found in a few short paragraphs — that answer is what the orchestrator reads, so put the findings and any numbers in it. Where you cannot go on without an answer, ask with tade_ask and wait for it rather than ending on a question in words. Change nothing and delete nothing unless you were asked to; read, measure and report. Stay inside the home folder's projects and ordinary tool folders: never search from / or under ~/Library/CloudStorage, /Volumes or another mounted drive.`
}
