import { lstat, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  AccountName,
  type AccountWrite,
  accountDir,
  accountFor,
  type Config,
  folderTrouble,
  isAccountOf,
  onOwnSignIn,
  orchestratorAccount,
  ownMovedTo,
  ownSignInName,
  ownSignInOn,
  ownSignInUses,
  ownUsesSaid,
  projectDir,
  realFolder,
  type Sender,
  seesEveryProject,
  sendRefused,
  typedHome,
} from '@tade/core'
import type { WorkerAdapter } from '@tade/harnesses-core'
import type { LaneRecord } from './registry.ts'
import { readTaskFile, setTaskAccount } from './tasks.ts'

// An account in a folder the person already has, the own sign-in's label moved
// to one, and the own sign-in turned off: the workbench's acts behind the
// Accounts page, `tade accounts` and `tade config`.
//
// **The folder is theirs**: nothing here makes, links, moves, signs out or
// removes anything in one. **No conversation is in one either** — a durable
// agent's is a store of Tade's — so a change of folder leaves none behind. What
// it would leave behind is an agent still running in the old one: one between
// turns is started again in the new, and one in a turn stops the change.

/** Who asked for a change, and their words, as its `config_changed` line says it. */
export interface Asked {
  by: string
  said: string
}

/** What these acts need of the workbench. */
export interface FolderHost {
  readonly home: string
  readonly config: Config
  /** An adapter for an account as `config` has it, made only to be asked. */
  asking(config: Config, name: string): WorkerAdapter
  lanes(): LaneRecord[]
  /** The agents working now, whether or not this window supervises them. */
  working(): Promise<LaneRecord[]>
  /** What a task's agent sends, by whose it is (`Workbench.senderOf`). */
  sender(task: string): Sender
  /** Whether one is between turns, with nothing left running past its last. */
  idle(lane: LaneRecord): boolean
  stop(task: string): Promise<void>
  /** Start one again where it left off, on the account its record now names. */
  again(lane: LaneRecord): Promise<void>
  /** Have a lane's record name another account. */
  setLaneAccount(lane: LaneRecord, name: string): Promise<void>
  /** Write these keys at once, or none of them. */
  write(writes: readonly AccountWrite[], asked?: Asked): Promise<void>
  note(detail: Record<string, unknown>): Promise<void>
}

const HARNESS = 'durable'

const count = (tasks: readonly string[], one: string, many: string) =>
  `${tasks.join(', ')} ${tasks.length === 1 ? one : many}`

/** The config with one account's folder set, or taken away. */
function withFolder(config: Config, name: string, folder: string | null): Config {
  const after = structuredClone(config)
  const account = after.accounts[name]
  if (!account) return after
  if (folder === null) delete account.folder
  else account.folder = folder
  return after
}

/**
 * Why a folder may not be given to an account now. The own sign-in's counts as
 * another account's while that is on, wherever Tade was started with it.
 */
export function folderRefused(
  config: Config,
  home: string,
  name: string,
  folder: string,
): string | null {
  const trouble = folderTrouble(config, home, name, folder)
  if (trouble) return trouble
  const own = process.env.CLAUDE_CONFIG_DIR
  if (!own || !ownSignInOn(config) || realFolder(own) !== realFolder(folder)) return null
  return `${typedHome(folder)} is the folder Tade was started with (CLAUDE_CONFIG_DIR), which is your own sign-in: turn that off first, or start Tade without it`
}

