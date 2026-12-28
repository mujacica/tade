import { accountModelsDir } from '@tade/core'
import { modelOf, signInSaid } from '@tade/core/account-models'
import { harnessAccount } from './accounts.ts'
import { HARNESS_ADAPTERS } from './harnesses.ts'

// A Claude model for something that starts `claude` itself, off the list of the
// account it runs on (`AccountModels`): the exact model, never an alias, which
// Claude Code moves to the next one by itself.

const CLAUDE = 'claude-code'

export type ClaudeModelFound =
  /** `id` is what it is called, `ask` what `claude --model` is given for it. */
  { ok: true; id: string; ask: string } | { ok: false; why: string }

/**
 * `said` on an account, null for the own sign-in: a model by its id, or the
 * newest of a line (`sonnet`) that account has. An account never read is asked,
 * which is no model turn; one that has none like it says what it does have.
 */
export async function claudeModelOn(opts: {
  home: string
  accounts: Parameters<typeof harnessAccount>[0]['accounts']
  account: string | null
  said: string
  env?: Readonly<Record<string, string | undefined>>
}): Promise<ClaudeModelFound> {
  const { home, account } = opts
  const adapter = HARNESS_ADAPTERS.durable?.({
    runDir: home,
    socketDir: home,
    approvals: 'bypass',
    modelsDir: accountModelsDir(home),
    ...(account ? { account: harnessAccount({ accounts: opts.accounts }, home, account) } : {}),
    ...(opts.env ? { env: { ...opts.env } } : {}),
  })
  const bare = opts.said.replace(/^claude-code\//, '')
  const found = await adapter?.settleModel?.({ provider: CLAUDE, id: bare })
  if (!found) return { ok: false, why: 'nothing here can say which models an account has' }
  const list = adapter?.modelList?.() ?? null
  if (!found.ok) {
    // Without how old the list is, which would make the same reason a new one at every look.
    const has = list?.models.map((one) => one.name).join(', ')
    const why =
      found.gone && has
        ? `${signInSaid(account)} does not have ${bare}. It has ${has}`
        : found.reason
    return { ok: false, why }
  }
  const settled = found.model?.id ?? bare
  // `default` is the account's own word for one of its models: that one, by its id.
  const own = settled === 'default' ? list?.models.find((one) => one.default) : undefined
  const has = own ?? (list && modelOf(list, `${CLAUDE}/${settled}`))
  if (has) {
    const id = has.id.slice(CLAUDE.length + 1)
    return { ok: true, id, ask: has.route ?? id }
  }
  // Nobody read the list: only a model written out whole is taken as it is written.
  return list && list.readAt === null && settled.startsWith('claude-')
    ? { ok: true, id: settled, ask: settled }
    : { ok: false, why: `${signInSaid(account)} has no model called ${bare}` }
}
