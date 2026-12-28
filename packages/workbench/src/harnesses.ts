import type { HarnessAccount, RunId, WorkerAdapter } from '@tade/harnesses-core'
import { DurableAdapter } from '@tade/harnesses-durable'

// The harnesses agents can run in, by name: the one registry every call site
// goes through, so adding a harness is an adapter and a line here — never a
// `new` somewhere that assumed there was only ever one.
//
// Today there is one: Pi Durable, Tade's own agent, for projects, chats and the
// orchestrator alike. Claude Code, Codex, Grok, OpenCode, ACP agents and pi in
// a lane were harnesses here once; an old journal line naming one still reads,
// and a config naming one is read as durable and said (`gone.ts`).

export interface HarnessOptions {
  runDir: string
  socketDir: string
  approvals: 'bypass' | 'policy'
  /** Where pi keeps its sessions, when not its own default: for tests. */
  sessionsRoot?: string
  /**
   * Type into an agent's terminal. A harness that listens nowhere else — no
   * extension inside it to send a message to — is told things this way, as a
   * person would tell it.
   */
  type?: (run: RunId, text: string) => Promise<void>
  onWarning?: (message: string) => void
  /** The account it runs as, when not the harness's own sign-in. */
  account?: HarnessAccount
  /** Whose home a harness's own sign-in is found in: for tests, so none reads yours. */
  home?: string
  /**
   * Whether Tade watches and gates what this agent does. False for the
   * orchestrator: it is Tade's own interface, and asking permission to answer
   * "where are we" is not a question anybody wants.
   */
  supervised?: boolean
  /**
   * Where each account's own models are kept (`accountModelsFile`). Absent for agents that run as
   * no account here, which are a server's in boxes.
   */
  modelsDir?: string
  /** Extra arguments appended to every launch, for tests that need a harness told something. */
  args?: string[]
  /** The environment its processes start from, when not this one's. */
  env?: NodeJS.ProcessEnv
  /** Whether letting go hands the agent host the agents whose lanes had not reached it yet. */
  handOver?: boolean
}

/**
 * How an account's adapter is filed beside its harness's own: `claude-code`
 * for the harness's own sign-in, `claude-code@work` for the account "work".
 */
export function adapterKey(harness: string, account?: string | null): string {
  return account ? `${harness}@${account}` : harness
}

/** The harness and account an adapter is filed under, read back out of its key. */
export function adapterParts(key: string): { harness: string; account: string | null } {
  const at = key.indexOf('@')
  return at === -1
    ? { harness: key, account: null }
    : { harness: key.slice(0, at), account: key.slice(at + 1) }
}

/** Where Tade keeps an API-key account's key: named so no extension's can collide with it. */
export function accountKey(name: string): string {
  return `accounts.${name}.key`
}

/**
 * The runs every harness that holds its agents itself (`held`) says it holds: null where none
 * could say, so nothing is taken for held that was never asked.
 */
export async function heldByHarnesses(
  adapters: readonly WorkerAdapter[],
): Promise<ReadonlySet<string> | null> {
  const asked = await Promise.all(
    adapters.map((adapter) => adapter.held?.() ?? Promise.resolve(null)),
  )
  const runs = asked.filter((one): one is string[] => one !== null)
  return runs.length > 0 ? new Set(runs.flat()) : null
}

export const HARNESS_ADAPTERS: Readonly<Record<string, (opts: HarnessOptions) => WorkerAdapter>> = {
  durable: (opts) => new DurableAdapter(opts),
}
