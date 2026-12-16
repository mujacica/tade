import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../src/config.ts'
import {
  accountFor,
  isAccountOf,
  isOwnSignIn,
  ownSignInName,
  signInChosen,
  signsInAs,
} from '../src/project.ts'

// A durable agent on Claude reaches it through Claude Code's sign-in, so it runs as the Claude Code
// account Tade would pick for a Claude Code agent there: the same names, by the same settings.

const config = ConfigSchema.parse({
  accounts: {
    work: { harness: 'claude-code' },
    home: { harness: 'claude-code' },
    company: { harness: 'codex' },
  },
  workers: { accounts: { 'claude-code': 'work' }, default_names: { 'claude-code': 'mine' } },
  projects: {
    shop: { root: '/src/shop', accounts: { 'claude-code': 'home' } },
    folio: { root: '/src/folio', accounts: { 'claude-code': 'default' } },
    docs: { root: '/src/docs' },
  },
})

describe('a harness that runs on another’s sign-ins', () => {
  it('says whose: durable runs on Claude Code’s, every other harness on its own', () => {
    expect(signsInAs('durable')).toBe('claude-code')
    for (const harness of ['pi', 'claude-code', 'codex', 'acp', 'grok', 'opencode']) {
      expect(signsInAs(harness)).toBe(harness)
    }
  })

  it('runs as the Claude Code account chosen for the project, or the machine', () => {
    expect(accountFor(config, 'shop', 'durable')).toBe('home')
    expect(accountFor(config, 'docs', 'durable')).toBe('work')
    expect(accountFor(config, null, 'durable')).toBe('work')
    // `default` is Claude Code's own sign-in.
    expect(accountFor(config, 'folio', 'durable')).toBeNull()
  })

  it('takes Claude Code’s accounts as its own, and no other harness’s', () => {
    expect(isAccountOf(config, 'work', 'durable')).toBe(true)
    expect(isAccountOf(config, 'company', 'durable')).toBe(false)
    expect(isAccountOf(config, 'ghost', 'durable')).toBe(false)
    expect(isAccountOf(config, 'work', 'codex')).toBe(false)
  })

  it('knows Claude Code’s own sign-in by the name somebody gave it', () => {
    expect(ownSignInName(config, 'durable')).toBe('mine')
    expect(isOwnSignIn(config, 'durable', 'mine')).toBe(true)
    expect(signInChosen(config, 'durable', 'mine')).toBeNull()
    expect(signInChosen(config, 'durable', 'home')).toBe('home')
  })
})
