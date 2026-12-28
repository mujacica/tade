import { parse as parseYaml } from 'yaml'
import { z } from 'zod'

// A persona: what an agent is told when its task starts, and nothing else.
//
// A persona is a name, a title and the words its agent is told first, chosen
// for a new task by where it came from (`personaByOrigin`) and snapshotted
// into the task file (`personaSnapshot`). It used to carry start defaults too —
// a done rule, a document, a model, how hard it thinks — for templates to fold
// in; those went with the templates on 28 Dec 2026, because nothing else ever
// read them. The one line to keep in your head is:
//
//   A persona may say what an agent is told; it may never say what an agent is
//   allowed.
//
// That is enforced by construction rather than by review. `Told` is a strict
// object, so a key nobody wired is an error; and the keys that would be
// authority — an account, approvals, extensions, MCP servers, a workspace, a
// root, a network, a credential, which tools it may call — are refused *by
// name*, with the reason, because "unknown key: account" teaches nobody why
// and somebody would add it. Every one of them is a setting only the person's
// own words reach (`reach.ts`), and the reason is the same one: these are what
// an injected sentence wants, so a persona — words nobody said — has no path.
//
// What a persona is not:
//
// - **not a runtime agent.** Nothing here runs. A persona is read when a task
//   is made, its words copied into the task file, and the file could be
//   deleted afterwards without changing a single task already made.
// - **not a permission grant.** It grants nothing. A task made with one starts
//   with exactly the approvals, extensions, MCP servers and sign-in this
//   machine already has.
// - **not a model or a harness choice.** Those are the project's and the
//   person's, and a persona has no field for either.
//
// Pure: text in, a persona or the reasons it is not one out.

/** The one sentence, said once so every refusal and every recipe quotes it. */
export const PERSONA_RULE =
  'A persona may say what an agent is told; it may never say what an agent is allowed.'

/**
 * Everything a persona may set: the told fields, and nothing else.
 *
 * Strict, and the same argument `ConfigSchema` makes — a typo has to be an
 * error rather than a setting silently ignored. `prompt` is not here because
 * it is the body of the file rather than a field in its block.
 */
export const Told = z.strictObject({
  persona: z.string(),
  title: z.string().optional(),
})

export interface Persona {
  name: string
  /** What to call it in a list. Its name, when it did not say. */
  title: string
  /** What its agent is told first: the body of the file, verbatim. */
  prompt: string
}

/**
 * The fields that are authority rather than instruction, and why each is
 * refused — in the words a person is told when it is.
 *
 * Matched on the key as written and on the obvious spellings of it, because
 * the mistake this catches is somebody reaching for the field they wanted
 * rather than somebody smuggling one past: `account`, `accounts`, `approval`,
 * `approvals`. A key not on this list and not in `Told` is still refused — as
 * an unknown key — so this list is about the *message*, never about the gate.
 *
 * Every entry is a setting that takes the person's own words naming it
 * (`settingReach`), and that is not the same as being a persona's: a persona
 * is chosen by a rule nobody re-reads, and a field here would be authority
 * arriving without anybody deciding it that time.
 */
