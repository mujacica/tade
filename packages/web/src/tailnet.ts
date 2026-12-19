import { type RunResult, runProgram } from '@tade/core'

// The away view's https off this machine, where Tailscale is on it: the
// tailnet's own name (`<machine>.<tailnet>.ts.net`), with the certificate
// Tailscale gets for it from Let's Encrypt, served by `tailscale serve` in
// front of the loopback listener. **No device installs anything of this
// machine's** — the yellow "does not trust" bar is the `.local` door's alone,
// which is now what is used only where this is not (`surfaceOf`).
//
// **Why it is the first choice** (Amir, 19 Dec: "http without auth locally and
// tailscale for mobile/remote access"): nobody between the phone and here can
// read it — WireGuard end to end, the certificate's key on this machine — and
// nobody outside the tailnet can reach the page at all, so the pairing code and
// the passkey are a second lock rather than the only one. It needs no domain.
//
// **Who may do what does not change.** The name is put among the trusted hosts,
// which the guard already reads as a remote door: `tailscale serve` connects
// from 127.0.0.1, so the name is never this machine's own door (`ownDoor`,
// `thisMachine` — a loopback listener is this machine only at a loopback
// `Host`), and a device there pairs with the code this machine shows and logs
// in with its passkey like any other.
//
// **Only ever a mapping of its own.** `tailscale serve` keeps its mappings in
// tailscaled, past this window: one already proxying the tailnet's 443 to this
// listener is used as it is, and one proxying it anywhere else is somebody
// else's — left alone, and said, with the `.local` door used instead. Left in
// place when the window closes, it proxies to a port nothing listens on, which
// is what closing Tade means anyway (`AWAY_IS_WHILE_OPEN`).

/** How long one `tailscale` command may take before the answer is "not here". */
export const TAILNET_MS = 8_000

/** The https port on the tailnet: 443, so the link carries no port. */
export const TAILNET_PORT = 443

/** Where the Mac app keeps its command, where `tailscale` is not on the PATH. */
export const MAC_APP_CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'

export interface TailnetDeps {
  run: (
    command: string,
    args: readonly string[],
    options: { timeoutMs: number },
  ) => Promise<RunResult>
  platform: NodeJS.Platform
}

const HERE: TailnetDeps = { run: runProgram, platform: process.platform }

/** The tailnet's name this machine serves the away view at, or why it does not. */
export type Tailnet = { name: string } | { name: null; why: string }

/** What `tailscale status --json` says that is read here. */
interface Status {
  BackendState?: unknown
  Self?: { DNSName?: unknown }
  CertDomains?: unknown
}

/** What `tailscale serve status --json` says that is read here. */
interface Serving {
  TCP?: Record<string, unknown>
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: unknown }> }>
  AllowFunnel?: Record<string, unknown>
}

/**
 * The tailnet's name, served at 443 in front of `http://127.0.0.1:<port>`, or
 * why not — never throws, and every command has a deadline (`TAILNET_MS`).
 *
 * `serve: false` only looks: the mapping must already be this listener's, which
 * is what `tade web` asks while a window serves it.
 */
