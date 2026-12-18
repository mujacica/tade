import { describe, expect, it } from 'vitest'
import { claudeAccount, codexAccount, signInOf } from '../src/account.ts'

// Which account and plan a durable lane says it runs on, read from what each sign-in says of
// itself — and nothing of a token but its plan and address.

const jwt = (claims: Record<string, unknown>) =>
  `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`

describe('the account a durable lane says', () => {
  it('is Claude Code’s sign-in: its plan, who, and Tade’s name for the account', () => {
    const said = JSON.stringify({
      loggedIn: true,
      subscriptionType: 'max',
      email: 'amir@example.com',
      authMethod: 'claude.ai',
    })
    expect(claudeAccount(said, 'work')).toBe('Claude max · amir@example.com (work)')
    expect(claudeAccount(`noise\n${said}`, null)).toBe('Claude max · amir@example.com')
    expect(claudeAccount(JSON.stringify({ loggedIn: false }), null)).toBe('Claude · not signed in')
    // A look that could not read the answer is said as such, never as nobody signed in.
    expect(claudeAccount('not json', null)).toBe('Claude · could not tell which account')
  })

  it('is pi’s ChatGPT sign-in for a Codex model: the plan its token says, never the token', () => {
    const access = jwt({
      'https://api.openai.com/auth': { chatgpt_plan_type: 'pro', chatgpt_account_id: 'acct' },
      'https://api.openai.com/profile': { email: 'amir@example.com' },
    })
    const said = codexAccount(JSON.stringify({ 'openai-codex': { type: 'oauth', access } }))
    expect(said).toBe('ChatGPT pro · amir@example.com')
    expect(said).not.toContain(access)
    expect(codexAccount(JSON.stringify({ anthropic: {} }))).toBe('ChatGPT · not signed in')
    expect(codexAccount('{')).toBe('ChatGPT · could not tell which account')
    expect(codexAccount(JSON.stringify({ 'openai-codex': { access: 'garbage' } }))).toBe('ChatGPT')
  })

  it('is asked of the sign-in a provider runs on, and of none for any other', () => {
    expect(signInOf('claude-code')).toBe('claude')
    expect(signInOf('openai-codex')).toBe('codex')
    expect(signInOf('openrouter')).toBeNull()
  })
})
