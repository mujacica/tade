import {
  type Awaitable,
  answersAnything,
  bothAreOpen,
  couldMeanEither,
  type Intent,
  type KnownTask,
  type LastWords,
  type PastLimit,
  parseUtterance,
  pastLimitSays,
  phraseNames,
  type ResolveOptions,
  resolveAnswer,
  resolveTarget,
  type Target,
  type Vocabulary,
  type WorkHistory,
} from '@tade/core'
import { slugify } from './slug.ts'

// What a line said to Tade means, before anything reaches a model: park, steer,
// start, approve, confirm, remember, the terminals, the brief and settings. The
// grammar itself is `@tade/core`'s `intent.ts`; this works out which agent a
// verb was for, carries it out, and answers in a sentence. Anything it does not
// recognise goes to the orchestrator in your own words.
//
// Three rules run through all of it: it never guesses which of several things
// you meant, it asks instead; a bare yes can never carry out something
// destructive; and every answer can explain itself.
//
// It was the voice surface's once, which is why it is a grammar of things
// *said*: Tade no longer listens or speaks, and what a phone's or a computer's
// own dictation types into the line arrives here like anything else typed.

export interface GrammarWorkbench {
  pendingApprovals(task?: string): Awaitable<
    Array<{
      run: string
      requestId: string
      task: string
      summary: string
      tier: string
      /** When it began to wait. */
      at: number
    }>
  >
  decideApproval(
    run: string,
    requestId: string,
    /** `said` is the exact utterance that decided it, kept in the ledger. */
    decision: { allow: boolean; reason?: string; said?: string },
  ): Promise<void>
  runs(): Awaitable<Array<{ run: string; task: string }>>
  /** Tell the agent working on a task something, without stopping it. */
  steerAgent(task: string, message: string, opts?: { by?: 'you' }): Promise<unknown>
  /** Switch a running agent's model, said as people say it. Optional: a window without it says so. */
  setAgentModel?(task: string, said: string): Promise<{ provider: string; id: string }>
  parkTask(task: string, parked: boolean): Promise<{ task: string; parked: boolean }>
  createTask(request: {
    project: string
    slug: string
    intent: string
    by?: string
  }): Promise<{ id: string; worktree: string }>
  /**
   * `pastLimit`: a start you asked for goes past the project's `max_parallel`,
   * and `over` says by how much (`pastLimitSays`).
   */
  startAgent(request: {
    task: string
    cwd: string
    prompt: string
    pastLimit?: boolean
  }): Promise<{ over?: PastLimit }>
  /**
   * Optional: write something down. Without it the grammar says plainly that
   * it cannot remember, rather than pretending to.
   */
  remember?(text: string, scope: string | null, by?: string): Awaitable<unknown>
}

/** What the grammar can do with terminals. `name` is as said, or null for the one in front of you. */
export interface GrammarTerminals {
  open(name: string | null): Promise<string>
  show(name: string | null): Promise<string>
  close(name: string | null): Promise<string>
  rename(name: string | null, to: string): Promise<string>
  /** Type a command in, unsent. */
  run(name: string | null, command: string): Promise<string>
  search(name: string | null, text: string): Promise<string>
  /** Send a command the grammar typed, if its words are the ones said; null when none is waiting. */
  confirm(phrase: string): Promise<string | null>
}

/** What the grammar did with something you said, for the window to show. */
export interface Turn {
  utterance: string
  /** `either`: a bare yes or no that could answer two things, so it answered neither. */
  intent: Intent['kind'] | 'either'
  /** The task it decided on, when the verb needed one. */
  task?: string | null
  /** Why that one: shown so a wrong guess is obvious and correctable. */
  why?: string | null
  reply: string
  at: number
}

