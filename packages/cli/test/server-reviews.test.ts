import { describe, expect, it } from 'vitest'
import { type ReviewHost, reviewOfTask } from '../src/server-reviews.ts'

// A task's pull request, as the server's surfaces link it (design §8.2): read
// through the review extension's own list, by the `Tade-Task:` trailer, and
// nothing where no extension offers the list.

function host(rows: unknown, offered = true): ReviewHost & { asked: unknown[] } {
  const asked: unknown[] = []
  return {
    asked,
    specs: () => (offered ? [{ name: 'review_open' }, { name: 'review_list' }] : []),
    call: async (name, input, options) => {
      asked.push({ name, input, options })
      return { text: '', data: rows }
    },
  }
}

describe('a task’s pull request', () => {
  it('is the review whose body names the task, in its project', async () => {
    const one = host([
      { task: 'pay/other', url: 'https://github.com/o/pay/pull/6', title: 'Other' },
      { task: 'pay/fix', url: 'https://github.com/o/pay/pull/7', title: 'Await the ledger write' },
    ])
    expect(await reviewOfTask(one, 'pay/fix')).toEqual({
      url: 'https://github.com/o/pay/pull/7',
      title: 'Await the ledger write',
    })
    expect(one.asked).toEqual([
      {
        name: 'review_list',
        input: { who: 'both', project: 'pay' },
        options: { caller: { kind: 'orchestrator' } },
      },
    ])
  })

  it('is none where nothing names it, where a link is not one, or where nobody offers the list', async () => {
    expect(
      await reviewOfTask(host([{ task: 'pay/other', url: 'https://x' }]), 'pay/fix'),
    ).toBeNull()
    expect(
      await reviewOfTask(host([{ task: 'pay/fix', url: 'javascript:alert(1)' }]), 'pay/fix'),
    ).toBeNull()
    expect(await reviewOfTask(host('not rows'), 'pay/fix')).toBeNull()
    const untitled = await reviewOfTask(host([{ task: 'fix', url: 'https://x/1' }]), 'fix')
    expect(untitled).toEqual({ url: 'https://x/1', title: 'https://x/1' })
    const off = host([{ task: 'pay/fix', url: 'https://x/1' }], false)
    expect(await reviewOfTask(off, 'pay/fix')).toBeNull()
    expect(off.asked).toEqual([])
  })
})
