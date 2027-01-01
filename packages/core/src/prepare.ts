import { z } from 'zod'

// What a new worktree needs before an agent can work in it, read out of what
// the project already says.
//
// A worktree is the files git tracks and nothing else: no `.env`, no local
// certificate, no `node_modules`. An agent started in one bare spends its
// first minutes rediscovering that and the person's first minutes answering
// it, which is the setup complaint everybody who runs agents in worktrees
// makes. So a worktree is *prepared*: the ignored files the project lists are
// brought across from its checkout, and its setup command is shown and run in
// the agent's own lane, with a deadline, before the agent starts. Its lanes also
// get a stable `PORT` of their own, picked free when the task is made and kept
// in its task file. A shared checkout gets no per-task `PORT`: its agents share
// one tree and whatever dev-server port that tree uses.
//
// Read the way the checks are read (`@tade/checks-core`'s `readChecks`): only
// what a file states about itself, and what cannot be placed is **named** in
// `unread` rather than run — so the failure is "Tade prepared less than the
// project would", never "Tade ran something the project never asked a
// worktree to run". Nothing here writes a file into the repository; what a
// person wants instead is `projects.<name>.prepare` in Tade's own config.
//
// Running the project's own install in its own worktree is not installing a
// program on the machine ("nothing installs anything", `set-up-the-machine`):
// it is the project's code, run where the agent will run it anyway, in a lane
// somebody can watch. What *would* install a program — a devcontainer's
// `sudo apt-get` — is refused by `INSTALLS_A_PROGRAM` and said.

/** How long a setup command may run before it is stopped, unless a project says. */
export const PREPARE_DEADLINE_MINUTES = 10

/** `projects.<name>.prepare`: a project's own answer, over what is read. */
export const PrepareConfigSchema = z.strictObject({
  /**
   * Ignored files to bring into a new worktree from the checkout, as
   * gitignore-style patterns, instead of the project's `.worktreeinclude`.
   * Only files git ignores are ever brought; `[]` brings none.
   */
  files: z.array(z.string().min(1)).optional(),
  /** Link them rather than copy them, so a change in one is a change in both. */
  link: z.boolean().optional(),
  /**
   * The command a new worktree runs before its agent starts, instead of what
   * is read. Empty runs nothing.
   */
  command: z.string().optional(),
  /** How long it may run, in minutes. */
  deadline_minutes: z.int().positive().optional(),
})
export type PrepareConfig = z.infer<typeof PrepareConfigSchema>

/** A setup command, as a task file keeps it: what runs, where it was read from, for how long. */
export const Setup = z.object({
  command: z.string().min(1),
  from: z.string(),
  /** Seconds, so what was decided when the task was made is what the lane is held to. */
  deadline_s: z.int().positive(),
})
export type Setup = z.infer<typeof Setup>

/**
 * How a setup ended, as `SETUP_JS` writes it beside its log the moment it
 * does (`SETUP_ENDED`): read by status, and by the window into the journal
 * (`setup_cut_short`). Written by the lane, because the lane is the only
 * thing there when it ends — the window may well be closed by then.
 *
 * `deadline` is the one that matters most: the command was stopped part way,
 * so whatever it installs may be half there and every check after it fails
 * for a reason that is not the change — and the agent starts anyway.
 */
export const SetupEnded = z.object({
  how: z.enum(['done', 'failed', 'deadline', 'skipped', 'closed', 'unstarted']),
  command: z.string(),
  deadline_s: z.number().positive(),
  /** How long it ran, in seconds. */
  ran_s: z.number().nonnegative(),
  /** When it ended, in ms since the epoch: what tells one setup's ending from another's. */
  at: z.number(),
  /** The line the lane printed about it: `stopped: it ran past 600s`. */
  said: z.string(),
})
export type SetupEnded = z.infer<typeof SetupEnded>

/** The file a setup's ending is written to, in the task's folder beside its log. */
export const SETUP_ENDED = 'setup-ended.json'