export interface GrammarOptions {
  tade: GrammarWorkbench
  /** Live task and project names, for recognising what you said. */
  vocabulary: () => Promise<Vocabulary>
  /** Where things stand, in a sentence. */
  status: (scope: string | null) => Promise<string>
  /** Where a task lives on disk, for parking it. */
  worktreeOf: (task: string) => Promise<string | null>
  /**
   * Put a task in front of the person, and say how it went. Without it, asking
   * to be shown something can only be answered with directions.
   */
  show?: (task: string) => Promise<string>
  /**
   * Open the settings in place. Without it — `tade chat`, a test — asking for
   * them is answered with the command that opens them.
   */
  openSettings?: () => Promise<string>
  /** The brief, on demand: what is stopped, what is moving, and what extensions found. */
  brief?: () => Promise<string>
  /** Live tasks with their states. Without it, names are taken literally. */
  tasks?: () => Promise<KnownTask[]>
  /** The journal rolled up, so "it" can mean what just moved. */
  history?: () => Promise<WorkHistory>
  /**
   * The terminals along the bottom of the window. Each answers in a sentence.
   * `run` types the command without pressing enter: a misheard command must
   * never run on its own, so it waits for enter, or for "confirm" and its words.
   */
  terminals?: GrammarTerminals
  /**
   * What an extension listens for — "how much is Tade using" — answered in a
   * sentence, or null when none of them does. Asked before the orchestrator.
   */
  extension?: (said: string) => Promise<string | null>
  /** Anything the grammar doesn't recognise, with the files it came with, if an orchestrator is running. */
  ask?: (text: string, files: readonly string[]) => Promise<string>
  /**
   * What the orchestrator last said, read before anything is made of a yes.
   * Without it there is no orchestrator a yes could be for.
   */
  spoke?: () => LastWords | null
  /** Called once a line is answered, with which agent it decided you meant. */
  onTurn?: (turn: Turn) => void
  now?: () => number
  /** The task you are typing in, which is who "it" is. */
  focusedTask?: () => { task: string | null; lastInputAt: number | null }
}

interface Pending {
  intent: Intent
  question: string
  candidates: string[]
}

export class Grammar {
  private readonly opts: GrammarOptions
  /** A question we asked, waiting for you to pick one. */
  private pending: Pending | null = null
  private lastAddressed: string | null = null

  constructor(opts: GrammarOptions) {
    this.opts = opts
  }

  /** The question we are waiting on an answer to, if any. */
  get awaiting(): { question: string; candidates: string[] } | null {
    return this.pending
      ? { question: this.pending.question, candidates: this.pending.candidates }
      : null
  }

  /** Handle one line addressed to Tade. Returns what was answered. */
  async handle(utterance: string, files: readonly string[] = []): Promise<string> {
    const at = this.now()
    // Read now, with the line only just said: what is said back while this
    // waits on anything is not what the line was answering.
    const spoke = this.opts.spoke?.() ?? null

    // Answering the question we just asked.
    const question = this.pending
    if (this.pending) {
      const chosen = resolveAnswer(utterance, this.pending.candidates)
      if (chosen) {
        const { intent } = this.pending
        this.pending = null
        return this.finish(
          utterance,
          intent.kind,
          await this.perform(intent, chosen),
          chosen,
          'you picked it',
          at,
        )
      }
      // Not an answer: drop the question rather than badgering you for it.
      this.pending = null
    }

    let intent = parseUtterance(utterance, await this.opts.vocabulary())
    if (intent.kind === 'approve' || intent.kind === 'deny') {
      const waiting = await this.opts.tade.pendingApprovals()
      const bare = answersAnything(intent)
      if (bare && waiting.length > 0 && question) {
        // Our own question is still open beside it, and kept open.
        this.pending = question
        const names = question.candidates.map(short).join(', ')
        const reply = `Your answer could be for a waiting command or for my question, "${question.question}", so nothing was done: for the command, say approve or deny; for the question, say one of ${names}.`
        return this.either(utterance, reply, at)
      }
      if (bare && couldMeanEither(waiting, spoke)) {
        return this.either(utterance, bothAreOpen(waiting), at)
      }
      // No command to answer, so it answers the orchestrator: its words go
      // there as any others do, and never to a command that begins to wait.
      if (bare && waiting.length === 0 && this.opts.ask) {
        intent = { kind: 'free', text: utterance.trim() }
      } else {
        const reply = await this.decide(intent.kind === 'approve', utterance, waiting)
        return this.finish(utterance, intent.kind, reply, null, null, at)
      }
    }
    if (!needsTarget(intent)) {
      return this.finish(
        utterance,
        intent.kind,
        await this.act(intent, utterance, files),
        null,
        null,
        at,
      )
    }

    const target = await this.resolve(intent)
    if (target.kind === 'ask') {
      this.pending = { intent, question: target.question, candidates: target.candidates }
      const reply = `${target.question} ${target.candidates.map(short).join(', ')}`
      return this.finish(utterance, intent.kind, reply, null, 'more than one matches', at)
    }
    if (target.kind === 'none') {
      return this.finish(
        utterance,
        intent.kind,
        `I couldn't tell which one: ${target.why}.`,
        null,
        target.why,
        at,
      )
    }
    return this.finish(
      utterance,
      intent.kind,
      await this.perform(intent, target.task),
      target.task,
      target.why,
      at,
    )
  }

