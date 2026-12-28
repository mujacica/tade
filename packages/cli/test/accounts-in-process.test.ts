import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeHas, defaultOf, fakeClaude, OPUS_56 } from '../../../test/fixtures/fake-claude.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { run } from '../src/program.ts'

// `tade accounts`, run in this worker the way `bin.ts` runs it, where
// `accounts.test.ts` runs the binary. What is held here is what only asks: the
// list as a terminal reads it and as a script does, every refusal and its exit
// code, and a sign-in or sign-out that cannot happen saying why — never one
// that runs a harness's own sign-in, which takes the keyboard. Adding,
// choosing and removing open the workbench, and stay with the binary's test.

let saved: NodeJS.ProcessEnv

beforeEach(() => {
  saved = { ...process.env }
})

afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})

/**
 * A home of its own with `config` in it, and a PATH with nothing on it, so no
 * harness's program is here: nothing asked of Claude Code or Codex reaches the
 * one on the machine running the suite, and each says how it would be installed.
 */
function home(config: string) {
  const dir = tmp('tade-cli-accounts-here-')
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  writeFileSync(join(dir, 'config.yaml'), config)
  return { dir, bin, config: join(dir, 'config.yaml') }
}

/** `tade <args>` over `where`: what it printed, and its exit code. */
async function tade(where: { dir: string; bin: string }, args: string[]) {
  Object.assign(process.env, {
    HOME: where.dir,
    TADE_HOME: where.dir,
    PATH: where.bin,
    TADE_NO_GH: '1',
  })
  const out: string[] = []
  const err: string[] = []
  const code = await run(['node', 'tade', ...args], {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

type View = {
  harness: string
  name: string | null
  forNewAgents: boolean
  projects: string[]
  status: { signedIn: boolean; problem: string | null }
  install: { command: string } | { cannot: string } | null
}

describe('tade accounts, listing', () => {
  it('says each sign-in once, the one new agents run as marked, a project that chose it, and how to install a harness that is not here', async () => {
    const repo = mkrepo()
    const where = home(
      'accounts:\n  work:\n    harness: durable\n' +
        `projects:\n  app:\n    root: ${repo.root}\n    accounts:\n      durable: work\n`,
    )
    const json = await tade(where, ['accounts', '--json', '-c', where.config])
    expect(json.code, json.err).toBe(0)
    const views = JSON.parse(json.out) as View[]
    expect(views.map((view) => [view.harness, view.name])).toEqual([
      ['durable', null],
      ['durable', 'work'],
    ])
    const claude = views[0] as View
    const work = views[1] as View
    // The machine's own sign-in is still what new agents run as; only `app` chose `work`.
    expect(claude.forNewAgents).toBe(true)
    expect(work).toMatchObject({ forNewAgents: false, projects: ['app'] })
    // Not on this PATH, so it cannot be signed in and is said with how to get it.
    expect(claude.status.signedIn).toBe(false)
    expect(claude.install).not.toBeNull()
    // An added account is the same program, so how to install it is said once.
    expect(work.install).toBeNull()

    const text = await tade(where, ['accounts', '-c', where.config])
    expect(text.code, text.err).toBe(0)
    const lines = text.out.split('\n')
    // One row per sign-in, then a line under it, indented past the names, for
    // each thing it has to add.
    const rows = lines.filter((line) => /^(▸| ) \S/.test(line))
    expect(rows).toHaveLength(views.length)
    rows.forEach((row, at) => {
      const view = views[at] as View
      expect(row.startsWith(view.forNewAgents ? '▸ ' : '  ')).toBe(true)
      // By the account alone: never the harness, which is Tade's business.
      expect(row).toContain(view.name ?? 'own sign-in')
      expect(row).not.toContain('durable')
      if (!view.status.signedIn) expect(row).toContain(view.status.problem ?? 'not signed in')
    })
    const under = (row: string) => lines[lines.indexOf(row) + 1] ?? ''
    const workRow = rows.find((row) => /\swork\s/.test(row)) ?? ''
    expect(under(workRow).trim()).toBe('new agents in app')
    const claudeRow = rows.find((row) => row.includes('own sign-in')) ?? ''
    const install = claude.install as { command: string } | { cannot: string }
    expect(under(claudeRow).trim()).toBe('command' in install ? install.command : install.cannot)
  }, 60_000)

  it('lists the own sign-in by the name it was given', async () => {
    const where = home('workers:\n  default_names:\n    durable: sentry\n')
    const text = await tade(where, ['accounts', '-c', where.config])
    expect(text.code, text.err).toBe(0)
    expect(text.out).toMatch(/▸ sentry\s/)
  }, 60_000)

  it('lists a sign-in and an account a config filed under Claude Code as the one there is', async () => {
    // Written before Pi Durable was the one harness: its Claude Code sign-in
    // is the one Pi Durable borrows, so nothing named there is lost.
    const where = home(
      'accounts:\n  work:\n    harness: claude-code\n' +
        'workers:\n  default_names:\n    claude-code: sentry\n',
    )
    const text = await tade(where, ['accounts', '-c', where.config])
    expect(text.code, text.err).toBe(0)
    expect(text.out).toMatch(/▸ sentry\s/)
    expect(text.out).toMatch(/ {2}work\s/)
    expect(text.out).not.toContain('durable')
  }, 60_000)
})

describe('tade accounts models', () => {
  /** Two accounts in folders of their own, with a stand-in `claude` on the PATH. */
  function two() {
    const [team, solo] = [tmp('tade-cli-team-'), tmp('tade-cli-solo-')]
    const where = home(
      `accounts:\n  team: { harness: durable, folder: ${team} }\n  solo: { harness: durable, folder: ${solo} }\n` +
        'workers:\n  own_sign_in: false\n  accounts: { durable: team }\norchestrator:\n  account: team\n',
    )
    return { team, solo, where: { ...where, bin: `${fakeClaude().bin}:/usr/bin:/bin` } }
  }

  it('says what each account has once asked, and why one could not be', async () => {
    const { team, where } = two()
    claudeHas(team, 'team@example.com', [defaultOf(OPUS_56), OPUS_56])
    const before = await tade(where, ['accounts', 'models'])
    expect(before.out).toBe('team: models never read\nsolo: models never read')

    const asked = await tade(where, ['accounts', 'models', '--refresh'])
    expect(asked.code, asked.err).toBe(0)
    expect(asked.out).toContain('team: 1 model, read just now')
    expect(asked.out).toMatch(/claude-code\/claude-opus-5-6 +Claude Opus 5\.6 \(its default\)/)
    expect(asked.out).toContain('solo: models never read: not signed in yet')

    // Kept: read back without asking, and only the one named.
    const one = await tade(where, ['accounts', 'models', 'team', '--json'])
    expect(JSON.parse(one.out)).toMatchObject([
      { account: 'team', problem: null, models: [{ id: 'claude-code/claude-opus-5-6' }] },
    ])
    expect((await tade(where, ['accounts', '-c', where.config])).out).toContain('1 model, read')
  }, 60_000)

  it('reads an account’s models as it is signed in', async () => {
    const { solo, where } = two()
    claudeHas(solo, 'solo@example.com', [OPUS_56])
    expect((await tade(where, ['accounts', 'sign-in', 'solo', '-c', where.config])).code).toBe(0)
    expect((await tade(where, ['accounts', 'models', 'solo'])).out).toContain('solo: 1 model, read')
  }, 60_000)

  it('refuses an account there is none of, and a config it cannot read', async () => {
    const { where } = two()
    const nobody = await tade(where, ['accounts', 'models', 'nobody'])
    expect(nobody).toMatchObject({ code: 2, err: 'no account called nobody' })
    writeFileSync(where.config, 'accounts: 3\n')
    expect((await tade(where, ['accounts', 'models'])).code).toBe(2)
  }, 60_000)
})

describe('tade accounts beside a config named with -c', () => {
  /** This home's `work`, and another config's `work`, in a folder each; `claude` is a stand-in. */
  function same() {
    const [here, there, elsewhere] = [tmp('tade-here-'), tmp('tade-there-'), tmp('tade-else-')]
    const config = (dir: string) =>
      `accounts:\n  work: { harness: durable, folder: ${dir} }\n` +
      'workers:\n  own_sign_in: false\n  accounts: { durable: work }\norchestrator:\n  account: work\n'
    const where = home(config(here))
    const other = join(elsewhere, 'config.yaml')
    writeFileSync(other, config(there))
    const claude = `${fakeClaude().bin}:/usr/bin:/bin`
    const signedIn = (dir: string) => existsSync(join(dir, 'signed-in'))
    return { here, there, elsewhere, other, signedIn, where: { ...where, bin: claude } }
  }

  it('signs in the account of the config that was named, and keeps its models there', async () => {
    const { here, there, elsewhere, other, signedIn, where } = same()
    for (const dir of [here, there]) {
      claudeHas(dir, 'nobody', [OPUS_56])
      rmSync(join(dir, 'signed-in'))
    }
    const said = await tade(where, ['accounts', 'sign-in', 'work', '-c', other])
    expect(said.code, said.err).toBe(0)
    expect([signedIn(here), signedIn(there)]).toEqual([false, true])
    expect(existsSync(join(elsewhere, 'models', 'work.json'))).toBe(true)
    expect(existsSync(join(where.dir, 'models', 'work.json'))).toBe(false)
  }, 60_000)

  it('signs out the account of the config that was named, and leaves this home’s signed in', async () => {
    const { here, there, other, signedIn, where } = same()
    for (const dir of [here, there]) claudeHas(dir, 'me@example.com', null)
    const said = await tade(where, ['accounts', 'sign-out', 'work', '-c', other])
    expect(said, said.err).toMatchObject({ code: 0, out: 'signed work out' })
    expect([signedIn(here), signedIn(there)]).toEqual([true, false])
  }, 60_000)

  it('signs out one in a folder Tade made in that config’s own home, never this home’s of that name', async () => {
    const { elsewhere, other, signedIn, where } = same()
    for (const config of [where.config, other])
      writeFileSync(config, 'accounts:\n  work: { harness: durable }\n')
    const [mine, its] = [where.dir, elsewhere].map((one) => join(one, 'accounts', 'work'))
    for (const dir of [mine, its]) claudeHas(dir as string, 'me@example.com', null)
    const said = await tade(where, ['accounts', 'sign-out', 'work', '-c', other])
    expect(said.code, said.err).toBe(0)
    expect([signedIn(mine as string), signedIn(its as string)]).toEqual([true, false])
  }, 60_000)

  it.each([
    ['add', 'more'],
    ['remove', 'work'],
    ['folder', 'work', '--none'],
    ['move-own', '/nowhere', '--as', 'more'],
    ['own', 'on'],
    ['use', 'work'],
    ['name', 'mine'],
  ])(
    'refuses `accounts %s` there, which changes this home’s own',
    async (...args) => {
      const { other, where } = same()
      const before = readFileSync(where.config, 'utf8')
      const said = await tade(where, ['accounts', ...args, '-c', other])
      expect(said.code).toBe(2)
      expect(said.err).toContain('not of a config named with -c')
      expect(readFileSync(where.config, 'utf8')).toBe(before)
    },
    60_000,
  )
})

describe('tade accounts, refusing', () => {
  it('refuses a config it cannot read with exit 2 and how to find out why, whatever was asked', async () => {
    const where = home('accounts: [unclosed\n')
    for (const args of [
      ['accounts'],
      ['accounts', '--json'],
      ['accounts', 'sign-in', 'durable'],
      ['accounts', 'sign-out', 'durable'],
    ]) {
      const said = await tade(where, [...args, '-c', where.config])
      expect(said.code, args.join(' ')).toBe(2)
      expect(said.err).toBe(`${where.config}: invalid config (run \`tade config --check\`)`)
      expect(said.out).toBe('')
    }
  }, 60_000)

  it('reads a word that is no harness as the account, and says it does not know it', async () => {
    // The harness is never asked for: `cursor` is an account's name, not one.
    const where = home('')
    const said = await tade(where, ['accounts', 'sign-in', 'cursor', '-c', where.config])
    expect(said.code).toBe(2)
    expect(said.err).toBe('no account called cursor')
  }, 60_000)

  it('says which account it does not know', async () => {
    const where = home('accounts:\n  work:\n    harness: durable\n')
    const said = await tade(where, ['accounts', 'sign-in', 'durable', 'nope', '-c', where.config])
    expect(said.code).toBe(2)
    expect(said.err).toBe('no account called nope')
  }, 60_000)

  it('says a sign-in whose program is not on the PATH could not start, and how to fix it', async () => {
    // What a remote's sign-in did over SSH with Claude Code in ~/.local/bin:
    // exit 1 and nothing after Tade's own line. The PATH here has no `claude`.
    const where = home('')
    const said = await tade(where, ['accounts', 'sign-in', 'durable', '-c', where.config])
    expect(said.code).toBe(1)
    expect(said.err).toBe(
      "claude is not on the PATH here, so its sign-in could not start: install it, or put the folder it is in on the PATH — a command over SSH gets the system's PATH, not your login shell's",
    )
  }, 60_000)

  it('signs in the orchestrator’s own harness and account with --orchestrator, read out of this config', async () => {
    // What another machine's `/login` runs here over its link. Claude Code is
    // not on this PATH, so its sign-in is the one that could not start: the
    // orchestrator's harness, chosen here and named by nobody.
    const where = home('orchestrator:\n  harness: durable\n')
    const said = await tade(where, ['accounts', 'sign-in', '--orchestrator', '-c', where.config])
    expect(said.code).toBe(1)
    expect(said.err).toContain('claude is not on the PATH here')
    // And the account it runs as, where that is one paid for with a key.
    const keyed = home(
      'accounts:\n  ci:\n    harness: durable\n    kind: api-key\norchestrator:\n  harness: durable\n  account: ci\n',
    )
    const key = await tade(keyed, ['accounts', 'sign-in', '--orchestrator', '-c', keyed.config])
    expect(key.code).toBe(2)
    expect(key.err).toBe('ci is paid for with an API key: set it in Settings, Accounts')
  }, 60_000)

  it('signs in your own sign-in where none is named, and never an account beside --orchestrator', async () => {
    const where = home('')
    // No harness asked for: nothing named is your own sign-in, whose program is not on this PATH.
    const none = await tade(where, ['accounts', 'sign-in', '-c', where.config])
    expect(none.code).toBe(1)
    expect(none.err).toContain('claude is not on the PATH here')
    const both = await tade(where, [
      'accounts',
      'sign-out',
      'durable',
      '--orchestrator',
      '-c',
      where.config,
    ])
    expect(both.code).toBe(2)
    expect(both.err).toBe(
      '--orchestrator names its own account: `tade accounts sign-out --orchestrator`',
    )
  }, 60_000)

  it('sends an account paid for with a key to Settings rather than signing it in', async () => {
    const where = home('accounts:\n  ci:\n    harness: durable\n    kind: api-key\n')
    const said = await tade(where, ['accounts', 'sign-in', 'durable', 'ci', '-c', where.config])
    expect(said.code).toBe(2)
    expect(said.err).toBe('ci is paid for with an API key: set it in Settings, Accounts')
    expect(said.out).toBe('')
  }, 60_000)

  it('says why a sign-out cannot happen here rather than running one', async () => {
    // Pi Durable signs out through the Claude Code it borrows a sign-in from,
    // and the PATH here has none.
    const where = home('')
    const said = await tade(where, ['accounts', 'sign-out', 'durable', '-c', where.config])
    expect(said.code).toBe(2)
    expect(said.err).toBe('there is no claude on this machine')
    expect(said.out).toBe('')
  }, 60_000)
})
