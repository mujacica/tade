import { createHash } from 'node:crypto'
import { constants, createReadStream, existsSync } from 'node:fs'
import { access, appendFile, cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { loadConfig, parseConfig, writeSetting } from '@tade/core/config-file'
import type { TadeEvent } from '@tade/core/events'
import { isSample } from '@tade/core/journal'
import { runProgram } from '@tade/core/run'
import { type ConfigChange, changeOf, heldIn } from '@tade/workbench/config-changes'
import { heldBy } from '@tade/workbench/lock'
import { parseDocument, parse as parseYaml, YAMLParseError } from 'yaml'
import { bumpEpoch } from './home.ts'
import { readServerJournal } from './read.ts'
import { Server } from './server.ts'

// `tade server migrate` (design §10.5, step 4): a local Tade's home brought
// into a Tade Server's, once, at the switch — and rehearsed before it, as many
// times as anybody likes, against copies.
//
// **It reads a copy, never the live home.** The server runs as its own Unix
// user and cannot read `~tade` (§10.6), so the old home's user makes a copy
// and hands it over; a home some Tade holds open (`tade.lock` with a live pid)
// is refused outright, so a slip of the path can never import a journal that
// is still being written.
//
// **`plan` first, and it reads only.** What moves, what stays behind and why,
// and what would stop the import, all named — `--dry-run` is the plan and
// nothing else, and works beside a running server. The import is the same
// plan carried out, refused while anything in it is a blocker.
//
// **What moves**, as the design lists it:
// - **the journal carries on** (`Journal.carry`): each line keeps when it
//   happened and everything it said, and is given the server's next number, so
//   spend, statistics, `commit_seen` and `check_ran` go on with no gap. Lines
//   with no actor read as the owner's. The samples (`SAMPLED_TYPES`) stay
//   behind, counted by type, as compaction would drop them anyway.
// - **notes move verbatim**: every line of `memory.jsonl`, appended to the
//   server's own, which is where project, organisation and task notes live
//   (§5.3); in personal mode they reach the same agents a personal note would.
// - schedules and watches (`schedules.jsonl`), Jev's findings, accounts and
//   verdicts (`jev/reviews.jsonl`), what Tade learned (`skills/`) and the
//   home's own extensions — appended or copied, never over the server's.
// - **queued and parked tasks** become the server's, folders whole. One that
//   was working and never finished is carried **parked**, so nothing starts it
//   until somebody says; the drain is meant to leave none, and the plan names
//   each. Finished ones stay behind: their lines are in the journal.
// - every project's documents, saved patches and check records.
// - **projects**: each checkout becomes a clone in the server's home
//   (`repos/<project>`), from the bundle the old home's user made beside the
//   copy (`repos/<project>.bundle`) or from the checkout where it can be read,
//   every branch of it a branch of the clone, `origin` where it pointed.
// - **settings**, by name: what the server has no value of its own for is
//   carried through the one write path, and every one written down as
//   `config_changed` without its value. What the server set itself is the
//   server's. What belongs to the machine it came from — its window, its
//   accounts, its links to other machines — stays behind, with why.
//
// **What stays behind is named, never passed over**: anything in the copy
// this does not know is listed as left, with that said.
//
// **Twice is refused**: a `home_migrated` line names the journal it carried
// (its machine, epoch and the file's sha256), and an import of the same one
// again is a blocker. Afterwards the server's journal epoch is new, so every
// device reads its streams again from a start that now has a past.

/** What happened to one setting. */
export interface SettingFate {
  key: string
  fate: 'carried' | 'theirs' | 'left'
  why: string
}

/** What happens to one task. */
export interface TaskFate {
  id: string
  /** Its folder, `projects/<project>/tasks/<folder>`, as the old home has it. */
  project: string
  folder: string
  fate: 'queued' | 'parked' | 'unfinished' | 'finished'
}

/** One project, and where its repository goes. */
export interface ProjectPlan {
  name: string
  /** Where its checkout was, as the old config says it. */
  was: string | null
  /** What the clone is made from; null where the server keeps its own, or nothing can be read. */
  source: { kind: 'bundle' | 'checkout'; path: string } | null
  /** Where its clone goes in the server's home. */
  to: string
  origin: string | null
  /** The server already has this project: its own is kept, root and all. */
  theirs: boolean
}

/** Some files carried as they are. */
export interface FilesPlan {
  what: string
  from: string
  to: string
  files: number
  bytes: number
}

/** Lines appended to a file the server keeps, each one not already there. */
export interface LinesPlan {
  what: string
  from: string
  to: string
  carried: number
  already: number
  unreadable: number
}

export interface MigratePlan {
  from: string
  home: string
  /** The machine and journal epoch it came from, as its `machine.json` says. */
  machine: { id: string; epoch: string } | null
  journal: {
    lines: number
    carried: number
    samples: Record<string, number>
    unreadable: number
    first: string | null
    last: string | null
    sha256: string
  } | null
  lines: LinesPlan[]
  files: FilesPlan[]
  tasks: TaskFate[]
  projects: ProjectPlan[]
  settings: SettingFate[]
  left: { path: string; why: string }[]
  /** What stops the import: a dry-run lists them, and the import refuses while any stand. */
  blockers: string[]
  /** What the drain should have done first, which the import does in its stead and says. */
  before: string[]
  /**
   * The tasks the import itself finishes (`finishes`): the switch's own task,
   * whose work is this import. Carried as finished — a `task_done` written as
   * the import's last line before `home_migrated` — so what waits on it starts
   * on the server, and never on the machine it left.
   */
  finishes: string[]
}

/** What the import did, beside the plan it carried out. */
export interface Migrated {
  plan: MigratePlan
  carried: { first: number; last: number } | null
  epoch: string
}

// What a home holds that never moves, and why. Anything not here and not
// carried is listed as left because this does not know it.
const STAYS: Record<string, string> = {
  'events.jsonl.db': 'the journal’s index: derived, and the server keeps its own',
  'events.jsonl.db-wal': 'the journal’s index: derived',
  'events.jsonl.db-shm': 'the journal’s index: derived',
  'events.jsonl.survey': 'derived, and safe to delete',
  accounts:
    'subscriptions and sign-ins are signed in to again on the server, never copied (design §10.5)',
  machines:
    'copies of other machines’ journals: machine links are gone, and these stay with the old home, which nothing reads any more (§8.4)',
  'machine.json': 'which machine this was; the server is its own',
  remotes: 'what other machines said of themselves: machine links end at the switch (§8.4)',
  servers: 'servers this machine is linked to, as a device: the server is not its own device',
  'lanes.json': 'lanes in this machine’s tmux; the server’s agents run in boxes on its nodes',
  models: 'which models each account said it has: the server asks its own',
  'window.json': 'this machine’s window',
  'setup-later': 'whether this machine’s window still offers the rest of setting up',
  'tade.lock': 'whoever held the old home',
  runs: 'sockets and run folders of the old window',
  'inventory.json': 'what this machine has installed; the server’s is read on the server',
  'updates.json': 'this machine’s updates',
  'web-devices.jsonl':
    'devices paired with the old away view: each links to the server with its passkey again (§8.4)',
  'web-acts.jsonl': 'what devices did through the old away view; its lines are in the journal',
  'acts.jsonl': 'acts handed between machines, which end with the machine links',
  orchestrator:
    'the old orchestrator’s conversation: the server’s orchestrator is its own conversation, told every note and the briefing',
  'conversation-read': 'what the window had read of conversations: a cache',
  'copies-read': 'what the window had read of copies: a cache',
  grok: 'a harness’s own files on this machine',
  worktrees: 'worktrees of the old checkout; their work is on branches, which the clone carries',
  'config-changes': 'a spool the old window folds into its journal',
  'task-requests': 'a spool the old window answers',
  'account-requests': 'a spool the old window answers',
  intake: 'the local intake door’s spool: the server’s integrations take requests now (§16)',
  checks: 'the old machine’s queue and slots for check runs, one suite at a time on it',
  'events.jsonl': '',
  'memory.jsonl': '',
  'attribution.jsonl': '',
  'schedules.jsonl': '',
  'config.yaml': '',
  jev: '',
  skills: '',
  extensions: '',
  projects: '',
  // The bundles a handover made of each project's checkout, read for the clone.
  repos: '',
}

// In a project's folder: what stays, and why.
const PROJECT_STAYS: Record<string, string> = {
  batch: 'the tree the old window ran its batched full checks in: derived',
  'batch-turn': 'the old window’s turn at batched checks',
  'mirror.git': 'other machines’ work in this project: derived, and machine links end',
  'checks.lock': 'the old window’s lock on its checks',
  'checks.queue': 'the old window’s queue of checks',
  'checks.running.json': 'what the old window was running',
  'checks.saving': 'the old window saving a run',
  'checks.standing.json': 'derived from the check records',
  tasks: '',
  documents: '',
  // Its commits are refs in this machine's checkout, which a copied folder would not have.
  kept: 'what removed agents had that main did not: brought back on this machine',
  saved: '',
  logs: '',
  'checks.jsonl': '',
}

// Settings that belong to the machine they were set on, by their first key.
const SETTING_STAYS: [RegExp, string][] = [
  [/^workspace\./, 'the server’s agents work in boxes on its nodes, never in this machine’s lanes'],
  // Intake grants are not: who may file from GitHub or Linear, and how far,
  // is the server's to honour now (§10.5, "intake grants become channel
  // grants"), under the same keys, so they go by the rule below like any
  // setting — the local door's `cli` and `slack` are GONE and stay with why.
  [
    /^surfaces\.(?!intake\.)/,
    'how the old machine was reached — its away view and voice — is the server’s own on tade/1 and its integrations',
  ],
  [/^accounts\./, 'a subscription is signed in to again on the server, never copied'],
  [/^(machine|remotes|hub_may)(\.|$)/, 'machine links end at the switch (§8.4)'],
]

/** Git, run to its end with a deadline: what it printed, or why it would not, in its own words. */
async function git(args: readonly string[]): Promise<string> {
  const ran = await runProgram('git', args, {
    timeoutMs: 600_000,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C' },
  })
  if (ran.code !== 0)
    throw new Error(`git ${args.join(' ')}: ${ran.stderr.trim() || `it ended with ${ran.code}`}`)
  return ran.stdout
}

/** Where a checkout's `origin` points, or null for one that has none (`git remote get-url` says so by failing). */
async function originOf(checkout: string): Promise<string | null> {
  const ran = await runProgram('git', ['-C', checkout, 'remote', 'get-url', 'origin'], {
    env: { ...process.env, LC_ALL: 'C' },
  })
  return ran.code === 0 ? ran.stdout.trim() || null : null
}

/** A line read as JSON, or undefined for one that is not: a torn or hand-made line, which is counted and left. */
function jsonOf(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch (err) {
    if (err instanceof SyntaxError) return undefined
    throw err
  }
}

/** A journal line as an event, or null for one that is not JSON, names no type or has no time. */
function eventIn(line: string): TadeEvent | null {
  const event = jsonOf(line) as TadeEvent | undefined
  if (typeof event !== 'object' || event === null) return null
  return typeof event.type === 'string' && !Number.isNaN(Date.parse(event.ts)) ? event : null
}

/** A folder's entries; none for a folder that is not there, and anything else thrown. */
async function listed(dir: string): Promise<string[]> {
  return readdir(dir).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return [] as string[]
    throw cause
  })
}