/** The endings an agent is told about before its opening instruction: all but `done`, and `closed`, which leaves no agent to tell. */
export type SetupTold = 'deadline' | 'failed' | 'skipped' | 'unstarted'

/**
 * What `SETUP_JS` exits with for each ending the agent is told about, and
 * nothing else does: the lane's shell reads it to put `endingTold` before the
 * agent's opening instruction. 75 is `EX_TEMPFAIL`; the rest follow it.
 */
export const SETUP_TOLD_EXIT: Readonly<Record<SetupTold, number>> = {
  deadline: 75,
  failed: 76,
  skipped: 77,
  unstarted: 78,
}

/** The endings told, in the order `setupLine` hands their sentences to the lane's shell. */
const TOLD = Object.keys(SETUP_TOLD_EXIT) as SetupTold[]

/** A setup's ending as the file has it; null for a file that is not one, never a throw. */
export function setupEndedFrom(text: string): SetupEnded | null {
  // `parseJsonc` never throws: a file cut off mid-write is `undefined`, and so not one.
  const parsed = SetupEnded.safeParse(parseJsonc(text))
  return parsed.success ? parsed.data : null
}

/** A deadline as a person says it: minutes from two of them, seconds below. */
export function spanOf(secs: number): string {
  if (secs < 120) return `${Math.round(secs)}s`
  const min = Math.round(secs / 60)
  return `${min} minute${min === 1 ? '' : 's'}`
}

/**
 * What is said before an agent's opening instruction when its worktree's
 * setup was stopped at its deadline. Said in the opening rather than left in
 * the log, because an agent told only where the log is did not read it: it
 * worked on a `node_modules` with 3,190 of one package's 5,060 files and took
 * the type errors that made for its own (zahlenzauber, 15 Dec 2026).
 */
export function cutShortTold(setup: Pick<Setup, 'command' | 'deadline_s'>, log: string): string {
  return `Before anything else: your worktree's setup did not finish. Tade stopped \`${setup.command}\` when it reached its deadline of ${spanOf(setup.deadline_s)}, so what it installs may be only partly there. Run \`${setup.command}\` again in your worktree and let it finish before you trust a build, a type check or a test. What it printed before it was stopped is in ${log}.`
}

/**
 * What is said before an agent's opening instruction for each way its
 * worktree's setup ended short of done (`SetupTold`): the deadline's
 * (`cutShortTold`), and a setup that failed, was skipped with ctrl+c, or could
 * not be started — each as much a reason not to trust a build as the first.
 * `why` is why one could not be started where that is known here and the log
 * was never written — a box whose run never reached it (`Workbench.readyBox`).
 */
export function endingTold(
  how: SetupTold,
  setup: Pick<Setup, 'command' | 'deadline_s'>,
  log: string,
  why?: string,
): string {
  const again = `before you trust a build, a type check or a test`
  switch (how) {
    case 'deadline':
      return cutShortTold(setup, log)
    case 'failed':
      return `Before anything else: your worktree's setup failed. \`${setup.command}\` exited with an error, so what it installs may be missing or only partly there. Read what it printed in ${log}, then run \`${setup.command}\` again in your worktree until it succeeds ${again}.`
    case 'skipped':
      return `Before anything else: your worktree's setup did not finish. It was skipped with ctrl+c while \`${setup.command}\` was running, so what it installs may be missing or only partly there. Run \`${setup.command}\` in your worktree and let it finish ${again}. What it printed before it was skipped is in ${log}.`
    case 'unstarted':
      return `Before anything else: your worktree's setup never ran. Tade could not start \`${setup.command}\`, so nothing it installs is there. ${why === undefined ? `Why is in ${log}.` : `Why: ${why}.`} Run \`${setup.command}\` in your worktree and let it finish ${again}.`
  }
}

/** The mark a task's row carries when its setup was stopped at its deadline: short, since the row is. */
export const CUT_SHORT_MARK = 'setup cut short'

