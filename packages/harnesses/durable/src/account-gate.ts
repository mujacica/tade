import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from '@earendil-works/chord/context'
import type { Models, Provider } from '@earendil-works/pi-ai'
import { lazyStream } from '@earendil-works/pi-ai/api/lazy'
import { type Conversation, defineDoc, type Harness } from '@earendil-works/pi-durable'
import {
  accountDir,
  type Carrier,
  type Config,
  ConfigSchema,
  type EnvGiven,
  envGiven,
  type Holds,
  heardTooMuch,
  holdsOf,
  linkedWho,
  linksInUse,
  mayHaveHeard,
  notSentSays,
  parseConfig,
  realFolder,
  type Sender,
  sendRefused,
} from '@tade/core'
import { identityOf } from '@tade/harnesses-core'
import { ClaudeSignIn } from './claude-sign-in.ts'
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

/** How long who is signed in is taken at its last answer. */
const WHO_MS = 24 * 60 * 60_000

export interface AccountGateOptions {
  launch: Pick<DurableLaunch, 'store' | 'account'>
  /** What its conversation is about, and whose agent it is. */
  sender: Sender
  /** Which orchestrator it is, where it is one: what it holds is what that may hear of. */
  orchestrator?: string
  /** The environment Claude Code is started under for it: which folder it sends from. */
  env: Readonly<Record<string, string | undefined>>
  now?: () => number
}

export class AccountGate {
  readonly sender: Sender
  private readonly opts: AccountGateOptions
  private readonly home: string
  private read: { text: string; config: Config } | null = null
  private sawLinks = false
  private who: { mark: string; at: number } | null = null
  private holds: () => Promise<Holds | null> = async () => null
  private note: (more: Holds) => Promise<void> = async () => {}

  constructor(opts: AccountGateOptions) {
    this.opts = opts
    this.sender = opts.sender
    // `<home>/runs/durable/<store>`, and `<home>/orchestrator/durable/<store>`.
    this.home = dirname(dirname(dirname(opts.launch.store)))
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
    const config = this.config()
    return typeof config === 'string'
      ? { projects: [], every: true }
      : holdsOf(config, orchestrator)
  }

  /** Whether links decide anything here now. What cannot be told is yes. */
  inUse(): boolean {
    const config = this.config()
    return typeof config === 'string' || linksInUse(config)
  }

  /**
   * What its commands run under, out of `env` (`core/src/given.ts`): all of it
   * but for an agent of a project with links. Read at every command, so what
   * the person allows is there at the next one.
   */
  given(env: Readonly<Record<string, string>>): EnvGiven {
    const { agentOf } = this.sender
    if (agentOf === undefined) return { env: { ...env }, held: [], whole: true }
    const config = this.config()
    // One that does not load now is taken as it last did.
    return envGiven(typeof config === 'string' ? (this.read?.config ?? null) : config, agentOf, env)
  }

  /** Why a request to `provider` may not be sent, in words that say what to do; null where it may. */
  async refused(provider: string): Promise<string | null> {
    const config = this.config()
    if (typeof config === 'string') return config
    if (!linksInUse(config)) return null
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
    const { agentOf } = this.sender
    const why = sendRefused(config, { ...holds, ...(agentOf ? { agentOf } : {}) }, carrier)
    if (why) return why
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
      ? this.somebodyElse(config, holds, carrier)
      : null
  }

  /** The config as it is on the disk now, or why nothing can be told from it. */
  private config(): Config | string {
    const path = join(this.home, 'config.yaml')
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' && !this.sawLinks)
        return ConfigSchema.parse({})
      return `Which accounts are linked could not be read: ${said(err)}. Put ${path} right first.`
    }
    if (this.read?.text === text) return this.read.config
    const parsed = parseConfig(text, path)
    if (!parsed.ok) {
      // A file that will not load and never says either word links nobody.
      if (!this.sawLinks && !/links|company/.test(text)) return ConfigSchema.parse({})
      return `Which accounts are linked could not be read: ${path} does not load. \`tade config --check\` says why.`
    }
    this.read = { text, config: parsed.config }
    this.sawLinks ||= linksInUse(parsed.config)
    return parsed.config
  }

  /**
   * Who receives it, by the folder it is sent from rather than by a name alone:
   * an account may have been given another folder since. Undefined where it is none known.
   */
  private carrier(config: Config, provider: string): Carrier | undefined {
    if (provider !== CLAUDE_CODE) return { provider }
    const dir = this.opts.env.PI_CLAUDE_CODE_CONFIG_DIR || this.opts.env.CLAUDE_CONFIG_DIR
    const named = this.opts.launch.account
    if (dir) {
      const real = realFolder(dir) ?? dir
      for (const [name, account] of Object.entries(config.accounts)) {
        if (account.kind !== 'subscription') continue
        const at = accountDir(this.home, name, account)
        if (at === dir || (realFolder(at) ?? at) === real) return name
      }
      // The own sign-in, in the folder Tade itself was started with.
      return named === null || onOwn(config, named) ? null : undefined
    }
    // No folder is the own sign-in's; an account that should have had one is none it can be.
    return named == null || onOwn(config, named) ? null : undefined
  }

  /** Why who is signed in now is not who was linked, asked once a day and again while it is not. */
  private async somebodyElse(
    config: Config,
    holds: Holds,
    account: string | null,
  ): Promise<string | null> {
    const linked = linkedWho(config, account).filter(
      ({ project }) => holds.every || holds.projects.includes(project),
    )
    if (linked.length === 0) return null
    const now = (this.opts.now ?? Date.now)()
    const other = () => linked.find(({ who }) => who !== this.who?.mark)
    if (!this.who || now - this.who.at > WHO_MS || other()) {
      this.who = null
      const env = { ...process.env, ...this.opts.env }
      const status = await new ClaudeSignIn({
        env,
        bin: env.PI_CLAUDE_CODE_COMMAND || 'claude',
        ...(env.PI_CLAUDE_CODE_CONFIG_DIR ? { configDir: env.PI_CLAUDE_CODE_CONFIG_DIR } : {}),
      }).status()
      const mark = identityOf('durable', status)
      if (mark === null)
        return `Who ${account ?? 'your own sign-in'} is signed in as could not be told${status.problem ? ` (${status.problem})` : ''}, and it is linked to one person’s sign-in. Sign it in again.`
      this.who = { mark, at: now }
    }
    const changed = other()
    return changed
      ? `${account ?? 'Your own sign-in'} is signed in as somebody else than when ${changed.when}. If that is right, confirm it with \`${changed.confirm}\`.`
      : null
  }
}

/** An API-key account's requests go out on the own sign-in: it is given no folder. */
const onOwn = (config: Config, name: string | undefined): boolean =>
  name !== undefined && config.accounts[name]?.kind === 'api-key'

const said = (err: unknown): string => (err instanceof Error ? err.message : String(err))

type Sending = (model: { provider: string }, ...rest: unknown[]) => unknown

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
  const refusal = async (model: { provider: string }) => {
    const why = await gate.refused(model.provider)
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