/**
 * Whether this user can read a path: no for one that is not there or that it
 * may not read — a checkout in another user's `0700` home, which is the case
 * the bundle is for — and anything else thrown.
 */
const readable = (path: string) =>
  access(path, constants.R_OK).then(
    () => true,
    (cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT' || cause.code === 'EACCES' || cause.code === 'ENOTDIR')
        return false
      throw cause
    },
  )

async function textOr(path: string): Promise<string | null> {
  return readFile(path, 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return null
    throw cause
  })
}

/** Each line of a JSONL file, read as it streams; nothing where there is no file. */
async function* linesIn(path: string): AsyncGenerator<string> {
  if (!existsSync(path)) return
  const reader = createInterface({ input: createReadStream(path), crlfDelay: Infinity })
  for await (const line of reader) if (line.trim() !== '') yield line
}

/** Every file under a folder, and how many bytes they are. */
async function weigh(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0
  let bytes = 0
  const walk = async (at: string): Promise<void> => {
    const entries = await readdir(at, { withFileTypes: true }).catch(
      (cause: NodeJS.ErrnoException) => {
        if (cause.code === 'ENOENT') return []
        throw cause
      },
    )
    for (const one of entries) {
      const path = join(at, one.name)
      if (one.isDirectory()) await walk(path)
      else if (one.isFile()) {
        files++
        bytes += (await stat(path)).size
      }
    }
  }
  await walk(dir)
  return { files, bytes }
}

