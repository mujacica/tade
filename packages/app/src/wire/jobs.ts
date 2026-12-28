import { type Job, jobAge, jobLine, jobsCountSaid } from '@tade/core'
import { inTime, type Outcome, type QuitCall } from '@tade/web'
import { stopThreadAgent, threadAgentIn } from '@tade/workbench'
import { type JobAsk, Jobs } from '@tade/workbench/jobs'
import type { Frame } from '../frame.ts'
import { menuPanel } from '../panels/menu/state.ts'
import {
  type Actions,
  type Menus,
  type Pressed,
  type Subject,
  type Wiring,
  why,
} from './context.ts'
import type { Tellable } from './handed.ts'
import type { ThreadTalk } from './thread-talk.ts'

// The orchestrator's background jobs, as the window holds them
// (`@tade/workbench`'s `jobs.ts` runs them, `@tade/core`'s `jobs.ts` folds
// them): what `tade_background` reaches, what the footer and the away view
// count, and what Tade closing ends.
//
// A helper is a topic in #tade-here with an agent of its own, through the same
// two doors `tade_thread start` with `agent` goes through — the thread through
// `ThreadTalk`, the agent through `threadAgentIn` — so it is a thread agent
// like any other: drawn in Threads, typed to there, stopped from its tab.

/** How long reading a helper's last words may take before it is told without them. */
const WORDS_MS = 5_000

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
}

/** Where the strip's chip opens its list: just above it. */
function above(from: Pressed | undefined): { row: number; col: number; control: true } | null {
  return from ? { row: from.row, col: from.col, control: true } : null
}

export class BackgroundJobs implements Subject {
  readonly jobs: Jobs
  private readonly deps: JobsWiring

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
        // Left out, the place is #tade-here: what is nobody's project.
        const said = await deps
          .threadTalk()
          .tools()
          .act({ act: 'start', title: `Background: ${what}` })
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
      warn: (text) => {
        void client.log
          .append({ type: 'warning', detail: { message: text } })
          .catch((err: unknown) => deps.wire.note(err))
      },
    })
    this.jobs.onChange(() => deps.wire.draw())
  }

  /** What the orchestrator's `tade_background` does. */
  tools(): BackgroundTools {
    return {
      start: async (ask) => {
        const job = await this.jobs.start({ ...ask, by: 'orchestrator' })
        const where =
          job.kind === 'helper'
            ? `as ${job.agent}, in a thread of its own in #tade-here; you are told what it found when its turn ends`
            : `in ${job.cwd}, stopped after ${Math.round((job.limit ?? 0) / 60)}m; you are told how it ended and the end of what it printed`
        return `started background job ${job.id} (${job.what}) ${where}. Your turn can end now: carry on with the person. tade_background stop with job ${job.id} ends it.`
      },
      stop: async (job) => {
        const stopped = await this.jobs.stop(job, 'orchestrator')
        return `stopped ${stopped.id} (${stopped.what})`
      },
      list: async (all) => {
        const now = Date.now()
        const jobs = all ? this.jobs.all().slice(-20) : this.jobs.running()
        if (jobs.length === 0) return all ? 'no background jobs yet' : 'no background jobs running'
        return jobs.map((one) => jobLine(one, now)).join('\n')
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

  /** The footer's words: `2 in background`, or null. */
  said(): string | null {
    return jobsCountSaid(this.running().length)
  }

  /** The strip's count (`Frame.background`). */
  facts(): Partial<Frame> {
    return { background: this.running().length }
  }

  /** The strip's chip, pressed: the list. */
  actions(): Actions {
    return {
      'background-jobs': (_rest, from) => {
        this.deps.wire.put({
          ...this.deps.wire.state,
          panel: menuPanel({ kind: 'background' }, 'In the background', above(from)),
        })
        this.deps.wire.draw()
      },
    }
  }

  /** Each running job with what it is and its age, chosen to stop it. */
  menus(): Menus {
    return {
      background: {
        title: () => 'In the background',
        items: () => {
          const now = Date.now()
          const running = this.running()
          if (running.length === 0) return [{ id: '', label: 'Nothing running', off: 'all ended' }]
          return running.map((one) => ({
            id: one.id,
            label: `Stop · ${one.what || one.command || one.id}`,
            note: `${one.kind === 'helper' ? 'helper' : 'command'} · ${jobAge(one, now)}`,
            danger: true,
          }))
        },
        choose: async (_subject, item) => {
          // `stop` notes what went wrong on screen itself; here it only must not throw.
          if (item) await this.stop(item, 'you').catch((err: unknown) => this.deps.wire.note(err))
        },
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