export const REFUSED: readonly (readonly [string, string])[] = [
  ['account', 'an account is a sign-in: whose money and whose permissions agents run with'],
  ['accounts', 'an account is a sign-in: whose money and whose permissions agents run with'],
  [
    'approval',
    'approvals decide what agents may do without asking, and a persona does not get to rewrite that loop',
  ],
  [
    'approvals',
    'approvals decide what agents may do without asking, and a persona does not get to rewrite that loop',
  ],
  ['permission', 'what an agent may do without asking is the approval policy, and a person’s'],
  ['permissions', 'what an agent may do without asking is the approval policy, and a person’s'],
  ['extension', 'an extension is code your agents call, and only a person turns one on'],
  ['extensions', 'an extension is code your agents call, and only a person turns one on'],
  [
    'mcp',
    'an MCP server is somebody else’s code with tools your agents call, and a person turns it on',
  ],
  ['tool', 'which tools an agent may call is not a start default'],
  ['tools', 'which tools an agent may call is not a start default'],
  ['credential', 'a key is a setting in the config, in plain sight, and never in a persona'],
  ['credentials', 'a key is a setting in the config, in plain sight, and never in a persona'],
  ['secret', 'a key is a setting in the config, in plain sight, and never in a persona'],
  ['secrets', 'a key is a setting in the config, in plain sight, and never in a persona'],
  ['key', 'a key is a setting in the config, in plain sight, and never in a persona'],
  ['token', 'a key is a setting in the config, in plain sight, and never in a persona'],
  ['workspace', 'where an agent works is the project’s answer (`workspaceFor`), never a task’s'],
  ['root', 'moving a root moves where every agent in it works'],
  ['network', 'what an agent may reach is not a start default'],
  ['push', 'whether finished work goes to a remote is the project’s, and nothing Tade runs pushes'],
  ['budget', 'what a project may spend in a day is the project’s'],
  ['sandbox', 'what an agent is kept from is its project’s to say, never a start default'],
  [
    'harness',
    'which harness an agent runs in is the project’s and the person’s, never a persona’s',
  ],
]

const REFUSED_BY = new Map(REFUSED)

export type PersonaRead = { ok: true; persona: Persona } | { ok: false; problems: string[] }

/** `<name>.md`, the same shape a lesson's name has. */
export function isPersonaName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(name)
}

/**
 * A persona from the file as written: a `---` block of fields, then the body.
 *
 * The block is YAML and is parsed as YAML, strictly. A lesson is hand-read
 * because a field it loses still leaves the lesson, and the lesson is the
 * point; a persona that lost `done` would quietly stamp out tasks with the
 * wrong finishing rule — so a block that will not parse is a **broken
 * persona**, listed as broken and never loaded with a field missing.
 */
export function parsePersona(name: string, text: string): PersonaRead {
  const problems: string[] = []
  if (!isPersonaName(name)) problems.push(`"${name}" is not a persona name: lowercase, digits, -`)
  const found = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(text.trimStart())
  if (!found) {
    return {
      ok: false,
      problems: [
        ...problems,
        'no block at the top: a persona starts with --- , its fields, then --- , then what its agent is told',
      ],
    }
  }
  let block: unknown
  try {
    block = parseYaml(found[1] ?? '')
  } catch (err) {
    const first = (err as Error).message.split('\n')[0]
    return { ok: false, problems: [...problems, `its block is not readable: ${first}`] }
  }
  if (block === null || typeof block !== 'object' || Array.isArray(block)) {
    return { ok: false, problems: [...problems, 'its block is not a set of fields'] }
  }
  // Named before the schema sees them, so the answer is the rule rather than
  // "unrecognized key". This is the whole of what makes the rule teachable.
  for (const key of Object.keys(block)) {
    const because = REFUSED_BY.get(key.toLowerCase())
    if (because) problems.push(`${key} is not a persona's to set — ${because}. ${PERSONA_RULE}`)
  }
  const parsed = Told.safeParse(block)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const at = issue.path.join('.')
      const key = String(issue.path[0] ?? '')
      // Already said, in the words of the rule.
      if (REFUSED_BY.has(key.toLowerCase())) continue
      problems.push(at ? `${at}: ${issue.message}` : issue.message)
    }
  }
  const told = parsed.success ? parsed.data : null
  if (told && told.persona !== name) {
    problems.push(`its block says persona: ${told.persona}, and the file is called ${name}.md`)
  }
  const prompt = (found[2] ?? '').trim()
  if (!prompt) problems.push('it tells its agent nothing: write what it is told under the block')
  if (problems.length > 0 || !told) return { ok: false, problems }
  return {
    ok: true,
    persona: {
      name,
      title: told.title?.trim() || name,
      prompt,
    },
  }
}
