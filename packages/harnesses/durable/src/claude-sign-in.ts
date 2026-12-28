import { existsSync } from 'node:fs'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { folderMissing, realFolder, runProgram, type SignedInAs } from '@tade/core'
import {
  type AccountStatus,
  type HarnessAccount,
  type HarnessProbe,
  identityOf,
  type SignIn,
  type SignInHere,
  signInHere,
} from '@tade/harnesses-core'

// The Claude Code sign-in a durable agent on Claude runs on: asked who it is, signed in to and out
// of, and given a folder of its own for an added account. A durable agent reaches Claude through
// `claude -p` (pi-claude-code), so its accounts are Claude Code's own — `CLAUDE_CONFIG_DIR` per
// account, the token never passing through Tade.
//
// Nothing here runs an agent in Claude Code: that harness is gone. This is only the sign-in, asked
// of the `claude` program the way a person would ask it.

/** Where Claude Code keeps its settings and sign-in, unless told otherwise. */
export function defaultConfigDir(home = homedir()): string {
  return join(home, '.claude')
}

/** What of your own Claude Code a second account is given, when shared: never its sign-in. */
const SHARED = [
  'settings.json',
  'CLAUDE.md',
  'skills',
  'agents',
  'commands',
  'plugins',
  'output-styles',
  'keybindings.json',
]

/**
 * What a Claude Code session Tade itself runs in leaves in the environment, which a `claude` Tade
 * starts must not inherit: it would take itself for a child of that session. What a person
 * exported on purpose (`CLAUDE_CODE_USE_BEDROCK`, …) is left alone.
 */
const INHERITED_SESSION = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
  'CLAUDE_AGENT_SDK_VERSION',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
  'AI_AGENT',
]

export interface ClaudeSignInOptions {
  account?: HarnessAccount
  /** The folder its sign-in is in, when not the account's or the environment's: for tests. */
  configDir?: string
  /** Whose home Claude Code's own sign-in is found in: for tests. */
  home?: string
  env?: NodeJS.ProcessEnv
  /** The program: `claude` unless a test says otherwise. */
  bin?: string
  /** Where what could not be read is said. */
  onWarning?: (message: string) => void
}

/**
 * When a Claude Code sign-in runs out, as it wrote it down, or null where nothing can be read.
 * The later of the refresh token's end and the access token's — the reading Claude Code makes when
 * it warns "Your login expires". Only where the sign-in is a file: on a Mac it is in the Keychain,
 * and opening that is not Tade's to do. Only the two dates are read; the tokens are never kept.
 */