/** A setting's leaves, dotted: a list is one leaf, as `writeSetting` writes one. */
export function leavesOf(raw: unknown, at = ''): [string, unknown][] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return at ? [[at, raw]] : []
  return Object.entries(raw).flatMap(([key, value]) => leavesOf(value, at ? `${at}.${key}` : key))
}

/**
 * What happens to one setting of the old home, pure: left where it belongs to
 * the machine it came from or this Tade would not read it, the server's where
 * the server already set it (`theirs`), and carried otherwise. A project the
 * server already has keeps all of its own keys.
 */
export function settingFate(
  key: string,
  value: unknown,
  server: { has: (key: string) => boolean; projects: ReadonlySet<string> },
): SettingFate {
  for (const [pattern, why] of SETTING_STAYS)
    if (pattern.test(key)) return { key, fate: 'left', why }
  const project = /^projects\.([^.]+)\./.exec(key)?.[1]
  if (project !== undefined && server.projects.has(project))
    return { key, fate: 'theirs', why: `the server has a project called ${project} of its own` }
  // A group is read whole, as a project is: half of one put under the server's own of that name
  // would change what the server's projects answer.
  const group = /^groups\.([^.]+)\./.exec(key)?.[1]
  if (group !== undefined && server.has(`groups.${group}`))
    return { key, fate: 'theirs', why: `the server has a group called ${group} of its own` }
  if (server.has(key)) return { key, fate: 'theirs', why: 'the server set it itself' }
  // A grant is read whole: one leaf of the old one — `mode`, `reply` — put
  // into one the server wrote would widen it, so a server with any grant of
  // its own keeps all of them, as a project it has keeps all of its keys.
  if (key.startsWith('surfaces.intake.') && server.has('surfaces.intake'))
    return { key, fate: 'theirs', why: 'the server has intake grants of its own' }
  // Read alone, as the server's config would read it: a key this Tade has no
  // setting for, or one it says is gone, would be a setting it ignores.
  const doc = parseDocument('{}')
  // A project's key is read beside a root, which every project has: the clone's.
  if (project !== undefined) doc.setIn(['projects', project, 'root'], '/')
  // And the group it names beside it: whether that comes too is asked of the whole plan.
  if (/^projects\.[^.]+\.group$/.test(key)) doc.setIn(['groups', String(value)], doc.createNode({}))
  doc.setIn(key.split('.'), doc.createNode(value))
  const read = parseConfig(doc.toString())
  if (!read.ok)
    return {
      key,
      fate: 'left',
      why: `the server would not read it: ${read.issues[0]?.message ?? 'refused'}`,
    }
  // A warning about a key begins with its dotted path (`unknownSays`, `GONE`).
  const ignored = read.warnings.find((one) => key.startsWith(one.split(' ')[0] ?? ' '))
  if (read.unknown.length > 0 || ignored)
    return { key, fate: 'left', why: ignored ?? 'this Tade has no such setting' }
  return { key, fate: 'carried', why: 'the server had no value of its own' }
}

