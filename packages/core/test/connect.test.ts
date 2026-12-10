import { describe, expect, it } from 'vitest'
import { CONNECT_FLOWS, CONNECT_SOURCES, type GithubLook, githubPage } from '../src/connect.ts'

// GitHub's guided page as a fold over a look: a step is
// done when what it is for is true now, never because somebody once pressed
// it, and each says one line with at most one press.

const look = (over: Partial<GithubLook> = {}): GithubLook => ({
  publicName: 'tade.example.com',
  app: { id: '4242', slug: 'tade-vps' },
  installed: [{ account: 'acme', repositories: 3 }],
  ...over,
})

const step = (page: ReturnType<typeof githubPage>, id: string) =>
  page.steps.find((one) => one.id === id)

describe('GitHub’s page', () => {
  it('starts with one press, making the App, and says it may only read', () => {
    const page = githubPage(look({ app: null, installed: null }))
    expect(page.steps.map((one) => [one.id, one.done])).toEqual([
      ['make', false],
      ['install', false],
    ])
    expect(step(page, 'make')?.press).toMatchObject({ act: 'make', label: 'Make it on GitHub' })
    // The name and the organisation are boxes on the press, named for GitHub.
    expect(step(page, 'make')?.press?.fields?.map((one) => one.name)).toEqual([
      'name',
      'organisation',
    ])
    expect(step(page, 'make')?.press?.fields?.[0]?.placeholder).toBe('Tade tade')
    expect(page.writes).toContain('writes anything')
    expect(step(page, 'make')?.said).toContain('write nothing anywhere')
    expect(step(page, 'install')?.press).toBeUndefined()
  })

  it('ticks both where the App is kept and installed', () => {
    const page = githubPage(look())
    expect(page.steps.every((one) => one.done)).toBe(true)
    expect(step(page, 'install')?.said).toBe('installed on 3 repositories of acme')
    expect(step(page, 'install')?.press?.label).toBe('Change repositories')
    expect(step(page, 'make')?.press?.label).toBe('Make another')
  })

  it('reads installed nowhere, or on no repository, as not installed', () => {
    for (const installed of [[], [{ account: 'acme', repositories: 0 }]] as const) {
      const page = githubPage(look({ installed }))
      expect(step(page, 'install')?.done).toBe(false)
      expect(step(page, 'install')?.press?.label).toBe('Install it on GitHub')
    }
    expect(
      step(githubPage(look({ installed: [{ account: 'me', repositories: 'all' }] })), 'install')
        ?.said,
    ).toBe('installed on every repository of me')
  })

  it('says GitHub could not be asked rather than that it is installed nowhere', () => {
    const page = githubPage(look({ installed: { problem: 'github.com answered 502' } }))
    expect(step(page, 'install')?.done).toBe(false)
    expect(step(page, 'install')?.said).toContain('could not be asked')
    expect(step(page, 'install')?.said).toContain('502')
  })

  it('offers no install press without a slug to address the App by', () => {
    const page = githubPage(look({ app: { id: '4242', slug: null }, installed: [] }))
    expect(step(page, 'install')?.press).toBeUndefined()
  })
})

describe('what each source’s page may be asked', () => {
  it('has a back only after a press that has one, and GitHub alone', () => {
    for (const source of CONNECT_SOURCES) {
      const flow = CONNECT_FLOWS[source]
      if (flow.backs.includes('made')) expect(flow.presses).toContain('make')
      if (flow.backs.includes('installed')) expect(flow.presses).toContain('install')
      expect(flow.goes.length).toBeGreaterThan(0)
    }
    // Slack and Linear are connected on a Tade Server (design §16), never here.
    expect(CONNECT_SOURCES).toEqual(['github'])
    expect(CONNECT_FLOWS.github.presses).not.toContain('keep')
  })
})
