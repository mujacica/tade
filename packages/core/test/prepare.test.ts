import { describe, expect, it } from 'vitest'
import {
  ConfigSchema,
  composeAgentPrompt,
  cutShortTold,
  endingTold,
  fromCursor,
  fromDevcontainer,
  fromLockfiles,
  fromPackageJson,
  type PrepareSources,
  parseJsonc,
  readingOf,
  SETUP_TOLD_EXIT,
  setupEndedFrom,
  setupLine,
  setupSaid,
  spanOf,
} from '../src/index.ts'

const NOTHING: PrepareSources = {
  worktreeinclude: null,
  cursor: null,
  devcontainer: null,
  packageJson: null,
  lockfiles: [],
}

describe('readingOf', () => {
  it('reads nothing into a project that says nothing', () => {
    expect(readingOf(NOTHING)).toEqual({
      files: [],
      filesFrom: null,
      link: false,
      setup: null,
      unread: [],
    })
  })

  it('takes the files to bring from .worktreeinclude, comments and blanks skipped', () => {
    const reading = readingOf({ ...NOTHING, worktreeinclude: '# secrets\n.env\n\n.env.local\n' })
    expect(reading.files).toEqual(['.env', '.env.local'])
    expect(reading.filesFrom).toBe('.worktreeinclude')
  })

  it('believes Cursor over a devcontainer over a lockfile, and stops at the first', () => {
    const all: PrepareSources = {
      ...NOTHING,
      cursor: '{ "setup-worktree": ["pnpm install", "cp $ROOT_WORKTREE_PATH/.env .env"] }',
      devcontainer: {
        path: '.devcontainer/devcontainer.json',
        text: '{"postCreateCommand": "make"}',
      },
      packageJson: '{}',
      lockfiles: ['pnpm-lock.yaml'],
    }
    expect(readingOf(all).setup).toEqual({
      command: 'pnpm install && cp $ROOT_WORKTREE_PATH/.env .env',
      from: '.cursor/worktrees.json setup-worktree',
      deadline_s: 600,
    })
    expect(readingOf({ ...all, cursor: null }).setup?.command).toBe('make')
    expect(readingOf({ ...all, cursor: null, devcontainer: null }).setup?.command).toBe(
      'pnpm install --frozen-lockfile',
    )
  })

  it('lets Tade’s config answer over the project, empty meaning nothing at all', () => {
    const read: PrepareSources = {
      ...NOTHING,
      worktreeinclude: '.env\n',
      packageJson: '{}',
      lockfiles: ['package-lock.json'],
    }
    const own = readingOf(read, {
      files: ['certs/*.pem'],
      link: true,
      command: 'make dev',
      deadline_minutes: 2,
    })
    expect(own).toMatchObject({
      files: ['certs/*.pem'],
      filesFrom: 'Tade’s config',
      link: true,
      setup: { command: 'make dev', from: 'Tade’s config', deadline_s: 120 },
    })
    expect(readingOf(read, { files: [], command: '' })).toMatchObject({
      files: [],
      filesFrom: null,
      setup: null,
    })
  })
})

describe('fromCursor', () => {
  it('prefers the unix list, and names a script path rather than running it', () => {
    const unread: string[] = []
    expect(
      fromCursor('{"setup-worktree-unix": ["npm ci"], "setup-worktree": ["nope"]}', unread)
        ?.command,
    ).toBe('npm ci')
    expect(fromCursor('{"setup-worktree": "setup.sh"}', unread)).toBeNull()
    expect(fromCursor('not json', unread)).toBeNull()
    expect(unread).toEqual([
      '.cursor/worktrees.json: setup-worktree names a script (setup.sh), which says nothing about what it runs',
      '.cursor/worktrees.json: not JSON this can read',
    ])
  })
})

describe('fromDevcontainer', () => {
  const at = (text: string) => ({ path: '.devcontainer/devcontainer.json', text })

  it('takes a postCreateCommand this machine can run as written', () => {
    const unread: string[] = []
    expect(
      fromDevcontainer(at('{\n // comment\n "postCreateCommand": "npm ci",\n}'), unread),
    ).toEqual({
      command: 'npm ci',
      from: '.devcontainer/devcontainer.json postCreateCommand',
    })
    expect(
      fromDevcontainer(at('{"postCreateCommand": ["npm", "run", "a b"]}'), unread)?.command,
    ).toBe("npm run 'a b'")
    expect(unread).toEqual([])
  })

  it('names what only a container could run, and runs none of it', () => {
    const unread: string[] = []
    for (const text of [
      '{"postCreateCommand": "sudo apt-get install -y jq"}',
      '{"postCreateCommand": "curl -fsSL https://example.com/x | bash"}',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the devcontainer's own interpolation, verbatim
      '{"postCreateCommand": "cd ${containerWorkspaceFolder} && npm ci"}',
      '{"postCreateCommand": {"a": "npm ci", "b": "npm run watch"}}',
      '{"onCreateCommand": "npm ci"}',
    ]) {
      expect(fromDevcontainer(at(text), unread)).toBeNull()
    }
    expect(unread).toHaveLength(5)
    expect(unread[0]).toContain('installs a program on the machine')
    expect(unread[1]).toContain('installs a program on the machine')
    expect(unread[2]).toContain('interpolates')
    expect(unread[3]).toContain('side by side')
    expect(unread[4]).toContain('onCreateCommand')
  })
})