/**
 * A task's fate from its file and the old journal's lines about it, pure:
 * finished where the journal says so, parked where its file does, queued where
 * it has a start nobody has made yet, and unfinished — started and never done
 * — otherwise.
 */
export function taskFate(
  file: { parked?: boolean; start?: unknown },
  lines: { done: boolean; started: boolean },
): TaskFate['fate'] {
  if (lines.done) return 'finished'
  if (file.parked === true) return 'parked'
  if (file.start !== undefined && file.start !== null && !lines.started) return 'queued'
  return 'unfinished'
}

/** A project's name, as `ConfigSchema.projects` holds it: the only kind joined onto a path here. */
export const PROJECT_NAME = /^[a-z0-9][a-z0-9-]*$/

/** Where a project's clone goes in the server's home. */
export const repoDir = (home: string, project: string) => join(home, 'repos', project)

async function machineOf(from: string): Promise<MigratePlan['machine']> {
  const text = await textOr(join(from, 'machine.json'))
  if (text === null) return null
  // One that does not read names no machine, and the record says so (`machine: null`).
  const raw = jsonOf(text) as { id?: unknown; epoch?: { id?: unknown } } | undefined
  return typeof raw?.id === 'string' && typeof raw.epoch?.id === 'string'
    ? { id: raw.id, epoch: raw.epoch.id }
    : null
}

/** Lines of `from` not already in `to`, counted. */
async function linesPlan(what: string, from: string, to: string): Promise<LinesPlan | null> {
  if (!existsSync(from)) return null
  const there = new Set<string>()
  for await (const line of linesIn(to)) there.add(line)
  let carried = 0
  let already = 0
  let unreadable = 0
  for await (const line of linesIn(from)) {
    if (jsonOf(line) === undefined) {
      unreadable++
      continue
    }
    if (there.has(line)) already++
    else carried++
  }
  return { what, from, to, carried, already, unreadable }
}

/**
 * What an import of `from` into the server's `home` would do, read and never
 * written: it works beside a running server, and is all `--dry-run` does.
 */
