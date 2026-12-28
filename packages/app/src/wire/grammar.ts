import { type LaneId, speakable } from '@tade/core'
import type { Grammar, GrammarTerminals } from '../grammar.ts'
import { activeTerminal } from '../model.ts'
import { type Wiring, why } from './context.ts'

/** A sentence that starts with a capital, because it is read as one. */
function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// The window's end of the grammar (`../grammar.ts`): what is done with a line
// addressed to Tade before the orchestrator sees it, and the terminal verbs it
// may carry out.
//
// The grammar itself is started in `begin` and handed over — everything it is
// wired to (the orchestrator, the terminals, what the extensions answer) is
// somebody else's, and a subject that assembled it would have to reach for all
// of them.

/** What this subject needs from the rest of the window. */
export interface SaidToDeps {
  /** The three things a terminal verb asks of the lanes. */
  openTerminal(name: string | null): Promise<string | null>
  showTerminal(id: string): Promise<void>
  openFind(id: string, query: string): Promise<void>
}

/** The names the grammar knows: the tasks and projects somebody will say. */
export function vocabulary(tasks: readonly { task: string }[]): {
  tasks: string[]
  projects: string[]
} {
  const projects = new Set<string>()
  for (const task of tasks) projects.add(task.task.split('/')[0] ?? task.task)
  return { tasks: tasks.map((one) => one.task), projects: [...projects] }
}

/**
 * The head of some Markdown, as it would be said: no emphasis, no code marks,
 * no link targets, and never a fence read out as backticks. One line of it,
 * because what an extension answers is a report and this is its headline.
 */
export function spokenLine(markdown: string): string {
  const [first = ''] = speakable(markdown).split(/(?<=[.!?])\s+/)
  return first
}

export class SaidTo {
  private readonly wire: Wiring
  private readonly deps: SaidToDeps
  /** The grammar, once `begin` has started one. */
  private grammar: Grammar | null = null
  /** A command the grammar typed into a terminal, waiting for enter or "confirm". */
  private typed: { id: string; name: string; command: string } | null = null

  constructor(wire: Wiring, deps: SaidToDeps) {
    this.wire = wire
    this.deps = deps
  }

  /**
   * What the grammar does with terminals: each answers in a sentence.
   *
   * Here rather than beside the terminals themselves because every one of these
   * is a verb of the grammar, answered in words, and what it asks of a terminal
   * is three things the lanes already do.
   */
  terminals(): GrammarTerminals {
    const project = () => this.wire.state.project ?? undefined
    // Said with no name, it is the terminal in front, or the only one in the project.
    const which = (name: string | null) => {
      const front = activeTerminal(this.wire.state)
      if (!name && front) return this.wire.opts.client.terminal(front.id)
      return this.wire.opts.client.terminal(name, project())
    }
    const attempt = async (act: () => Promise<string>) => {
      try {
        return await act()
      } catch (err) {
        return `${capitalise(why(err))}.`
      }
    }
    return {
      open: (name) =>
        attempt(async () => {
          const opened = await this.deps.openTerminal(name)
          return opened ? `Opened ${opened}.` : 'I could not open a terminal here.'
        }),
      show: (name) =>
        attempt(async () => {
          const terminal = which(name)
          await this.deps.showTerminal(terminal.id)
          return `Showing ${terminal.name}.`
        }),
      close: (name) =>
        attempt(async () => {
          const closed = await this.wire.opts.client.closeTerminal(which(name).id)
          await this.wire.live?.refresh()
          return `Closed ${closed.name}.`
        }),
      rename: (name, to) =>
        attempt(async () => {
          const renamed = await this.wire.opts.client.renameTerminal(which(name).id, to)
          await this.wire.live?.refresh()
          return `Renamed it ${renamed.name}.`
        }),
      run: (name, command) =>
        attempt(async () => {
          const terminal = await this.wire.opts.client.runInTerminal(which(name).id, command, {
            submit: false,
          })
          this.typed = { id: terminal.id, name: terminal.name, command }
          await this.deps.showTerminal(terminal.id)
          return `Typed ${command} into ${terminal.name}. Press enter, or say confirm and the command, to run it.`
        }),
      search: (name, text) =>
        attempt(async () => {
          const { terminal, matches } = await this.wire.opts.client.searchTerminal(
            which(name).id,
            text,
          )
          await this.deps.openFind(terminal.id, text)
          return matches.length === 0
            ? `Nothing in ${terminal.name} says ${text}.`
            : `${matches.length} line${matches.length === 1 ? '' : 's'} in ${terminal.name} mention ${text}.`
        }),
      confirm: async (phrase) => {
        const typed = this.typed
        if (!typed) return null
        const words = phrase.toLowerCase().split(/\s+/).filter(Boolean)
        const command = typed.command.toLowerCase()
        if (words.length === 0 || !words.every((word) => command.includes(word))) return null
        this.typed = null
        await this.wire.opts.client.write(typed.id as LaneId, '\r')
        return `Ran ${typed.command} in ${typed.name}.`
      },
    }
  }

  /** Hand it the grammar `begin` started. */
  use(grammar: Grammar): void {
    this.grammar = grammar
  }

  /** Whether there is a grammar at all: without one, nothing said has anywhere to go. */
  get ready(): boolean {
    return this.grammar !== null
  }

  /** What it is waiting to be told, if it asked you something. */
  get awaiting(): Grammar['awaiting'] {
    return this.grammar?.awaiting ?? null
  }

  /** Everything addressed to Tade, once it has been written down. */
  handle(said: string, files: readonly string[]): Promise<string> {
    return this.grammar?.handle(said, files) ?? Promise.resolve('')
  }
}
