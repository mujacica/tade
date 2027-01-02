import { LinkCheck, type SignedInAs } from './link-check.ts'
import { type Carrier, type Holds, linksInUse, NOT_SENT, outsideRefused } from './links.ts'

// The one door for everything Tade sends to a model outside the harness: the
// done-gate's own Claude Code, a judge, an answer's draft, and an extension of
// yours. The harness's requests pass
// `account-gate.ts`; both ask the same rules (`links.ts`) of the same config,
// read as it is sent (`link-check.ts`).
//
// **Each call says who receives it and which projects are in it**, and one that
// cannot say which is refused once any project has links. With none, everything
// passes, unread.
//
// **A service that is no Claude account can be linked to no project yet**, so
// nothing of a linked project is sent to one: linking is the consent, and there
// is no way to give it for a key.
//
// It holds what asks it. The registries ask it themselves (`makeJudge`,
// `makeDrafter`), so nothing built there can forget; an
// extension that sends by itself has to ask, and one that does not is stopped
// by nothing (`add-extension` says what that leaves it).

type Env = Readonly<Record<string, string | undefined>>

/** Who is about to be sent something. */
export type Receiver =
  /** Claude Code as an account, null for the own sign-in, with the environment it is started in. */
  | { claude: string | null; env: Env }
  /** Anything else, by what a person would call it: `TypeSafe, which answers for Jev`. */
  | { service: string }

/** One call out: who receives it, and the projects in it (`every` where it may be any). */
export interface Leaving extends Holds {
  to: Receiver
}

/** What makes Claude Code send on something other than the account in its folder. */
export const CLAUDE_OVERRIDES = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_FOUNDRY_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
] as const

/** Something the door did not let out. Nothing was sent. */
export class NotSent extends Error {
  constructor(why: string) {
    super(`${NOT_SENT}${why}`)
    this.name = 'NotSent'
  }
}

export interface OutsideDoorOptions {
  /** Tade's home, whose config says what is linked. */
  home: string
  /** Who Claude Code is signed in as in an environment. Without it, a link that names somebody is refused. */
  signedIn?: (env: Env) => Promise<SignedInAs>
  now?: () => number
}

/** What a caller is handed of the door: to ask, never to open. */
export type Door = Pick<OutsideDoor, 'inUse' | 'pass' | 'why'>

export class OutsideDoor {
  private readonly check: LinkCheck
  private readonly signedIn: OutsideDoorOptions['signedIn']

  constructor(opts: OutsideDoorOptions) {
    this.check = new LinkCheck(opts)
    this.signedIn = opts.signedIn
  }

  /** Whether links decide anything here now. What cannot be told is yes. */
  inUse(): boolean {
    return this.check.inUse()
  }

  /** Throws `NotSent`, saying what to do, where this may not be sent. Asked just before it is. */
  async pass(leaving: Leaving): Promise<void> {
    const why = await this.why(leaving)
    if (why) throw new NotSent(why)
  }

  /** Why this may not be sent, or null where it may. Never throws: what fails is a no. */
  async why(leaving: Leaving): Promise<string | null> {
    try {
      return await this.asked(leaving)
    } catch (err) {
      return `Whether it may be sent could not be told: ${err instanceof Error ? err.message : String(err)}.`
    }
  }

  private async asked({ to, ...holds }: Leaving): Promise<string | null> {
    const config = this.check.config()
    if (typeof config === 'string') return config
    if (!linksInUse(config)) return null
    let account: Carrier
    if ('service' in to) account = { provider: to.service, service: true }
    else {
      if (to.claude !== null && config.accounts[to.claude]?.kind === 'endpoint')
        return `${to.claude} is a custom endpoint, and this runs Claude Code, which does not. Choose a Claude account that is signed in.`
      if (to.claude !== null && config.accounts[to.claude]?.kind === 'api-key')
        return `${to.claude} is paid for with an API key, and nothing runs on its key yet. Choose a Claude account that is signed in.`
      const over = CLAUDE_OVERRIDES.find((name) => to.env[name])
      if (over)
        return `${over} is set where Tade was started, so Claude Code would send this on that and not on the account it names. Start Tade without it.`
      const found = this.check.accountIn(config, to.env.CLAUDE_CONFIG_DIR, to.claude)
      if (found === undefined)
        return `${to.claude ?? 'Your own sign-in'} is not an account Tade has in that folder, so what it may carry cannot be told. Choose its account again.`
      account = found
    }
    const why = outsideRefused(config, holds, account)
    if (why || 'service' in to) return why
    return this.check.somebodyElse(config, holds, account as string | null, async () =>
      this.signedIn
        ? this.signedIn(to.env)
        : { mark: null, problem: 'nothing here can ask who is signed in' },
    )
  }
}