export async function planMigration(opts: {
  from: string
  home: string
  finishes?: readonly string[]
}): Promise<MigratePlan> {
  const { from, home } = opts
  const plan: MigratePlan = {
    from,
    home,
    machine: null,
    journal: null,
    lines: [],
    files: [],
    tasks: [],
    projects: [],
    settings: [],
    left: [],
    blockers: [],
    before: [],
    finishes: [],
  }
  if (!existsSync(join(from, 'events.jsonl')) && !existsSync(join(from, 'config.yaml'))) {
    plan.blockers.push(`${from} is not a Tade home: it has neither events.jsonl nor config.yaml`)
    return plan
  }
  const holder = await heldBy(from)
  if (holder !== null)
    plan.blockers.push(
      `${from} is held by a running Tade (pid ${holder}): migrate reads a copy, never a live home. Copy it as its own user and hand the copy over.`,
    )
  plan.machine = await machineOf(from)

  // The journal, and what it says of each task.
  const done = new Set<string>()
  const started = new Set<string>()
  /** What each task's start waits on, by full id, as its file says. */
  const waits = new Map<string, string[]>()
  const eventsPath = join(from, 'events.jsonl')
  if (existsSync(eventsPath)) {
    const hash = createHash('sha256')
    const samples: Record<string, number> = {}
    let lines = 0
    let carried = 0
    let unreadable = 0
    let first: string | null = null
    let last: string | null = null
    for await (const line of linesIn(eventsPath)) {
      hash.update(`${line}\n`)
      lines++
      const event = eventIn(line)
      if (event === null) {
        unreadable++
        continue
      }
      if (event.task && event.type === 'task_done') done.add(event.task)
      if (event.task && (event.type === 'queue_started' || event.type === 'run_started'))
        started.add(event.task)
      if (isSample(event)) {
        samples[event.type] = (samples[event.type] ?? 0) + 1
        continue
      }
      carried++
      first ??= event.ts
      last = event.ts
    }
    plan.journal = { lines, carried, samples, unreadable, first, last, sha256: hash.digest('hex') }
    // Twice is refused: the server's journal says what it already carried.
    if (existsSync(join(home, 'journal'))) {
      let before: TadeEvent[] = []
      try {
        before = await readServerJournal(home, {
          where: { types: ['home_migrated'] },
          order: 'desc',
          limit: 50,
        })
      } catch (cause) {
        plan.blockers.push(
          `the server's journal in ${home} would not read, so whether this journal was carried already cannot be told: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
      }
      const same = before.find((one) => one.detail.sha256 === plan.journal!.sha256)
      if (same)
        plan.blockers.push(
          `this journal was carried into ${home} already, at lines ${String(same.detail.first)}–${String(same.detail.last)} on ${same.ts}: an import is done once`,
        )
    }
  }

  // Lines appended to what the server keeps.
  for (const [what, file] of [
    ['notes', 'memory.jsonl'],
    ['schedules and watches', 'schedules.jsonl'],
    ['whose commits and reviews are', 'attribution.jsonl'],
    ['Jev’s findings, accounts and verdicts', join('jev', 'reviews.jsonl')],
  ] as const) {
    const one = await linesPlan(what, join(from, file), join(home, file))
    if (one) plan.lines.push(one)
  }
  for (const [what, dir] of [
    ['what Tade learned', 'skills'],
    ['the home’s own extensions', 'extensions'],
  ] as const) {
    if (!existsSync(join(from, dir))) continue
    plan.files.push({
      what,
      from: join(from, dir),
      to: join(home, dir),
      ...(await weigh(join(from, dir))),
    })
  }

  // Settings, by name.
  const fromText = await textOr(join(from, 'config.yaml'))
  const fromRaw = fromText === null ? {} : ((parseYaml(fromText) ?? {}) as Record<string, unknown>)
  const serverRaw = heldIn(join(home, 'config.yaml')) as Record<string, unknown>
  const serverLeaves = new Map(leavesOf(serverRaw))
  const serverProjects = new Set(
    Object.keys((serverRaw.projects as Record<string, unknown> | undefined) ?? {}),
  )
  for (const [key, value] of leavesOf(fromRaw)) {
    if (/^projects\.[^.]+\.root$/.test(key)) continue
    plan.settings.push(
      settingFate(key, value, {
        has: (one) =>
          serverLeaves.has(one) || [...serverLeaves.keys()].some((k) => k.startsWith(`${one}.`)),
        projects: serverProjects,
      }),
    )
  }

  // A project named into a group that does not come, and is not there, would not load.
  const groupThere = (name: string) =>
    plan.settings.some((one) => one.fate === 'carried' && one.key.startsWith(`groups.${name}.`)) ||
    [...serverLeaves.keys()].some((key) => key.startsWith(`groups.${name}.`))
  const named = new Map(leavesOf(fromRaw))
  plan.settings = plan.settings.map((one) =>
    one.fate === 'carried' &&
    /^projects\.[^.]+\.group$/.test(one.key) &&
    !groupThere(String(named.get(one.key)))
      ? { key: one.key, fate: 'left', why: 'its group does not come with it' }
      : one,
  )

  // Projects, their repositories and their records.
  const projectsDir = join(from, 'projects')
  const configured = Object.entries((fromRaw.projects as Record<string, { root?: string }>) ?? {})
  const names = new Set([...configured.map(([name]) => name), ...(await listed(projectsDir))])
  for (const name of [...names].sort()) {
    // A name is joined onto the server's paths, so it is the config's own
    // shape or nothing: the old config is read as YAML, not through its schema.
    if (!PROJECT_NAME.test(name)) {
      plan.blockers.push(
        `${JSON.stringify(name)} is not a project's name (${PROJECT_NAME}), so nothing of it is carried: rename it in the old config, or take it out`,
      )
      continue
    }
    const root = configured.find(([one]) => one === name)?.[1]?.root ?? null
    const theirs = serverProjects.has(name)
    const to = repoDir(home, name)
    const project: ProjectPlan = { name, was: root, source: null, to, origin: null, theirs }
    if (root !== null && !theirs) {
      const bundle = join(from, 'repos', `${name}.bundle`)
      const checkout = root === '~' || root.startsWith('~/') ? join(homedir(), root.slice(1)) : root
      if (existsSync(bundle)) project.source = { kind: 'bundle', path: bundle }
      else if ((await readable(join(checkout, '.git'))) || (await readable(join(checkout, 'HEAD'))))
        project.source = { kind: 'checkout', path: checkout }
      const told = await textOr(join(from, 'repos', `${name}.origin`))
      project.origin =
        told?.trim() || (project.source?.kind === 'checkout' ? await originOf(checkout) : null)
      if (project.source === null)
        plan.blockers.push(
          `${name}: neither its checkout (${root}) nor ${bundle} can be read here. Make the bundle as the old home’s user: git -C ${root} bundle create ${bundle} --all`,
        )
      else if (existsSync(to))
        plan.blockers.push(
          `${name}: ${to} is there already; move it aside, or configure projects.${name} on the server first`,
        )
    }
    if (root !== null || existsSync(join(projectsDir, name))) plan.projects.push(project)

    const dir = join(projectsDir, name)
    if (!existsSync(dir)) continue
    for (const entry of await readdir(dir)) {
      const why = PROJECT_STAYS[entry]
      if (why === undefined)
        plan.left.push({
          path: join(dir, entry),
          why: 'not known to this migration, so it was left',
        })
      else if (why !== '') plan.left.push({ path: join(dir, entry), why })
    }
    for (const sub of ['documents', 'saved', 'logs'] as const) {
      if (!existsSync(join(dir, sub))) continue
      plan.files.push({
        what: `${name}: ${sub === 'documents' ? 'documents' : sub === 'saved' ? 'saved patches' : 'check logs'}`,
        from: join(dir, sub),
        to: join(home, 'projects', name, sub),
        ...(await weigh(join(dir, sub))),
      })
    }
    const checks = await linesPlan(
      `${name}: check records`,
      join(dir, 'checks.jsonl'),
      join(home, 'projects', name, 'checks.jsonl'),
    )
    if (checks) plan.lines.push(checks)
    for (const folder of await listed(join(dir, 'tasks'))) {
      const text = await textOr(join(dir, 'tasks', folder, 'task.yaml'))
      if (text === null) continue
      let file: { id?: unknown; parked?: boolean; start?: { after?: unknown } | null }
      try {
        file = (parseYaml(text) ?? {}) as typeof file
      } catch (cause) {
        if (!(cause instanceof YAMLParseError)) throw cause
        plan.left.push({
          path: join(dir, 'tasks', folder),
          why: `its task.yaml is not YAML (${cause.message.split('\n')[0]})`,
        })
        continue
      }
      const id = typeof file.id === 'string' ? file.id : `${name}/${folder}`
      const said = taskFate(file, { done: done.has(id), started: started.has(id) })
      // The switch's own task is finished by the import that is its work.
      const finishing = said !== 'finished' && (opts.finishes ?? []).includes(id)
      const fate = finishing ? 'finished' : said
      if (finishing) plan.finishes.push(id)
      plan.tasks.push({ id, project: name, folder, fate })
      waits.set(id, waitsOf(file.start?.after, name))
      if (fate === 'unfinished')
        plan.before.push(
          `${id} was started and never finished: finish or park it before the switch (it is carried parked)`,
        )
      if (fate !== 'finished' && existsSync(join(home, 'projects', name, 'tasks', folder)))
        plan.blockers.push(
          `${id}: the server has a task of that name already, and a task name is never used twice`,
        )
    }
  }

  for (const task of opts.finishes ?? [])
    if (!plan.tasks.some((one) => one.id === task))
      plan.blockers.push(
        `${task} is not a task in ${from}, so the import cannot finish it: name the switch's task as its file says it, project/name`,
      )
  // A wait on a task carried parked holds until somebody finishes that task on
  // the server, which nothing there will do of itself: said, never left to be
  // found by a queue that never moves.
  const fateOf = new Map(plan.tasks.map((one) => [one.id, one.fate]))
  for (const task of plan.tasks) {
    if (task.fate !== 'queued' && task.fate !== 'parked') continue
    for (const on of waits.get(task.id) ?? [])
      if (fateOf.get(on) === 'unfinished')
        plan.before.push(
          `${task.id} waits on ${on}, which is carried parked, so it waits until ${on} is finished on the server: finish ${on} before the switch, or, where it is the switch's own task, have the import finish it (--finishes ${on})`,
        )
  }

  // Everything at the top of the home: carried, or left with why.
  for (const entry of (await listed(from)).sort()) {
    const why = STAYS[entry]
    if (why === '') continue
    plan.left.push({
      path: join(from, entry),
      why:
        why ??
        (/^tools-\d+\.sock$/.test(entry)
          ? 'a socket of the old window'
          : 'not known to this migration, so it was left'),
    })
  }
  return plan
}

/** Copy a folder's files where none is yet; never over one the server has. */
async function copyNew(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true, mode: 0o700 })
  await cp(from, to, {
    recursive: true,
    force: false,
    errorOnExist: false,
    preserveTimestamps: true,
  })
}

