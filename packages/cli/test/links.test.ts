import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Workbench } from '@tade/workbench'
import { takeAccountRequests } from '@tade/workbench/account-requests'
import type { LinkChange } from '@tade/workbench/linking'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { linking } from '../src/commands/links.ts'
import { run } from '../src/program.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

// `tade links`, as the binary, with nobody at the terminal: it says what a change would stop and
// saves nothing, because the press that saves it is a person's.

describe('tade links', () => {
  let home: string
  const tade = (...args: string[]): Promise<{ code: number | null; out: string; err: string }> =>
    new Promise((resolve) => {
      const env = { ...process.env, TADE_HOME: home, HOME: home, TADE_NO_GH: '1' }
      const child = spawn(process.execPath, [bin, ...args], { env })
      let out = ''
      let err = ''
      child.stdout.setEncoding('utf8').on('data', (d: string) => {
        out += d
      })
      child.stderr.setEncoding('utf8').on('data', (d: string) => {
        err += d
      })
      child.on('exit', (code) => resolve({ code, out, err }))
    })
  const file = () => readFileSync(join(home, 'config.yaml'), 'utf8')

  beforeEach(() => {
    home = tmp('tade-cli-links-')
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'accounts:',
        '  northwind: { harness: durable }',
        '  spare: { harness: durable, every_project: true }',
        'projects:',
        '  ledger: { root: /src/ledger, links: [{ account: northwind }] }',
        '  tides: { root: /src/tides }',
        '',
      ].join('\n'),
    )
  })

  it('lists each project’s accounts, and which may see every project', async () => {
    const said = JSON.parse((await tade('links', '--json')).out)
    expect(said).toEqual({
      projects: [
        {
          project: 'ledger',
          links: [{ at: 1, account: 'northwind', for: ['small', 'medium', 'large'] }],
        },
        { project: 'tides', links: null },
      ],
      everyProject: ['spare'],
    })
    expect((await tade('links')).out).toContain('may see every project: spare')
  })

  it('lists each link’s model, work and thinking in order, and refuses a size there is not', async () => {
    writeFileSync(
      join(home, 'config.yaml'),
      file().replace(
        'links: [{ account: northwind }]',
        'share: evenly, links: [{ account: northwind, model: claude-opus-5-6, for: [large], thinking: high }, { account: northwind, model: sonnet }]',
      ),
    )
    const said = (await tade('links')).out
    expect(said).toMatch(
      /ledger +1\. northwind · claude-opus-5-6 for heavy work thinks: high · always\n +2\. northwind · sonnet · always\n +shared evenly/,
    )
    const bad = await tade('links', 'add', 'tides', 'spare', '--for', 'huge')
    expect(bad.code).toBe(2)
    expect(bad.err).toContain('for:')
  }, 60_000)

  it('says what a change means and saves nothing with nobody there to press', async () => {
    const before = file()
    for (const args of [
      ['links', 'add', 'tides', 'spare'],
      ['links', 'clear', 'ledger'],
      ['accounts', 'every-project', 'northwind', 'on'],
    ]) {
      const ran = await tade(...args)
      expect(ran.out, args.join(' ')).toMatch(/stops because of it/)
      expect(ran.err).toContain('Nothing was saved')
    }
    expect(file()).toBe(before)
  }, 60_000)
})

