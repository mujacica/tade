import {
  type DescribeRequest,
  ExtensionHost,
  type Section,
  type TadeExtension,
} from '@tade/extensions-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { githubReplay, type ReplayOptions } from '../../../../test/fixtures/forge/github.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { makingNow } from '../src/describing.ts'
import { reviewExtension } from '../src/extension.ts'
import { forget } from '../src/forge.ts'
import { project, reallyExec } from './repo.ts'

// The sections other extensions keep in a review Tade opened: a GitHub
// answering from files, a real repository, and an extension that says whatever
// the test has it say. Nothing is opened or uploaded anywhere.

beforeEach(() => forget())

const picture = { name: 'a.png', type: 'image/png', bytes: new Uint8Array([1, 2, 3]) }

function world(
  options: ReplayOptions & {
    say?: (request: DescribeRequest) => Promise<Section | null>
    alone?: boolean
    /** What the window does once a review is opened. */
    opened?: () => Promise<void>
    /** Asking about the repository itself is rate limited while this says so. */
    unread?: () => boolean
  } = {},
) {
  const { repo } = project()
  // A fetch is a real one, from the repository next door.
  repo.git('config', `url.${repo.remote}.insteadOf`, 'git@github.com:acme/api.git')
  repo.git('checkout', '-q', '-b', 'shop/new')
  repo.commit('change a screen', { 'src/a.css': 'a{}' })
  repo.git('push', '-q', 'origin', 'shop/new')
  const replay = githubReplay(options)
  const asked: DescribeRequest[] = []
  let say = options.say ?? (async (): Promise<Section | null> => ({ id: 'shots', markdown: 'one' }))
  const beside: TadeExtension = {
    name: 'beside',
    title: 'Beside',
    description: 'Has a section.',
    describe: async (_ctx, request) => {
      asked.push(request)
      return say(request)
    },
  }
  const host = ExtensionHost.load({
    builtin: [reviewExtension, ...(options.alone ? [] : [beside])],
    config: { extensions: { review: {} }, projects: { api: { root: repo.root } } },
    home: tmp('tade-describing-'),
    env: { GITHUB_TOKEN: 'ghp_pretend', PATH: '/usr/bin' },
    fetch: (async (input, init) => {
      if (options.unread?.() && String(input).endsWith('/repos/acme/api'))
        return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403 })
      return replay.fetch(input, init)
    }) as typeof fetch,
    exec: async (command: string, args: readonly string[]) =>
      command === 'gh' ? replay.exec(command, args) : reallyExec(command, args),
  })
  const node = () => replay.pulls.find((one) => one.number === 999) as Record<string, unknown>
  /** The branch at its commit now, as GitHub has it after a push. */
  const pushed = () => {
    node().headRefOid = repo.git('rev-parse', 'HEAD').trim()
    node().state = 'OPEN'
  }
  return {
    repo,
    replay,
    asked,
    node,
    pushed,
    says: (next: typeof say) => {
      say = next
    },
    open: async (body = 'What it does.') => {
      const answer = await (await host).call(
        'review_open',
        { body },
        {
          caller: { kind: 'agent', task: 'api/new', project: 'api', cwd: repo.root },
          ...(options.opened ? { tade: { opened: options.opened } as never } : {}),
        },
      )
      pushed()
      return answer
    },
    look: async () => {
      const looked = await (await host).look('review.described', {
        project: 'api',
        input: {},
        since: null,
        turnedOn: '2026-09-01T00:00:00Z',
        tade: null,
      })
      await Promise.all(makingNow())
      return looked
    },
  }
}