/** How a setup's ending reads beside its task's state, or null where it finished and there is nothing to say. */
export function setupSaid(ended: SetupEnded): string | null {
  switch (ended.how) {
    case 'done':
      return null
    case 'deadline':
      return `setup cut short at its ${spanOf(ended.deadline_s)} deadline (${ended.command}): dependencies may be partial`
    case 'failed':
      // `said` is the lane's own line: `failed: exit 1`.
      return `setup ${ended.said} (${ended.command})`
    case 'skipped':
      return `setup skipped with ctrl+c (${ended.command})`
    case 'closed':
      return `setup stopped when its lane closed (${ended.command})`
    case 'unstarted':
      return `setup ${ended.said} (${ended.command})`
  }
}

/** What a project says a new worktree needs. */
export interface PrepareReading {
  /** Patterns naming the ignored files to bring across. */
  files: string[]
  /** Where that list came from; null where nothing named any. */
  filesFrom: string | null
  /** Link rather than copy. */
  link: boolean
  setup: Setup | null
  /** What was there and could not be taken as setup, each with why. */
  unread: string[]
}

/** The files a reading looks at, as they were found in the worktree; null where absent. */
export interface PrepareSources {
  worktreeinclude: string | null
  cursor: string | null
  /** The devcontainer file, by the path it was found at. */
  devcontainer: { path: string; text: string } | null
  packageJson: string | null
  /** Which of the lockfiles `LOCKFILES` names are there. */
  lockfiles: readonly string[]
}

/** Where a devcontainer is declared, in the order the spec looks. */
export const DEVCONTAINER_PATHS = ['.devcontainer/devcontainer.json', '.devcontainer.json']

export const CURSOR_WORKTREES = '.cursor/worktrees.json'
export const WORKTREE_INCLUDE = '.worktreeinclude'

/** A lockfile, and how its package manager installs from it without changing it. */
export const LOCKFILES: Readonly<Record<string, { manager: string; install: string }>> = {
  'pnpm-lock.yaml': { manager: 'pnpm', install: 'pnpm install --frozen-lockfile' },
  'package-lock.json': { manager: 'npm', install: 'npm ci' },
  'npm-shrinkwrap.json': { manager: 'npm', install: 'npm ci' },
  'yarn.lock': { manager: 'yarn', install: 'yarn install' },
  'bun.lock': { manager: 'bun', install: 'bun install --frozen-lockfile' },
  'bun.lockb': { manager: 'bun', install: 'bun install --frozen-lockfile' },
}

/**
 * A command that puts a program on the machine rather than preparing the
 * project: a container may, and this machine is not asked to. Exclusion only —
 * a list of verbs is safe here because all it can do is take a command away.
 */
const INSTALLS_A_PROGRAM =
  /(^|[\s;&|(])(sudo|apt|apt-get|apk|yum|dnf|pacman|brew|nix-env|snap)(\s|$)|\|\s*(ba|z|da)?sh(\s|$)/

/** What a project says, and what Tade's own config says over it, as one answer. */
export function readingOf(found: PrepareSources, configured?: PrepareConfig): PrepareReading {
  const unread: string[] = []
  const deadline = (configured?.deadline_minutes ?? PREPARE_DEADLINE_MINUTES) * 60
  const listed = found.worktreeinclude === null ? null : includeList(found.worktreeinclude)
  const files = configured?.files ?? listed ?? []
  const filesFrom =
    files.length === 0 ? null : configured?.files !== undefined ? 'Tade’s config' : WORKTREE_INCLUDE

  let setup: Setup | null = null
  if (configured?.command !== undefined) {
    const command = configured.command.trim()
    setup = command ? { command, from: 'Tade’s config', deadline_s: deadline } : null
  } else {
    for (const read of [
      () => fromCursor(found.cursor, unread),
      () => fromDevcontainer(found.devcontainer, unread),
      () => fromPackageJson(found.packageJson, found.lockfiles, unread),
    ]) {
      const one = read()
      if (one) {
        setup = { ...one, deadline_s: deadline }
        break
      }
    }
  }
  return {
    files,
    filesFrom,
    link: configured?.link ?? false,
    setup,
    unread,
  }
}

/** A gitignore-style list: one pattern a line, `#` comments and blank lines skipped. */
export function includeList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
}

