import type { Holds } from '@tade/core'
import {
  agentProject,
  type ExtensionContext,
  type ProjectRef,
  string,
  type ToolContext,
} from '@tade/extensions-core'
import type { Judge, Judgement, Question } from '@tade/judges-core'
import { makeJudge, toJudge } from '@tade/workbench/judges'
import { keptIn } from './kept.ts'
import { ACT, BUDGET, REPORT } from './questions.ts'

// Who answers, what it may look at, and what one look may spend.
//
// Nothing here asks anything: it turns settings into a judge from the
// registry, refuses a project nobody named, and counts what has been spent so
// a bad day cannot run away. The judge is taken by name — never constructed at
// a call site — which is what lets the same rubric be answered by TypeSafe, by
// a table in a test, or by whatever answers next.

/**
 * The project a call is about, as every tool that takes one asks for it. Here
 * beside `allowed`, which is the rule about the same thing: one place that
 * says which project a call may be about, and one sentence describing it.
 */
export const project = string(
  'project name, as configured; the one you are in when there is only one',
)

/** How far back something goes, as it is said: `24h`, `7d`, `30m`. */
export function periodMs(said: unknown, fallback: number): number {
  const match = /^(\d+)\s*([mhdw])$/.exec(String(said ?? '').trim())
  if (!match) return fallback
  const size = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[match[2] ?? 'h'] ?? 0
  return Number(match[1]) * size
}

/** Which judge answers, as the settings say. */
export function judgeName(ctx: ExtensionContext): string {
  const said = ctx.settings.judge
  return typeof said === 'string' && said !== '' ? said : 'jev'
}

/**
 * The key: the environment first — `$TYPESAFE_API_KEY`, or whatever `key_env`
 * names — then the one somebody pasted into Tade, which is written in
 * `config.yaml` like every other setting.
 */
export function keyOf(ctx: ExtensionContext): string {
  return ctx.secret('key')?.value ?? ''
}

/** Where the key came from, for saying so without saying the key. */
export function keyFrom(ctx: ExtensionContext): string | null {
  return ctx.secret('key')?.from ?? null
}

/** The environment variable the key is read from, as the settings have it. */
export function keyVariable(ctx: ExtensionContext): string {
  return typeof ctx.settings.key_env === 'string' && ctx.settings.key_env !== ''
    ? ctx.settings.key_env
    : 'TYPESAFE_API_KEY'
}

/** The judge these settings name, built but not asked. */
export function judgeFor(ctx: ExtensionContext): Judge {
  return makeJudge(
    judgeName(ctx),
    {
      key: keyOf(ctx),
      ...(typeof ctx.settings.url === 'string' ? { url: ctx.settings.url } : {}),
      ...(typeof ctx.settings.model === 'string' ? { model: ctx.settings.model } : {}),
      fetch: ctx.fetch,
      kept: keptIn(ctx.home),
    },
    ctx.outside,
  )
}

/**
 * Why the judge may not be sent this, or null where it may (`outside-door.ts`).
 * It is asked again at every ask; this is for what should say so once, as a
 * standing fact, rather than fail each time it comes round.
 */
export async function notToJudge(ctx: ExtensionContext, about: Holds): Promise<string | null> {
  const judge = judgeFor(ctx)
  return judge.capabilities.remote ? ctx.outside.why(toJudge(judge, about)) : null
}

/** What words the caller of a tool wrote may have in them. */
export async function callerHolds(ctx: ToolContext): Promise<Holds> {
  const { caller } = ctx
  if (caller.kind === 'agent') return ctx.holds(caller.task)
  // An orchestrator that hears of some projects alone writes of those.
  if (caller.kind === 'orchestrator' && caller.projects) return { projects: caller.projects }
  return { projects: [], every: true }
}

/**
 * What the extension needs before it can be used, or null. Never the network:
 * this is what `ready()` answers with, on every load, unasked.
 */
