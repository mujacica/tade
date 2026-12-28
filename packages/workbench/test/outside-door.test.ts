import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Leaving, OutsideDoor, type SignedInAs } from '@tade/core'
import type { Question } from '@tade/judges-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { makeJudge } from '../src/judges.ts'

// The door for what reaches a model outside the harness, over a real config file. What it answers
// is held to `links.ts`; what is held here is that it asks at every send, and refuses when it
// cannot tell. Every project and account is made up.

const ACCOUNTS = [
  'accounts:',
  '  northwind: { harness: durable }',
  '  bluefin-team: { harness: durable }',
  '  spare: { harness: durable, every_project: true }',
  '  keyed: { harness: durable, kind: api-key }',
]
const LINKED = [
  ...ACCOUNTS,
  'projects:',
  '  ledger: { root: /src/ledger, links: [{ account: northwind }] }',
  '  tides: { root: /src/tides, links: [{ account: bluefin-team }] }',
  '  notebook: { root: /src/notebook }',
  '',
].join('\n')
const PLAIN = LINKED.replace(/, links: \[.*\] }/g, ' }')

function door(yaml: string | null, signedIn?: () => Promise<SignedInAs>) {
  const home = tmp('tade-door-')
  const write = (text: string) => writeFileSync(join(home, 'config.yaml'), text)
  if (yaml !== null) write(yaml)
  const opts = { home, ...(signedIn ? { signedIn } : {}) }
  const claude = (account: string | null, env: Record<string, string> = {}): Leaving['to'] => ({
    claude: account,
    env: { ...(account ? { CLAUDE_CONFIG_DIR: join(home, 'accounts', account) } : {}), ...env },
  })
  return { home, write, claude, door: new OutsideDoor(opts) }
}

const SERVICE = { service: 'the judge jev' }

describe('with no links', () => {
  it('lets everything out, whatever it says of itself, and with no config at all', async () => {
    for (const yaml of [PLAIN, null]) {
      const one = door(yaml)
      expect(one.door.inUse()).toBe(false)
      expect(await one.door.why({ projects: [], to: SERVICE })).toBeNull()
      expect(await one.door.why({ projects: [], every: true, to: SERVICE })).toBeNull()
      const keyed = one.claude('northwind', { ANTHROPIC_API_KEY: 'k' })
      expect(await one.door.why({ projects: ['ledger'], to: keyed })).toBeNull()
    }
  })
})

describe('once a project is linked', () => {
  it('lets a project out only to an account it links, or one marked for all of them', async () => {
    const one = door(LINKED)
    const why = (projects: string[], account: string | null) =>
      one.door.why({ projects, to: one.claude(account) })
    expect(await why(['ledger'], 'northwind')).toBeNull()
    expect(await why(['ledger'], 'spare')).toBeNull()
    expect(await why(['notebook'], null)).toBeNull()
    expect(await why(['ledger'], 'bluefin-team')).toContain('ledger is linked to northwind')
    expect(await why(['ledger'], null)).toContain('ledger is linked to northwind')
    expect(await why(['ledger', 'tides'], 'northwind')).toContain('tides is linked to bluefin-team')
    expect(await why(['notebook'], 'northwind')).toContain('notebook is not one of them')
  })

  it('refuses one that cannot say which project it is about', async () => {
    const one = door(LINKED)
    for (const to of [SERVICE, one.claude('northwind'), one.claude('spare')])
      expect(await one.door.why({ projects: [], to })).toContain('was not said')
    expect(await one.door.why({ projects: ['gone'], to: SERVICE })).toContain('Open gone again')
  })

  it('takes what may be about any project only to a marked account', async () => {
    const one = door(LINKED)
    const any = { projects: [], every: true }
    expect(await one.door.why({ ...any, to: one.claude('spare') })).toBeNull()
    expect(await one.door.why({ ...any, to: one.claude('northwind') })).toContain('not marked')
    expect(await one.door.why({ ...any, to: SERVICE })).toContain('only Claude accounts')
  })

  it('sends a service nothing of a linked project, and the rest as before', async () => {
    const one = door(LINKED)
    expect(await one.door.why({ projects: ['ledger'], to: SERVICE })).toContain(
      'nothing of it may go to the judge jev',
    )
    expect(await one.door.why({ projects: ['notebook'], to: SERVICE })).toBeNull()
    await expect(one.door.pass({ projects: ['ledger'], to: SERVICE })).rejects.toThrow(
      /^Not sent\. /,
    )
    await one.door.pass({ projects: ['notebook'], to: SERVICE })
  })

  it('reads the config as it is at each ask', async () => {
    const one = door(LINKED)
    const ask = () => one.door.why({ projects: ['ledger'], to: one.claude('northwind') })
    expect(await ask()).toBeNull()
    one.write(LINKED.replace('{ account: northwind }', '{ account: spare }'))
    expect(await ask()).toContain('ledger is linked to spare')
    one.write('projects: [')
    expect(await ask()).toContain('does not load')
    rmSync(join(one.home, 'config.yaml'))
    expect(await ask()).toContain('could not be read')
  })
})