  /** A yes or a no that two things were waiting for: neither is answered, and that is said. */
  private either(utterance: string, reply: string, at: number): Promise<string> {
    return this.finish(utterance, 'either', reply, null, null, at)
  }

  private async finish(
    utterance: string,
    intent: Turn['intent'],
    reply: string,
    task: string | null,
    why: string | null,
    at: number,
  ): Promise<string> {
    if (task) this.lastAddressed = task
    this.opts.onTurn?.({ utterance, intent, task, why, reply, at })
    return reply
  }

  /** Work out which agent a verb was aimed at. */
  private async resolve(intent: Intent): Promise<Target> {
    const spoken = 'task' in intent ? intent.task : ''
    if (!this.opts.tasks) {
      // No context available: take what was said literally.
      return spoken
        ? { kind: 'resolved', task: spoken, why: 'you said so' }
        : { kind: 'none', why: 'I need to know which one' }
    }
    const [tasks, history] = await Promise.all([
      this.opts.tasks(),
      this.opts.history?.() ?? Promise.resolve({ tasks: [], projects: [] }),
    ])
    const focused = this.opts.focusedTask?.() ?? { task: null, lastInputAt: null }
    return resolveTarget(
      spoken || null,
      {
        tasks,
        history,
        focused: focused.task,
        lastAddressed: this.lastAddressed,
        now: this.now(),
      },
      // What the verb implies is an option, not part of the context: spread
      // into the context it is silently ignored.
      preference(intent),
    )
  }

  /** Carry out a verb against a task we have settled on. */
  private async perform(intent: Intent, task: string): Promise<string> {
    switch (intent.kind) {
      case 'park':
      case 'resume': {
        const worktree = await this.opts.worktreeOf(task)
        if (!worktree) return `I don't know where ${short(task)} lives.`
        const parked = intent.kind === 'park'
        await this.opts.tade.parkTask(task, parked)
        return `${parked ? 'Parked' : 'Picked up'} ${short(task)}.`
      }
      case 'steer': {
        const runs = await this.opts.tade.runs()
        if (!runs.some((r) => r.task === task)) return `Nothing is running on ${short(task)}.`
        await this.opts.tade.steerAgent(task, intent.message, { by: 'you' })
        return `Told ${short(task)}.`
      }
      case 'model': {
        if (!this.opts.tade.setAgentModel) return "I can't change an agent's model from here."
        const chosen = await this.opts.tade.setAgentModel(task, intent.model)
        return `Switching ${short(task)} to ${chosen.id}.`
      }
      case 'focus': {
        // Showing you something is the window's job: it can move its
        // own pane, and a driver whose lanes are real windows can raise one.
        // With neither, say where to look rather than pretending it happened.
        const shown = await this.opts.show?.(task)
        return shown ?? `${short(task)}: run tade attach ${task}`
      }
      default:
        return `I can't do that to ${short(task)}.`
    }
  }

