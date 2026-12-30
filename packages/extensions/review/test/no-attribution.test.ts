import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readAttribution, recordAttribution } from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import { beforeEach, describe, expect, it } from 'vitest'
import { githubReplay } from '../../../../test/fixtures/forge/github.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { reviewExtension } from '../src/extension.ts'
import { forget } from '../src/forge.ts'
import { markedBy, reviewKey, withoutMarker } from '../src/reviewing.ts'
import {
  asReviewer,
  env,
  findings,
  HEAD,
  here,
  look,
  posted,
  ref,
  reviewerStarted,
} from './pulls.ts'
import { checkout, NOW, reallyExec } from './repo.ts'

// The same tools with Tade's name kept out: what reaches the forge says
// nothing of it, and Tade still knows its own.

function load(
  on: boolean,
  options: { root?: string; home?: string; settings?: Record<string, unknown> } = {},
) {
  const replay = githubReplay({})
  const home = options.home ?? tmp('tade-plain-')
  const root = options.root ?? here()
  const host = ExtensionHost.load({
    builtin: [reviewExtension],
    config: {
      extensions: { review: options.settings ?? {} },
      projects: { api: { root, no_attribution: on ? 'on' : 'off' } },
    },
    home,
    env,
    fetch: replay.fetch,
    exec: async (command: string, args: readonly string[]) =>
      command === 'gh' ? replay.exec(command, args) : reallyExec(command, args),
    now: () => NOW,
  })
  return { replay, home, root, host }
}

beforeEach(() => forget())

describe('opening a review with no attribution', () => {
  const branch = { branch: 'shop/new', subject: 'make refunds retry' }
  const agent = (cwd: string) =>
    ({ caller: { kind: 'agent', task: 'api/refunds', project: 'api', cwd } }) as const
  const sentBy = (replay: { bodies: unknown[] }) =>
    replay.bodies.find((body) => (body as { head?: string }).head === 'shop/new') as
      | { title: string; body: string }
      | undefined

  it('says nothing of Tade in it, and keeps whose it is at home', async () => {
    const { host, replay, root, home } = load(true, { root: checkout(branch).root })
    const made = await (await host).call('review_open', {}, agent(root))
    expect(sentBy(replay)?.title).toBe('make refunds retry')
    expect(JSON.stringify(sentBy(replay))).not.toMatch(/tade/i)
    const { reviews } = await readAttribution(home)
    expect([...reviews.values()]).toEqual(['api/refunds'])
    const number = (made.data as { ref: { number: number } }).ref.number
    expect([...reviews.keys()]).toEqual([`github.com/acme/api#${number}`])
  })

  it('refuses words that carry one of Tade’s lines, and lets them be about Tade', async () => {
    const { host, replay, root } = load(true, { root: checkout(branch).root })
    await expect(
      (await host).call('review_open', { body: 'x\n\nTade-Task: api/refunds' }, agent(root)),
    ).rejects.toThrow('no_attribution')
    expect(sentBy(replay)).toBeUndefined()
    await (await host).call('review_open', { body: 'Tade reads it now.' }, agent(root))
    expect(sentBy(replay)?.body).toBe('Tade reads it now.')
  })

  it('refuses a body that signs the work as an AI’s, naming the line', async () => {
    const { host, replay, root } = load(true, { root: checkout(branch).root })
    await expect(
      (await host).call(
        'review_open',
        { body: 'x\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)' },
        agent(root),
      ),
    ).rejects.toThrow('Generated with [Claude Code]')
    expect(sentBy(replay)).toBeUndefined()
  })

  it('writes the trailer and no record with it off', async () => {
    const { host, replay, root, home } = load(false, { root: checkout(branch).root })
    await (await host).call('review_open', {}, agent(root))
    expect(sentBy(replay)?.body).toBe(
      'Opened by Tade on behalf of the work below.\n\nTade-Task: api/refunds',
    )
    expect((await readAttribution(home)).reviews.size).toBe(0)
  })

  it('knows a review’s task from the record, and a trailer already there still wins', async () => {
    const { host, home } = load(true)
    await recordAttribution(home, [
      { kind: 'review', review: 'github.com/acme/api#418', task: 'api/stripe' },
      { kind: 'review', review: 'github.com/acme/api#412', task: 'api/wrong' },
    ])
    const said = await (await host).call('review_list', {}, { caller: { kind: 'orchestrator' } })
    const rows = said.data as { ref: { number: number }; task: string | null }[]
    const of = (number: number) => rows.find((one) => one.ref.number === number)?.task
    expect(of(418)).toBe('api/stripe')
    expect(of(412)).toBe('shop/refunds-retry')
  })
})

