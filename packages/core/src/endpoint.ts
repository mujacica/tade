// An account that is an OpenAI-compatible server of the person's own choosing
// (`accounts.<name>.kind: endpoint`): where it is, what is sent with every
// request, and which models it has. Pure, with no `node:` import (`pure.ts`):
// the window and a browser draw it; what reads the key is `endpoint-account.ts`.
//
// **Chat completions only.** `<endpoint>/chat/completions` is asked for an
// answer and `<endpoint>/models` for what there is, which is what every server
// that says it is compatible has in common.
//
// **Its key and its headers are credentials**, a header as much as the key,
// since one is how many gateways take theirs: written in the config in plain
// sight, and nowhere else (`secrets.ts`).

/** The provider every model of one is under: `endpoint/qwen3-coder`. */
export const ENDPOINT = 'endpoint'

/** What an account is paid and signed in by. */
export const ACCOUNT_KINDS = ['subscription', 'api-key', 'endpoint'] as const
export type AccountKind = (typeof ACCOUNT_KINDS)[number]

/** Why an address is none an account can be of, or null. */
export function endpointRefused(said: string): string | null {
  const text = said.trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return 'an endpoint is a whole address, like https://llm.example.com/v1'
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    return 'an endpoint starts with https:// or http://'
  if (url.username || url.password)
    return 'an endpoint has no name or password in it: give those as its key or a header'
  if (url.search || url.hash)
    return 'an endpoint ends at its path, like /v1: what follows a ? or a # cannot be kept'
  return null
}

/** An address as it is kept: without the slash, or the path of one call, somebody pasted after it. */
export function endpointAt(said: string): string {
  return said
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(?:chat\/completions|models)$/, '')
}

const HEADER = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/

/** What a request is written with by whoever sends it, which a header of somebody's would break. */
const OURS: ReadonlySet<string> = new Set([
  'connection',
  'content-length',
  'content-type',
  'host',
  'transfer-encoding',
])

/** Why a header cannot be sent, or null. Never its value: a value is a credential. */
export function headerRefused(name: string, value: string): string | null {
  if (!HEADER.test(name)) return `"${name}" cannot name a header`
  if (OURS.has(name.toLowerCase())) return `${name} is written by what sends the request`
  // Newlines would be another header; the rest no server takes.
  if (!/^[\t\x20-\x7e\x80-\xff]*$/.test(value)) return `${name} has a character no header can carry`
  return value.trim() === '' ? `${name} has nothing in it` : null
}

/** Headers as somebody types them, `Name: value` a line. Throws what is wrong, never a value. */
export function headersIn(lines: readonly string[]): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const line of lines) {
    if (line.trim() === '') continue
    const at = line.indexOf(':')
    if (at <= 0) throw new Error('a header is written `Name: value`')
    const name = line.slice(0, at).trim()
    const value = line.slice(at + 1).trim()
    const why = headerRefused(name, value)
    if (why) throw new Error(why)
    if (Object.keys(headers).some((one) => one.toLowerCase() === name.toLowerCase()))
      throw new Error(`${name} is there twice`)
    headers[name] = value
  }
  return headers
}

/** Where one is, as a person is told: its host and port, never its path's secrets or its headers. */
export function endpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host
  } catch {
    return endpoint
  }
}

/** What an account of each kind is, in a word or two. */
export const KIND_SAID: Readonly<Record<AccountKind, string>> = {
  subscription: 'plan',
  'api-key': 'API key',
  endpoint: 'custom endpoint',
}