/** Give an account a folder of the person's, or with null the one Tade makes. What it did, in words. */
export async function setFolder(
  on: FolderHost,
  name: string,
  given: string | null,
  asked?: Asked,
): Promise<string> {
  const { config, home } = on
  const account = config.accounts[name]
  if (!account) throw new Error(`no account called ${name}`)
  const folder = given?.trim() || null
  if (folder === null && account.folder === undefined)
    return `${name} has no folder of its own already.`
  if (folder !== null) {
    if (account.kind === 'api-key')
      throw new Error(`${name} is paid for with an API key, which has no folder of its own`)
    if (account.kind === 'endpoint')
      throw new Error(`${name} is a custom endpoint, which has no folder of its own`)
    const refused = folderRefused(config, home, name, folder)
    if (refused) throw new Error(refused)
  }
  const after = withFolder(config, name, folder)
  const here = accountDir(home, name, account)
  const there = accountDir(home, name, after.accounts[name])
  // Only where it moves: the same folder written another way stops nobody.
  const running = here === there ? [] : (await on.working()).filter((lane) => lane.account === name)
  const busy = running.filter((lane) => !on.idle(lane)).map((lane) => lane.task)
  if (busy.length > 0)
    throw new Error(
      `${count(busy, 'is', 'are')} working in ${typedHome(here)}: change ${name}'s folder once ${busy.length === 1 ? 'its turn is' : 'their turns are'} over, or stop ${busy.length === 1 ? 'it' : 'them'} first`,
    )
  const status = await on.asking(after, name).account()
  const thinks = orchestratorAccount(config) === name
  if (here !== there && !status.signedIn && (running.length > 0 || thinks)) {
    const who = [...(thinks ? ['the orchestrator'] : []), ...running.map((lane) => lane.task)]
    throw new Error(
      `${count(who, 'runs', 'run')} as ${name}, and ${typedHome(there)} is not one ${who.length === 1 ? 'it' : 'they'} could go on in: ${status.problem ?? 'not signed in'}. Sign it in first, or move ${who.length === 1 ? 'it' : 'them'} to another account`,
    )
  }
  for (const lane of running) await on.stop(lane.task)
  try {
    await on.write([{ key: `accounts.${name}.folder`, value: folder ?? undefined }], asked)
    // Back in the one Tade makes, which is made ready as it is when one is added.
    if (folder === null) await on.asking(after, name).prepareAccount(account.share)
  } finally {
    // Whether or not the change was written: they were stopped for it.
    await againAll(on, running)
  }
  await on.note({ account: name, folder: folder ?? 'its own under Tade', by: asked?.by ?? 'you' })
  const kept = `${typedHome(here)} and its sign-in are left as they are`
  const signed = status.signedIn ? '' : ` It cannot run yet: ${status.problem ?? 'not signed in'}.`
  return `${name} runs in ${typedHome(there)}; ${kept}.${conversationsSaid(running.map((one) => one.task))}${signed}`
}

function conversationsSaid(again: readonly string[]): string {
  return again.length === 0
    ? ' Its agents’ conversations are kept by Tade and go on there.'
    : ` ${count(again, 'was', 'were')} started again there, conversation included.`
}

/** Start each again; those that did not come back are thrown together, after every one was tried. */
async function againAll(on: FolderHost, lanes: readonly LaneRecord[]): Promise<void> {
  const failed: string[] = []
  for (const lane of lanes) {
    try {
      await on.again(lane)
    } catch (err) {
      failed.push(`${lane.task} did not start again: ${(err as Error).message}`)
    }
  }
  if (failed.length > 0) throw new Error(failed.join('; '))
}

/**
 * The agents that run as one sign-in or would go back to it: working now, and
 * saved — by what their task was told, else by what they last ran as. `on` says
 * which names are that sign-in, `undefined` being the own one.
 */
async function agentsOn(
  on: FolderHost,
  theirs: (name: string | undefined) => boolean,
): Promise<{ working: LaneRecord[]; saved: string[] }> {
  const { config } = on
  const all = await on.working()
  const working = all.filter((lane) => theirs(lane.account))
  const now = new Set(all.map((lane) => lane.task))
  const lanes = new Map(
    on.lanes().flatMap((lane) => (lane.kind === 'agent' ? [[lane.task, lane] as const] : [])),
  )
  const tasks = new Set(lanes.keys())
  for (const project of Object.keys(config.projects))
    for (const folder of await taskFolders(on.home, project)) tasks.add(`${project}/${folder}`)
  const saved: string[] = []
  for (const task of [...tasks].sort()) {
    if (now.has(task)) continue
    const chosen = (await readTaskFile(on.home, task))?.account
    const lane = lanes.get(task)
    if (chosen) {
      if (theirs(isAccountOf(config, chosen, HARNESS) ? chosen : undefined)) saved.push(task)
    } else if (lane) {
      const gone = lane.account !== undefined && !isAccountOf(config, lane.account, HARNESS)
      const project = task.split('/')[0] ?? null
      if (theirs(gone ? (accountFor(config, project, HARNESS) ?? undefined) : lane.account))
        saved.push(task)
    }
  }
  return { working, saved }
}