export function readyProblem(ctx: ExtensionContext): string | null {
  try {
    return judgeFor(ctx).ready()
  } catch (err) {
    // A judge nobody has: a name with a typo in it, most likely.
    return err instanceof Error ? err.message : String(err)
  }
}

/** A number from the settings, or what this file says it is. */
export function numberSetting(ctx: ExtensionContext, key: string, fallback: number): number {
  const said = ctx.settings[key]
  return typeof said === 'number' && Number.isFinite(said) ? said : fallback
}

/** What a question has to reach to be said, and to be worth starting work on. */
export function thresholds(ctx: ExtensionContext): { report: number; act: number } {
  return {
    report: numberSetting(ctx, 'report', REPORT),
    act: numberSetting(ctx, 'act', ACT),
  }
}

/**
 * The project a call is about, refused when the settings do not name it.
 * Nothing is ever sent from a project nobody said could be: with `projects`
 * unset every project Tade knows is fair game, and naming one narrows it.
 */
export function allowed(ctx: ExtensionContext, project: ProjectRef): ProjectRef {
  const named = ctx.settings.projects
  const list = Array.isArray(named) ? named.map(String).filter(Boolean) : null
  if (list && !list.includes(project.name)) {
    // An agent is told of its own project and never which others there are.
    const which = agentProject(ctx) === null ? ` (${list.join(', ') || 'none'})` : ''
    throw new Error(
      `${project.name} is not one of the projects Jev may look at${which}: add it to extensions.jev.projects`,
    )
  }
  return project
}

/**
 * One piece of work's asking: the judge, what it has spent, and the ceiling it
 * may not go through. A run that hits the ceiling stops with a sentence rather
 * than quietly reading half of something.
 */
export class Asking {
  readonly judge: Judge
  readonly budget: number
  /** The projects what is asked about is from: who may be sent it. */
  about: Holds
  requests = 0
  usd = 0
  tokens = 0
  /** The version that answered, kept with every finding it caused. */
  version = ''

  constructor(judge: Judge, budget: number, about: Holds) {
    this.judge = judge
    this.budget = budget
    this.about = about
  }

  static from(ctx: ExtensionContext, about: Holds): Asking {
    return new Asking(judgeFor(ctx), numberSetting(ctx, 'budget', BUDGET), about)
  }

  async ask(
    state: unknown,
    questions: readonly Question[],
    signal?: AbortSignal,
  ): Promise<Judgement> {
    if (this.requests >= this.budget) {
      throw new Error(
        `this look has already made ${this.requests} requests, which is what extensions.jev.budget allows: narrow what it reads, or raise the budget`,
      )
    }
    const judged = await this.judge.ask({
      state,
      questions,
      about: this.about,
      ...(signal ? { signal } : {}),
    })
    this.requests += judged.cost.requests
    this.usd += judged.cost.usd ?? 0
    this.tokens += judged.cost.inputTokens ?? 0
    this.version = judged.version
    return judged
  }

  /**
   * Every question about one state, in as few asks as the judge takes. The
   * answers come back in one table, because who asked them in which request is
   * an implementation detail of the judge, not of the rubric.
   */
  async askAll(
    state: unknown,
    questions: readonly Question[],
    signal?: AbortSignal,
  ): Promise<Judgement> {
    const per = Math.max(1, this.judge.capabilities.questionsPerAsk)
    const answers: Record<string, Judgement['answers'][string]> = {}
    let version = ''
    for (let at = 0; at < questions.length; at += per) {
      const judged = await this.ask(state, questions.slice(at, at + per), signal)
      Object.assign(answers, judged.answers)
      version = judged.version
    }
    return {
      version,
      answers,
      cost: { requests: this.requests, inputTokens: this.tokens, usd: this.usd },
    }
  }

  /** What has been spent, in a few words for whoever reads the answer. */
  said(): string {
    const cost = this.usd > 0 ? `, about $${this.usd.toFixed(4)}` : ''
    return `${this.requests} request${this.requests === 1 ? '' : 's'}${cost}`
  }
}
