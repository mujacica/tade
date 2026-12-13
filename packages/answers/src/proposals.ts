import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { jsonLines } from './lines.ts'

// Proposed notes (design §5.3, §14.2 "knowledge suggested from chat, reviewed
// by a person"). **Agents never write notes**: at the end of a task an agent
// proposes one — "the integration tests need LEDGER_URL" — and it becomes a
// note only when a person keeps it, then in the person's name, verbatim as it
// was proposed. Dropped, it is never told to anybody.
//
// Told, like notes, so kept like them: append-only lines in the server's home
// (`note-proposals.jsonl`), a proposal and later its decision, a bad line
// skipped. What is waiting is a fold: a proposal with no decision. Nothing is
// ever deleted, so "what did agents propose, and what did we keep" can always
// be answered.

/** The kinds of note an agent may propose: never a personal one, which is somebody's own. */
export const PROPOSABLE = ['project', 'organisation', 'task'] as const
export type Proposable = (typeof PROPOSABLE)[number]

export interface Proposal {
  id: string
  at: number
  /** The task whose agent proposed it. */
  task: string
  kind: Proposable
  /** The project or task it would be about; absent for an organisation's. */
  scope?: string
  /** The words, verbatim: what the note will say if it is kept. */
  text: string
  /** Why the agent thinks it is worth telling every future agent. */
  why?: string
}

export interface Decision {
  id: string
  at: number
  /** The user who decided. */
  by: string
  kept: boolean
  /** Why, in their words or the orchestrator's sentence. */
  said?: string
}

type Line = ({ type: 'proposed' } & Proposal) | ({ type: 'decided' } & Decision)

export function proposalsFile(home: string): string {
  return join(home, 'note-proposals.jsonl')
}

function proposalId(): string {
  return `np_${randomBytes(5).toString('hex')}`
}

async function append(file: string, line: Line): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, `${JSON.stringify(line)}\n`, { mode: 0o600 })
}

async function lines(file: string): Promise<Line[]> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const out: Line[] = []
  for (const value of jsonLines(text).values) {
    const line = value as Line
    if ((line?.type === 'proposed' || line?.type === 'decided') && typeof line.id === 'string')
      out.push(line)
  }
  return out
}

/** Why a proposal will not do, or null. */
export function proposalProblem(
  p: Pick<Proposal, 'kind' | 'scope' | 'text' | 'task'>,
): string | null {
  if (!(PROPOSABLE as readonly string[]).includes(p.kind))
    return `a note an agent proposes is a ${PROPOSABLE.join(', ')} note — never a personal one, which is somebody's own`
  if (p.text.trim() === '') return 'a proposed note says something'
  if (p.text.length > 2_000)
    return 'a note is a sentence or two, not a document: put a document in produces'
  if (p.kind === 'organisation' && p.scope)
    return "an organisation's note is about everything, so it names no scope"
  if (p.kind === 'project' && (!p.scope || p.scope.includes('/')))
    return 'a project note names its project'
  if (p.kind === 'task' && !p.scope?.includes('/'))
    return 'a task note names its task (<project>/<name>)'
  return null
}

/** Put a proposal down, verbatim. Throws, in words, where it will not do. */
export async function propose(
  file: string,
  p: Omit<Proposal, 'id' | 'at'>,
  now: number,
): Promise<Proposal> {
  const problem = proposalProblem(p)
  if (problem) throw new Error(problem)
  const made: Proposal = { id: proposalId(), at: now, ...p }
  // The same words proposed again while the first waits are the same proposal.
  const waiting = (await proposalsIn(file)).waiting.find(
    (one) => one.text === p.text && one.kind === p.kind && one.scope === p.scope,
  )
  if (waiting) return waiting
  await append(file, { type: 'proposed', ...made })
  return made
}

export interface ProposalsRead {
  waiting: Proposal[]
  decided: (Proposal & { decision: Decision })[]
}

/** What was proposed, folded: what waits on somebody, and what was decided. */
export async function proposalsIn(file: string): Promise<ProposalsRead> {
  const proposed = new Map<string, Proposal>()
  const decisions = new Map<string, Decision>()
  for (const line of await lines(file)) {
    const { type, ...rest } = line
    if (type === 'proposed') proposed.set(line.id, rest as Proposal)
    else if (!decisions.has(line.id)) decisions.set(line.id, rest as Decision)
  }
  const waiting: Proposal[] = []
  const decided: (Proposal & { decision: Decision })[] = []
  for (const p of proposed.values()) {
    const decision = decisions.get(p.id)
    if (decision) decided.push({ ...p, decision })
    else waiting.push(p)
  }
  return { waiting, decided }
}

/**
 * Decide a waiting proposal: written down whether or not it was kept. The
 * note itself is written by the caller, in the person's name, only once this
 * has answered with the proposal — so a proposal decided twice is refused
 * rather than kept twice.
 */
export async function decide(
  file: string,
  d: Omit<Decision, 'at'>,
  now: number,
): Promise<Proposal> {
  const { waiting, decided } = await proposalsIn(file)
  const found = waiting.find((p) => p.id === d.id)
  if (!found) {
    const before = decided.find((p) => p.id === d.id)
    throw new Error(
      before
        ? `${d.id} was already ${before.decision.kept ? 'kept' : 'dropped'}`
        : `there is no proposed note ${d.id}: knowledge_proposals lists them`,
    )
  }
  await append(file, { type: 'decided', ...d, at: now })
  return found
}