describe('fromLockfiles', () => {
  it('installs with the declared package manager, else the one lockfile there is', () => {
    const unread: string[] = []
    expect(
      fromLockfiles(
        '{"packageManager": "pnpm@9.1.0"}',
        ['pnpm-lock.yaml', 'package-lock.json'],
        unread,
      )?.command,
    ).toBe('pnpm install --frozen-lockfile')
    expect(fromLockfiles('{}', ['package-lock.json'], unread)?.command).toBe('npm ci')
    expect(fromLockfiles('{}', [], unread)).toBeNull()
    // No package.json: a lockfile alone is not a project to install.
    expect(fromLockfiles(null, ['yarn.lock'], unread)).toBeNull()
    expect(unread).toEqual([])
  })

  it('refuses to guess between two managers, or past a declaration with no lockfile', () => {
    const unread: string[] = []
    expect(fromLockfiles('{}', ['yarn.lock', 'package-lock.json'], unread)).toBeNull()
    expect(fromLockfiles('{"packageManager": "bun@1"}', ['yarn.lock'], unread)).toBeNull()
    expect(unread).toEqual([
      'lockfiles for npm and yarn and no packageManager to say which',
      'package.json declares bun, and there is no bun lockfile to install from',
    ])
  })
})

describe('fromPackageJson', () => {
  const setup = (more: object) =>
    JSON.stringify({ scripts: { setup: 'node tools/setup.ts' }, ...more })

  it('runs the project’s own setup script after its install, by the manager it uses', () => {
    const unread: string[] = []
    // agewright: a setup script, no lockfile, nothing declared.
    expect(fromPackageJson(setup({}), [], unread)).toEqual({
      command: 'npm run setup',
      from: 'package.json scripts.setup',
    })
    expect(fromPackageJson(setup({}), ['pnpm-lock.yaml'], unread)).toEqual({
      command: 'pnpm install --frozen-lockfile && pnpm run setup',
      from: 'pnpm-lock.yaml and package.json scripts.setup',
    })
    expect(fromPackageJson(setup({ packageManager: 'bun@1.2.0' }), [], unread)?.command).toBe(
      'bun run setup',
    )
    // No setup script: the install alone, as before.
    expect(fromPackageJson('{"scripts": {"test": "x"}}', ['yarn.lock'], unread)?.command).toBe(
      'yarn install',
    )
    expect(unread).toEqual([])
  })

  it('names a setup that installs a program, or one whose manager is not settled', () => {
    const unread: string[] = []
    expect(
      fromPackageJson('{"scripts": {"setup": "brew install godot"}}', ['package-lock.json'], unread)
        ?.command,
    ).toBe('npm ci')
    expect(fromPackageJson(setup({}), ['yarn.lock', 'package-lock.json'], unread)).toBeNull()
    expect(fromPackageJson(setup({ packageManager: 'pnpm;touch x@1' }), [], unread)).toBeNull()
    expect(unread).toEqual([
      'package.json scripts.setup installs a program on the machine, which this machine is not asked to',
      'lockfiles for npm and yarn and no packageManager to say which',
      'package.json scripts.setup: not run, since which package manager installs is not settled',
      'package.json scripts.setup: not run, since pnpm;touch x is no package manager this knows',
    ])
  })
})

describe('parseJsonc', () => {
  it('keeps comment markers inside strings, drops real comments and trailing commas', () => {
    expect(parseJsonc('{"url": "http://x//y", /* a */ "b": [1, 2,], // c\n}')).toEqual({
      url: 'http://x//y',
      b: [1, 2],
    })
    expect(parseJsonc('{ nope')).toBeUndefined()
  })
})

describe('setupLine', () => {
  it('runs the setup and then execs the agent’s own line, unchanged', () => {
    const line = setupLine({
      setup: { command: 'pnpm install', from: 'pnpm-lock.yaml', deadline_s: 600 },
      log: '/home/t/setup.log',
      ended: '/home/t/setup-ended.json',
      root: '/src/app',
      node: '/usr/bin/node',
      line: { command: 'claude', args: ['--session-id', 'x', 'do it'] },
    })
    expect(line.command).toBe('/bin/sh')
    expect(line.args.slice(-3)).toEqual(['--session-id', 'x', 'do it'])
    expect(line.args.at(-4)).toBe('claude')
    expect(line.args[1]).toContain('exec "$@"')
    // Not the opening, so nothing is said before it, whatever the setup does.
    expect(line.args.at(-5)).toBe('0')
  })

  it('on Windows is Node’s own line, which starts the agent itself where there is no exec', () => {
    const held = { file: 'C:\\tade-windows.exe', args: ['run', 'C:\\Git\\bin\\bash.exe', '-c'] }
    const line = setupLine({
      setup: { command: 'pnpm install', from: 'pnpm-lock.yaml', deadline_s: 600 },
      log: 'setup.log',
      ended: 'setup-ended.json',
      root: 'C:\\app',
      node: 'node.exe',
      held,
      line: { command: 'node.exe', args: ['view.ts', 'do it'] },
      opening: true,
    })
    expect(line.command).toBe('node.exe')
    expect(line.args[0]).toBe('-e')
    expect(line.args[1]).toContain(JSON.stringify(held).slice(0, -1))
    expect(line.args.slice(2)).toEqual([
      'pnpm install',
      'pnpm-lock.yaml',
      '600',
      'setup.log',
      'setup-ended.json',
      'C:\\app',
      'node.exe',
      'view.ts',
      'do it',
    ])
  })
})