export async function signedInUntil(
  configDir: string,
  platform: NodeJS.Platform = process.platform,
): Promise<number | null> {
  if (platform === 'darwin') return null
  let text: string
  try {
    text = await readFile(join(configDir, '.credentials.json'), 'utf8')
  } catch (err) {
    // No file is no sign-in kept in one, and that is an answer; one that cannot be read is not.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  let said: unknown
  try {
    said = JSON.parse(text)
  } catch (err) {
    // Half a file — Claude Code writing it as this read it — has no dates in it.
    if (err instanceof SyntaxError) return null
    throw err
  }
  const oauth = (said as { claudeAiOauth?: Record<string, unknown> } | null)?.claudeAiOauth
  const dates = [oauth?.refreshTokenExpiresAt, oauth?.expiresAt].filter(
    (one): one is number => typeof one === 'number' && Number.isFinite(one),
  )
  return dates.length > 0 ? Math.max(...dates) : null
}

export class ClaudeSignIn {
  private readonly bin: string
  private readonly env: NodeJS.ProcessEnv
  private readonly home: string
  private readonly account: HarnessAccount | undefined
  private readonly onWarning: (message: string) => void
  /** The folder this account is kept in: the account's own, the environment's, or `~/.claude`. */
  readonly configDir: string

  constructor(opts: ClaudeSignInOptions = {}) {
    this.bin = opts.bin ?? 'claude'
    this.env = opts.env ?? process.env
    this.home = opts.home ?? homedir()
    this.account = opts.account
    this.onWarning = opts.onWarning ?? (() => {})
    this.configDir =
      opts.account?.dir ??
      opts.configDir ??
      this.env.CLAUDE_CONFIG_DIR ??
      defaultConfigDir(this.home)
  }

  /** Its version, and whether it is signed in: asked, never required of an agent on another model. */
  async probe(): Promise<HarnessProbe> {
    const said = await runProgram(this.bin, ['--version'], {
      timeoutMs: 10_000,
      env: this.accountEnv(),
    })
    if (said.code !== 0) {
      return {
        ok: false,
        version: null,
        problems: [
          said.missing
            ? `Claude Code is not installed (no ${this.bin} on the PATH)`
            : `Claude Code would not say its version: ${said.stderr.trim() || `it exited ${said.code}`}`,
        ],
      }
    }
    return { ok: true, version: /\d+\.\d+\.\d+/.exec(said.stdout)?.[0] ?? null, problems: [] }
  }

  /** Who it is signed in as, as `claude auth status` says: it reads, and asks nothing of anybody. */
  async status(): Promise<AccountStatus & { answered?: true }> {
    const none = { signedIn: false, who: null, plan: null, method: null }
    if (this.account?.kind === 'api-key') {
      return {
        ...none,
        signedIn: Boolean(this.account.key),
        method: 'api-key',
        problem: this.account.key ? null : 'this account has no API key yet',
      }
    }
    // Asked of a folder that is not there, Claude Code makes it: not asked.
    const missing = this.missing()
    if (missing) return { ...none, problem: missing }
    // Signed out, it says so and exits 1: the answer is on standard output either way.
    const ran = await runProgram(this.bin, ['auth', 'status', '--json'], {
      timeoutMs: 10_000,
      env: this.accountEnv(),
    })
    if (ran.missing) return { ...none, problem: 'Claude Code is not installed' }
    try {
      if (!ran.stdout.trim()) throw new Error(ran.stderr.trim() || `it exited ${ran.code}`)
      const said = JSON.parse(ran.stdout) as Record<string, unknown>
      const text = (key: string) => (typeof said[key] === 'string' ? (said[key] as string) : null)
      const signedIn = said.loggedIn === true
      return {
        answered: true as const,
        signedIn,
        who: text('email') ?? text('orgName'),
        plan: text('subscriptionType'),
        method: text('authMethod'),
        problem: signedIn
          ? null
          : this.account?.theirs
            ? `not signed in yet: \`tade accounts sign-in ${this.account.name}\``
            : 'not signed in yet',
        until: signedIn ? await this.signedInUntil() : null,
      }
    } catch (err) {
      return {
        ...none,
        problem: `Claude Code would not say who it is signed in as: ${(err as Error).message}`,
      }
    }
  }

  /**
   * Its own sign-in, in a terminal you can see: whatever it is given goes where Claude Code keeps
   * it — Tade never sees it. An API-key account has nothing to sign in to.
   */
  signIn(here: SignInHere = signInHere(this.env)): SignIn | null {
    if (this.account?.kind === 'api-key') return null
    return {
      launch: {
        command: this.bin,
        args: ['auth', 'login', '--claudeai'],
        env: this.ownFolder() ? { CLAUDE_CONFIG_DIR: this.configDir } : {},
      },
      how: here.browser
        ? 'Claude Code opens your browser to sign in to your Claude account. If it asks, paste the code it shows you here.'
        : 'Claude Code prints a link: open it on any device, sign in to your Claude account, and paste the code it gives you back here.',
    }
  }

  /** Why the person's own folder cannot be asked anything: it is not there. */
  missing(): string | null {
    if (!this.account?.theirs || realFolder(this.configDir) !== null) return null
    return folderMissing(this.configDir)
  }

  async signOut(): Promise<void> {
    const missing = this.missing()
    if (missing) throw new Error(missing)
    const ran = await runProgram(this.bin, ['auth', 'logout'], {
      timeoutMs: 30_000,
      env: this.accountEnv(),
    })
    if (ran.code !== 0) {
      throw new Error(ran.stderr.trim() || `claude auth logout exited ${ran.code}`)
    }
  }

  /**
   * A folder of its own, private to you, that Claude Code has been through its first run in, with
   * your own settings, skills and plugins linked in when shared. Its sign-in is its own.
   * A folder of the person's own is ready as it is, and nothing is put in it.
   */
  async prepareAccount(share: boolean): Promise<void> {
    if (!this.ownFolder() || this.account?.theirs) return
    const dir = this.configDir
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if (share) {
      const mine = defaultConfigDir(this.home)
      for (const entry of SHARED) {
        const from = join(mine, entry)
        const to = join(dir, entry)
        if (!existsSync(from) || existsSync(to)) continue
        await symlink(from, to)
      }
    }
    const state = join(dir, '.claude.json')
    if (!existsSync(state)) {
      await writeFile(state, `${JSON.stringify({ hasCompletedOnboarding: true }, null, 2)}\n`, {
        mode: 0o600,
      })
    }
  }

  /** When the sign-in runs out, or null — said, where its record is there and unreadable. */
  private signedInUntil(): Promise<number | null> {
    return signedInUntil(this.configDir).catch((err: unknown) => {
      this.onWarning(`could not read when Claude Code's sign-in runs out: ${String(err)}`)
      return null
    })
  }

  /** Whether this account has a folder of its own, rather than where Claude Code looks unasked. */
  private ownFolder(): boolean {
    return this.configDir !== defaultConfigDir(homedir())
  }

  /** What `claude` is asked in, as this account: never a key of the person's own, nor their session. */
  accountEnv(): NodeJS.ProcessEnv {
    const env = { ...this.env }
    delete env.ANTHROPIC_API_KEY
    delete env.ANTHROPIC_AUTH_TOKEN
    for (const name of INHERITED_SESSION) delete env[name]
    if (this.ownFolder()) env.CLAUDE_CONFIG_DIR = this.configDir
    return env
  }
}

/** Who the `claude` this environment starts is signed in as, as links compare it (`LinkCheck`). */
export async function signedInAs(
  env: Readonly<Record<string, string | undefined>>,
): Promise<SignedInAs> {
  const status = await new ClaudeSignIn({
    env: { ...env },
    bin: env.PI_CLAUDE_CODE_COMMAND || 'claude',
    ...(env.PI_CLAUDE_CODE_CONFIG_DIR ? { configDir: env.PI_CLAUDE_CODE_CONFIG_DIR } : {}),
  }).status()
  return { mark: identityOf('durable', status), problem: status.problem ?? null }
}