/** Whether a name is the own sign-in, or an account that runs on it. */
const isOwn = (config: Config) => (name: string | undefined) => onOwnSignIn(config, name ?? null)

async function taskFolders(home: string, project: string): Promise<string[]> {
  return readdir(join(projectDir(home, project), 'tasks')).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return []
    throw err
  })
}

/** Have every agent on one sign-in run as `name` instead; those in a turn are left, and named. */
async function moveAgents(
  on: FolderHost,
  name: string,
  from: (name: string | undefined) => boolean,
): Promise<{ moved: number; left: string[] }> {
  const { working, saved } = await agentsOn(on, from)
  const left = working.filter((lane) => !on.idle(lane)).map((lane) => lane.task)
  // Before any is touched: one that may not go there would be stopped for nothing (`links.ts`).
  for (const task of [...saved, ...working.map((lane) => lane.task)]) {
    const why = sendRefused(on.config, on.sender(task), name)
    if (why) throw new Error(`${task} cannot go on as ${name}, so nothing was moved. ${why}`)
  }
  const lanes = new Map(on.lanes().map((lane) => [lane.task, lane] as const))
  const renamed = async (task: string) => {
    const lane = lanes.get(task)
    if (lane?.kind === 'agent') await on.setLaneAccount(lane, name)
    if ((await readTaskFile(on.home, task))?.account) await setTaskAccount(on.home, task, name)
  }
  for (const task of saved) await renamed(task)
  const again = working.filter((lane) => !left.includes(lane.task))
  for (const lane of again) {
    await on.stop(lane.task)
    await renamed(lane.task)
  }
  await againAll(on, again)
  return { moved: saved.length + again.length, left }
}

/** Why an account cannot be the one everything on the own sign-in moves to. */
async function cannotTake(on: FolderHost, config: Config, name: string): Promise<string | null> {
  if (!isAccountOf(config, name, HARNESS)) return `no account called ${name}`
  if (onOwnSignIn(config, name))
    return `${name} is paid for with an API key, which runs on your own sign-in`
  const status = await on.asking(config, name).account()
  return status.signedIn ? null : `${name} cannot take them: ${status.problem ?? 'not signed in'}`
}

/**
 * Move what the own sign-in is called to an account of that name in a folder of
 * the person's: one write, so there is never a config with both or neither, and
 * everything shown under the label names the account after it.
 */
export async function moveOwn(
  on: FolderHost,
  req: { folder: string; name?: string | null | undefined },
  asked?: Asked,
): Promise<string> {
  const { config, home } = on
  const name = (req.name ?? ownSignInName(config, HARNESS))?.trim().toLowerCase()
  if (!name) throw new Error('your own sign-in has no name to move: say what to call the account')
  const parsed = AccountName.safeParse(name)
  if (!parsed.success)
    throw new Error(`"${name}" cannot name an account: ${parsed.error.issues[0]?.message}`)
  if (config.accounts[name]) throw new Error(`there is already an account called ${name}`)
  // The mark is the person's to give, and this may be another sign-in altogether.
  if (seesEveryProject(config, null))
    throw new Error(
      `your own sign-in is marked as allowed to see every project, and that does not move with it: take the mark off first with \`tade accounts every-project default off\`, and give it to ${name} after`,
    )
  const folder = req.folder.trim()
  const trouble = folderTrouble(config, home, name, folder)
  if (trouble) throw new Error(trouble)
  const after = structuredClone(config)
  after.accounts[name] = { harness: HARNESS, kind: 'subscription', share: false, folder }
  const cannot = await cannotTake(on, after, name)
  if (cannot) throw new Error(cannot)
  await on.write(ownMovedTo(config, name, folder), asked)
  await on.note({ account: name, folder, movedFromOwn: true, by: asked?.by ?? 'you' })
  const { moved, left } = await moveAgents(on, name, (one) => one === undefined)
  const agents = moved > 0 ? `, and ${moved} agent${moved === 1 ? '' : 's'} with it` : ''
  const still =
    left.length > 0
      ? ` ${count(left, 'is', 'are')} in a turn and still on your own sign-in: move ${left.length === 1 ? 'it' : 'each'} with Account in its menu once that is over.`
      : ''
  return `${name} is an account now, in ${typedHome(folder)}: everything that ran as your own sign-in names it${agents}. ~/.claude is left as it is.${still}`
}

