import { describe, expect, it } from 'vitest'
import { parseConfig } from '../src/config-file.ts'
import {
  accountFor,
  isAccountOf,
  isOwnSignIn,
  ownSignInName,
  signInChosen,
  signsInAs,
} from '../src/project.ts'

// A durable agent on Claude reaches it through the Claude Code a person is signed in to, the same
// sign-ins Tade's Claude Code harness ran on. That harness is gone, so what an older Tade filed as
// Claude Code's — an account, a choice of account, a plan reading — is Pi Durable's sign-in now,
// and a config written then still says what it meant.

const read = parseConfig(
  [
    'accounts:',
    '  work: { harness: claude-code }',
    '  home: { harness: claude-code }',
    'workers:',
    '  accounts: { claude-code: work }',
    '  default_names: { claude-code: mine }',
    'projects:',
    '  shop: { root: /src/shop, accounts: { claude-code: home } }',
    '  folio: { root: /src/folio, accounts: { claude-code: default } }',
    '  docs: { root: /src/docs }',
    '',
  ].join('\n'),
)
if (!read.ok) throw new Error(JSON.stringify(read.issues))
const config = read.config

describe('a sign-in an older Tade filed as Claude Code’s', () => {
  it('is read as durable’s, and durable’s is its own', () => {
    expect(signsInAs('claude-code')).toBe('durable')
    expect(signsInAs('durable')).toBe('durable')
  })

  it('is said, every key that moved', () => {
    expect(read.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('workers.accounts.claude-code is read as workers.accounts.durable'),
        expect.stringContaining('projects.shop.accounts.claude-code is read as'),
        expect.stringContaining('accounts.work.harness: claude-code is read as durable'),
      ]),
    )
  })

  it('runs as the account chosen for the project, or the machine', () => {
    expect(accountFor(config, 'shop', 'durable')).toBe('home')
    expect(accountFor(config, 'docs', 'durable')).toBe('work')
    expect(accountFor(config, null, 'durable')).toBe('work')
    // `default` is the own sign-in.
    expect(accountFor(config, 'folio', 'durable')).toBeNull()
  })

  it('takes those accounts as durable’s', () => {
    expect(isAccountOf(config, 'work', 'durable')).toBe(true)
    expect(isAccountOf(config, 'ghost', 'durable')).toBe(false)
  })

  it('knows the own sign-in by the name somebody gave it', () => {
    expect(ownSignInName(config, 'durable')).toBe('mine')
    expect(isOwnSignIn(config, 'durable', 'mine')).toBe(true)
    expect(signInChosen(config, 'durable', 'mine')).toBeNull()
    expect(signInChosen(config, 'durable', 'home')).toBe('home')
  })
})
