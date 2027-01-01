import { describe, expect, it } from 'vitest'
import {
  belowOldest,
  compareVersions,
  declarationProblems,
  installOf,
  installWith,
  isBehind,
  neededPrograms,
  npmPrefixOf,
  npxKeyOf,
  parseVersion,
  type RequiredProgram,
  TADE_PROGRAMS,
  updateWith,
  upgradeWith,
} from '../src/programs.ts'

// What Tade runs, and what it takes to keep it current.
//
// Every version string here is one a real program actually prints, and every
// path is one a real install actually produces — the point of the whole
// exercise is that Tade says `brew upgrade gh` to somebody who installed gh
// with Homebrew and says nothing at all to somebody who dropped a binary in
// ~/bin, and a fixture kinder than reality would hide exactly that.
//
// Nothing here reaches the network or the disk: the look-up is the caller's,
// and what it found is the argument.

describe('reading a version out of whatever a program prints', () => {
  it('reads the versions the programs Tade runs actually print', () => {
    expect(parseVersion('git version 2.39.5 (Apple Git-154)')).toBe('2.39.5')
    expect(parseVersion('restic 0.17.3 compiled with go1.23.3 on darwin/arm64')).toBe('0.17.3')
    expect(parseVersion('v22.18.0')).toBe('22.18.0')
    expect(
      parseVersion('gh version 2.62.0 (2024-11-14)\nhttps://github.com/cli/cli/releases'),
    ).toBe('2.62.0')
    expect(parseVersion('2.0.5 (Claude Code)')).toBe('2.0.5')
    expect(parseVersion('pi 0.9.1-beta.3')).toBe('0.9.1-beta.3')
  })

  it('says nothing rather than inventing a number', () => {
    expect(parseVersion('')).toBeNull()
    expect(parseVersion('command not found')).toBeNull()
    expect(parseVersion('unknown option --version')).toBeNull()
  })

  it('orders versions, with a release ahead of its own prereleases', () => {
    expect(compareVersions('2.39.5', '2.40.0')).toBe(-1)
    expect(compareVersions('2.40.0', '2.39.5')).toBe(1)
    expect(compareVersions('3.4', '3.4.0')).toBe(0)
    expect(compareVersions('1.0.0-rc1', '1.0.0')).toBe(-1)
    expect(compareVersions('1.0.0', '1.0.0-rc1')).toBe(1)
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1)
  })

  it('orders a prerelease label by its numbers, not its characters', () => {
    expect(compareVersions('1.0.0-beta.9', '1.0.0-beta.10')).toBe(-1)
    expect(compareVersions('1.0.0-beta.10', '1.0.0-beta.9')).toBe(1)
    expect(compareVersions('1.0.0-rc9', '1.0.0-rc10')).toBe(-1)
    expect(compareVersions('1.0.0-alpha.12', '1.0.0-beta.1')).toBe(-1)
  })

  it('is never behind on a version nobody could read', () => {
    expect(isBehind(null, '2.0.0')).toBe(false)
    expect(isBehind('2.0.0', null)).toBe(false)
    expect(isBehind('1.0.0', '2.0.0')).toBe(true)
    expect(isBehind('2.0.0', '2.0.0')).toBe(false)
  })
})

/** A Mac with Homebrew, which is no part of any manager-owned answer. */
const MAC = { platform: 'darwin', managers: ['brew', 'npm'] }
const LINUX = { platform: 'linux', managers: ['apt-get', 'npm'] }