/** Append the lines of `from` that `to` does not hold, in their order. */
async function appendNew(from: string, to: string): Promise<void> {
  const there = new Set<string>()
  for await (const line of linesIn(to)) there.add(line)
  const add: string[] = []
  for await (const line of linesIn(from)) {
    // What is not a line of JSON stays behind, as the plan counted it.
    if (jsonOf(line) === undefined) continue
    if (!there.has(line)) {
      add.push(line)
      there.add(line)
    }
  }
  if (add.length === 0) return
  await mkdir(join(to, '..'), { recursive: true, mode: 0o700 })
  await appendFile(to, `${add.join('\n')}\n`, { mode: 0o600 })
}

/** A project's checkout made into a clone in the server's home, every branch of it a branch. */
async function cloneProject(project: ProjectPlan): Promise<void> {
  if (!project.source) return
  await mkdir(join(project.to, '..'), { recursive: true, mode: 0o700 })
  await git(['clone', '--quiet', '--no-local', project.source.path, project.to])
  const refs = await git([
    '-C',
    project.to,
    'for-each-ref',
    '--format=%(refname:strip=3)',
    'refs/remotes/origin/',
  ])
  const have = new Set(
    (await git(['-C', project.to, 'for-each-ref', '--format=%(refname:strip=2)', 'refs/heads/']))
      .split('\n')
      .filter(Boolean),
  )
  for (const branch of refs.split('\n').filter(Boolean)) {
    if (branch === 'HEAD' || have.has(branch)) continue
    await git(['-C', project.to, 'branch', '--no-track', branch, `refs/remotes/origin/${branch}`])
  }
  if (project.origin) await git(['-C', project.to, 'remote', 'set-url', 'origin', project.origin])
  else await git(['-C', project.to, 'remote', 'remove', 'origin'])
}

