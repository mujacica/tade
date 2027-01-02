import { dirname } from 'node:path'
import type { Context } from '@earendil-works/chord/context'
import type { Models, Provider } from '@earendil-works/pi-ai'
import { lazyStream } from '@earendil-works/pi-ai/api/lazy'
import { type Conversation, defineDoc, type Harness } from '@earendil-works/pi-durable'
import {
  type Carrier,
  type Config,
  commandsEnv,
  ENDPOINT,
  type EnvGiven,
  envGiven,
  type FoldersOf,
  foldersOf,
  type Holds,
  heardTooMuch,
  holdsOf,
  LinkCheck,
  linksInUse,
  mayHaveHeard,
  modelRefused,
  notSentSays,
  otherFolders,
  type ProjectEnv,
  type Sender,
  sendRefused,
} from '@tade/core'
import { identityOf } from '@tade/harnesses-core'
import { signedInAs } from './claude-sign-in.ts'
import { endpointStatus } from './endpoint.ts'
import type { Held } from './folder-block.ts'
import type { DurableLaunch } from './launch.ts'
import { CLAUDE_CODE } from './models.ts'

// The gate every request passes on its way to a model: whether the account
// about to receive it may carry every project its conversation holds
// (`core/src/links.ts`).
//
// **One door.** The Harness is handed its `Models` through `gated`, and a turn,
// a retry and a compaction all send through that object. Nothing here asks a
// model anything.
//
// **It refuses when it cannot tell**: a config that cannot be read, a
// conversation with no record, an account that is not where it was. The one
// thing it can always tell is that nobody uses links, and then it is not there.
//
// **A refusal is the answer to the request**, not a throw: the turn ends with
// the reason, and what was said stays in the conversation for the next one.
//
// Not a box's (`boxed.ts`): what leaves there goes through its server's proxy.

/** The projects a conversation has in it, kept in its own store and only ever added to. */
const HoldsDoc = defineDoc<{ projects: string[]; every: boolean }>({
  kind: 'tade.holds',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'current',
  initial: () => ({ projects: [], every: false }),
  checkpointWhen: () => true,
})

/** Write down what a conversation is about to be told of, before it is told. Throws where it cannot. */
export async function holdsToo(root: Conversation, more: Holds, context: Context): Promise<void> {
  await root.commit(async (tx) => {
    const doc = await tx.doc(HoldsDoc, root.id)
    for (const project of more.projects)
      if (!doc.projects.includes(project)) doc.projects.push(project)
    if (more.every) doc.every = true
  }, context)
}

/** What a conversation holds, or null where nothing was ever written down. */
export async function heldBy(
  harness: Pick<Harness, 'snapshot'>,
  root: Conversation,
  context: Context,
): Promise<Holds | null> {
  const doc = await harness.snapshot(HoldsDoc, root.id, context)
  return doc ? { projects: [...doc.projects], every: doc.every } : null
}

export interface AccountGateOptions {
  launch: Pick<DurableLaunch, 'store' | 'account'> & Partial<Pick<DurableLaunch, 'endpoint'>>
  /** What its conversation is about, and whose agent it is. */
  sender: Sender
  /** Which orchestrator it is, where it is one: what it holds is what that may hear of. */
  orchestrator?: string
  /** The environment Claude Code is started under for it: which folder it sends from. */
  env: Readonly<Record<string, string | undefined>>
  now?: () => number
}

/** Tade's home, by where a store is: `<home>/runs/durable/<store>`, and `<home>/orchestrator/durable/<store>`. */
export function homeOfStore(store: string): string {
  return dirname(dirname(dirname(store)))
}

export class AccountGate {
  readonly sender: Sender
  private readonly opts: AccountGateOptions
  private readonly home: string
  private readonly check: LinkCheck
  private holds: () => Promise<Holds | null> = async () => null
  private note: (more: Holds) => Promise<void> = async () => {}

  constructor(opts: AccountGateOptions) {
    this.opts = opts
    this.sender = opts.sender
    this.home = homeOfStore(opts.launch.store)
    this.check = new LinkCheck({
      home: this.home,
      ...(opts.now ? { now: opts.now } : {}),
    })
  }

  /** The conversation whose record is read at every request, and added to. */
  watch(harness: Pick<Harness, 'snapshot'>, root: Conversation, context: Context): void {
    this.holds = () => heldBy(harness, root, context)
    this.note = (more) => holdsToo(root, more, context)
  }