describe('publishing a review with no attribution', () => {
  const api = ['github.com/acme/api']
  const settings = { review_in: api, comment_in: api, fix_in: api }
  const published = async (on: boolean) => {
    const home = tmp('tade-plain-review-')
    reviewerStarted(home, reviewKey(ref, HEAD), 'api/review-412')
    const loaded = load(on, { home, settings })
    await (await loaded.host).call(
      'review_publish',
      { review: '#412', head: HEAD, summary: 'It retries once.', findings },
      asReviewer(),
    )
    expect(posted(loaded.replay)).toHaveLength(2)
    const bodies = (loaded.replay.bodies as { body?: string }[]).flatMap((one) => one.body ?? [])
    return { ...loaded, bodies }
  }

  it('posts no name, signature or marker, and knows its own words when they come back', async () => {
    const { bodies, home, replay, host } = await published(true)
    expect(bodies).toHaveLength(2)
    expect(bodies.join('\n')).not.toMatch(/tade|automated|<!--/i)
    expect((await readAttribution(home)).comments.size).toBe(2)
    // Its note as the forge gives it back, from an account that is not the author's.
    const pull = replay.pulls.find((one) => one.number === 412) as Record<string, unknown>
    ;(pull.reviewThreads as { nodes: unknown[] }).nodes.push({
      id: 'PRRT_own',
      path: 'src/refunds.ts',
      line: 42,
      isResolved: false,
      isOutdated: false,
      comments: {
        nodes: [
          {
            id: 'PRRC_own',
            author: { login: 'somebody' },
            createdAt: '2026-09-19T07:50:00Z',
            body: bodies.find((one) => one.includes('idempotency'))?.replaceAll('\n', '\r\n'),
          },
        ],
      },
    })
    forget()
    const fix = await look(await host, 'review.review-fix')
    expect(fix.found).toHaveLength(1)
    const again = await (await host).call(
      'review_publish',
      { review: '#412', head: HEAD, summary: 'It retries once.', findings },
      asReviewer(),
    )
    expect(again.text).toContain('nothing was posted again')
  })

  it('signs and marks them with it off, and records nothing', async () => {
    const { bodies, home } = await published(false)
    expect(bodies.every((one) => markedBy(one) !== null)).toBe(true)
    expect(bodies.at(-1)).toContain('_Automated, by Tade.')
    expect((await readAttribution(home)).comments.size).toBe(0)
  })

  it('takes a marker off and leaves the words', () => {
    expect(withoutMarker('a\nb\n<!-- tade-review v/1 -->')).toBe('a\nb')
  })
})

describe('what agents are told about reviews', () => {
  it('is to add no trailer, with the skill that says so, only where it is on', async () => {
    const [on, off] = [await load(true).host, await load(false).host]
    const project = { name: 'api', root: here() }
    expect(on.agentPrompt(project)).not.toContain('Tade-Task')
    expect(off.agentPrompt(project)).toContain('Tade-Task')
    const [plain] = on.harness('durable', 'api').skills
    expect(plain).toMatch(/open-a-review-plain$/)
    expect(readFileSync(join(plain ?? '', 'SKILL.md'), 'utf8')).toContain('Add no `Tade-Task:`')
    expect(off.harness('durable', 'api').skills[0]).toMatch(/open-a-review$/)
  })
})
