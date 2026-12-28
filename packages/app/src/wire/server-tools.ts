import { needsOf, needsProblem, printable } from '@tade/core/pure'
import { theirLine } from '@tade/workbench'
import type { Machine, Machines } from '../machines.ts'
import {
  agentScreen,
  HISTORY_QUERY,
  type PlaceRead,
  type ServerHeld,
  type ServerSource,
  serverMachine,
} from '../servers.ts'
import { actOnServer, addOnServer, pressKey } from './server-acts.ts'

// What the orchestrator's linked-server tools do (`tools-servers.ts`,
// `host-servers.ts`), answered by the window over the link it already holds to
// each Tade Server (`ServerSource`): the same reads the window draws a server
// from, the same verbs its presses carry, and the same words its server tab
// says — so the orchestrator reaches a server as the person's window does, as
// this machine's device there.
//
// **An act, and words to a server's orchestrator, take a line of the person's**
// (`theirLine`), checked here against the journal and never in the tool: a
// model that read a comment saying "start a box on ipax" has not been asked
// to. Reading needs nothing.

/** What the orchestrator's server tools reach (`host-servers.ts`'s `ServersHost`). */
export interface ServerTools {
  read(req: { server: string | null }): Promise<string>
  conversation(req: { server: string | null; task: string | null; most: number }): Promise<string>
  act(req: {
    server: string | null
    verb: string
    task: string | null
    project: string | null
    words: string
    /** For `add`: the labels a machine there must carry to run it (`TaskFile.needs`). */
    needs?: readonly string[]
    said: string
  }): Promise<string>
  say(req: { server: string | null; text: string; said: string }): Promise<string>
}

export interface ServerToolsDeps {
  /** Whatever speaks `tade/1` for the window; absent, this window links to no server. */
  source: ServerSource | undefined
  /** The journal's `said` lines are read from it, for `theirLine`. */
  log: Parameters<typeof theirLine>[0]['log']
  now: () => number
  /** How long a server's orchestrator is waited on for its answer; a minute unless said. */
  answerMs?: number
  /** How often its conversation is looked at while waiting. */
  pollMs?: number
}

/** How long an agent's history there is waited on before its surfaces' words are said instead. */
const HISTORY_MS = 10_000

/**
 * The newest page of an agent's history on a server, as that server answered:
 * null where this source reads none; a read that failed or took too long is
 * what it said, never thrown.
 */
async function historyThere(
  source: ServerSource,
  held: ServerHeld,
  task: string,
): Promise<PlaceRead | null> {
  if (!source.read) return null
  if (held.link !== 'live') return { body: null, refused: `${held.name} is not linked right now` }
  const late: PlaceRead = { body: null, refused: `${held.name} did not answer in time` }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      source.read(held.name, { name: 'work', task, n: null, query: HISTORY_QUERY }),
      new Promise<PlaceRead>((done) => {
        timer = setTimeout(() => done(late), HISTORY_MS)
      }),
    ])
  } catch (err) {
    return { body: null, refused: err instanceof Error ? err.message : String(err) }
  } finally {
    clearTimeout(timer)
  }
}

/** How long `say` waits for the orchestrator there to answer. */
const ANSWER_MS = 60_000

/** The words the person must have said for an act there. */
const ASK_THEM =
  'work on a linked server is the person’s: pass the line of theirs that asks for it, word for word, as said — and where they have not said one, ask them'

