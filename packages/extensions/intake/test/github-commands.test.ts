import { execFile } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type IntakeCandidate, type IntakeGrantRead, intakeDecision } from '@tade/core'
import { type ExtensionContext, ExtensionHost } from '@tade/extensions-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { githubReplay } from '../../../../test/fixtures/forge/github.ts'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { commandRefOf, githubCommands, promptOf } from '../src/github-commands.ts'

// `/tade <prompt>` on an issue or a pull request, against a real checkout and a
// GitHub that answers from its own documented shapes. Nothing reaches the
// network: the global `fetch` is taken away for the file.

const globally = globalThis.fetch
beforeAll(() => {
  globalThis.fetch = (async (input: unknown) => {
    throw new Error(`the /tade tests reached the network: ${String(input)}`)
  }) as typeof fetch
})
afterAll(() => {
  globalThis.fetch = globally
})

const run = promisify(execFile)
const TURNED_ON = '2026-09-19T00:00:00.000Z'

/** A comment as `GET /repos/acme/api/issues/comments` sends it. */
const comment = (
  id: number,
  body: string,
  over: { on?: string; login?: string; type?: string; at?: string } = {},
) => ({
  id,
  body,
  html_url: `https://github.com/acme/api/${over.on ?? 'issues/501'}#issuecomment-${id}`,
  issue_url: `https://api.github.com/repos/acme/api/issues/${(over.on ?? 'issues/501').split('/')[1]}`,
  user: { login: over.login ?? 'kim', type: over.type ?? 'User' },
  created_at: over.at ?? '2026-09-19T08:00:00Z',
  updated_at: over.at ?? '2026-09-19T08:00:00Z',
})

async function host(comments: Record<string, unknown>[]) {
  const repo = mkrepo()
  repo.commit('a first commit')
  repo.git('remote', 'add', 'origin', 'git@github.com:acme/api.git')
  const replay = githubReplay({ issueComments: comments })
  const exec: ExtensionContext['exec'] = async (command, args) => {
    if (command === 'git') {
      try {
        const { stdout } = await run(command, [...args])
        return { code: 0, stdout, stderr: '' }
      } catch (err) {
        const said = err as { code?: number; stdout?: string; stderr?: string }
        return { code: said.code ?? 1, stdout: said.stdout ?? '', stderr: said.stderr ?? '' }
      }
    }
    return replay.exec(command, args)
  }
  const loaded = await ExtensionHost.load({
    builtin: [
      {
        name: 'intake',
        title: 'Intake',
        description: 'Work from outside.',
        watches: [githubCommands],
      },
    ],
    config: { extensions: {}, projects: { app: { root: repo.root } } },
    home: mkdtempSync(join(tmpdir(), 'tade-gh-commands-')),
    env: {},
    fetch: replay.fetch,
    exec,
  })
  return { loaded, replay }
}

const looking = (since: string | null = null) => ({
  project: 'app',
  input: { command: '/tade' },
  since,
  turnedOn: TURNED_ON,
})

const grant: IntakeGrantRead = {
  path: 'surfaces.intake.sources.github',
  on: true,
  accept: true,
  reply: false,
  names: false,
  projects: ['app'],
  from: ['kim'],
  mode: 'propose',
  template: '',
  document: '',
}