export async function tailnetFor(
  port: number,
  serve: boolean,
  deps: TailnetDeps = HERE,
): Promise<Tailnet> {
  const cli = await cliOf(deps)
  if (cli === null) return { name: null, why: 'Tailscale is not on this machine' }
  const status = await asked(deps, cli, ['status', '--json'])
  if (typeof status === 'string') return { name: null, why: `tailscale status: ${status}` }
  const node = status as Status
  if (node.BackendState !== 'Running') {
    return { name: null, why: 'Tailscale is not running or not signed in (`tailscale up`)' }
  }
  const name = nameOf(node)
  if (name === null) return { name: null, why: 'Tailscale says no DNS name for this machine' }
  const domains = Array.isArray(node.CertDomains) ? node.CertDomains : []
  if (!domains.some((one) => typeof one === 'string' && one.toLowerCase() === name)) {
    return {
      name: null,
      why: 'HTTPS certificates are off for this tailnet: turn on HTTPS in the Tailscale admin console, DNS page',
    }
  }
  const serving = await asked(deps, cli, ['serve', 'status', '--json'])
  if (typeof serving === 'string') return { name: null, why: `tailscale serve: ${serving}` }
  const mapped = mappingOf(serving as Serving, name, port)
  if (mapped === 'ours') return { name }
  if (mapped === 'foreign') {
    return {
      name: null,
      why: `${name}:${TAILNET_PORT} already serves something else on the tailnet, so it is left as it is`,
    }
  }
  if (!serve) return { name: null, why: 'nothing serves the away view on the tailnet yet' }
  const target = servedTo(port)
  const made = await deps.run(cli, ['serve', '--bg', '--yes', `--https=${TAILNET_PORT}`, target], {
    timeoutMs: TAILNET_MS,
  })
  if (made.code !== 0 || made.timedOut) {
    return { name: null, why: `tailscale serve could not: ${failed(made)}` }
  }
  return { name }
}

/** What this listener is proxied to: the loopback listener's IPv4 address, which is always bound. */
export function servedTo(port: number): string {
  return `http://127.0.0.1:${port}`
}

/**
 * Whether the tailnet's 443 is this listener's, nobody's, or somebody else's.
 * Anything about it but one plain proxy to us — funnelled to the internet, a
 * TCP forward, a second path — is somebody else's.
 */
export function mappingOf(
  serving: Serving,
  name: string,
  port: number,
): 'ours' | 'none' | 'foreign' {
  const at = `${name}:${TAILNET_PORT}`
  const web = serving.Web ?? {}
  const key = Object.keys(web).find((one) => one.toLowerCase() === at)
  const tcp = serving.TCP?.[String(TAILNET_PORT)] !== undefined
  if (key === undefined) return tcp ? 'foreign' : 'none'
  const handlers = web[key]?.Handlers ?? {}
  const paths = Object.keys(handlers)
  const funnel = Object.entries(serving.AllowFunnel ?? {}).some(
    ([one, on]) => one.toLowerCase() === at && on === true,
  )
  if (funnel || paths.length !== 1 || paths[0] !== '/') return 'foreign'
  return handlers['/']?.Proxy === servedTo(port) ? 'ours' : 'foreign'
}

/** This machine's tailnet name, lowercase and without the trailing dot, or null. */
function nameOf(node: Status): string | null {
  const said = node.Self?.DNSName
  if (typeof said !== 'string') return null
  const name = said.trim().toLowerCase().replace(/\.$/, '')
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name) ? name : null
}

/** The command that answers, `tailscale` first, or null where none does. */
async function cliOf(deps: TailnetDeps): Promise<string | null> {
  const tried = ['tailscale', ...(deps.platform === 'darwin' ? [MAC_APP_CLI] : [])]
  for (const cli of tried) {
    const said = await deps.run(cli, ['version'], { timeoutMs: TAILNET_MS })
    if (!said.missing && !said.timedOut && said.code === 0) return cli
  }
  return null
}

/** A command's JSON, or what went wrong in a line. */
async function asked(deps: TailnetDeps, cli: string, args: readonly string[]): Promise<unknown> {
  const said = await deps.run(cli, args, { timeoutMs: TAILNET_MS })
  if (said.code !== 0 || said.timedOut) return failed(said)
  try {
    const read: unknown = JSON.parse(said.stdout)
    return typeof read === 'object' && read !== null ? read : 'it said something that is not JSON'
  } catch (error) {
    // Only a parse is caught here; what it said goes into the reason drawn.
    if (!(error instanceof SyntaxError)) throw error
    return `it said something that is not JSON — ${error.message.slice(0, 120)}`
  }
}

function failed(said: RunResult): string {
  if (said.timedOut) return `no answer in ${TAILNET_MS / 1000} s`
  const words = (said.stderr.trim() || said.stdout.trim()).split('\n')[0] ?? ''
  return words === '' ? `exit ${said.code}` : words.slice(0, 200)
}