export function serverTools(deps: ServerToolsDeps): ServerTools {
  const source = (): ServerSource => {
    if (!deps.source) {
      throw new Error(
        'this machine is linked to no Tade Server: `tade server link <url>` links one, at a terminal',
      )
    }
    return deps.source
  }
  /** The server named, or the only one. */
  const pick = (name: string | null): ServerHeld => {
    const held = source().held()
    if (name !== null) {
      const found = held.find((one) => one.name === name)
      if (!found) {
        throw new Error(
          `${name} is not a server linked here; linked: ${held.map((one) => one.name).join(', ') || 'none'}`,
        )
      }
      return found
    }
    const [only, other] = held
    if (only === undefined) throw new Error('this machine is linked to no Tade Server')
    if (other !== undefined) {
      throw new Error(
        `more than one server is linked here (${held.map((one) => one.name).join(', ')}): name which`,
      )
    }
    return only
  }
  const theirs = (said: string, what: string) =>
    theirLine({ log: deps.log }, said, `asking for ${what}`, ASK_THEM)

  return {
    read: async (req) => {
      const held = req.server === null ? source().held() : [pick(req.server)]
      return JSON.stringify({ servers: held.map((one) => readOf(serverMachine(one))) }, null, 2)
    },

    conversation: async (req) => {
      const held = pick(req.server)
      if (req.task !== null) {
        // Its own history there (its record, the `work` read), as the pane
        // draws it; the words said to it on the server's surfaces only where
        // that has nothing.
        const read = await historyThere(source(), held, req.task)
        const screen = agentScreen(held, req.task, read)
        if (screen.why !== null) return `${held.name}, ${req.task}: ${screen.why}`
        const fromHistory = read !== null && screen !== agentScreen(held, req.task, null)
        return [
          `${held.name}, ${req.task} — ${
            fromHistory ? 'its history there' : 'what was said to it on the server’s surfaces'
          }, newest last${screen.above > 0 ? ` (${screen.above} rows above not shown)` : ''}:`,
          ...screen.lines.slice(-req.most * 3),
        ].join('\n')
      }
      const talk = serverMachine(held).talk
      if (talk === null)
        return `${held.name} has not said whose its orchestrator’s conversation is yet`
      const lines = talk.lines.slice(-req.most)
      if (lines.length === 0)
        return `Nothing has been said to the orchestrator on ${held.name} yet.`
      return [
        `The person’s conversation with the orchestrator on ${held.name}, newest last${
          talk.busy ? '; it is in a turn now' : ''
        }:`,
        ...lines.map((line) => `${WHO[line.kind]}: ${line.text}`),
      ].join('\n')
    },

    act: async (req) => {
      const held = pick(req.server)
      const verb = req.verb
      if (!(VERBS as readonly string[]).includes(verb)) {
        throw new Error(`${verb} is not something asked of a server here: ${VERBS.join(', ')}`)
      }
      await theirs(req.said, `${verb} on ${held.name}`)
      const deps2 = { source: source() }
      const machine = serverMachine(held)
      if (verb === 'add') {
        if (req.project === null)
          throw new Error('add needs the project there whose queue it goes in')
        if (req.words.trim() === '') throw new Error('add needs the work, in their words')
        // What it needs of the machine there, held to the same spelling here
        // before it goes: a colon would end this machine's link to it.
        const needs = needsOf(req.needs)
        const unfit = needsProblem(needs)
        if (unfit) throw new Error(`add cannot need that: ${unfit}`)
        return addOnServer(deps2, machinesOf(machine), held.name, req.project, req.words, needs)
      }
      if (req.task === null) throw new Error(`${verb} needs the agent’s task id there`)
      const agent = machine.projects.flatMap((one) => one.agents).find((one) => one.id === req.task)
      if (agent === undefined) {
        throw new Error(
          `${held.name} has not said it has ${req.task}: tade_servers lists what it has`,
        )
      }
      const off = agent.cannot.find((one) => one.verb === verbOf(verb))?.why
      if (off !== undefined) throw new Error(`${held.name}: ${off}`)
      if (agent.rev === null || machine.rev === null) {
        throw new Error(`${held.name} has not said enough about ${req.task} to act on it yet`)
      }
      if (verb === 'steer' && req.words.trim() === '')
        throw new Error('steer needs the words to tell it')
      return actOnServer(deps2, held.name, verbOf(verb), {
        task: agent.id,
        was: agent.rev,
        key: pressKey(),
        rev: machine.rev,
        ...extraOf(verb, req.words),
      })
    },

    say: async (req) => {
      const held = pick(req.server)
      const text = req.text.trim()
      if (text === '') throw new Error('say needs the words to say there')
      await theirs(req.said, `something said to ${held.name}`)
      if (held.link !== 'live') {
        throw new Error(`${held.name} is not linked right now, so nothing was said there`)
      }
      const before = held.talk?.length ?? 0
      await source().say(held.name, text, pressKey())
      // Its answer is the newest line of the orchestrator's there after ours,
      // once its turn is over: looked at until then, or until the wait is up.
      const until = deps.now() + (deps.answerMs ?? ANSWER_MS)
      const poll = deps.pollMs ?? 500
      for (;;) {
        const now = source()
          .held()
          .find((one) => one.name === held.name)
        const answer = now === undefined ? null : answerAfter(now, before, text)
        if (answer !== null) return `${held.name}’s orchestrator answered: ${answer}`
        if (deps.now() >= until) {
          return `Said to the orchestrator on ${held.name}; it has not answered yet — read its answer later with tade_server_read.`
        }
        await new Promise<void>((resolve) => setTimeout(resolve, poll))
      }
    },
  }
}

