import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { blueprintYaml, parseBlueprint } from './blueprint.ts'
import { projectDir } from './home.ts'
import { rename } from './rename.ts'

// Where a project's blueprint is kept (design §14.2), in the server's home and
// never in the project — nothing Tade writes is inside one (`home.ts`):
//
//   projects/<name>/blueprint.yaml          the applied one: what is built
//   projects/<name>/blueprints/<id>.yaml    a proposal, waiting for a person
//   projects/<name>/blueprints/<id>.json    who proposed it, why, and when
//
// **A proposal is open while its file is there.** Applying it writes it over
// `blueprint.yaml` and takes the proposal away; dismissing it takes it away.
// Who did which is the journal's (`blueprint_proposed`, `blueprint_applied`,
// `blueprint_dismissed`), written by whoever holds the home — so a tool that
// runs where the journal is not its to write (an extension's, a box's agent's)
// only writes the files, and the server journals a proposal it has not yet
// said (`Environments`).
//
// **What a person approved is what is kept**: the proposal's text is checked
// as a blueprint when it is proposed, and applied byte for byte — it is what
// the Apply card showed.

export interface ProposalMeta {
  /** Who proposed it: an agent's task, `orchestrator`, `repository`. */
  by: string
  /** Why, in their words. */
  why: string
  /** When, as an ISO time. */
  at: string
}

export interface Proposal extends ProposalMeta {
  id: string
  project: string
  /** The blueprint as proposed, which is what is applied. */
  text: string
}

const blueprintPath = (home: string, project: string) =>
  join(projectDir(home, project), 'blueprint.yaml')
const proposalsDir = (home: string, project: string) =>
  join(projectDir(home, project), 'blueprints')

const PROPOSAL_ID = /^p-[a-z0-9]{6,40}$/

/** The applied blueprint's text, or null where the project has none. */
export async function appliedBlueprint(home: string, project: string): Promise<string | null> {
  return readOrNull(blueprintPath(home, project))
}

/** What the applied text is, as an Apply card's `was`: `none`, or a short hash of its bytes. */
export function blueprintRev(text: string | null): string {
  return text === null ? 'none' : createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/**
 * A proposal written, after its text is read as a blueprint; thrown, in
 * words, where it is not one, or where it says nothing the applied blueprint
 * or an open proposal does not already say.
 */
export async function proposeBlueprint(
  home: string,
  project: string,
  text: string,
  meta: ProposalMeta,
): Promise<Proposal> {
  const read = parseBlueprint(text)
  if (!read.ok) throw new Error(`that is not a blueprint Tade can build: ${read.why}`)
  const same = (other: string | null) =>
    other !== null &&
    (() => {
      const parsed = parseBlueprint(other)
      return parsed.ok && blueprintYaml(parsed.blueprint) === blueprintYaml(read.blueprint)
    })()
  if (same(await appliedBlueprint(home, project)))
    throw new Error(`${project}'s environment already says exactly that`)
  for (const open of await proposalsOf(home, project)) {
    if (same(open.text))
      throw new Error(`that is already proposed for ${project} (${open.id}), waiting for a person`)
  }
  const id = `p-${Date.now().toString(36)}${randomBytes(4).toString('hex')}`
  const dir = proposalsDir(home, project)
  await mkdir(dir, { recursive: true })
  // The meta first: a proposal is listed by its YAML, so it is never seen without who made it.
  await writeFile(join(dir, `${id}.json`), `${JSON.stringify(meta, null, 2)}\n`)
  await writeFile(join(dir, `${id}.yaml`), text.endsWith('\n') ? text : `${text}\n`)
  return { id, project, text: text.endsWith('\n') ? text : `${text}\n`, ...meta }
}

/** Every open proposal of a project, the oldest first. */
export async function proposalsOf(home: string, project: string): Promise<Proposal[]> {
  let names: string[]
  try {
    names = await readdir(proposalsDir(home, project))
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw cause
  }
  const found: Proposal[] = []
  for (const name of names) {
    if (!name.endsWith('.yaml')) continue
    const id = name.slice(0, -'.yaml'.length)
    const one = await proposalOf(home, project, id)
    if (one) found.push(one)
  }
  return found.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
}

/** One open proposal, or null where there is none by that id. */
export async function proposalOf(
  home: string,
  project: string,
  id: string,
): Promise<Proposal | null> {
  if (!PROPOSAL_ID.test(id)) return null
  const dir = proposalsDir(home, project)
  const text = await readOrNull(join(dir, `${id}.yaml`))
  if (text === null) return null
  const metaText = await readOrNull(join(dir, `${id}.json`))
  let meta: ProposalMeta = { by: 'unknown', why: '', at: new Date(0).toISOString() }
  if (metaText !== null) {
    try {
      meta = { ...meta, ...(JSON.parse(metaText) as Partial<ProposalMeta>) }
    } catch (cause) {
      // A meta file nobody can read leaves the proposal standing, and says why its note is gone.
      meta = { ...meta, why: `its note could not be read: ${(cause as Error).message}` }
    }
  }
  return { id, project, text, ...meta }
}

/**
 * A proposal applied: written over the applied blueprint, as it was proposed,
 * where the applied one is still what the person saw (`was`, `blueprintRev`).
 * Thrown, in words, where the proposal is gone or the applied one moved on.
 */
export async function applyBlueprint(
  home: string,
  project: string,
  id: string,
  was: string,
): Promise<Proposal> {
  const proposal = await proposalOf(home, project, id)
  if (!proposal) throw new Error(`there is no open proposal ${id} for ${project}`)
  if (blueprintRev(await appliedBlueprint(home, project)) !== was)
    throw new Error(`${project}'s environment changed since that card was drawn: look again`)
  const at = blueprintPath(home, project)
  await mkdir(projectDir(home, project), { recursive: true })
  await writeFile(`${at}.new`, proposal.text)
  await rename(`${at}.new`, at)
  await dropProposal(home, project, id)
  return proposal
}

/** A proposal taken away without being applied; thrown where there is none by that id. */
export async function dismissBlueprint(home: string, project: string, id: string): Promise<void> {
  if (!(await proposalOf(home, project, id)))
    throw new Error(`there is no open proposal ${id} for ${project}`)
  await dropProposal(home, project, id)
}

async function dropProposal(home: string, project: string, id: string): Promise<void> {
  const dir = proposalsDir(home, project)
  await rm(join(dir, `${id}.yaml`), { force: true })
  await rm(join(dir, `${id}.json`), { force: true })
}

async function readOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw cause
  }
}