describe('how a program got onto this machine', () => {
  it('reads Homebrew off the Cellar the link points into', () => {
    const install = installOf({
      path: '/opt/homebrew/bin/gh',
      realPath: '/opt/homebrew/Cellar/gh/2.62.0/bin/gh',
    })
    expect(install.manager).toBe('homebrew')
    expect(install.name).toBe('gh')
    expect(updateWith(install, undefined, MAC)).toEqual({ command: 'brew upgrade gh' })
  })

  it('tells a cask from a formula, because they are two different namespaces', () => {
    // The cask `claude` is Anthropic's desktop app and the cask
    // `claude-code` is the agent: asking about the wrong one answers
    // confidently about something else, which is how this was found.
    const install = installOf({
      path: '/opt/homebrew/bin/claude',
      realPath: '/opt/homebrew/Caskroom/claude-code/2.1.236/claude',
    })
    expect(install.manager).toBe('homebrew')
    expect(install.brew).toBe('cask')
    expect(install.name).toBe('claude-code')
    expect(updateWith(install, undefined, MAC)).toEqual({
      command: 'brew upgrade --cask claude-code',
    })
  })

  it('says what ships with Tade is Tade’s, whatever package it looks like', () => {
    // `npm install --global @earendil-works/pi-coding-agent` would install a
    // second copy that nothing would ever run: pi moves when Tade moves.
    const install = installOf({
      path: '/Users/x/tade/packages/harnesses/pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js',
      realPath:
        '/Users/x/tade/node_modules/.pnpm/@earendil-works+pi-coding-agent@0.85.1/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js',
      package: { name: '@earendil-works/pi-coding-agent', version: '0.85.1', dir: '/x' },
      withinTade: true,
    })
    expect(install.manager).toBe('tade')
    expect(install.version).toBe('0.85.1')
    expect(updateWith(install, undefined, MAC)).toMatchObject({
      cannot: expect.stringContaining('updating Tade'),
    })
  })

  it('reads a global npm package under Homebrew’s prefix as npm’s, not Homebrew’s', () => {
    // Homebrew's node puts its globals in /opt/homebrew/lib/node_modules and
    // links them into /opt/homebrew/bin: `brew upgrade opencode` failed with
    // "opencode not installed".
    const install = installOf({
      path: '/opt/homebrew/bin/opencode',
      realPath: '/opt/homebrew/lib/node_modules/@opencode/cli/bin/opencode.exe',
      package: { name: '@opencode/cli', version: '2.4.1', dir: '/x' },
    })
    expect(install.manager).toBe('npm')
    expect(install.name).toBe('@opencode/cli')
    expect(updateWith(install, undefined, MAC)).toEqual({
      command: 'npm install --global --prefix=/opt/homebrew @opencode/cli@latest',
    })
  })

  it('keeps a formula that bundles its own node_modules Homebrew’s', () => {
    const install = installOf({
      path: '/opt/homebrew/bin/gemini',
      realPath:
        '/opt/homebrew/Cellar/gemini-cli/0.9.0/libexec/lib/node_modules/@google/gemini-cli/dist/index.js',
      package: { name: '@google/gemini-cli', version: '0.9.0', dir: '/x' },
    })
    expect(install.manager).toBe('homebrew')
    expect(updateWith(install, undefined, MAC)).toEqual({ command: 'brew upgrade gemini-cli' })
  })

  it('reads an Intel-Mac Homebrew, whose bin is /usr/local', () => {
    const install = installOf({
      path: '/usr/local/bin/restic',
      realPath: '/usr/local/Cellar/restic/3.5a/bin/restic',
    })
    expect(install.manager).toBe('homebrew')
    expect(install.name).toBe('restic')
  })

  it('reads a global npm package as the package it is, not the command it answers to', () => {
    const install = installOf({
      path: '/usr/local/bin/claude',
      realPath: '/usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js',
      package: { name: '@anthropic-ai/claude-code', version: '2.0.5', dir: '/x' },
    })
    expect(install.manager).toBe('npm')
    expect(install.name).toBe('@anthropic-ai/claude-code')
    expect(install.version).toBe('2.0.5')
    expect(updateWith(install, undefined, MAC)).toEqual({
      command: 'npm install --global --prefix=/usr/local @anthropic-ai/claude-code@latest',
    })
  })

  it('updates a global npm package in the prefix it is in, not the one npm is set to', () => {
    // A box scripts/install.sh put in ~/.local because npm's own prefix,
    // /usr/local, is root's: `npm config get prefix` still says /usr/local, so
    // an update without the prefix tries to write there and fails with EACCES.
    const install = installOf({
      path: '/home/tade/.local/bin/tade',
      realPath: '/home/tade/.local/lib/node_modules/tade-sh/packages/cli/bin/tade.ts',
      package: {
        name: 'tade-sh',
        version: '0.4.3',
        dir: '/home/tade/.local/lib/node_modules/tade-sh',
      },
    })
    expect(install.manager).toBe('npm')
    expect(updateWith(install, undefined, LINUX)).toEqual({
      command: 'npm install --global --prefix=/home/tade/.local tade-sh@latest',
    })
    expect(npmPrefixOf('/home/a b/.local/lib/node_modules/tade-sh/x.ts')).toBe('/home/a b/.local')
    expect(
      updateWith(
        { ...install, where: '/home/a b/.local/lib/node_modules/tade-sh/x.ts' },
        undefined,
        LINUX,
      ),
    ).toEqual({ command: "npm install --global --prefix='/home/a b/.local' tade-sh@latest" })
    expect(npmPrefixOf('/opt/tade/cli.js')).toBeNull()
  })

  it('tells pnpm from npm by the folder the package lives in', () => {
    const install = installOf({
      path: '/Users/x/Library/pnpm/pi',
      realPath: '/Users/x/Library/pnpm/global/5/node_modules/@pi/cli/bin/pi.js',
      package: { name: '@pi/cli', version: '0.9.1', dir: '/y' },
    })
    expect(install.manager).toBe('pnpm')
    expect(updateWith(install, undefined, MAC)).toEqual({
      command: 'pnpm add --global @pi/cli@latest',
    })
  })

  // bun runs `node-gyp rebuild` for better-sqlite3 over its prebuilds,
  // whatever its `gypfile: false` says, and exits 1 where there is no
  // compiler (bun 1.3.14 on Debian 12 slim): Tade's own update runs no script.
  it('updates Tade with bun running no script, and anybody else as they install', () => {
    const tade = installOf({
      path: '/home/x/.bun/bin/tade',
      realPath: '/home/x/.bun/install/global/node_modules/tade-sh/packages/cli/src/bin.js',
      package: { name: 'tade-sh', version: '0.4.2', dir: '/y' },
    })
    expect(tade.manager).toBe('bun')
    expect(updateWith(tade, undefined, MAC)).toEqual({
      command: 'bun add --global --ignore-scripts tade-sh@latest',
    })
    const other = installOf({
      path: '/home/x/.bun/bin/pi',
      realPath: '/home/x/.bun/install/global/node_modules/@pi/cli/bin/pi.js',
      package: { name: '@pi/cli', version: '0.9.1', dir: '/y' },
    })
    expect(updateWith(other, undefined, MAC)).toEqual({
      command: 'bun add --global @pi/cli@latest',
    })
  })

  it('tells Volta, which owns the package rather than merely holding it', () => {
    const install = installOf({
      path: '/Users/x/.volta/bin/pi',
      realPath: '/Users/x/.volta/tools/image/packages/pi/lib/node_modules/pi/bin/pi.js',
      package: { name: 'pi', version: '0.9.1', dir: '/y' },
    })
    expect(install.manager).toBe('volta')
    expect(updateWith(install, undefined, MAC)).toEqual({ command: 'volta install pi@latest' })
  })

  // npx's cache is a folder under npm's own, and a global npm command there
  // would install a second copy that the next `npx` never runs.
  it('tells npx’s cache from a global npm package, and gives nothing to type', () => {
    const install = installOf({
      path: '/Users/x/.npm/_npx/3f2a9c1d0e8b7a65/node_modules/.bin/tade',
      realPath: '/Users/x/.npm/_npx/3f2a9c1d0e8b7a65/node_modules/tade-sh/packages/cli/src/bin.js',
      package: { name: 'tade-sh', version: '0.4.2', dir: '/y' },
    })
    expect(install).toMatchObject({ manager: 'npx', said: 'run with npx, out of its cache' })
    expect(updateWith(install, undefined, MAC)).toEqual({
      cannot:
        'you ran it with npx: `npx tade-sh@latest` runs the newest, or install it with `npm install --global tade-sh`',
    })
    expect(npxKeyOf(install.where)).toBe('3f2a9c1d0e8b7a65')
    expect(npxKeyOf('/usr/local/lib/node_modules/tade-sh/x.js')).toBeNull()
  })

  it('calls what came with the system the system’s, and says who updates it there', () => {
    const install = installOf({ path: '/usr/bin/git', realPath: '/usr/bin/git' })
    expect(install.manager).toBe('system')
    const how = { brew: 'git', apt: 'git', dnf: 'git' }
    // A Mac's came with macOS, and moves with it.
    expect(updateWith(install, how, MAC)).toEqual({
      cannot: 'macOS updates it with its command line tools, in Software Update',
    })
    // A Linux box's is the distribution's package, and its own manager moves
    // it — never the macOS line, which is what Debian was told.
    expect(updateWith(install, how, { platform: 'linux', managers: ['apt-get'] })).toEqual({
      command: 'sudo apt-get update && sudo apt-get install -y git',
    })
    expect(updateWith(install, how, { platform: 'linux', managers: ['dnf'], root: true })).toEqual({
      command: 'dnf upgrade -y git',
    })
    // Where nothing declared is a package this machine's manager has, it says
    // whose it is and offers nothing.
    const whose = 'the distribution’s package manager updates it, with everything else it installed'
    expect(updateWith(install, how, { platform: 'linux', managers: [] })).toEqual({ cannot: whose })
    expect(
      updateWith(install, { dnf: 'git' }, { platform: 'linux', managers: ['apt-get'] }),
    ).toEqual({ cannot: whose })
  })

  it('says it cannot tell for a binary somebody dropped on their PATH', () => {
    const install = installOf({ path: '/Users/x/bin/restic', realPath: '/Users/x/bin/restic' })
    expect(install.manager).toBe('path')
    const update = updateWith(install, undefined, MAC)
    expect(update).toMatchObject({ cannot: expect.stringContaining('nothing here claims') })
  })

  it('names the version manager where one owns the runtime itself', () => {
    expect(
      installOf({
        path: '/Users/x/.nvm/versions/node/v22.18.0/bin/node',
        realPath: '/Users/x/.nvm/versions/node/v22.18.0/bin/node',
      }).manager,
    ).toBe('nvm')
    expect(
      installOf({
        path: '/Users/x/.local/share/mise/installs/node/22/bin/node',
        realPath: '/Users/x/.local/share/mise/installs/node/22/bin/node',
      }).manager,
    ).toBe('mise')
    expect(
      installOf({
        path: '/Users/x/.asdf/shims/node',
        realPath: '/Users/x/.asdf/installs/nodejs/22.18.0/bin/node',
      }).manager,
    ).toBe('asdf')
  })

  it('never offers a command it is not sure of', () => {
    for (const machine of [MAC, { platform: 'linux', managers: ['apt-get', 'dnf'] }]) {
      for (const manager of ['asdf', 'nvm', 'system', 'path'] as const) {
        // node declares no package, so not even the system's manager is guessed at.
        const update = updateWith(
          { manager, name: 'node', where: '/x', said: 'x' },
          undefined,
          machine,
        )
        expect(update).not.toHaveProperty('command')
        expect((update as { cannot: string }).cannot.length).toBeGreaterThan(20)
      }
    }
  })
})

