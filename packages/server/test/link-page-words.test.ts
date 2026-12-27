import { describe, expect, it } from 'vitest'
import { linkWords } from '../src/desk/link-account.js'

// What the link page says of a button (`desk/link-account.js`), out of `/v1/link`'s answer
// (`Connect.about`). Somebody a platform named is linked as them; a person's own Connect
// GitHub or Linear is that service's, by its label.

const base = { kind: 'identity', confirms: true, why: null, mode: 'team' } as const

describe('the link page’s words', () => {
  it('links somebody a platform named as them, by name and workspace', () => {
    expect(
      linkWords({ ...base, label: 'Sign in with Slack', name: 'Amir', workspace: 'Acme' }),
    ).toEqual({
      title: 'Link Amir in Acme',
      body: 'This links Amir in Acme to your account on this Tade Server, and only that account. What it asked is answered as soon as it is linked.',
      why: null,
    })
  })

  it('calls a person’s own Connect by its service, never “your account to your account”', () => {
    const words = linkWords({ ...base, label: 'Connect GitHub', name: null, workspace: null })
    expect(words.title).toBe('Connect GitHub')
    expect(words.body).toBe(
      'This connects only your own account. Whatever was waiting on it carries on once you have.',
    )
    expect(words.body).not.toContain('your account to your account')
  })

  it('says why where the service will not confirm it, and to link only if it is you', () => {
    const words = linkWords(
      { ...base, label: 'Sign in with Slack', name: 'Bea', workspace: null, confirms: false },
      'Slack did not confirm it',
    )
    expect(words.why).toBe('Slack did not confirm it. Link it only if Bea is you.')
  })
})