// The same, in this worker, where the answer at the terminal can be given.
describe('answering at the terminal', () => {
  let home: string
  let saved: NodeJS.ProcessEnv
  let window: Workbench | null = null
  const file = () => readFileSync(join(home, 'config.yaml'), 'utf8')

  beforeEach(() => {
    saved = { ...process.env }
    home = tmp('tade-cli-links-here-')
    const bin = join(home, 'bin')
    mkdirSync(bin)
    writeFileSync(
      join(bin, 'claude'),
      `#!/bin/sh\necho '{"loggedIn":true,"email":"a@northwind.test","subscriptionType":"max","authMethod":"claude.ai"}'\n`,
    )
    chmodSync(join(bin, 'claude'), 0o755)
    writeFileSync(
      join(home, 'config.yaml'),
      'accounts:\n  northwind: { harness: durable }\nprojects:\n  ledger: { root: /src/ledger }\n',
    )
    Object.assign(process.env, {
      HOME: home,
      TADE_HOME: home,
      TADE_NO_GH: '1',
      PATH: `${bin}${delimiter}${process.env.PATH}`,
    })
  })
  afterEach(async () => {
    await window?.close()
    window = null
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  })

  /** A change, answered `yes` or not: what was said, what was asked, and the exit code. */
  async function answered(change: LinkChange, yes: boolean, read = 'stops because of it') {
    const said: string[] = []
    const asked: string[] = []
    let code = 0
    const say = (line: string) => void said.push(line)
    await linking({ out: say, err: say }, (one) => (code = one), change, {
      interactive: true,
      ask: async (question, unsaid) => {
        // Enter alone is a no, and what it would do was read first.
        expect(unsaid).toBe(false)
        expect(said.join('\n')).toContain(read)
        asked.push(question)
        return yes
      },
    })
    return { said: said.join('\n'), asked, code }
  }
  const LINK: LinkChange = { do: 'link', project: 'ledger', account: 'northwind' }

  it('saves on a yes, and nothing on a no', async () => {
    const before = file()
    const no = await answered(LINK, false)
    expect(no.said).toContain('Nothing was saved.')
    expect(file()).toBe(before)
    const yes = await answered(LINK, true)
    expect(yes.asked).toEqual(['Save it?'])
    expect(yes.said).toContain('ledger is linked to northwind.')
    expect(file()).toContain('northwind')
    expect(file()).toContain('links:')
    const out: string[] = []
    const listed = await run(['node', 'tade', 'links'], {
      out: (line) => out.push(line),
      err: () => {},
    })
    expect(listed).toBe(0)
    expect(out.join('\n')).toMatch(/ledger +1\. northwind · any model it has/)
    expect((await answered({ do: 'clear', project: 'ledger' }, true)).said).toContain(
      'ledger has no linked accounts.',
    )
    expect(file()).not.toContain('links:')
  }, 60_000)

  it('says what a project’s agents are given, and allows one more on a yes', async () => {
    process.env.TIDES_TEST_KEY = 'sesame'
    const linkedNow = await answered(LINK, true)
    expect(linkedNow.said).toContain('no longer given')
    const given = async () => {
      const out: string[] = []
      await run(['node', 'tade', 'links', 'given', 'ledger'], {
        out: (line) => out.push(line),
        err: () => {},
      })
      return out.join('\n')
    }
    expect(await given()).toContain('TIDES_TEST_KEY')
    expect(await given()).not.toContain('sesame')
    // As the command reads a name, with nobody at the terminal: said, and not saved.
    const said: string[] = []
    const say = (line: string) => void said.push(line)
    await run(['node', 'tade', 'links', 'allow', 'ledger', 'TIDES_TEST_KEY'], {
      out: say,
      err: say,
    })
    expect(said.join('\n')).toContain('get the variable TIDES_TEST_KEY')
    expect(file()).not.toContain('allow:')
    const change = {
      do: 'allow',
      project: 'ledger',
      what: 'env',
      name: 'TIDES_TEST_KEY',
    } as const
    const { said: did } = await answered(change, true, 'get the variable')
    expect(did).toContain('TIDES_TEST_KEY is allowed for ledger.')
    expect(await given()).toContain('You allowed: TIDES_TEST_KEY.')
  }, 60_000)

  it('takes what becomes of other folders, and refuses a word that is none', async () => {
    await answered(LINK, true)
    const said: string[] = []
    const say = (line: string) => void said.push(line)
    const folders = (mode: string) =>
      run(['node', 'tade', 'links', 'folders', 'ledger', mode], { out: say, err: say })
    expect(await folders('never')).toBe(2)
    expect(said.join('\n')).toContain('not one of report, block, off')
    await folders('block')
    expect(said.join('\n')).toContain('Nothing was saved')
    expect(file()).not.toContain('other_folders')
  }, 60_000)

  it('makes a project group a company, and lists each with its accounts', async () => {
    writeFileSync(
      join(home, 'config.yaml'),
      'accounts:\n  northwind: { harness: durable }\n  spare: { harness: durable }\nprojects:\n  ledger: { root: /src/ledger, group: nw }\ngroups:\n  nw: { title: Northwind }\n',
    )
    const listed = async (...args: string[]) => {
      const out: string[] = []
      const say = (line: string) => void out.push(line)
      await run(['node', 'tade', 'companies', ...args], { out: say, err: say })
      return out.join('\n')
    }
    expect(await listed()).toContain('tade companies mark')
    // With nobody at the terminal it is said and not saved.
    expect(await listed('mark', 'nw')).toContain('Nothing was saved')
    await answered({ do: 'company', group: 'nw', on: true }, true)
    await answered({ do: 'give', account: 'northwind', company: 'nw' }, true)
    expect(await listed('add', 'nw', 'spare')).toContain("spare will be Northwind's")
    expect(await listed('remove', 'nw', 'northwind')).toContain('northwind will be no company')
    expect(await listed('clear', 'nw')).toContain('no company')
    await answered(LINK, true)
    expect(await listed()).toMatch(/Northwind: northwind\n +ledger +northwind/)
    expect(JSON.parse(await listed('--json')).companies).toEqual([
      {
        company: 'nw',
        title: 'Northwind',
        accounts: ['northwind'],
        projects: [{ project: 'ledger', links: ['northwind'] }],
      },
    ])
  }, 60_000)

  it('asks nothing where it could not be done, and says why', async () => {
    const none = await answered({ ...LINK, account: 'nobody' }, true)
    expect(none.asked).toEqual([])
    expect(none.said).toContain('no account called nobody')
    expect(none.code).toBe(1)
  }, 60_000)

  it('hands it to the window that holds the home, which saves it', async () => {
    const holding = await Workbench.open({ home, version: '9.9.9', harnessHome: home })
    window = holding
    let over = false
    const beats = (async () => {
      while (!over) {
        await takeAccountRequests(home, holding)
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
    })()
    try {
      const yes = await answered(LINK, true)
      expect(yes.said).toContain('ledger is linked to northwind.')
    } finally {
      over = true
      await beats
    }
    expect(holding.config.projects.ledger?.links).toEqual([
      { account: 'northwind', who: expect.any(String) },
    ])
  }, 60_000)
})