  private async act(intent: Intent, utterance: string, files: readonly string[]): Promise<string> {
    switch (intent.kind) {
      case 'status':
        return this.opts.status(intent.scope)

      case 'confirm':
        return this.confirm(intent.phrase, utterance)

      case 'start': {
        const slug = slugify(intent.intent)
        const created = await this.opts.tade.createTask({
          project: intent.project,
          slug,
          // Word for word: nothing else can reconstruct why you started.
          intent: intent.intent,
          by: 'you',
        })
        // Only your own line reaches here (`say`), so it is your start, and
        // goes past the project's max_parallel the way the window's does.
        const lane = await this.opts.tade.startAgent({
          task: created.id,
          cwd: created.worktree,
          prompt: intent.intent,
          pastLimit: true,
        })
        this.lastAddressed = created.id
        const past = lane.over ? `, ${pastLimitSays(intent.project, lane.over)}` : ''
        return `Starting ${slug} in ${intent.project}${past}.`
      }

      case 'terminal': {
        const terminals = this.opts.terminals
        if (!terminals) return 'There are no terminals here: open the window to use them.'
        switch (intent.action) {
          case 'open':
            return terminals.open(intent.name)
          case 'show':
            return terminals.show(intent.name)
          case 'close':
            return terminals.close(intent.name)
          case 'rename':
            return terminals.rename(intent.name, intent.to ?? '')
          case 'run':
            return terminals.run(intent.name, intent.command ?? '')
          case 'search':
            return terminals.search(intent.name, intent.text ?? '')
        }
        return "I didn't catch that."
      }

      case 'brief':
        return this.opts.brief ? this.opts.brief() : 'Run `tade brief` for it.'

      case 'settings': {
        // The window can open them in place; anywhere else, say the command.
        const opened = await this.opts.openSettings?.()
        return opened ?? 'Run `tade config` to change settings.'
      }

      case 'remember': {
        if (!this.opts.tade.remember) return "I can't remember things yet."
        // Attached to whatever you were just talking about, and said so,
        // because filing it under the wrong task silently would be worse than
        // asking you to correct it.
        const scope = this.lastAddressed
        const kept = await this.opts.tade.remember(intent.text, scope, 'window')
        // The same words twice are one note, and said so.
        if ((kept as { already?: string } | null)?.already === 'noted') return 'Already noted.'
        return scope ? `Noted, about ${short(scope)}.` : 'Noted.'
      }

      default: {
        const heard = await this.opts.extension?.(utterance)
        if (typeof heard === 'string') return heard
        if (this.opts.ask) return this.opts.ask(utterance, files)
        return "I didn't catch that."
      }
    }
  }

  /**
   * A spoken yes only ever answers a soft request, and only when there is
   * exactly one. Anything destructive needs the phrase read back.
   */
  private async decide(
    allow: boolean,
    said: string,
    pending: Awaited<ReturnType<GrammarWorkbench['pendingApprovals']>>,
  ): Promise<string> {
    // Only `approve` and `deny` get here with an orchestrator to ask: a word
    // for a command that has gone is never handed to what could spend it on
    // the next one.
    if (pending.length === 0) {
      return this.opts.ask
        ? 'Nothing is waiting. To answer the orchestrator, say yes or no.'
        : 'Nothing is waiting.'
    }
    if (pending.length > 1) return `${pending.length} things are waiting. Say which one.`
    const [request] = pending
    if (!request) return 'Nothing is waiting.'
    if (allow && request.tier === 'hard') {
      return `That one needs confirming: ${request.summary}. Say confirm, then what it does.`
    }
    await this.opts.tade.decideApproval(request.run, request.requestId, {
      allow,
      // Kept verbatim in the ledger, so a decision can be explained later in
      // the words that made it.
      said,
      ...(allow ? {} : { reason: 'you said no' }),
    })
    this.lastAddressed = request.task
    return allow ? `Approved: ${request.summary}` : `Denied: ${request.summary}`
  }

  /** The distinct phrase a destructive command requires. */
  private async confirm(phrase: string, said: string): Promise<string> {
    const pending = await this.opts.tade.pendingApprovals()
    const matches = pending.filter((one) => phraseNames(phrase, one.summary))
    if (matches.length === 0) {
      // Not an approval: perhaps the command the grammar typed into a terminal.
      const sent = await this.opts.terminals?.confirm(phrase)
      if (sent) return sent
      return `Nothing waiting matches "${phrase}".`
    }
    if (matches.length > 1) return `More than one thing matches "${phrase}". Say more of it.`
    const [request] = matches
    if (!request) return `Nothing waiting matches "${phrase}".`
    await this.opts.tade.decideApproval(request.run, request.requestId, { allow: true, said })
    this.lastAddressed = request.task
    return `Confirmed: ${request.summary}`
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }
}

/** Verbs that are aimed at one agent. */
function needsTarget(intent: Intent): boolean {
  return (
    intent.kind === 'park' ||
    intent.kind === 'resume' ||
    intent.kind === 'steer' ||
    intent.kind === 'model' ||
    intent.kind === 'focus'
  )
}

/** What sort of task a verb implies, when you didn't name one. */
function preference(intent: Intent): { prefer?: ResolveOptions['prefer'] } {
  if (intent.kind === 'steer' || intent.kind === 'model') return { prefer: 'running' }
  return {}
}

/** Task ids are `project/name`; say the name. */
function short(task: string): string {
  return task.split('/').at(-1) ?? task
}
