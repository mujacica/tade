import { CLAUDE_CODE, OPENAI_CODEX } from './models.ts'

// Which account and plan a durable agent runs on, in the words its lane's status line says them:
// the Claude Code sign-in it borrows (`claude auth status --json`, under the lane's own
// `CLAUDE_CONFIG_DIR`), or pi's ChatGPT sign-in for a Codex model (`auth.json`'s `openai-codex`,
// whose token says its plan). Read once a lane, and again when it moves model.
//
// Pure: what was read is handed in. Nothing here holds or shows a token — the plan and the
// address are read out of one and the rest is dropped. What could not be read is said as such
// (`could not tell`), never drawn as a sign-in that is not there.

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null

/** JSON read, or why not: a look that failed is never "nothing there". */
function parsed(said: string): { ok: true; value: unknown } | { ok: false; why: string } {
  try {
    return { ok: true, value: JSON.parse(said) }
  } catch (err) {
    return { ok: false, why: (err as Error).message }
  }
}

/** What Claude Code said about its sign-in, as `claude auth status --json` prints it. */
export function claudeAccount(stdout: string, name: string | null): string {
  const read = parsed(stdout.slice(Math.max(0, stdout.indexOf('{'))))
  if (!read.ok || !isObject(read.value)) return 'Claude · could not tell which account'
  const said = read.value
  if (said.loggedIn !== true) return 'Claude · not signed in'
  const plan = text(said.subscriptionType)
  const who = text(said.email) ?? text(said.orgName)
  return words('Claude', plan, who, name)
}

/** What pi's `auth.json` says of its ChatGPT sign-in: the plan and the address in its token. */
export function codexAccount(auth: string): string {
  const read = parsed(auth)
  if (!read.ok || !isObject(read.value)) return 'ChatGPT · could not tell which account'
  const entry = read.value[OPENAI_CODEX]
  const token = isObject(entry) ? text(entry.access) : null
  if (!token) return 'ChatGPT · not signed in'
  const claims = claimsOf(token)
  const at = (key: string) =>
    isObject(claims?.[key]) ? (claims[key] as Record<string, unknown>) : null
  return words(
    'ChatGPT',
    text(at('https://api.openai.com/auth')?.chatgpt_plan_type),
    text(at('https://api.openai.com/profile')?.email) ?? text(claims?.email),
    null,
  )
}

/** A JWT's claims, read and never checked: what it says of itself is all a status line needs. */
function claimsOf(token: string): Record<string, unknown> | null {
  const payload = token.split('.')[1]
  if (!payload) return null
  const read = parsed(Buffer.from(payload, 'base64url').toString('utf8'))
  return read.ok && isObject(read.value) ? read.value : null
}

/** `Claude max · amir@… (work)`: the service, its plan, who, and Tade's name for the account. */
function words(
  service: string,
  plan: string | null,
  who: string | null,
  name: string | null,
): string {
  const head = plan ? `${service} ${plan}` : service
  const tail = [who, name && name !== who ? `(${name})` : null].filter(Boolean).join(' ')
  return tail ? `${head} · ${tail}` : head
}

/** Which sign-in a provider runs on: Claude Code's, pi's ChatGPT one, or one the lane cannot say. */
export function signInOf(provider: string): 'claude' | 'codex' | null {
  if (provider === CLAUDE_CODE) return 'claude'
  if (provider === OPENAI_CODEX) return 'codex'
  return null
}