describe('folding what the ports declare into one list', () => {
  const restic: RequiredProgram = {
    command: 'restic',
    title: 'restic',
    why: 'backing up Tade’s home',
    versionArgs: ['version'],
  }
  const git: RequiredProgram = {
    command: 'git',
    title: 'git',
    why: 'reading a project',
    versionArgs: ['--version'],
  }

  it('says a program once, with every reason it is needed under it', () => {
    const needs = neededPrograms([
      { what: 'Tade', inUse: true, programs: [git] },
      { what: 'backups', inUse: false, programs: [restic, git] },
    ])
    expect(needs.map((need) => need.command)).toEqual(['git', 'restic'])
    expect(needs[0]?.needed.map((one) => one.what)).toEqual(['Tade', 'backups'])
  })

  it('keeps a program nothing in use needs, and says so', () => {
    const needs = neededPrograms([{ what: 'backups', inUse: false, programs: [restic] }])
    expect(needs[0]?.inUse).toBe(false)
  })

  it('is required if anything requires it, however many call it optional', () => {
    const needs = neededPrograms([
      { what: 'GitHub', inUse: true, programs: [{ ...git, optional: true }] },
      { what: 'Tade', inUse: true, programs: [git] },
    ])
    expect(needs[0]?.optional).toBe(false)
    expect(
      neededPrograms([{ what: 'GitHub', inUse: true, programs: [{ ...git, optional: true }] }])[0]
        ?.optional,
    ).toBe(true)
  })
})