/**
 * What a task's start waits on, as full ids: a bare name is read in the
 * waiting task's own project, as the queue reads one (`checkWaits`).
 */
function waitsOf(after: unknown, project: string): string[] {
  if (!Array.isArray(after)) return []
  return after.flatMap((one) => {
    const task = (one as { task?: unknown } | null)?.task
    if (typeof task !== 'string' || task === '') return []
    return [task.includes('/') ? task : `${project}/${task}`]
  })
}

/** Park a task carried in the middle of its work, so nothing starts it until somebody says. */
async function parkCarried(path: string): Promise<void> {
  const text = await readFile(path, 'utf8')
  const doc = parseDocument(text)
  doc.set('parked', true)
  await writeFile(path, doc.toString(), { mode: 0o600 })
}

/** How many lines go to the journal at once. */
const CARRY_BATCH = 4_096

/**
 * Carry out the plan: refused while any blocker stands, and while a server
 * holds its home (`HomeBusyError`) — the switch stops it first. Everything it
 * copies is copied where nothing is; the journal's lines go last, and the
 * `home_migrated` line after them, so an import that stopped part-way is one
 * the server's backup puts right (the switch makes it first).
 */
export async function migrate(opts: {
  from: string
  home: string
  /** The switch's own task, finished by this import (`MigratePlan.finishes`). */
  finishes?: readonly string[]
  version?: string
  trouble?: (message: string) => void
}): Promise<Migrated> {
  const plan = await planMigration(opts)
  if (plan.blockers.length > 0)
    throw new Error(`nothing was imported, because:\n- ${plan.blockers.join('\n- ')}`)
  const { from, home } = opts
  const server = await Server.open({
    home,
    ...(opts.version ? { version: opts.version } : {}),
    ...(opts.trouble ? { trouble: opts.trouble } : {}),
  })
  let carried: Migrated['carried'] = null
  try {
    for (const project of plan.projects) if (!project.theirs) await cloneProject(project)
    for (const files of plan.files) await copyNew(files.from, files.to)
    for (const lines of plan.lines) await appendNew(lines.from, lines.to)
    for (const task of plan.tasks) {
      if (task.fate === 'finished') continue
      const to = join(home, 'projects', task.project, 'tasks', task.folder)
      await copyNew(join(from, 'projects', task.project, 'tasks', task.folder), to)
      if (task.fate === 'unfinished') await parkCarried(join(to, 'task.yaml'))
    }

    // Settings, through the one write path, each written down without its value.
    const configPath = join(home, 'config.yaml')
    const textBefore = await textOr(configPath)
    const fromRaw = (parseYaml((await textOr(join(from, 'config.yaml'))) ?? '') ?? {}) as Record<
      string,
      unknown
    >
    const writes: [string, unknown][] = []
    const fromLeaves = new Map(leavesOf(fromRaw))
    for (const fate of plan.settings)
      if (fate.fate === 'carried') writes.push([fate.key, fromLeaves.get(fate.key)])
    for (const project of plan.projects)
      if (!project.theirs && project.source)
        writes.push([`projects.${project.name}.root`, project.to])
    const changes: ConfigChange[] = []
    for (const [key, value] of writes) {
      const change = changeOf(heldIn(configPath), key, value, 'migrate')
      if (change === null) continue
      writeSetting(configPath, key, value as Parameters<typeof writeSetting>[2])
      changes.push(change)
    }
    const loaded = await loadConfig(configPath)
    if (!loaded.ok) {
      if (textBefore !== null) await writeFile(configPath, textBefore, { mode: 0o600 })
      throw new Error(
        `the server’s config would not load with what was carried (${loaded.issues[0]?.path}: ${loaded.issues[0]?.message}), so it was put back`,
      )
    }
    for (const change of changes)
      await server.journal.append({
        type: 'config_changed',
        actor: 'system',
        detail: { ...change },
      })

    // The journal, in its order, the samples left behind.
    let batch: TadeEvent[] = []
    const flush = async () => {
      if (batch.length === 0) return
      const made = await server.journal.carry(batch)
      carried = { first: carried?.first ?? made[0]!.seq, last: made.at(-1)!.seq }
      batch = []
    }
    for await (const line of linesIn(join(from, 'events.jsonl'))) {
      // What the plan counted as unreadable stays behind, and is in the record.
      const event = eventIn(line)
      if (event === null || isSample(event)) continue
      batch.push(event)
      if (batch.length >= CARRY_BATCH) await flush()
    }
    await flush()
    // The switch's own task, finished by the import that is its work: after
    // every line it carried, so whatever waits on it is released here and only
    // here. On the person's word — they ran the switch that names it.
    for (const task of plan.finishes)
      await server.journal.append({
        type: 'task_done',
        task,
        actor: 'system',
        detail: {
          by: 'you',
          summary: 'Finished by the switch: this machine’s Tade was imported into the server.',
        },
      })
    const count = (fate: TaskFate['fate']) => plan.tasks.filter((one) => one.fate === fate).length
    const range = carried as Migrated['carried']
    await server.journal.append({
      type: 'home_migrated',
      actor: 'system',
      detail: {
        machine: plan.machine?.id ?? null,
        epoch: plan.machine?.epoch ?? null,
        sha256: plan.journal?.sha256 ?? null,
        first: range?.first ?? null,
        last: range?.last ?? null,
        lines: plan.journal?.carried ?? 0,
        samples: plan.journal?.samples ?? {},
        unreadable: plan.journal?.unreadable ?? 0,
        appended: Object.fromEntries(plan.lines.map((one) => [one.what, one.carried])),
        files: plan.files.reduce((n, one) => n + one.files, 0),
        tasks: {
          queued: count('queued'),
          parked: count('parked') + count('unfinished'),
          finished: count('finished'),
        },
        projects: plan.projects.filter((one) => !one.theirs && one.source).map((one) => one.name),
        settings: plan.settings.filter((one) => one.fate === 'carried').map((one) => one.key),
        left: plan.left.length,
      },
    })
  } finally {
    await server.close()
  }
  // A new epoch: every device's copy of the streams was read from a journal
  // with no past, and starts again from one that has it.
  const next = await bumpEpoch(home)
  return { plan, carried, epoch: next.epoch.id }
}