type Found = { command: string; from: string } | null

/**
 * Cursor's `.cursor/worktrees.json`: `setup-worktree-unix`, else
 * `setup-worktree`, as a list of commands run in order with
 * `$ROOT_WORKTREE_PATH` naming the checkout. A string there is a script's
 * path, which says nothing about itself, so it is named rather than run.
 */
export function fromCursor(text: string | null, unread: string[]): Found {
  if (text === null) return null
  const json = parseJsonc(text)
  if (!isRecord(json)) {
    unread.push(`${CURSOR_WORKTREES}: not JSON this can read`)
    return null
  }
  const key = 'setup-worktree-unix' in json ? 'setup-worktree-unix' : 'setup-worktree'
  const value = json[key]
  if (value === undefined) return null
  if (typeof value === 'string') {
    unread.push(
      `${CURSOR_WORKTREES}: ${key} names a script (${value}), which says nothing about what it runs`,
    )
    return null
  }
  if (!Array.isArray(value) || !value.every((one) => typeof one === 'string')) {
    unread.push(`${CURSOR_WORKTREES}: ${key} is not a list of commands`)
    return null
  }
  const lines = value.map((one) => one.trim()).filter((one) => one !== '')
  return lines.length > 0
    ? { command: lines.join(' && '), from: `${CURSOR_WORKTREES} ${key}` }
    : null
}

/**
 * A devcontainer's `postCreateCommand`, where it is a command this machine can
 * run as written. It was written for a container, so three shapes are named
 * rather than run: one that interpolates `${…}` (only the container's tooling
 * can answer it), an object of named commands (they are meant to run side by
 * side, and running them in a row is a different program), and one that
 * installs a program on the machine.
 */
export function fromDevcontainer(
  found: { path: string; text: string } | null,
  unread: string[],
): Found {
  if (found === null) return null
  const json = parseJsonc(found.text)
  if (!isRecord(json)) {
    unread.push(`${found.path}: not JSON this can read`)
    return null
  }
  for (const key of ['onCreateCommand', 'updateContentCommand']) {
    if (json[key] !== undefined) {
      unread.push(`${found.path}: ${key} runs while a container is built, which this is not`)
    }
  }
  const value = json.postCreateCommand
  if (value === undefined) return null
  let command: string | null = null
  if (typeof value === 'string') command = value.trim()
  else if (Array.isArray(value) && value.every((one) => typeof one === 'string')) {
    command = value.map(shellQuote).join(' ')
  } else {
    unread.push(`${found.path}: postCreateCommand runs several commands side by side`)
    return null
  }
  if (!command) return null
  if (command.includes('${')) {
    unread.push(
      `${found.path}: postCreateCommand interpolates \${…}, which only a container’s tooling can fill in`,
    )
    return null
  }
  if (INSTALLS_A_PROGRAM.test(command)) {
    unread.push(
      `${found.path}: postCreateCommand installs a program on the machine, which a container may do and this machine is not asked to`,
    )
    return null
  }
  return { command, from: `${found.path} postCreateCommand` }
}

/**
 * The project's package manager, installing from its lockfile without
 * changing it. `packageManager` in `package.json` is what the project
 * declared, so it is believed over the lockfiles; two lockfiles of different
 * managers and no declaration is a question this cannot answer.
 */
export function fromLockfiles(
  packageJson: string | null,
  lockfiles: readonly string[],
  unread: string[],
): Found {
  if (packageJson === null) return null
  const json = parseJsonc(packageJson)
  const declared =
    isRecord(json) && typeof json.packageManager === 'string'
      ? (json.packageManager.split('@')[0] ?? '')
      : ''
  const known = lockfiles.filter((name) => LOCKFILES[name])
  if (declared) {
    const lock = known.find((name) => LOCKFILES[name]?.manager === declared)
    if (lock)
      return { command: LOCKFILES[lock]!.install, from: `package.json packageManager and ${lock}` }
    if (known.length === 0) return null
    unread.push(
      `package.json declares ${declared}, and there is no ${declared} lockfile to install from`,
    )
    return null
  }
  const managers = [...new Set(known.map((name) => LOCKFILES[name]!.manager))].sort()
  if (managers.length > 1) {
    unread.push(`lockfiles for ${managers.join(' and ')} and no packageManager to say which`)
    return null
  }
  const lock = known[0]
  return lock ? { command: LOCKFILES[lock]!.install, from: lock } : null
}