describe('what a port may declare', () => {
  it('lets a port declare nothing', () => {
    expect(declarationProblems(undefined)).toEqual([])
    expect(declarationProblems([])).toEqual([])
  })

  it('refuses one nobody could look up or ask', () => {
    expect(
      declarationProblems([
        { command: '/usr/local/bin/gh', title: 'gh', why: 'because', versionArgs: ['--version'] },
      ]),
    ).toHaveLength(1)
    expect(
      declarationProblems([{ command: 'gh', title: '', why: 'because', versionArgs: ['-v'] }]),
    ).toHaveLength(1)
    expect(
      declarationProblems([{ command: 'gh', title: 'gh', why: 'because', versionArgs: [] }]),
    ).toHaveLength(1)
  })

  it('refuses a Homebrew line with nothing for Linux, and an install that names nothing', () => {
    const gh = { command: 'gh', title: 'gh', why: 'because', versionArgs: ['--version'] }
    expect(declarationProblems([{ ...gh, install: { brew: 'gh' } }])).toEqual([
      'gh: says how to install it with Homebrew and nothing for Linux',
    ])
    // Its own line, its own steps, or a plain word: each is an answer for Linux.
    for (const linux of [
      { apt: 'gh' },
      { dnf: 'gh' },
      { npm: 'gh' },
      { script: 'curl -fsSL https://example.com/install.sh | bash' },
      { script: { linux: 'curl -fsSL https://example.com/install.sh | bash' } },
      { instead: 'cli.github.com has the package for your system' },
      { instead: { linux: 'build it' } },
    ]) {
      expect(declarationProblems([{ ...gh, install: { brew: 'gh', ...linux } }])).toEqual([])
    }
    // A sentence for a Mac alone is no answer for Linux.
    expect(
      declarationProblems([{ ...gh, install: { brew: 'gh', instead: { darwin: 'xcode' } } }]),
    ).toHaveLength(1)
    expect(declarationProblems([{ ...gh, install: { instead: {} } }])).toEqual([
      'gh: says how to install it and names nothing to install',
    ])
    expect(
      declarationProblems([
        { ...gh, install: { script: { win32: 'irm https://example.com/install.ps1 | iex' } } },
      ]),
    ).toEqual([])
    expect(
      declarationProblems([
        { ...gh, install: { instead: { win32: 'use its Windows installer' } } },
      ]),
    ).toEqual([])
  })

  it('holds Tade’s own declarations to the same rule', () => {
    expect(declarationProblems(TADE_PROGRAMS)).toEqual([])
  })
})