describe('who really receives it', () => {
  it('refuses a folder that is no account, a key’s account, and an environment that sends elsewhere', async () => {
    const one = door(LINKED)
    const why = (to: Leaving['to']) => one.door.why({ projects: ['ledger'], to })
    expect(await why({ claude: 'northwind', env: {} })).toContain('not an account Tade has')
    expect(await why(one.claude('keyed'))).toContain('paid for with an API key')
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK'])
      expect(await why(one.claude('northwind', { [name]: '1' }))).toContain(`${name} is set`)
  })

  it('refuses somebody else than was linked, and where nothing can say who', async () => {
    const linked = LINKED.replace('{ account: northwind }', '{ account: northwind, who: them }')
    let mark: string | null = 'them'
    let asked = 0
    const one = door(linked, async () => {
      asked += 1
      return { mark, problem: mark ? null : 'signed out' }
    })
    const why = () => one.door.why({ projects: ['ledger'], to: one.claude('northwind') })
    expect(await why()).toBeNull()
    expect(await why()).toBeNull()
    expect(asked).toBe(1)
    mark = 'other'
    // Another door is another process: it asks for itself.
    const again = new OutsideDoor({ home: one.home, signedIn: async () => ({ mark }) })
    const to = one.claude('northwind')
    expect(await again.why({ projects: ['ledger'], to })).toContain('somebody else')
    mark = null
    expect(await again.why({ projects: ['ledger'], to })).toContain('could not be told')
    const unable = new OutsideDoor({ home: one.home })
    expect(await unable.why({ projects: ['ledger'], to })).toContain('could not be told')
    const broke = new OutsideDoor({
      home: one.home,
      signedIn: () => Promise.reject(new Error('claude went')),
    })
    expect(await broke.why({ projects: ['ledger'], to })).toContain('claude went')
  })
})

describe('a judge', () => {
  const QUESTIONS: Question[] = [{ id: 'one', kind: 'yes-no', ask: 'is it?' }]

  function asking(yaml: string) {
    const one = door(yaml)
    const sent: string[] = []
    const fetch = (async (url: string | URL | Request) => {
      sent.push(String(url))
      return Response.json({ model: 'jev-1', answers: { one: { type: 'noul', noul: 0.2 } } })
    }) as typeof globalThis.fetch
    const judge = makeJudge('jev', { key: 'k', model: 'jev-1', fetch }, one.door)
    return { judge, sent }
  }

  it('is asked nothing of a linked project, nor anything that does not say whose it is', async () => {
    const { judge, sent } = asking(LINKED)
    expect(judge.ready()).toBeNull()
    for (const about of [{ projects: ['ledger'] }, { projects: [], every: true }, undefined])
      await expect(
        judge.ask({ state: 'x', questions: QUESTIONS, ...(about ? { about } : {}) }),
      ).rejects.toMatchObject({
        message: expect.stringMatching(/^Not sent\. /),
        cannotAnswer: true,
      })
    expect(sent).toEqual([])
    await judge.ask({ state: 'x', questions: QUESTIONS, about: { projects: ['notebook'] } })
    expect(sent).toHaveLength(1)
  })

  it('is asked as before where nothing is linked, and one here is never held', async () => {
    const { judge, sent } = asking(PLAIN)
    await judge.ask({ state: 'x', questions: QUESTIONS })
    expect(sent).toHaveLength(1)
    const here = makeJudge('scripted', { answers: { one: 0.4 } }, door(LINKED).door)
    expect((await here.ask({ state: 'x', questions: QUESTIONS })).answers.one).toMatchObject({
      probability: 0.4,
    })
  })
})

describe('nothing else in Tade sends to a model', () => {
  const root = fileURLToPath(new URL('../../..', import.meta.url))
  /** What reaches a model, and the files that may: the harness's own, and what the door stands in front of. */
  const SENDS: readonly [RegExp, readonly string[]][] = [
    [
      /\/v1\/messages|\/chat\/completions|\/v1\/responses/,
      // The second reads which models a public list says take that address, and sends nothing to it.
      ['packages/answers/src/drafter.ts', 'packages/extensions/models/src/catalog.ts'],
    ],
    [/\/audio\/transcriptions/, ['packages/voice/stt/src/openai.ts']],
    [/\/v1\/systemone/, ['packages/judges/jev/src/index.ts']],
    [/exec\(\s*'claude'/, ['packages/extensions/done-gate/src/checker.ts']],
    [/new OpenAiTranscriber\(/, ['packages/voice/stt/src/index.ts']],
    [/makeJevJudge\b/, ['packages/judges/jev/src/index.ts', 'packages/workbench/src/judges.ts']],
  ]

  it('but the files the door stands in front of', () => {
    const files = execFileSync('git', ['ls-files', '-z', '--', 'packages'], { cwd: root })
      .toString()
      .split('\0')
      .filter((file) => /\/src\/.*\.ts$/.test(file))
      // The harness's requests pass its own gate, and a box's its server's proxy.
      .filter((file) => !/^packages\/(harnesses\/durable|egress|node)\//.test(file))
    const found = SENDS.map(([sends]) =>
      files.filter((file) => {
        const code = readFileSync(join(root, file), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')
        return sends.test(code)
      }),
    )
    expect(found).toEqual(SENDS.map(([, may]) => [...may]))
  })
})
