import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all'
import { runProgram, scriptShell, THINKING_LEVELS, type ThinkingLevel } from '@tade/core'
import type { AccountModel } from '@tade/core/account-models'
import { discoverClaudeModels } from '../vendor/pi-claude-code/claude-cli.ts'
import { CLAUDE_CODE_MODELS, claudeModel } from '../vendor/pi-claude-code/model-catalog.ts'
import { createClaudeCodeProvider } from '../vendor/pi-claude-code/provider.ts'
import type { AccountList } from './account-list.ts'
import { CLAUDE_CODE } from './models.ts'
import { supportedThinkingLevels } from './pi-models.ts'

// The models a Claude account has, asked of the account, and Claude Code's provider made to run
// them.
//
// **Asked without a model turn.** A sign-in's list is what `claude` answers to `initialize`, which
// is what its own `/model` draws; an API key's is Anthropic's `/v1/models`. pi-ai's catalog only
// adds what neither says of a model they named — its full name, how much it holds.

/** One row of Claude Code's own list, as `initialize` hands it over. */
export interface ClaudeRow {
  value: string
  resolvedModel?: string
  displayName: string
  description: string
  supportedEffortLevels?: readonly string[]
  supportsThinkingOff?: boolean
}

const LONG = /\[1m\]$/u
const known = new Map(getBuiltinModels('anthropic').map((one) => [one.id as string, one]))

/** The id a row stands for, or null where it names a model only by an alias nothing explains. */
function idOf(row: ClaudeRow): string | null {
  const said = (row.resolvedModel ?? row.value).replace(LONG, '')
  if (said.startsWith('claude-')) return said
  // A Claude Code from before `resolvedModel` says it in words: `Opus 5.5 with 1M context · …`.
  const words = /^([A-Z][a-z]+) (\d+)(?:\.(\d+))?\b/u.exec(row.description)
  if (!words) return null
  return ['claude', words[1]?.toLowerCase(), words[2], words[3]].filter(Boolean).join('-')
}

function levelsOf(row: ClaudeRow, id: string): ThinkingLevel[] | undefined {
  const model = known.get(id)
  const pi = model ? supportedThinkingLevels(model) : undefined
  const efforts = row.supportedEffortLevels ?? []
  if (efforts.length === 0) return pi
  const off = row.supportsThinkingOff ?? pi?.includes('off') ?? false
  return THINKING_LEVELS.filter((level) => (level === 'off' ? off : efforts.includes(level)))
}

/** Claude Code's rows as the account's models, each once, the one behind `default` marked. */
export function modelsFromClaude(rows: readonly ClaudeRow[]): AccountModel[] {
  const out = new Map<string, AccountModel>()
  for (const row of rows) {
    const id = idOf(row)
    if (id === null) continue
    const before = out.get(id)
    if (before) {
      // Its long window is a row of its own, so the plain one is not it.
      if (!before.route && LONG.test(row.value)) before.contextWindow = 200_000
      if (row.value === 'default') before.default = true
      continue
    }
    const long = LONG.test(row.value) || LONG.test(row.resolvedModel ?? '')
    const words = /^[A-Z][a-z]+ \d+(?:\.\d+)?/u.exec(row.description)?.[0]
    const levels = levelsOf(row, id)
    const holds =
      long || /\b1M context\b/iu.test(row.description) ? 1_000_000 : known.get(id)?.contextWindow
    out.set(id, {
      id: `${CLAUDE_CODE}/${id}`,
      provider: CLAUDE_CODE,
      name: known.get(id)?.name ?? (words ? `Claude ${words}` : row.displayName),
      ...(levels ? { thinkingLevels: levels } : {}),
      ...(holds ? { contextWindow: holds } : {}),
      ...(row.value === 'default' ? { default: true as const } : {}),
      // Its own id, never `opus`: an alias moves to the next model by itself.
      ...(long ? { route: `${id}[1m]` } : {}),
    })
  }
  return [...out.values()]
}

/** What the sign-in in `env`'s folder has, as its own Claude Code lists it. Throws why not. */
export async function askClaude(env: Record<string, string | undefined>): Promise<AccountModel[]> {
  const models = modelsFromClaude((await discoverClaudeModels(env)) as ClaudeRow[])
  if (models.length === 0) throw new Error('Claude Code did not say which models its names are')
  return models
}

const ANTHROPIC = 'https://api.anthropic.com'
const ASK_MS = 20_000

/** What an API key has, as Anthropic lists it. `key` is the command that prints it. Throws why not. */
export async function askAnthropic(
  key: string | undefined,
  opts: { fetch?: typeof fetch } = {},
): Promise<AccountModel[]> {
  const printed = key ? await runProgram(scriptShell(), ['-c', key], { timeoutMs: ASK_MS }) : null
  const secret = printed?.code === 0 ? printed.stdout.trim() : ''
  if (secret === '') throw new Error('this account has no API key yet')
  const answer = await (opts.fetch ?? fetch)(`${ANTHROPIC}/v1/models?limit=1000`, {
    headers: { 'x-api-key': secret, 'anthropic-version': '2023-06-01' },
    signal: AbortSignal.timeout(ASK_MS),
  })
  // Its status alone: a refusal's words can quote what was sent.
  if (!answer.ok) throw new Error(`Anthropic answered ${answer.status} to its key`)
  const rows = ((await answer.json()) as { data?: unknown }).data
  const models = (Array.isArray(rows) ? rows : []).flatMap((row): AccountModel[] => {
    const { id, display_name: name } = (row ?? {}) as { id?: unknown; display_name?: unknown }
    if (typeof id !== 'string' || !id.startsWith('claude-')) return []
    const model = known.get(id)
    const levels = model ? supportedThinkingLevels(model) : undefined
    return [
      {
        id: `${CLAUDE_CODE}/${id}`,
        provider: CLAUDE_CODE,
        name: typeof name === 'string' && name !== '' ? name : (model?.name ?? id),
        ...(levels ? { thinkingLevels: levels } : {}),
        ...(model ? { contextWindow: model.contextWindow } : {}),
      },
    ]
  })
  if (models.length === 0) throw new Error('Anthropic listed no Claude models for its key')
  return models
}

type Row = { id: string }

/**
 * Claude Code's provider, able to run whatever the account's list names, one released after this
 * Tade included. What it can run is wider than what is offered: a conversation resumed on a model
 * the account has lost is told so by Claude, never by a lookup that finds nothing. What it says is
 * *available*, which is where a fallback is chosen, is the account's list where that was read.
 */
export function claudeProvider(
  env: Readonly<Record<string, string>> | undefined,
  list: Pick<AccountList, 'now'>,
) {
  const inner = createClaudeCodeProvider(env)
  let from: unknown = null
  let models: Row[] = []
  const all = (): Row[] => {
    const { models: has } = list.now()
    if (from !== has) {
      from = has
      const byId = new Map<string, Row>()
      for (const id of known.keys()) byId.set(id, claudeModel({ id }) as Row)
      for (const one of CLAUDE_CODE_MODELS as Row[]) byId.set(one.id, one)
      for (const one of has) {
        const id = one.id.slice(one.provider.length + 1)
        byId.set(id, claudeModel({ ...one, id, route: one.route ?? id }) as Row)
      }
      models = [...byId.values()]
    }
    return models
  }
  return {
    ...inner,
    getModels: all,
    getAllModels: all,
    filterModels: (offered: readonly Row[]) => {
      const now = list.now()
      if (now.readAt === null) return offered
      const has = new Set(now.models.map((one) => one.id))
      return offered.filter((one) => has.has(`${CLAUDE_CODE}/${one.id}`))
    },
  }
}