/**
 * What `package.json` says a fresh tree needs: the install its lockfile reads
 * as (`fromLockfiles`), then its own `setup` script, run by the package
 * manager the project uses — npm where nothing says which. A script named
 * `setup` is the project saying how a clone is made ready (agewright fetches
 * its pinned checker and hook into ignored folders that way), and a tree
 * without it fails every check for a reason that is not the change. Named
 * rather than run: one that installs a program on the machine, and one where
 * which manager installs is itself the question `fromLockfiles` could not
 * answer.
 */
export function fromPackageJson(
  packageJson: string | null,
  lockfiles: readonly string[],
  unread: string[],
): Found {
  const install = fromLockfiles(packageJson, lockfiles, unread)
  const json = packageJson === null ? undefined : parseJsonc(packageJson)
  const scripts = isRecord(json) && isRecord(json.scripts) ? json.scripts : {}
  const script = typeof scripts.setup === 'string' ? scripts.setup.trim() : ''
  if (!script) return install
  if (INSTALLS_A_PROGRAM.test(script)) {
    unread.push(
      'package.json scripts.setup installs a program on the machine, which this machine is not asked to',
    )
    return install
  }
  const known = lockfiles.filter((name) => LOCKFILES[name])
  if (!install && known.length > 0) {
    unread.push(
      'package.json scripts.setup: not run, since which package manager installs is not settled',
    )
    return null
  }
  const declared =
    isRecord(json) && typeof json.packageManager === 'string'
      ? json.packageManager.split('@')[0]
      : ''
  // Only a manager this knows goes into the command: the field is any text.
  const managers = new Set(Object.values(LOCKFILES).map((one) => one.manager))
  if (declared && !managers.has(declared)) {
    unread.push(
      `package.json scripts.setup: not run, since ${declared} is no package manager this knows`,
    )
    return install
  }
  const manager = declared || (known[0] ? LOCKFILES[known[0]]!.manager : 'npm')
  const run = `${manager} run setup`
  return install
    ? {
        command: `${install.command} && ${run}`,
        from: `${install.from} and package.json scripts.setup`,
      }
    : { command: run, from: 'package.json scripts.setup' }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * JSON with comments and trailing commas, which is what devcontainer and
 * Cursor files are. Never throws: what will not parse is `undefined`.
 */
export function parseJsonc(text: string): unknown {
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (c === '"') {
      // A string, copied whole, escapes and all.
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      out += text.slice(i, j + 1)
      i = j + 1
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
    } else {
      out += c
      i++
    }
  }
  try {
    return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
  } catch {
    return undefined
  }
}