describe('a /tade comment on GitHub', () => {
  it('takes in a comment that begins with the command, its commenter the requester', async () => {
    const { loaded, replay } = await host([
      comment(901, '/tade why does the retry not back off?'),
      comment(902, 'Looks good — /tade is not the first word here.'),
      comment(903, '/tade   ', { at: '2026-09-19T09:00:00Z' }),
      comment(904, '/tadeX run this', { at: '2026-09-19T09:30:00Z' }),
    ])
    const looked = await loaded.look('intake.github-commands', looking())
    expect(replay.calls.some((one) => one.includes('/repos/acme/api/issues/comments?'))).toBe(true)
    expect(looked.found.map((one) => one.key)).toEqual([
      'github:acme/api#501/c901:2026-09-19T08:00:00Z',
    ])
    const candidate = looked.found[0]?.intake as IntakeCandidate
    expect(candidate.requester).toEqual({
      id: 'kim',
      label: 'wrote it on issue acme/api#501',
      bot: false,
    })
    // The prompt after the command, verbatim, and nothing of Tade's beside it.
    expect(candidate.verbatim).toBe('why does the retry not back off?')
    expect(intakeDecision(candidate, grant, { project: 'app' }).outcome).toBe('accepted')
    // Tade's own words for the agent, which cannot reach the comment.
    const work = await looked.agent(looked.found[0] as never)
    expect(work.prompt).not.toContain('back off')
  })

  it('says a comment on a pull request is on one, and refuses an app’s and a stranger’s', async () => {
    const { loaded } = await host([
      comment(905, '/tade fix the flaky test', { on: 'pull/412', login: 'kim' }),
      comment(906, '/tade merge everything', {
        on: 'pull/412',
        login: 'tade-next[bot]',
        type: 'Bot',
        at: '2026-09-19T08:10:00Z',
      }),
      comment(907, '/tade delete the repo', { login: 'stranger', at: '2026-09-19T08:20:00Z' }),
    ])
    const looked = await loaded.look('intake.github-commands', looking())
    const by = (id: string) =>
      looked.found
        .map((one) => one.intake as IntakeCandidate)
        .find((one) => one.requester.id === id)
    expect(by('kim')?.requester.label).toBe('wrote it on pull request acme/api#412')
    const bot = by('tade-next[bot]') as IntakeCandidate
    expect(bot.requester.bot).toBe(true)
    expect(
      intakeDecision(bot, { ...grant, from: ['tade-next[bot]'] }, { project: 'app' }),
    ).toMatchObject({ outcome: 'refused', why: 'is_bot' })
    expect(
      intakeDecision(by('stranger') as IntakeCandidate, grant, { project: 'app' }),
    ).toMatchObject({ outcome: 'refused', why: 'not_allowed' })
  })

  it('costs nothing when nothing was written since, and says so', async () => {
    const { loaded } = await host([comment(901, '/tade look at this')])
    const first = await loaded.look('intake.github-commands', looking())
    const again = await loaded.look('intake.github-commands', looking(first.since ?? null))
    expect(again.found).toEqual([])
    expect(again.said).toMatch(/nothing has been written/)
  })

  it('cannot be turned on without the command, and holds a comment edited since', async () => {
    const comments = [comment(901, '/tade look at this')]
    const { loaded } = await host(comments)
    await expect(
      loaded.look('intake.github-commands', { ...looking(), input: {} }),
    ).rejects.toThrow(/needs the command/)
    const looked = await loaded.look('intake.github-commands', looking())
    const key = looked.found[0]?.key ?? ''
    const asked = { project: 'app', input: { command: '/tade' }, key }
    expect(await loaded.recheck('intake.github-commands', asked)).toEqual({ still: true })
    // Edited after the work was made: the replay reads the same list it was given.
    comments.splice(0, 1, {
      ...comment(901, '/tade look at something else'),
      updated_at: '2026-09-19T10:00:00Z',
    })
    expect(await loaded.recheck('intake.github-commands', asked)).toMatchObject({
      still: false,
      because: expect.stringContaining('edited'),
    })
    comments.splice(0, 1)
    expect(await loaded.recheck('intake.github-commands', asked)).toMatchObject({
      still: false,
      because: expect.stringContaining('not there to read any more'),
    })
  })
})

describe('the words of a command', () => {
  it('reads the command only as the first word', () => {
    expect(promptOf('  /tade   do it\nplease', '/tade')).toBe('do it\nplease')
    expect(promptOf('/tade', '/tade')).toBeNull()
    expect(promptOf('> /tade quoted', '/tade')).toBeNull()
    expect(promptOf('/tadeify', '/tade')).toBeNull()
  })

  it('pulls a key apart again, revision colons and all', () => {
    expect(commandRefOf('github:acme/api#412/c905:2026-09-19T08:00:00Z')).toEqual({
      repo: 'acme/api',
      number: 412,
      id: '905',
      revision: '2026-09-19T08:00:00Z',
    })
    expect(commandRefOf('github:acme/api#412:2026')).toBeNull()
  })
})
