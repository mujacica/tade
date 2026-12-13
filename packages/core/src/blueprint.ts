import { createHash } from 'node:crypto'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { z } from 'zod'

// A project's environment, as a person can read and approve it (design §14.2,
// phase 4): what a box needs installed before an agent can work in it, and the
// line that proves it is so — `tade.env.yaml`. An agent proposes one, a person
// applies it (an Apply card), the project's node builds it once — install,
// test, snapshot (`tade/1`'s `prepare`) — and every task's box is made from
// what it built.
//
// **The test is the point.** An environment whose tests did not pass is not
// kept, and a project is not set up until one did: every competitor's first
// complaint is "it doesn't run my tests" (design §14.3, item 2).
//
// **An environment is named by its hash** (`environmentHash`): the blueprint
// read canonically — keys in one order, lines as written — the node it is
// built on (a snapshot is one node's provider's, and no other's), and the content of the files it names in `keys` (lockfiles) at
// the commit it is built at. Change any of those and it is another
// environment, built again; change none and it is the one already built.
//
// Pure: no I/O and no clock. Where one is kept is `blueprint-store.ts`.

/** A `host:port` the install may reach through the egress proxy: as `boxes.allow` writes one. */
const Tunnel = z
  .string()
  .regex(
    /^(?=[^:]{1,253}:)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?:\d{1,5}$/,
    'a host in lower case and a port, as registry.npmjs.org:443',
  )

/** One line a shell in the box runs, as the project writes it. */
const Line = z
  .string()
  .min(1, 'an empty line runs nothing')
  .max(4_000, 'a line is at most 4,000 characters')
  .refine((line) => !line.includes('\0'), 'a line holds no NUL')

/** A file of the repository, by its path from the root. */
const KeyPath = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (path) => path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
    'a key is a file named from the repository root, staying inside it',
  )

export const Blueprint = z.strictObject({
  /** Run once per environment, in the checkout, one after another; each must succeed. */
  install: z.array(Line).max(50).default([]),
  /** Run at every box's start, before its agent: services, a database. */
  start: z.array(Line).max(20).optional(),
  /** The line that proves the environment: the project's own tests. */
  test: Line,
  /** What the install may reach beside nothing; agents are still held to the server's `boxes.allow`. */
  egress: z.array(Tunnel).max(64).optional(),
  /** Files whose content is part of the environment: a changed lockfile is a new one. */
  keys: z.array(KeyPath).max(20).optional(),
  /** Built again weekly by default, so what it installed does not go stale; `never` keeps it. */
  rebuild: z.enum(['weekly', 'never']).default('weekly'),
  limits: z
    .strictObject({
      cpus: z.number().positive().max(256).optional(),
      /** Memory, in gibibytes. */
      memory: z.number().positive().max(1024).optional(),
      /**
       * How long a build may take, in minutes: `BUILD_MINUTES` unless said, and
       * at most four hours, the longest a node runs one line (`RUN_MOST_MS`).
       */
      minutes: z.int().positive().max(240).optional(),
    })
    .optional(),
})
export type Blueprint = z.infer<typeof Blueprint>

/** What a blueprint is called in a repository, where a project commits one. */
export const BLUEPRINT_FILE = 'tade.env.yaml'

/** A blueprint read from its YAML, or what is wrong with it in words. */
export function parseBlueprint(
  text: string,
): { ok: true; blueprint: Blueprint } | { ok: false; why: string } {
  let raw: unknown
  try {
    raw = parseYaml(text)
  } catch (cause) {
    return { ok: false, why: `it is not YAML: ${(cause as Error).message.split('\n')[0]}` }
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, why: 'it is not a blueprint: it needs at least a `test` line' }
  }
  const read = Blueprint.safeParse(raw)
  if (read.success) return { ok: true, blueprint: read.data }
  const issue = read.error.issues[0]
  const where = issue?.path.length ? `${issue.path.join('.')}: ` : ''
  return { ok: false, why: `${where}${issue?.message ?? 'it is not a blueprint'}` }
}

/** A blueprint as YAML, keys in one order: what is kept and what a diff is drawn over. */
export function blueprintYaml(blueprint: Blueprint): string {
  return stringifyYaml(canonical(blueprint), { lineWidth: 0 })
}

/** Keys sorted all the way down, absent and empty optional fields left out. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) {
      const one = (value as Record<string, unknown>)[key]
      if (one === undefined) continue
      out[key] = canonical(one)
    }
    return out
  }
  return value
}

export interface HashedWith {
  /** The node it is built on: its snapshot is that node's provider's, and no other's. */
  on: string
  /** Each `keys` file's content at the commit it is built at; null where it is not there. */
  keys: Readonly<Record<string, string | null>>
}

/**
 * The environment's name: sha256 over the canonical blueprint, its node,
 * and its keys' contents, in hex. The same inputs always give the same name,
 * whatever order or spacing the YAML was written in.
 */
export function environmentHash(blueprint: Blueprint, with_: HashedWith): string {
  const keys: Record<string, string | null> = {}
  for (const path of [...(blueprint.keys ?? [])].sort()) keys[path] = with_.keys[path] ?? null
  const text = JSON.stringify(
    canonical({ blueprint: Blueprint.parse(blueprint), on: with_.on, keys }),
  )
  return createHash('sha256').update(text).digest('hex')
}

/** A week: how old the newest build of a `weekly` blueprint may be before it is built again. */
export const REBUILD_AFTER_MS = 7 * 24 * 60 * 60_000

/** Whether a build at `built` (ISO) is due again at `now`, as its blueprint says. */
export function rebuildDue(blueprint: Blueprint, built: string, now: number): boolean {
  if (blueprint.rebuild === 'never') return false
  const at = Date.parse(built)
  return !Number.isFinite(at) || now - at >= REBUILD_AFTER_MS
}

/** How long a build may take, in minutes, where its blueprint does not say. */
export const BUILD_MINUTES = 60

/** How long a build of this blueprint may take, in milliseconds (`Prepare.ms`). */
export function buildMsOf(blueprint: Blueprint): number {
  return (blueprint.limits?.minutes ?? BUILD_MINUTES) * 60_000
}

/** A blueprint's limits as a box's (`SandboxLimits`): memory in bytes. */
export function limitsOf(blueprint: Blueprint): { cpus?: number; memoryBytes?: number } | null {
  const limits = blueprint.limits
  if (limits?.cpus === undefined && limits?.memory === undefined) return null
  return {
    ...(limits.cpus === undefined ? {} : { cpus: limits.cpus }),
    ...(limits.memory === undefined ? {} : { memoryBytes: Math.round(limits.memory * 1024 ** 3) }),
  }
}