  /**
   * What is written down as held before it is told anything: an orchestrator's every
   * project it may hear of, and where the config cannot be read, all there are.
   */
  holding(): Holds {
    const { orchestrator, sender } = this.opts
    if (orchestrator === undefined) return sender
    const config = this.check.config()
    return typeof config === 'string'
      ? { projects: [], every: true }
      : holdsOf(config, orchestrator)
  }

  /** Whether links decide anything here now. What cannot be told is yes. */
  inUse(): boolean {
    return this.sender.of !== undefined || this.check.inUse()
  }

  /**
   * What its commands run under, out of `env` (`core/src/given.ts`): all of it
   * but for an agent of a project with links. Read at every command, so what
   * the person allows is there at the next one.
   *
   * With `cwd`, where it works, the project's own variables go over it (`project-env.ts`), and
   * `own` says which: they are the project's, so links hold none of them back.
   */
  given(env: Readonly<Record<string, string>>, cwd?: string): EnvGiven & { own?: ProjectEnv } {
    const { agentOf } = this.sender
    if (agentOf === undefined) return { env: { ...env }, held: [], whole: true }
    const now = this.check.config()
    // One that does not load now is taken as it last did.
    const config = typeof now === 'string' ? this.check.lastRead() : now
    return cwd === undefined
      ? envGiven(config, agentOf, env)
      : commandsEnv(config, agentOf, env, cwd)
  }

  /**
   * What it is held to outside its project (`core/src/folders.ts`), or null where it is not. Read
   * at every command, as `given` is; throws where that cannot be told.
   */
  folders(of: Omit<FoldersOf, 'home' | 'project' | 'account'>): Held {
    const { agentOf: project } = this.sender
    if (project === undefined) return null
    const now = this.check.config()
    const config = typeof now === 'string' ? this.check.lastRead() : now
    if (!config) throw new Error(String(now))
    const mode = otherFolders(config, project)
    if (mode === 'off') return null
    const account = this.opts.launch.account ?? null
    return { mode, folders: foldersOf(config, { ...of, home: this.home, project, account }) }
  }

  /** Why a request to `provider`, for `model`, may not be sent, in words that say what to do; null where it may. */
  async refused(provider: string, model?: string): Promise<string | null> {
    const config = this.check.config()
    if (typeof config === 'string') return config
    // One of a company's is asked even where nothing else is: the company may be gone.
    if (!linksInUse(config) && this.sender.of === undefined) return null
    let holds: Holds | null
    try {
      holds = await this.holds()
    } catch (err) {
      return `Which projects this conversation has in it could not be read: ${said(err)}. Start a new conversation if it stays so.`
    }
    if (!holds)
      return 'Which projects this conversation has in it was never written down. Start a new conversation.'
    const carrier = this.carrier(config, provider)
    if (carrier === undefined)
      return 'The account this runs on is not one Tade has in that folder any more, so what it may carry cannot be told. Start this again, or choose its account again.'
    const { orchestrator } = this.opts
    if (orchestrator !== undefined) {
      // What it may hear of moves with the config: what is new is written down before it is
      // sent, and what was taken from it is never sent on.
      const now = holdsOf(config, orchestrator)
      const more = now.projects.filter((one) => !holds?.projects.includes(one))
      if (more.length > 0 || (now.every && !holds.every)) {
        try {
          await this.note({ projects: more, ...(now.every ? { every: true } : {}) })
        } catch (err) {
          return `Which projects this conversation has in it could not be written down: ${said(err)}.`
        }
        holds = { projects: [...holds.projects, ...more], every: holds.every || now.every === true }
      }
      const too = heardTooMuch(config, orchestrator, holds)
      if (too) return `${too} Start a new conversation.`
    }
    const { agentOf, of } = this.sender
    const why = sendRefused(
      config,
      { ...holds, ...(agentOf ? { agentOf } : {}), ...(of ? { of } : {}) },
      carrier,
    )
    if (why) return why
    // An agent runs only on the models its project links, as well as the accounts.
    if (agentOf && model && (carrier === null || typeof carrier === 'string')) {
      const unlinked = modelRefused(config, agentOf, carrier, model)
      if (unlinked) return unlinked
    }
    // Told freely here, it may have in it what its orchestrator has: written down before it is sent.
    const heard = orchestrator === undefined ? mayHaveHeard(config, this.sender, carrier) : null
    if (
      heard &&
      ((heard.every && !holds.every) ||
        heard.projects.some((project) => !holds?.projects.includes(project)))
    ) {
      try {
        await this.note(heard)
      } catch (err) {
        return `Which projects this conversation has in it could not be written down: ${said(err)}.`
      }
    }
    return carrier === null || typeof carrier === 'string'
      ? this.check.somebodyElse(config, holds, carrier, async () => {
          if (provider !== ENDPOINT || carrier === null)
            return signedInAs({ ...process.env, ...this.opts.env })
          const status = endpointStatus(this.home, carrier)
          return { mark: identityOf('durable', status), problem: status.problem }
        })
      : null
  }