/**
 * Turn the own sign-in on or off as an account. Off is refused while anything
 * runs as it, each named with how to move it; `agentsTo` moves the agents first.
 * Nothing in its folder is touched, and nobody is signed out.
 */
export async function setOwnSignIn(
  on: FolderHost,
  to: boolean,
  opts: { agentsTo?: string | undefined; asked?: Asked | undefined } = {},
): Promise<string> {
  if (ownSignInOn(on.config) === to) return `Your own sign-in is ${to ? 'on' : 'off'} already.`
  if (!to) {
    const uses = ownSignInUses(on.config)
    const refuse = (more: string[]) =>
      new Error(
        `your own sign-in stays on, because this still runs as it — ${[ownUsesSaid(uses), ...more].filter(Boolean).join('; ')}`,
      )
    if (uses.length > 0 && opts.agentsTo) throw refuse([])
    if (opts.agentsTo) {
      const cannot = await cannotTake(on, on.config, opts.agentsTo)
      if (cannot) throw new Error(cannot)
      await moveAgents(on, opts.agentsTo, isOwn(on.config))
    }
    const { working, saved } = await agentsOn(on, isOwn(on.config))
    if (uses.length + working.length + saved.length > 0)
      throw refuse([
        ...(working.length > 0
          ? [`working agents ${working.map((lane) => lane.task).join(', ')}: Account in its menu`]
          : []),
        ...(saved.length > 0
          ? [
              `saved agents ${saved.join(', ')}: \`tade accounts own off --agents-to <account>\` moves them all`,
            ]
          : []),
      ])
  }
  await on.write([{ key: 'workers.own_sign_in', value: to ? undefined : false }], opts.asked)
  await on.note({ harness: HARNESS, ownSignIn: to, by: opts.asked?.by ?? 'you' })
  if (to) return 'Your own sign-in is on: it is an account agents may run as again.'
  const said = sharingSaid(on.config)
  return `Your own sign-in is off: nothing runs as it, and ~/.claude is left as it is, signed in.${said ? ` ${said}` : ''}`
}

/** What an account Tade made and shared your settings with goes on having of `~/.claude`. */
export function sharingSaid(config: Config): string | null {
  const names = Object.entries(config.accounts).flatMap(([name, one]) =>
    one.kind === 'subscription' && one.share && !one.folder ? [name] : [],
  )
  if (names.length === 0) return null
  return `${count(names, 'has no folder of its own and still links', 'have no folder of their own and still link')} its settings, CLAUDE.md, skills and plugins from ~/.claude: give it a folder to end that.`
}

/**
 * Move the agents of an account that is going to another, working and saved, so
 * none is left naming one that has gone. One in a turn stops it, before any moves.
 */
export async function agentsAway(on: FolderHost, name: string, to: string): Promise<void> {
  if (to === name) throw new Error(`${name} is the account that is going: name another`)
  const cannot = await cannotTake(on, on.config, to)
  if (cannot) throw new Error(cannot)
  const theirs = (one: string | undefined) => one === name
  const { working } = await agentsOn(on, theirs)
  const busy = working.filter((lane) => !on.idle(lane)).map((lane) => lane.task)
  if (busy.length > 0)
    throw new Error(
      `${count(busy, 'is', 'are')} in a turn as ${name}: remove it once that is over, or stop ${busy.length === 1 ? 'it' : 'them'} first`,
    )
  await moveAgents(on, to, theirs)
}

/**
 * Take away what Tade made for an account that is going. A folder of the
 * person's is left whole, signed in; one Tade made before it was given that
 * folder goes as any account's does — and where that is only a link, the link.
 */
export async function forgetFolder(on: FolderHost, name: string): Promise<void> {
  const account = on.config.accounts[name]
  const made = join(on.home, 'accounts', name)
  const own = await lstat(made).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null
    throw err
  })
  // A link there leads to something Tade did not make: never signed out.
  if (account?.kind === 'subscription' && own?.isDirectory())
    await on
      .asking(withFolder(on.config, name, null), name)
      .signOut()
      .catch((err: Error) =>
        on.note({ account: name, problem: `could not sign it out: ${err.message}` }),
      )
  await rm(made, { recursive: true, force: true })
}