/** What a handover copied, and what it left with the old home. */
export interface HandedOver {
  to: string
  files: number
  bytes: number
  bundles: { project: string; bundle: string; origin: string | null }[]
  left: { path: string; why: string }[]
}

/**
 * The old home's user's half of the switch (design §10.6: "the migration
 * reads a copy of its home, made by `tade` and handed over"): a copy of only
 * what `migrate` carries — never an account's sign-in, another machine's
 * journal or the window's own files, which stay in the old home — and a git
 * bundle of every configured project's checkout, with where its `origin`
 * pointed, because the server's user cannot read the checkout itself.
 *
 * Refused for a home a running Tade holds, whose journal is still being
 * written, unless `whileRunning` says it is a rehearsal: a copy taken while it
 * runs may end on a line cut short, which the import leaves and counts.
 */
export async function handOver(opts: {
  from: string
  to: string
  whileRunning?: boolean
}): Promise<HandedOver> {
  const { from, to } = opts
  if (!existsSync(join(from, 'events.jsonl')) && !existsSync(join(from, 'config.yaml')))
    throw new Error(`${from} is not a Tade home: it has neither events.jsonl nor config.yaml`)
  const holder = await heldBy(from)
  if (holder !== null && !opts.whileRunning)
    throw new Error(
      `${from} is held by a running Tade (pid ${holder}): stop it first, so its journal is whole, or say --while-running for a rehearsal`,
    )
  if ((await listed(to)).length > 0)
    throw new Error(`${to} has something in it already; a handover is made into an empty folder`)
  await mkdir(to, { recursive: true, mode: 0o700 })
  const done: HandedOver = { to, files: 0, bytes: 0, bundles: [], left: [] }
  const home = join(to, 'home')
  // What the import carries, and `machine.json`, which names where it came from.
  const handed = (entry: string) => STAYS[entry] === '' || entry === 'machine.json'
  for (const entry of (await readdir(from)).sort()) {
    if (!handed(entry)) {
      done.left.push({ path: join(from, entry), why: STAYS[entry] ?? 'not carried by the import' })
      continue
    }
    await cp(join(from, entry), join(home, entry), {
      recursive: true,
      preserveTimestamps: true,
      filter: (path) => {
        const inProject = path.slice(join(from, 'projects').length + 1).split('/')
        if (entry !== 'projects' || inProject.length !== 2) return true
        const why = PROJECT_STAYS[inProject[1]!]
        if (why === '') return true
        done.left.push({ path, why: why ?? 'not carried by the import' })
        return false
      },
    })
  }
  const weighed = await weigh(home)
  done.files = weighed.files
  done.bytes = weighed.bytes

  const text = await textOr(join(from, 'config.yaml'))
  const raw = text === null ? {} : ((parseYaml(text) ?? {}) as Record<string, unknown>)
  const projects = (raw.projects as Record<string, { root?: unknown }> | undefined) ?? {}
  await mkdir(join(home, 'repos'), { recursive: true, mode: 0o700 })
  for (const [project, one] of Object.entries(projects)) {
    if (!PROJECT_NAME.test(project))
      throw new Error(
        `${JSON.stringify(project)} is not a project's name (${PROJECT_NAME}), so no bundle was made of it`,
      )
    if (typeof one?.root !== 'string') continue
    const root =
      one.root === '~' || one.root.startsWith('~/') ? join(homedir(), one.root.slice(1)) : one.root
    const bundle = join(home, 'repos', `${project}.bundle`)
    await git(['-C', root, 'bundle', 'create', bundle, '--exclude=refs/tade/kept/*', '--all'])
    const origin = await originOf(root)
    if (origin)
      await writeFile(join(home, 'repos', `${project}.origin`), `${origin}\n`, { mode: 0o600 })
    done.bundles.push({ project, bundle, origin })
  }
  return done
}