  /** Who receives it (`LinkCheck.accountIn`). Undefined where it is none known. */
  private carrier(config: Config, provider: string): Carrier | undefined {
    if (provider === ENDPOINT) {
      const { account } = this.opts.launch
      return account && config.accounts[account]?.kind === 'endpoint' ? account : undefined
    }
    if (provider !== CLAUDE_CODE) return { provider }
    const dir = this.opts.env.PI_CLAUDE_CODE_CONFIG_DIR || this.opts.env.CLAUDE_CONFIG_DIR
    return this.check.accountIn(config, dir, this.opts.launch.account)
  }
}

const said = (err: unknown): string => (err instanceof Error ? err.message : String(err))

type Sending = (model: { provider: string; id?: string }, ...rest: unknown[]) => unknown

/** Answer with a stream of events, and with the finished message. */
const STREAMS: ReadonlySet<string> = new Set(['stream', 'streamSimple', 'streamDeferred'])
const ANSWERS: ReadonlySet<string> = new Set(['complete', 'completeSimple', 'fetchDeferred'])
/** Answer with something else, so a refusal is thrown. */
const OTHERS: ReadonlySet<string> = new Set(['generateImages', 'classify'])

/**
 * What is said where a start's model has no sign-in while links are in use: it
 * stays on it, because another provider is another company's machine.
 */
export function stayedSays(model: string): string {
  return `${model} has no sign-in here. It was not moved to another account or provider: sign it in, and say “go on”.`
}

/** `models`, with every request asked of `gate` just before it is sent. Null gates nothing. */
export function gated(models: Models, gate: AccountGate | null): Models {
  if (!gate) return models
  const refusal = async (model: { provider: string; id?: string }) => {
    const why = await gate.refused(model.provider, model.id)
    if (why) throw new Error(notSentSays(why))
  }
  return new Proxy(models, {
    get(target, name) {
      const value = Reflect.get(target, name, target) as unknown
      if (typeof value !== 'function') return value
      const send = value.bind(target) as Sending
      if (typeof name !== 'string') return send
      if (STREAMS.has(name))
        return (model: never, ...rest: unknown[]) =>
          lazyStream(model, async () => {
            await refusal(model)
            return send(model, ...rest) as never
          })
      if (ANSWERS.has(name))
        return async (model: never, ...rest: unknown[]) => {
          try {
            await refusal(model)
          } catch (err) {
            // Said as a provider's own failure is: the message that ends the turn.
            return lazyStream(model, () => Promise.reject(err)).result()
          }
          return send(model, ...rest)
        }
      if (OTHERS.has(name))
        return async (model: never, ...rest: unknown[]) => {
          await refusal(model)
          return send(model, ...rest)
        }
      // A provider sends with nothing in between, so one handed out cannot.
      if (name === 'getProvider')
        return (id: string) => {
          const one = target.getProvider(id)
          return one && mute(one)
        }
      if (name === 'getProviders') return () => target.getProviders().map(mute)
      return send
    },
  })
}

/** A provider to read and not to send with. */
function mute(provider: Provider): Provider {
  return new Proxy(provider, {
    get(target, name) {
      const value = Reflect.get(target, name, target) as unknown
      if (typeof value !== 'function') return value
      if (typeof name === 'string' && (STREAMS.has(name) || ANSWERS.has(name) || OTHERS.has(name)))
        return () => {
          throw new Error('a request is sent through the models it was given, never a provider')
        }
      return value.bind(target)
    },
  })
}
