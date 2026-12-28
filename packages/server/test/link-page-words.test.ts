import { describe, expect, it } from 'vitest'
import { doneWords, linkWords } from '../src/desk/link-account.js'

// What the link page says of a button (`desk/link-account.js`), out of `/v1/link`'s answer
// (`Connect.about`): a title and one press, and a line only where the service cannot confirm
// it is them — never a paragraph to read before pressing. Somebody a platform named is linked
// as them; a person's own Connect GitHub or Linear is that service's, by its label.

const base = { kind: 'identity', confirms: true, why: null, mode: 'team' } as const

describe('the link page’s words', () => {
  it('is a title and one press for somebody a platform named, and nothing to read', () => {
    expect(
      linkWords({ ...base, label: 'Sign in with Slack', name: 'Amir', workspace: 'Acme' }),
    ).toEqual({ title: 'Link Amir in Acme', press: 'Link my account', why: null })
  })

  it('calls a person’s own Connect by its service, never “your account to your account”', () => {
    // GitHub's is an identity too: whom it is for is the person signed in, so its label is the press.
    const words = linkWords({ ...base, label: 'Connect GitHub', name: null, workspace: null })
    expect(words).toEqual({ title: 'Connect GitHub', press: 'Connect GitHub', why: null })
  })

  it('says why in one line where the service will not confirm it, and to link only if it is you', () => {
    const words = linkWords(
      { ...base, label: 'Sign in with Slack', name: 'Bea', workspace: null, confirms: false },
      'Slack did not confirm it',
    )
    expect(words.why).toBe('Slack did not confirm it. Link it only if Bea is you.')
  })

  it('says one line once linked: go back, it is answering', () => {
    expect(doneWords('Sign in with Slack')).toEqual({
      title: 'Linked',
      line: 'Go back to where you asked: it is answering now.',
    })
    expect(doneWords('Sign in with Slack', { already: true }).title).toBe('Already linked')
    expect(doneWords('Sign in with Slack', { unconfirmed: true }).line).toContain('passkey')
  })
})
