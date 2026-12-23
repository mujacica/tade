import { type Addressed, addressPath } from '@tade/core/addresses'
import { describe, expect, it } from 'vitest'
import { addressOf, copyLink, itemOf, linkOf } from '../src/assets/next/link-copy.js'

// Copy link on the Desk: the page writes an address again in JavaScript, so
// here it is held to `@tade/core`'s own, path for path.

describe('Copy link on the Desk', () => {
  const every: Addressed[] = [
    { kind: 'task', task: 'tade/fix-login' },
    { kind: 'document', task: 'tade/plan', name: 'notes/day one.md' },
    { kind: 'inbox', key: 'approval:tade/fix:call_12' },
    { kind: 'finding', key: 'tade:tade/fix:secrets@0a1b..2c3d' },
  ]

  it('writes every address as the machine does', () => {
    for (const one of every) expect(addressOf(one)).toBe(addressPath(one))
  })

  it('is the page’s own address, or the linked Server’s with this machine named', () => {
    const task: Addressed = { kind: 'task', task: 'tade/fix' }
    expect(linkOf({}, task, 'https://studio.local:7777')).toBe(
      'https://studio.local:7777/t/tade/fix',
    )
    const linked = { you: { link: { base: 'https://tade.example.com', m: 'dev 1' } } }
    expect(linkOf(linked, task, 'https://studio.local:7777')).toBe(
      'https://tade.example.com/t/tade/fix?m=dev%201',
    )
  })

  it('gives an Inbox row the fold’s key, and a document’s row the document', () => {
    expect(itemOf({ id: 'tade/fix', key: 'tade/fix', waiting: { key: 'red:tade/fix' } })).toEqual({
      kind: 'inbox',
      key: 'red:tade/fix',
    })
    expect(itemOf({ id: 'doc:tade/plan:plan.md', key: 'doc:tade/plan:plan.md' })).toEqual({
      kind: 'document',
      task: 'tade/plan',
      name: 'plan.md',
    })
    expect(itemOf({ id: 'asked:q1', key: '\u001fasked:q1', waiting: null })).toEqual({
      kind: 'inbox',
      key: 'asked:q1',
    })
  })

  it('copies no link for another machine’s Inbox item, and says where its link is', async () => {
    const said: string[] = []
    const ctx = { store: () => ({}), announce: (words: string) => said.push(words) }
    await copyLink(ctx, { row: { id: null, key: 'there:vps:tade/fix' } } as never)
    expect(said).toEqual(['Its link is on the machine it is on: open it there.'])
  })
})