describe('a review opened', () => {
  it('is told to the window once the forge has made it, with what its thread says', async () => {
    const opened = vi.fn(async () => {})
    const w = world({ alone: true, opened })
    await w.open()
    expect(opened).toHaveBeenCalledExactlyOnceWith('api/new', {
      url: expect.stringContaining('/999'),
      number: 999,
      title: expect.any(String),
      branch: 'shop/new',
    })
  })

  it('is open all the same where the window could not write it down, and says so', async () => {
    const w = world({
      alone: true,
      opened: async () => {
        throw new Error('the disk is full')
      },
    })
    expect((await w.open()).text).toMatch(/Opened PR #999.*could not be told: the disk is full/s)
  })
})

describe('a section another extension keeps in a review', () => {
  it('opens the review first, and adds the section after it, above the trailer', async () => {
    const w = world({ privateRepos: ['acme/api'] })
    expect((await w.open()).text).toContain('Opened PR #999')
    // Opened with nobody asked and nothing waited for.
    expect(w.asked).toEqual([])
    expect(w.node().body).toBe('What it does.\n\nTade-Task: api/new')
    await w.look()
    expect(w.asked[0]).toMatchObject({
      project: 'api',
      task: 'api/new',
      was: null,
      private: true,
      head: w.repo.git('rev-parse', 'HEAD').trim(),
      from: w.repo.git('rev-parse', 'main').trim(),
    })
    expect(w.node().body).toBe(
      'What it does.\n\n<!-- shots:begin -->\none\n<!-- shots:end -->\n\nTade-Task: api/new',
    )
    // The same head is asked about once.
    await w.look()
    expect(w.asked).toHaveLength(1)
  })

  it('asks again after a push, leaves the rest of the body, and is left alone by null', async () => {
    const w = world()
    await w.open()
    await w.look()
    const first = w.asked[0]?.head
    w.node().body = `Edited by hand.\n\n${String(w.node().body).slice('What it does.\n\n'.length)}`
    w.repo.commit('again', { 'src/a.css': 'a{color:red}' })
    w.pushed()
    w.says(async () => ({ id: 'shots', markdown: 'two' }))
    await w.look()
    expect(w.asked[1]?.was).toBe(first)
    expect(w.node().body).toBe(
      'Edited by hand.\n\n<!-- shots:begin -->\ntwo\n<!-- shots:end -->\n\nTade-Task: api/new',
    )
    w.repo.commit('no ui', { 'src/b.ts': '' })
    w.pushed()
    w.says(async () => null)
    const before = w.node().body
    await w.look()
    expect(w.asked).toHaveLength(3)
    expect(w.node().body).toBe(before)
    // Merged, it is looked after no more.
    w.node().state = 'MERGED'
    w.repo.commit('late', { 'src/a.css': '' })
    w.node().headRefOid = w.repo.git('rev-parse', 'HEAD').trim()
    await w.look()
    expect(w.asked).toHaveLength(3)
  })

  it('says public, and not knowing, for what they are, and hands over a way to keep a picture', async () => {
    const seen: (boolean | null)[] = []
    const say = async (request: DescribeRequest) => {
      seen.push(request.private)
      return { id: 'shots', markdown: `![a](${await request.attach?.(picture)})` }
    }
    const open = world({ say })
    await open.open()
    await open.look()
    expect(seen).toEqual([false])
    expect(open.node().body).toContain('(https://github.com/user-attachments/assets/1)')
  })

  it('treats one it cannot read as public, and says why where the watch is read', async () => {
    const w = world({ privateRepos: ['acme/api'], unread: () => true })
    await w.open()
    await w.look()
    expect(w.asked[0]?.private).toBeNull()
    expect((await w.look()).said).toMatch(
      /#999: whether acme\/api is private could not be read \(.*rate limiting.*\), so it was treated as public/,
    )
    // On this machine alone: the review says nothing of why.
    expect(w.node().body).not.toContain('rate limiting')
  })

  it('says why a private one could not be read again before a picture went up', async () => {
    let unread = false
    let refused = ''
    const w = world({
      privateRepos: ['acme/api'],
      unread: () => unread,
      say: async (request) => {
        unread = true
        await request.attach?.(picture).catch((err: Error) => {
          refused = err.message
        })
        return null
      },
    })
    await w.open()
    await w.look()
    expect(refused).toMatch(/can no longer be told to be private: .*rate limiting/)
    expect(w.replay.calls.some((call) => call.includes('user-attachments'))).toBe(false)
  })

  it('keeps no picture once a private repository can no longer be told to be private', async () => {
    const privateRepos = ['acme/api']
    let refused = ''
    const w = world({
      privateRepos,
      say: async (request) => {
        privateRepos.length = 0
        await request.attach?.(picture).catch((err: Error) => {
          refused = err.message
        })
        return null
      },
    })
    await w.open()
    await w.look()
    expect(refused).toMatch(/can no longer be told to be private/)
    expect(w.replay.calls.some((call) => call.includes('user-attachments'))).toBe(false)
  })

  it('writes nothing for one that fails, and tries a head no more than it should', async () => {
    const w = world({
      say: async () => {
        throw new Error('no browser')
      },
    })
    await w.open()
    const before = w.node().body
    await w.look()
    expect((await w.look()).said).toContain('Beside: no browser')
    expect(w.node().body).toBe(before)
    expect(w.asked).toHaveLength(1)
  })

  it.each(['', 'Shots', 'shots --><script>', '1st'])(
    'never writes a section called %j, and says it has no usable name',
    async (id) => {
      const w = world({ say: async () => ({ id, markdown: 'never written' }) })
      await w.open()
      const before = w.node().body
      await w.look()
      expect(w.asked).toHaveLength(1)
      expect((await w.look()).said).toContain('Beside: its section has no usable name')
      expect(w.node().body).toBe(before)
      expect(w.replay.calls.some((call) => call.startsWith('PATCH'))).toBe(false)
    },
  )

  it('is no part of opening one where no extension has a section', async () => {
    const w = world({ alone: true })
    expect((await w.open()).text).toContain('Opened PR #999')
    const calls = w.replay.calls.length
    expect((await w.look()).found).toEqual([])
    expect(w.replay.calls).toHaveLength(calls)
    expect(w.node().body).toBe('What it does.\n\nTade-Task: api/new')
  })
})
