// Searching what agents said and did: what they were told, what they said and thought, what they
// ran and what they asked — out of each one's own record (`WorkerAdapter.findWork`), so "what did
// the agent say about the refresh token last week" has an answer. **Never what a command
// printed**: it is long, and it is where secrets turn up (`FOUND_KINDS`).
//
// The search itself is the window's, on the thread agents' records are read on (`wire/said.ts`):
// a record is SQLite, read synchronously, and a hundred of them take a while. What is here is the
// tool's half — its name, its words, and what it answers — shared by an agent's tool (limited to
// its own project) and the orchestrator's (any project), so both say the same thing the same way.

/** The tool's name, for an agent and for the orchestrator alike. */
export const SAID = 'tade_search_said'

/** How many results one ask answers at most, and where nobody says. */
export const SAID_MOST = 50
export const SAID_USUAL = 20

/** How many words are looked for, and how short a word may be. */
const WORDS_MOST = 8
const WORD_LEAST = 2

/** One thing an agent said or did that has the words, as it is sent out: cleaned. */
export interface SaidFound {
  task: string
  /** Its number in its agent's record: what reading it in place asks for. */
  n: number
  /** When, where the record says. */
  at: string | null
  /** `sent`, `reply`, `thought`, `call`, `question` or `answered`. */
  kind: string
  /** The tool, where it was a call. */
  tool: string | null
  /** The words around what was looked for, on one line. */
  said: string
}

/** What a search answered: newest first, and whose record could not be read, with why. */
export interface SaidAnswer {
  found: SaidFound[]
  unread: { task: string; why: string }[]
  /**
   * How many agents' records were looked in; null where that is not counted — a Tade Server
   * searches one index of every conversation the person may see.
   */
  searched: number | null
  /**
   * The agents whose record is not all read into the index of what was said yet: what was read of
   * it is found, and the rest is read at the next ask.
   */
  behind?: string[]
}

/** What is asked: the words, and where. */
export interface SaidAsk {
  words: readonly string[]
  /** Only this project's agents; null is every project. */
  project: string | null
  /** Only this one agent's record. */
  task?: string | null
  limit: number
}

/** The search, as the window answers it. */
export type SaidSearch = (ask: SaidAsk) => Promise<SaidAnswer>

/** What was typed, as the words looked for: lower case, each once, none too short to mean anything. */
export function saidWords(text: string): string[] {
  const words = [...new Set(text.toLowerCase().split(/\s+/))].filter(
    (one) => one.length >= WORD_LEAST,
  )
  return words.slice(0, WORDS_MOST)
}

/** How one result's kind reads in a line. */
export function saidKind(found: Pick<SaidFound, 'kind' | 'tool'>): string {
  switch (found.kind) {
    case 'sent':
      return 'it was told'
    case 'reply':
      return 'it said'
    case 'thought':
      return 'it thought'
    case 'call':
      return found.tool ? `it ran ${found.tool}` : 'it ran'
    case 'question':
      return 'it asked'
    case 'answered':
      return 'it was answered'
    default:
      return found.kind
  }
}

/** What a tool answers: a line each, newest first, and what could not be looked in. */
export function saidText(answer: SaidAnswer, words: readonly string[]): string {
  const asked = words.map((one) => `"${one}"`).join(', ')
  const lines: string[] = []
  const where =
    answer.searched === null
      ? 'the agents you may see'
      : `${answer.searched} agent${answer.searched === 1 ? '' : 's'}`
  if (answer.found.length === 0) {
    lines.push(`Nothing any of ${where} said or did has all of ${asked}.`)
  } else {
    lines.push(
      `Found ${answer.found.length} with ${asked} in what ${where} said and did, newest first:`,
    )
    for (const one of answer.found) {
      const at = one.at ? `${one.at.slice(0, 16).replace('T', ' ')} · ` : ''
      lines.push(`- ${one.task} · ${at}${saidKind(one)} (#${one.n}): ${one.said}`)
    }
  }
  for (const one of answer.unread) lines.push(`Could not read ${one.task}: ${one.why}`)
  const behind = answer.behind ?? []
  if (behind.length > 0) {
    lines.push(
      `Not all of what ${behind.length === 1 ? behind[0] : `${behind.length} agents`} said is read in yet: ask again in a moment for the rest.`,
    )
  }
  lines.push('What commands printed is never searched.')
  return lines.join('\n')
}

/** A tool's input, as the words and how many: thrown, so the model reads why, where it says none. */
export function saidAsked(input: Record<string, unknown>): { words: string[]; limit: number } {
  const words = saidWords(typeof input.text === 'string' ? input.text : '')
  if (words.length === 0) {
    throw new Error(`say what to look for: words of ${WORD_LEAST} letters or more`)
  }
  const asked = Number(input.limit)
  const limit =
    Number.isFinite(asked) && asked > 0 ? Math.min(SAID_MOST, Math.floor(asked)) : SAID_USUAL
  return { words, limit }
}

/**
 * An agent's search: its own project's agents only, whatever it asks for — a project is the
 * boundary an agent works in. `search` is null where nothing can read the records.
 */
export async function agentSearchesSaid(
  search: SaidSearch | null,
  call: { task: string; input: Record<string, unknown> },
): Promise<string> {
  if (!search) throw new Error('Tade cannot read agents’ records here, so it cannot search them')
  const { words, limit } = saidAsked(call.input)
  const project = call.task.split('/')[0] ?? ''
  const named = typeof call.input.task === 'string' ? call.input.task.trim() : ''
  const task = named ? (named.includes('/') ? named : `${project}/${named}`) : null
  if (task && task.split('/')[0] !== project) {
    throw new Error(`you can search only ${project}'s agents, and ${task} is not one of them`)
  }
  const answer = await search({ words, project, task, limit })
  return saidText(answer, words)
}