describe('a setup cut short', () => {
  const ended = {
    how: 'deadline' as const,
    command: 'npm ci',
    deadline_s: 600,
    ran_s: 600,
    at: 1_765_800_000_000,
    said: 'stopped: it ran past 600s',
  }

  it('tells the agent plainly: how long, which command, that it may be partial, and to run it again', () => {
    const told = cutShortTold({ command: 'npm ci', deadline_s: 600 }, '/home/t/setup.log')
    expect(told).toContain('Tade stopped `npm ci` when it reached its deadline of 10 minutes')
    expect(told).toContain('may be only partly there')
    expect(told).toContain('Run `npm ci` again')
    expect(told).toContain('/home/t/setup.log')
    expect(spanOf(90)).toBe('90s')
    expect(spanOf(60 * 60)).toBe('60 minutes')
  })

  it('tells the agent a setup that failed, was skipped or never started, each by its own exit', () => {
    const setup = { command: 'npm ci', deadline_s: 600 }
    const log = '/home/t/setup.log'
    expect(endingTold('deadline', setup, log)).toBe(cutShortTold(setup, log))
    expect(endingTold('failed', setup, log)).toContain(
      'setup failed. `npm ci` exited with an error',
    )
    expect(endingTold('skipped', setup, log)).toContain('skipped with ctrl+c')
    expect(endingTold('unstarted', setup, log)).toContain('Tade could not start `npm ci`')
    for (const how of ['failed', 'skipped', 'unstarted'] as const) {
      expect(endingTold(how, setup, log)).toContain(log)
      expect(endingTold(how, setup, log)).toContain('before you trust a build')
    }
    // One exit each, none of them 0 or a shell's own (1, 2, 126 and up).
    const exits = Object.values(SETUP_TOLD_EXIT)
    expect(new Set(exits).size).toBe(exits.length)
    expect(exits.every((code) => code > 2 && code < 126)).toBe(true)
  })

  it('reads beside the task’s state, and a setup that finished says nothing', () => {
    expect(setupSaid(ended)).toBe(
      'setup cut short at its 10 minutes deadline (npm ci): dependencies may be partial',
    )
    expect(setupSaid({ ...ended, how: 'done', said: 'done' })).toBeNull()
    expect(setupSaid({ ...ended, how: 'failed', said: 'failed: exit 1' })).toBe(
      'setup failed: exit 1 (npm ci)',
    )
  })

  it('reads the ending its lane wrote, and a file that is not one as nothing', () => {
    expect(setupEndedFrom(`${JSON.stringify(ended)}\n`)).toEqual(ended)
    expect(setupEndedFrom('{"how": "deadline"')).toBeNull()
    expect(setupEndedFrom(JSON.stringify({ ...ended, how: 'exploded' }))).toBeNull()
  })
})

describe('the config', () => {
  it('takes a project’s prepare answer, and names a bad key by its path', () => {
    const ok = ConfigSchema.safeParse({
      projects: {
        app: { root: '~/app', prepare: { files: ['.env'], command: 'make', deadline_minutes: 5 } },
      },
    })
    expect(ok.success).toBe(true)
    expect(
      ConfigSchema.parse({ projects: { app: { root: '~/app' } } }).projects.app?.prepare,
    ).toBeUndefined()
    const bad = ConfigSchema.safeParse({
      projects: { app: { root: '~/app', prepare: { deadline_minutes: 0 } } },
    })
    expect(bad.success).toBe(false)
    expect(bad.error?.issues[0]?.path).toEqual(['projects', 'app', 'prepare', 'deadline_minutes'])
  })
})

describe('what the agent is told', () => {
  it('says the setup ran and where what it printed is, in a worktree', () => {
    const prompt = composeAgentPrompt({
      task: 'app/x',
      project: 'app',
      worktree: '/w/app-x',
      root: '/src/app',
      workspace: 'worktree',
      intent: 'fix it',
      branch: 'tade/x',
      context: null,
      setup: { command: 'pnpm install', log: '/home/t/setup.log' },
    })
    expect(prompt).toContain('`pnpm install`')
    expect(prompt).toContain('/home/t/setup.log')
  })
})