/** One argument for `sh`, quoted so it means exactly itself. */
export function shellQuote(arg: string): string {
  return /^[A-Za-z0-9_./:=@%+-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`
}

/**
 * What runs the setup, in Node, between the lane's shell and the agent.
 *
 * Node rather than `sh` because a deadline has to stop the whole of what the
 * command started — an install is a tree of processes — and the only portable
 * way to give it a group of its own is `setsid`, which a shell without job
 * control cannot do and macOS has no command for. The command runs detached,
 * so the group is its own and `kill(-pid)` reaches all of it; ctrl+c in the
 * lane stops it and the agent starts anyway. Everything it prints goes to the
 * lane and to the log, so the agent can read afterwards what the person saw.
 * How it ended is written beside the log as `SetupEnded` (`SETUP_ENDED`),
 * before it exits. It exits 0 where the setup was done, and otherwise the
 * ending's `SETUP_TOLD_EXIT`, so the lane's shell can say so in the opening: a
 * setup that failed, was skipped or was cut short is a fact the agent is told,
 * never a reason it does not start.
 *
 * Windows has no groups and no `exec`, so there (`held`) the command runs under what ends with all
 * it started, and the agent is started from here once the setup is over, in the lane's terminal.
 * Neither outlives this process: Node ends what it did not detach.
 */
const SETUP_JS = `
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const held = null
const [command, from, secs, log, endedAt, root, ...line] = process.argv.slice(1)
const out = fs.createWriteStream(log)
const told = ${JSON.stringify(SETUP_TOLD_EXIT)}
const say = (s) => { process.stdout.write(s); out.write(s) }
try { fs.rmSync(endedAt, { force: true }) } catch (err) { say('could not clear how the last setup ended, ' + endedAt + ': ' + err.message + '\\n') }
say('\\x1b[1mPreparing this worktree before the agent starts\\x1b[0m, as ' + from + ' says (up to ' + (secs >= 120 ? Math.round(secs / 60) + ' min' : secs + 's') + ', ctrl+c skips it):\\n$ ' + command + '\\n\\n')
const began = Date.now()
let why = ''
let how = ''
let ended = false
const finish = (end, kind) => {
  if (ended) return
  ended = true
  clearTimeout(timer)
  say('\\n' + end + '; the agent starts now.\\n')
  const at = Date.now()
  try { fs.writeFileSync(endedAt, JSON.stringify({ how: kind, command, deadline_s: Number(secs), ran_s: Math.round((at - began) / 1000), at, said: end }) + '\\n') } catch (err) { say('could not write down how it ended, ' + endedAt + ': ' + err.message + '\\n') }
  out.end(() => held && kind !== 'closed' ? agent(held.told[kind]) : process.exit(told[kind] ?? 0))
}
const agent = (note) => {
  const [program, ...args] = line
  if (note && held.opening) args.push(note + args.pop())
  const ran = spawn(program, args, { stdio: 'inherit' })
  ran.on('error', (err) => { process.stderr.write('could not start the agent: ' + err.message + '\\n'); process.exit(1) })
  ran.on('exit', (code) => process.exit(code ?? 1))
}
const given = null
const own = given ? Object.fromEntries(given.names.flatMap((name) => process.env[name] === undefined ? [] : [[name, process.env[name]]])) : process.env
const [shell, args, apart] = held ? [held.file, held.args, { windowsHide: true }] : ['/bin/sh', ['-c'], { detached: true }]
const child = spawn(shell, [...args, command], { ...apart, stdio: ['ignore', 'pipe', 'pipe'], env: { ...own, ...(given && given.path !== null ? { PATH: given.path } : {}), ROOT_WORKTREE_PATH: root } })
for (const stream of [child.stdout, child.stderr]) stream.on('data', (b) => { if (held && ended) return; process.stdout.write(b); out.write(b) })
const stop = (reason, kind) => {
  if (why || ended) return
  why = reason
  how = kind
  if (held) return child.kill()
  try { process.kill(-child.pid, 'SIGTERM') } catch {}
  setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL') } catch {} }, 5000).unref()
}
const timer = setTimeout(() => stop('stopped: it ran past ' + secs + 's', 'deadline'), secs * 1000)
process.on('SIGINT', () => stop('skipped with ctrl+c', 'skipped'))
process.on('SIGHUP', () => stop('stopped: the lane closed', 'closed'))
child.on('error', (err) => finish('could not start it: ' + err.message, 'unstarted'))
child.on('exit', (code, signal) => {
  const over = () => finish(why || (code === 0 ? 'done' : 'failed: ' + (signal ? 'killed by ' + signal : 'exit ' + code)), how || (code === 0 ? 'done' : 'failed'))
  if (!held) return over()
  // This process goes on as the agent's: its last words first, but never waiting on what it left running.
  child.once('close', over)
  setTimeout(over, 1000)
})
`

/** What a linked project's setup runs under (`setupLine`). */
export interface SetupGiven {
  names: readonly string[]
  path: string | null
}

/**
 * The line an agent's lane is launched with when its worktree has a setup
 * command to run first: the setup, under `SETUP_JS`, and then the agent's own
 * line by `exec`, so the agent is the lane's process exactly as it would have
 * been. Said once, like an opening instruction, and written down nowhere —
 * the lane's spec stays the agent's own line, so putting it back never
 * prepares the worktree twice.
 *
 * Where the setup ended short of done — stopped at its deadline, failed,
 * skipped, never started (`SetupTold`) — and the line ends in the agent's
 * opening instruction (`opening`), that ending's `endingTold` is put before
 * the instruction, so the agent's first words say its dependencies may be
 * missing or half installed. Decided in the lane, after the setup, because
 * only then is it known — the opening was composed before the setup began.
 */
export function setupLine(opts: {
  setup: Setup
  /** Where what it printed, and how it ended, is written. */
  log: string
  /** Where how it ended is written, as `SetupEnded`. */
  ended: string
  /** The project's checkout, as `$ROOT_WORKTREE_PATH`. */
  root: string
  /** The Node that runs Tade. */
  node: string
  /**
   * On Windows, what the setup command is the last argument of: a shell, in a job that ends with
   * it (`inJob`). Handed in, because finding either asks the machine and this file does not.
   */
  held?: { file: string; args: readonly string[] }
  /**
   * The variables it runs under, by name, and its `PATH`, where the project
   * says which (`given.ts`): all the lane has otherwise. Names and never
   * values, because a command line is there for anybody to read.
   */
  given?: SetupGiven
  line: { command: string; args: readonly string[] }
  /** Whether the line's last argument is the agent's opening instruction. */
  opening?: boolean
}): { command: string; args: string[] } {
  const js = SETUP_JS.replace('const given = null', () =>
    opts.given ? `const given = ${JSON.stringify(opts.given)}` : 'const given = null',
  )
  const setup = [
    opts.setup.command,
    opts.setup.from,
    String(opts.setup.deadline_s),
    opts.log,
    opts.ended,
    opts.root,
  ]
  const told = TOLD.map((how) => `${endingTold(how, opts.setup, opts.log)}\n\n`)
  if (opts.held) {
    const held = {
      ...opts.held,
      told: Object.fromEntries(TOLD.map((how, i) => [how, told[i]])),
      opening: opts.opening ?? false,
    }
    return {
      command: opts.node,
      args: [
        '-e',
        js.replace('const held = null', () => `const held = ${JSON.stringify(held)}`),
        ...setup,
        opts.line.command,
        ...opts.line.args,
      ],
    }
  }
  // `trap : INT` so ctrl+c reaches the setup and not the shell that will become
  // the agent; a handler rather than an ignore, because an ignored signal stays
  // ignored across `exec` and the agent would never hear ctrl+c again. The
  // `for` rebuilds the arguments with the last one told first: its list is
  // expanded once, before the `set --` inside it empties them. Each ending's
  // sentence is an argument, from `$9`, in `TOLD`'s order; any other exit says nothing.
  const which = TOLD.map((how, i) => `${SETUP_TOLD_EXIT[how]}) note=\${${9 + i}};;`).join(' ')
  const script = [
    `trap : INT; "$1" -e "$2" "$3" "$4" "$5" "$6" "$7" "$8"; s=$?; trap - INT`,
    `note=; case $s in ${which} esac; shift ${8 + TOLD.length}; told=$1; shift`,
    `if [ -n "$note" ] && [ "$told" = 1 ]; then n=$#; i=0; for a do i=$((i+1)); if [ "$i" = 1 ]; then set --; fi; if [ "$i" = "$n" ]; then a="$note$a"; fi; set -- "$@" "$a"; done; fi`,
    'exec "$@"',
  ].join('\n')
  return {
    command: '/bin/sh',
    args: [
      '-c',
      script,
      'tade-prepare',
      opts.node,
      js,
      ...setup,
      ...told,
      opts.opening ? '1' : '0',
      opts.line.command,
      ...opts.line.args,
    ],
  }
}
