import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import { latestIndexed, openKnowledgeDb } from '@tade/knowledge'
import { Server } from '@tade/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { githubReplay } from '../../../test/fixtures/forge/github.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { notionReady, serverKnowledge } from '../src/server-knowledge.ts'

// The knowledge extension as a Tade Server hands it its parts
// (`server-knowledge.ts`): the server's own knowledge.db, its notes and its
// people, the mirrors kept by the owner's Tade alone, the sync with a
// `sync_repo` asked of the forge, and a member's reach into the index. Against
// a real server, real repositories and real git. Nothing reaches GitHub: the
// projects' remotes are github.com addresses git is told to find in folders
// here (`url.<folder>.insteadOf`, a setting git reads from the environment),
// GitHub's API is a replay handed to the forge, and `gh` is a stand-in on the
// PATH that is signed in to nothing, so the forge never reaches past it.

let saved: NodeJS.ProcessEnv
const running: Server[] = []
const closing: Array<() => void> = []

beforeEach(() => {
  saved = { ...process.env }
})

afterEach(async () => {
  for (const close of closing.splice(0)) close()
  for (const one of running.splice(0)) await one.close().catch(() => {})
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})

/**
 * `gh` signed in to nothing: every question fails as it would there. Every
 * call is written to its log.
 */
function fakeGh(): { log: string } {
  const bin = tmp('tade-fake-gh-')
  const log = join(bin, 'calls.log')
  writeFileSync(
    join(bin, 'gh'),
    [
      '#!/bin/sh',
      `echo "$*" >> "${log}"`,
      'echo "gh: not logged in to github.com" >&2',
      'exit 1',
      '',
    ].join('\n'),
    { mode: 0o755 },
  )
  process.env.PATH = `${bin}:${process.env.PATH ?? ''}`
  return { log }
}

/** git told to fetch each github.com address from a folder here. */
function githubIsHere(repos: Record<string, string>): void {
  const entries = Object.entries(repos)
  process.env.GIT_CONFIG_COUNT = String(entries.length)
  entries.forEach(([name, folder], i) => {
    process.env[`GIT_CONFIG_KEY_${i}`] = `url.${folder}.insteadOf`
    process.env[`GIT_CONFIG_VALUE_${i}`] = `https://github.com/${name}.git`
  })
}

/** A project's checkout whose origin is `acme/<name>` on GitHub, and the repository it was pushed to. */
function project(name: string) {
  const pushed = mkrepo()
  pushed.commit(name, {
    'package.json': `{"name":"@acme/${name}","version":"1.0.0"}\n`,
    'src/server.ts': `export function list() {}\napp.get('/${name}/entries/:id', list)\n`,
  })
  const checkout = mkrepo()
  checkout.git('remote', 'add', 'origin', `https://github.com/acme/${name}.git`)
  return { pushed, checkout }
}

async function server(): Promise<Server> {
  const home = tmp('tade-server-knowledge-')
  const opened = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    trouble: () => {},
  })
  running.push(opened)
  return opened
}

const noNetwork: typeof fetch = async (input) => {
  throw new Error(`no network in tests: ${String(input)}`)
}

/**
 * The extension as the server's Tade for `user` loads it, over these projects
 * and settings, its forges reaching GitHub through `github` — no network unless
 * a test hands it a replay.
 */
async function knowledgeFor(
  on: Server,
  user: string,
  projects: Record<string, { root: string }>,
  settings: Record<string, unknown> = {},
  env: Record<string, string> = {},
  github: typeof fetch = noNetwork,
) {
  const config = ConfigSchema.parse({ projects, extensions: { knowledge: settings } })
  const made = serverKnowledge({ server: on, user, config, env, fetch: github })
  closing.push(made.close)
  const host = await ExtensionHost.load({
    builtin: [made.extension],
    config: { extensions: config.extensions, projects },
    home: tmp('tade-server-knowledge-tade-'),
    env: {},
    fetch: noNetwork,
  })
  return host
}

const look = (project: string, rang?: string[]) => ({
  project,
  input: {},
  since: null,
  turnedOn: '2026-12-13T08:00:00.000Z',
  ...(rang ? { rang } : {}),
})