describe('what would install a program that is not here', () => {
  const machine = (managers: string[], platform = 'darwin') => ({ platform, managers })

  it('prefers the machine’s own package manager over a global npm install', () => {
    const how = { brew: 'restic', apt: 'restic', npm: 'restic-but-not-really' }
    expect(installWith(how, machine(['brew', 'npm']))).toEqual({ command: 'brew install restic' })
    expect(installWith(how, machine(['apt-get', 'npm'], 'linux'))).toEqual({
      command: 'sudo apt-get update && sudo apt-get install -y restic',
    })
    // npm is the fallback and the only one that is the same everywhere.
    expect(installWith(how, machine(['npm'], 'linux'))).toEqual({
      command: 'npm install --global restic-but-not-really',
    })
  })

  it('has its makers’ own installer for a machine with no package manager at all', () => {
    const how = { npm: 'a-harness', script: 'curl -fsSL https://example.com/install.sh | bash' }
    expect(installWith(how, machine(['npm']))).toEqual({
      command: 'npm install --global a-harness',
    })
    expect(installWith(how, machine([]))).toEqual({ command: how.script })
  })

  it('uses a declaration’s own Windows line, with or without npm, and never its Unix line', () => {
    const unix = 'curl -fsSL https://example.com/install.sh | bash'
    const windows = 'irm https://example.com/install.ps1 | iex'
    const how = { npm: 'a-harness', script: { darwin: unix, linux: unix, win32: windows } }
    expect(installWith(how, machine(['npm'], 'win32'))).toEqual({
      command: 'npm install --global a-harness',
    })
    expect(installWith(how, machine([], 'win32'))).toEqual({ command: windows })
    // The same declaration keeps its exact Mac and Linux answers.
    expect(installWith(how, machine([]))).toEqual({ command: unix })
    expect(installWith(how, machine([], 'linux'))).toEqual({ command: unix })

    const noWindows = { script: { darwin: unix, linux: unix } }
    expect(installWith(noWindows, machine([], 'win32'))).toEqual({
      cannot: 'cannot be installed here: nothing says how on Windows',
    })
    expect(installWith({ script: unix }, machine([], 'win32'))).toEqual({
      cannot: 'cannot be installed here: nothing says how on Windows',
    })
    // Even a Unix manager answering on PATH is not offered on Windows.
    expect(
      installWith(
        { brew: 'a-harness', apt: 'a-harness', dnf: 'a-harness', script: unix },
        machine(['brew', 'apt-get', 'dnf'], 'win32'),
      ),
    ).toEqual({ cannot: 'cannot be installed here: nothing says how on Windows' })
  })

  it('gives a server the exact line it can run: the package lists first, and sudo only where it is needed', () => {
    // A fresh box's lists are stale, and a container's are empty, so an install
    // on its own fails to find a package that is there.
    expect(installWith({ apt: 'restic' }, machine(['apt-get'], 'linux'))).toEqual({
      command: 'sudo apt-get update && sudo apt-get install -y restic',
    })
    // Root has no use for sudo, and a container's root usually has none.
    expect(
      installWith({ apt: 'git' }, { platform: 'linux', managers: ['apt-get'], root: true }),
    ).toEqual({
      command: 'apt-get update && apt-get install -y git',
    })
    expect(
      installWith({ dnf: 'restic' }, { platform: 'linux', managers: ['dnf'], root: true }),
    ).toEqual({
      command: 'dnf install -y restic',
    })
  })

  it('says which of the two Homebrew namespaces it means', () => {
    expect(installWith({ brew: 'claude-code', cask: true }, machine(['brew']))).toEqual({
      command: 'brew install --cask claude-code',
    })
  })

  it('offers only a manager this machine actually has', () => {
    // A `brew install` on a machine with no Homebrew is a command that fails
    // in a terminal somebody is watching, which is worse than a sentence.
    expect(installWith({ brew: 'gh', npm: 'gh' }, machine([]))).toEqual({
      cannot: 'it installs with Homebrew or npm, and this machine has none of them',
    })
    expect(installWith({ brew: 'gh' }, machine([]))).toEqual({
      cannot: 'it installs with Homebrew, and this machine has not got it',
    })
  })

  it('never says a Mac’s line to a Linux box: where nothing installs it there, it says so plainly', () => {
    expect(installWith({ brew: 'gh' }, machine([], 'linux'))).toEqual({
      cannot: 'cannot be installed here: nothing says how on Linux',
    })
    expect(installWith({ apt: 'restic' }, machine(['brew']))).toEqual({
      cannot: 'cannot be installed here: nothing says how on macOS',
    })
    // A cask is a macOS application: Homebrew on Linux has none to install.
    expect(
      installWith(
        { brew: 'claude-code', cask: true, npm: 'claude' },
        machine(['brew', 'npm'], 'linux'),
      ),
    ).toEqual({ command: 'npm install --global claude' })
    // Homebrew on Linux is still Homebrew, where it is what the machine has.
    expect(
      installWith({ brew: 'restic', apt: 'restic' }, machine(['brew', 'apt-get'], 'linux')),
    ).toEqual({ command: 'brew install restic' })
  })

  it('says what to do instead where there is nothing to run, on the platform it is true on', () => {
    expect(installWith({ brew: 'git', instead: 'xcode-select --install' }, machine([]))).toEqual({
      cannot: 'xcode-select --install',
    })
    const how = { brew: 'whisper-cpp', instead: { linux: 'build it from source' } }
    expect(installWith(how, machine([], 'linux'))).toEqual({ cannot: 'build it from source' })
    expect(installWith(how, machine([]))).toEqual({
      cannot: 'it installs with Homebrew, and this machine has not got it',
    })
    expect(installWith(undefined, machine(['brew']))).toEqual({
      cannot: 'nothing here says how to install it',
    })
  })

  it('installs git per platform: the package manager, or a Mac’s command line tools', () => {
    const [git] = TADE_PROGRAMS
    expect(installWith(git?.install, machine(['brew']))).toEqual({ command: 'brew install git' })
    expect(installWith(git?.install, machine([]))).toEqual({
      cannot: '`xcode-select --install`, which is where a Mac’s git comes from',
    })
    expect(installWith(git?.install, machine(['dnf'], 'linux'))).toEqual({
      command: 'sudo dnf install -y git',
    })
    expect(installWith(git?.install, machine([], 'win32'))).toEqual({
      cannot: expect.stringContaining('winget install --id Git.Git'),
    })
    // A Linux box with neither apt nor dnf is never told about xcode-select.
    expect(installWith(git?.install, machine([], 'linux'))).toEqual({
      cannot: 'it installs with apt or dnf, and this machine has none of them',
    })
  })

  it('carries a declaration’s install through the fold, and never loses one', () => {
    const restic = {
      command: 'restic',
      title: 'restic',
      why: 'backing up',
      versionArgs: ['version'],
      install: { brew: 'restic' },
    }
    // Two ports needing one program is one row, and the row keeps the way to
    // install it whichever of them declared it.
    const both = neededPrograms([
      { what: 'a port with no idea', inUse: false, programs: [{ ...restic, install: undefined }] },
      { what: 'backups', inUse: true, programs: [restic] },
    ])
    expect(both).toHaveLength(1)
    expect(installWith(both[0]?.install, machine(['brew']))).toEqual({
      command: 'brew install restic',
    })
  })

  it('refuses an install declaration that offers nothing', () => {
    expect(
      declarationProblems([
        { command: 'gh', title: 'gh', why: 'because', versionArgs: ['-v'], install: {} },
      ]),
    ).toHaveLength(1)
    expect(
      declarationProblems([
        {
          command: 'gh',
          title: 'gh',
          why: 'because',
          versionArgs: ['-v'],
          install: { cask: true },
        },
      ]),
    ).toHaveLength(2)
  })
})