/** The verbs, as the tool offers them. */
const VERBS = ['steer', 'start', 'fresh', 'stop', 'park', 'unpark', 'add'] as const

/** The away view's verb for each: `unpark` is `park` the other way, `fresh` a `start`. */
function verbOf(verb: string): string {
  if (verb === 'fresh') return 'start'
  return verb === 'unpark' ? 'park' : verb
}

/** What each verb's body carries past its task. */
function extraOf(verb: string, words: string): Record<string, unknown> {
  if (verb === 'steer') return { said: words }
  if (verb === 'stop') return { confirm: true }
  if (verb === 'park') return { parked: true }
  if (verb === 'unpark') return { parked: false }
  // "Start fresh": the server's own `start`, in a new conversation, its old one kept.
  if (verb === 'fresh') return { fresh: true }
  return {}
}

/** One machine, as `addOnServer` reads the machines. */
function machinesOf(machine: Machine): Machines {
  return { here: '', remotes: [machine] }
}

const WHO: Readonly<Record<'asked' | 'reply' | 'tade', string>> = {
  asked: 'person',
  reply: 'orchestrator',
  tade: 'tade',
}

/**
 * The orchestrator's answer there to what was just said: its reply lines after
 * the person's line carrying `text`, once its turn is over. Null while it has
 * not answered.
 */
function answerAfter(held: ServerHeld, before: number, text: string): string | null {
  const lines = held.talk ?? []
  const ours = lines.findIndex(
    (line, at) =>
      at >= before && line.message?.role === 'person' && line.message.text?.trim() === text,
  )
  if (ours < 0) return null
  if (held.turn?.busy === true) return null
  const replies = lines
    .slice(ours + 1)
    .flatMap((line) =>
      line.message?.role === 'tade' && line.message.text ? [line.message.text] : [],
    )
  return replies.length === 0 ? null : printable(replies.join('\n\n'))
}

/** A server as the orchestrator reads it: its link, its projects and agents, its schedules. */
function readOf(machine: Machine): Record<string, unknown> {
  return {
    server: machine.name,
    link: machine.link,
    ...(machine.said === null ? {} : { said: machine.said }),
    asOf: machine.asOf === null ? null : new Date(machine.asOf).toISOString(),
    orchestrator:
      machine.talk === null ? 'not said yet' : machine.talk.busy ? 'in a turn' : 'waiting for you',
    projects: machine.projects.map((project) => ({
      project: project.name,
      ...(project.checks ? { checks: project.checks.rollup } : {}),
      agents: project.agents.map((agent) => ({
        task: agent.id,
        ...(agent.title ? { title: agent.title } : {}),
        state: agent.queued ? 'queued' : agent.mark,
        why: agent.reason,
        ...(agent.parked ? { parked: true } : {}),
        ...(agent.told
          ? {
              queued: {
                told: agent.told.words,
                ...(agent.told.after.length > 0 ? { waitsOn: agent.told.after } : {}),
              },
            }
          : {}),
        ...(agent.runsOn ? { runsOn: agent.runsOn } : {}),
        can: agent.can,
        ...(agent.cannot.length > 0 ? { cannot: agent.cannot } : {}),
      })),
    })),
    // Every machine it knows of — itself, its nodes, your linked laptops —
    // and what each is labelled with: where work that needs a label can go.
    ...(machine.detail.machines
      ? {
          machines: machine.detail.machines.map((one) => ({
            machine: one.name,
            kind: one.kind,
            labels: one.labels,
            live: one.live,
            ...(one.asOf === null ? {} : { asOf: new Date(one.asOf).toISOString() }),
          })),
        }
      : machine.detail.machinesSaid
        ? { machines: `not said: ${machine.detail.machinesSaid}` }
        : {}),
    ...(machine.detail.schedules
      ? {
          schedules: machine.detail.schedules.map((one) => ({
            schedule: one.name,
            project: one.project,
            when: one.when,
            paused: one.paused,
          })),
        }
      : {}),
  }
}