describe('the server’s knowledge, kept by its owner', () => {
  it('mirrors and indexes a project’s repository at a push, and stops a sync with a public repository, saying why', async () => {
    const { log } = fakeGh()
    // GitHub, asked with a token the server has: acme/notes is public.
    const github = githubReplay()
    const asked = () => github.calls.filter((one) => one.endsWith('/repos/acme/notes'))
    const ledger = project('ledger')
    githubIsHere({ 'acme/ledger': ledger.pushed.root })
    const on = await server()
    const host = await knowledgeFor(
      on,
      on.owner,
      { ledger: { root: ledger.checkout.root } },
      { sync_repo: 'acme/notes' },
      { GITHUB_TOKEN: 'ghp_server' },
      github.fetch,
    )

    const rung = await host.look('knowledge.mirrors', look('ledger', ['acme/ledger']))
    const why = 'the repository is public, and pages and notes describe your private code'
    expect(rung).toMatchObject({
      found: [],
      said: `the sync with acme/notes stopped: ${why}`,
    })
    const db = openKnowledgeDb(join(on.home, 'knowledge.db'))
    closing.push(() => db.close())
    expect(latestIndexed(db, 'acme/ledger')).toBe(ledger.pushed.head())
    // Stopped is written down, so a restart does not sync with it either.
    expect(
      JSON.parse(readFileSync(join(on.home, 'knowledge-sync-state.json'), 'utf8')),
    ).toMatchObject({ status: 'stopped', why })
    // Asked of the forge, once, and never of whatever `gh` this machine has.
    expect(asked()).toEqual(['GET https://api.github.com/repos/acme/notes'])
    expect(existsSync(log)).toBe(false)

    // Within five minutes it does not ask the forge again, and nothing new was pushed.
    const again = await host.look('knowledge.mirrors', look('ledger'))
    expect(again.found).toEqual([])
    expect(again.said ?? null).toBeNull()
    expect(asked()).toHaveLength(1)
  })

  it('waits where the forge cannot say whether the sync repository is private', async () => {
    fakeGh()
    const ledger = project('ledger')
    githubIsHere({ 'acme/ledger': ledger.pushed.root })
    const on = await server()
    const host = await knowledgeFor(
      on,
      on.owner,
      { ledger: { root: ledger.checkout.root } },
      { sync_repo: 'acme/hidden' },
    )
    expect(await host.look('knowledge.mirrors', look('ledger'))).toMatchObject({
      found: [],
      said: 'the sync with acme/hidden waited: the forge could not say whether the repository is private',
    })
    expect(existsSync(join(on.home, 'knowledge-sync-state.json'))).toBe(false)
  })

  it('says a sync_repo that is not a repository, a checkout with no remote, and a repository nothing is pushed to', async () => {
    const { log } = fakeGh()
    const ledger = project('ledger')
    const empty = project('empty')
    mkdirSync(join(empty.pushed.root, '..', 'bare'))
    const bare = join(empty.pushed.root, '..', 'bare')
    empty.pushed.git('init', '-q', '--bare', bare)
    githubIsHere({ 'acme/ledger': ledger.pushed.root, 'acme/empty': bare })
    const lonely = mkrepo()
    const on = await server()
    const host = await knowledgeFor(
      on,
      on.owner,
      {
        ledger: { root: ledger.checkout.root },
        empty: { root: empty.checkout.root },
        lonely: { root: lonely.root },
      },
      { sync_repo: 'not a repo' },
    )
    expect(await host.look('knowledge.mirrors', look('ledger'))).toMatchObject({
      found: [],
      said: 'sync_repo "not a repo" is not a repository (owner/name), so nothing is synced',
    })
    expect(await host.look('knowledge.mirrors', look('lonely'))).toMatchObject({
      found: [],
      said: `${lonely.root} has no remote: there is nothing to push to`,
    })
    const none = await knowledgeFor(on, on.owner, { empty: { root: empty.checkout.root } })
    expect(await none.look('knowledge.mirrors', look('empty'))).toMatchObject({
      found: [],
      said: 'nothing is pushed to acme/empty yet',
    })
    // Nothing was synced, so the forge was never asked.
    expect(existsSync(log)).toBe(false)
  })
})

describe('the server’s knowledge, asked by a member of a team', () => {
  it('keeps nothing itself, and leaves out of a member’s answer what she may not read', async () => {
    fakeGh()
    const ledger = project('ledger')
    githubIsHere({ 'acme/ledger': ledger.pushed.root })
    const on = await server()
    const projects = { ledger: { root: ledger.checkout.root } }
    const question = { question: 'how are ledger entries listed?', repos: ['acme/ledger'] }
    const asOrchestrator = { caller: { kind: 'orchestrator' as const } }
    // The owner's Tade fills the index, and reads all of it: what stops an
    // answer there is the model, in the lending's own words.
    const owners = await knowledgeFor(on, on.owner, projects)
    await owners.look('knowledge.mirrors', look('ledger', ['acme/ledger']))
    const theirs = await owners.call('knowledge_ask', question, asOrchestrator)
    expect(theirs.said).toBe('That wants research.')
    expect(theirs.text).toContain(
      'Not answered from what Tade knows: there is no model to draft with: this server takes no devices (--no-listen), so no node is linked to it.',
    )

    await on.team.setMode(on.owner, 'team')
    const bea = await on.team.accept((await on.team.invite(on.owner, { role: 'member' })).secret, {
      name: 'Bea',
    })
    const hers = await knowledgeFor(on, bea.id, projects, {}, { TYPESAFE_API_KEY: 'tsk-test' })
    expect(await hers.look('knowledge.mirrors', look('ledger'))).toMatchObject({
      found: [],
      said: 'nothing keeps the knowledge layer here',
    })
    // No grant and no GitHub account linked to her: the repository is not hers to read.
    const asked = await hers.call('knowledge_ask', question, asOrchestrator)
    expect(asked.said).toBe('That wants research.')
    expect(asked.text).toContain(
      'Not answered from what Tade knows: nothing the knowledge layer holds is about this.',
    )
    expect(asked.text).toMatch(/\d+ things? you may not read on this server (was|were) left out/)
    expect(asked.data).toMatchObject({ kind: 'research' })
    // Kept under her own folder.
    expect(readFileSync(join(on.home, 'users', bea.id, 'answers.jsonl'), 'utf8')).toContain(
      'how are ledger entries listed?',
    )
  })
})

describe('Save to Notion under an answer', () => {
  it('is offered only where Notion is on and its connection’s token is there', () => {
    const config = (notion?: Record<string, unknown>) =>
      ConfigSchema.parse({ extensions: notion ? { notion } : {} })
    expect(notionReady(config(), {})).toBe(false)
    expect(notionReady(config({ token: 'ntn_kept' }), {})).toBe(true)
    expect(notionReady(config(), { NOTION_TOKEN: 'ntn_env' })).toBe(true)
    expect(notionReady(config({ token: '  ' }), {})).toBe(false)
    expect(notionReady(config({ enabled: false, token: 'ntn_kept' }), {})).toBe(false)
  })
})