describe('a program that is here and too old', () => {
  // The same program, the same floor, on two machines: what is too old is
  // read off the declaration, and what brings it up to date off the machine.
  const how = { brew: 'restic', apt: 'restic', dnf: 'restic' }
  const linux = { platform: 'linux', managers: ['apt-get'] }
  const mac = { platform: 'darwin', managers: ['brew', 'npm'] }
  const debian = { manager: 'system' as const, name: 'restic', where: '/usr/bin/restic', said: '' }
  const brewed = {
    manager: 'homebrew' as const,
    name: 'restic',
    brew: 'formula' as const,
    where: '/opt/homebrew/Cellar/restic/3.1c/bin/restic',
    said: 'Homebrew',
  }

  it('is below the floor whoever needs it declared, and never where either cannot be read', () => {
    expect(belowOldest('3.1c', '3.2')).toBe(true)
    expect(belowOldest('3.2a', '3.2')).toBe(false)
    expect(belowOldest('3.4', '3.2')).toBe(false)
    // A build that names no version, and nothing declared no floor.
    expect(belowOldest(null, '3.2')).toBe(false)
    expect(belowOldest('3.1c', undefined)).toBe(false)
  })

  it('is brought up to date by the system’s package manager on a server, and by Homebrew on a Mac', () => {
    // The system's own copy has no update of its own; installing over it
    // moves it to the newest the manager has — never the macOS line.
    expect(upgradeWith(debian, how, linux)).toEqual({
      command: 'sudo apt-get update && sudo apt-get install -y restic',
    })
    expect(upgradeWith(debian, how, { ...linux, root: true })).toEqual({
      command: 'apt-get update && apt-get install -y restic',
    })
    expect(upgradeWith(brewed, how, mac)).toEqual({ command: 'brew upgrade restic' })
    // dnf's install leaves an installed package alone, so its line is upgrade.
    expect(upgradeWith(debian, how, { platform: 'linux', managers: ['dnf'] })).toEqual({
      command: 'sudo dnf upgrade -y restic',
    })
    // A Mac's own copy moves only with macOS, so a newer one goes beside it.
    expect(upgradeWith({ ...debian, where: '/usr/bin/git' }, { brew: 'git' }, mac)).toEqual({
      command: 'brew install git',
    })
  })

  it('never offers a Unix system update on Windows', () => {
    const windows = { platform: 'win32', managers: ['apt-get', 'dnf'] }
    expect(updateWith(debian, how, windows)).toEqual({ cannot: 'Windows updates it' })
    expect(upgradeWith(debian, how, windows)).toEqual({
      cannot: 'cannot be installed here: nothing says how on Windows',
    })
  })

  it('says why there is no command where this machine has nothing that could run one', () => {
    // Only what installs on Linux is named there: Homebrew is a Mac's answer.
    expect(upgradeWith(debian, how, { platform: 'linux', managers: [] })).toEqual({
      cannot: 'it installs with apt or dnf, and this machine has none of them',
    })
    // Nothing anybody claims is offered nothing, however many managers there are.
    const dropped = {
      manager: 'path' as const,
      name: 'restic',
      where: '/home/me/bin/restic',
      said: '',
    }
    expect(upgradeWith(dropped, how, linux)).toEqual(updateWith(dropped, how, linux))
  })

  it('folds every floor into the highest, because one version has to satisfy them all', () => {
    const restic = {
      command: 'restic',
      title: 'restic',
      why: 'backing up',
      versionArgs: ['version'],
    }
    const [row] = neededPrograms([
      { what: 'one', inUse: true, programs: [{ ...restic, oldest: '3.0' }] },
      { what: 'two', inUse: true, programs: [{ ...restic, oldest: '3.2' }] },
      { what: 'three', inUse: true, programs: [restic] },
    ])
    expect(row?.oldest).toBe('3.2')
    expect(
      neededPrograms([{ what: 'one', inUse: true, programs: [restic] }])[0],
    ).not.toHaveProperty('oldest')
  })

  it('refuses a floor that is not a version', () => {
    const restic = {
      command: 'restic',
      title: 'restic',
      why: 'backing up',
      versionArgs: ['version'],
    }
    expect(declarationProblems([{ ...restic, oldest: '3.2' }])).toEqual([])
    expect(declarationProblems([{ ...restic, oldest: 'three' }])).toHaveLength(1)
    expect(declarationProblems([{ ...restic, oldest: 'v3.2' }])).toHaveLength(1)
  })

  // `merge-tree --write-tree` is 2.38's and `worktree list -z` 2.36's. Setup
  // ticked Ubuntu 22.04's own git while every project on it read as having no
  // tasks, because `worktree list` answered `unknown switch 'z'`.
  it('holds git to the oldest that runs everything Tade asks of it', () => {
    const [git] = TADE_PROGRAMS
    const cases: [string, boolean][] = [
      ['git version 2.34.1', true],
      ['git version 2.37.2', true],
      ['git version 2.38.0', false],
      ['git version 2.39.5 (Apple Git-154)', false],
      ['git version 2.43.0', false],
    ]
    for (const [said, tooOld] of cases) {
      expect(belowOldest(parseVersion(said), git?.oldest), said).toBe(tooOld)
    }
  })

  // Ubuntu 22.04 keeps git at 2.34, so apt's line ran, succeeded and left it
  // too old — offered by setup and run by Settings › Updates.
  it('never offers apt’s line for a git apt has nothing new enough of', () => {
    const [git] = TADE_PROGRAMS
    const jammy = { manager: 'system' as const, name: 'git', where: '/usr/bin/git', said: '' }
    const clause = {
      cannot:
        'apt has no git that new for this release — on Ubuntu, `sudo add-apt-repository ppa:git-core/ppa` adds one apt can install',
    }
    expect(upgradeWith(jammy, git?.install, linux)).toEqual(clause)
    expect(upgradeWith(jammy, git?.install, { ...linux, root: true })).toEqual(clause)
    // Fedora's moves forward within a release, and a Mac's goes beside macOS's.
    expect(upgradeWith(jammy, git?.install, { platform: 'linux', managers: ['dnf'] })).toEqual({
      command: 'sudo dnf upgrade -y git',
    })
    expect(upgradeWith(jammy, git?.install, mac)).toEqual({ command: 'brew install git' })
    // Only the system's own copy is apt's: Homebrew's moves with Homebrew.
    const brewedGit = { ...brewed, name: 'git', where: '/home/linuxbrew/.linuxbrew/bin/git' }
    expect(upgradeWith(brewedGit, git?.install, linux)).toEqual({ command: 'brew upgrade git' })
    // Where it is not here at all, apt's is still the line: on a newer
    // release its git is new enough.
    expect(installWith(git?.install, linux)).toEqual({
      command: 'sudo apt-get update && sudo apt-get install -y git',
    })
  })

  it('refuses a clause for apt’s package being too old where there is no apt package', () => {
    const restic = {
      command: 'restic',
      title: 'restic',
      why: 'backing up',
      versionArgs: ['version'],
    }
    expect(
      declarationProblems([{ ...restic, install: { apt: 'restic', aptTooOld: 'build it' } }]),
    ).toEqual([])
    expect(
      declarationProblems([{ ...restic, install: { dnf: 'restic', aptTooOld: 'build it' } }]),
    ).toEqual(['restic: says what to do where apt’s package is too old, and names none'])
  })
})
