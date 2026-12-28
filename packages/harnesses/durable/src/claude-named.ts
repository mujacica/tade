import {
  type AccountModel,
  type AccountModels,
  modelGoneSaid,
  modelOf,
  modelUnreadSaid,
} from '@tade/core/account-models'
import type { ModelFound } from '@tade/harnesses-core'
import { CLAUDE_CODE } from './models.ts'

// A Claude model as somebody names it — `opus`, "opus 5.5", `claude-code/claude-opus-5-5` — placed
// on one account's own list. Pure: the list is handed in.

/** What a name says of a Claude model. */
export interface ClaudeNamed {
  /** What was said, whole. */
  said: string
  /** The provider written in front of it, where one was. */
  provider: string | null
  /** Its line: `opus`. */
  line: string
  /** The model it names outright, or null for the newest of its line. */
  id: string | null
  /** It names one model and no other: a full id, or a version with both its numbers. */
  exact: boolean
}

const LINES: ReadonlySet<string> = new Set(['opus', 'sonnet', 'haiku', 'fable'])
const NAME =
  /^(claude[ -])?([a-z]+)(?:[ -]?(\d{1,2})(?:[. -](\d{1,2}))?(-\d{8})?)?(?:[ -]latest)?$/u
const ID = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/u

const bareOf = (model: AccountModel) => model.id.slice(model.provider.length + 1)

/** What a name says of a Claude model, or null where it names none. `list` adds lines it alone has. */
export function claudeNamed(said: string, list: AccountModels): ClaudeNamed | null {
  const words = said.trim().toLowerCase()
  const slash = words.indexOf('/')
  const provider = slash > 0 ? words.slice(0, slash) : null
  if (provider !== null && provider !== CLAUDE_CODE && provider !== 'anthropic') return null
  const rest = words.slice(slash + 1).replace(/\[1m\]$/u, '')
  const [, full, line = '', major, minor, date] = NAME.exec(rest) ?? []
  if (!LINES.has(line) && !list.models.some((one) => ID.exec(bareOf(one))?.[1] === line)) {
    // Written as Claude Code's own, whatever it is called: held to the list all the same.
    return provider === CLAUDE_CODE ? { said, provider, line: '', id: rest, exact: true } : null
  }
  if (major === undefined) return { said, provider, line, id: null, exact: false }
  const id = `claude-${line}-${major}${minor === undefined ? '' : `-${minor}`}${date ?? ''}`
  return { said, provider, line, id, exact: full !== undefined || minor !== undefined }
}

/** The newest model of a line the account has. */
function newestOn(list: AccountModels, line: string): AccountModel | null {
  let best: { one: AccountModel; version: number } | null = null
  for (const one of list.models) {
    const [, of, major, minor] = ID.exec(bareOf(one)) ?? []
    if (of !== line) continue
    const version = Number(major) * 100 + Number(minor ?? 0)
    if (!best || version > best.version) best = { one, version }
  }
  return best?.one ?? null
}

/**
 * A named Claude model on one account: the one it names, or the newest of its line. An account
 * nobody read takes a model named outright at its word, and can say nothing of any other name.
 */
export function placeClaude(list: AccountModels, named: ClaudeNamed, now: number): ModelFound {
  const ok = (id: string): ModelFound => ({ ok: true, provider: CLAUDE_CODE, id })
  if (list.readAt === null) {
    return named.exact && named.id
      ? ok(named.id)
      : { ok: false, reason: modelUnreadSaid(list, named.said) }
  }
  const own = named.id === 'default' ? list.models.find((one) => one.default) : undefined
  if (own) return ok(bareOf(own))
  const has = named.id ? modelOf(list, `${CLAUDE_CODE}/${named.id}`) : newestOn(list, named.line)
  if (has) return ok(bareOf(has))
  if (named.id && !named.exact) {
    const near = list.models.map(bareOf).filter((id) => id.startsWith(`${named.id}-`))
    if (near.length === 1 && near[0]) return ok(near[0])
    if (near.length > 1)
      return { ok: false, reason: `"${named.said}" could be ${near.join(', ')}: which?` }
  }
  return { ok: false, reason: modelGoneSaid(list, named.said, now), gone: true }
}
