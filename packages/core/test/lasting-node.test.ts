import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { kegLink, lastingNode, nodeStillThere, revivedCommand } from '../src/lasting-node.ts'

// A Node written into a hook, a tool server or a lane's line has to outlive
// `brew upgrade node`, which deletes the versioned folder the running Node
// came from. Every case here is a fake Homebrew prefix: a keg per version, the
// `opt` link Homebrew keeps for the formula, and the `bin` link on PATH — the
// "node" in each a script saying its version, so running the written path
// proves which Node it reaches.

/** A Homebrew prefix with `node` installed at `version`, linked as `brew` links it. */
function brew(version: string, prefix = tmp('tade-keg-')) {
  install(prefix, version)
  return {
    prefix,
    /** What `process.execPath` is in a Node Homebrew started: the versioned file. */
    execPath: join(prefix, 'Cellar', 'node', version, 'bin', 'node'),
    bin: join(prefix, 'bin'),
    /** `brew upgrade node`: the new keg in, both links moved to it, the old keg deleted. */
    upgrade(to: string) {
      install(prefix, to)
      rmSync(join(prefix, 'Cellar', 'node', version), { recursive: true })
    },
  }
}

function install(prefix: string, version: string): void {
  const keg = join(prefix, 'Cellar', 'node', version)
  mkdirSync(join(keg, 'bin'), { recursive: true })
  writeFileSync(join(keg, 'bin', 'node'), `#!/bin/sh\necho ${version}\n`)
  chmodSync(join(keg, 'bin', 'node'), 0o755)
  for (const dir of ['opt', 'bin']) mkdirSync(join(prefix, dir), { recursive: true })
  relink(join(prefix, 'opt', 'node'), `../Cellar/node/${version}`)
  relink(join(prefix, 'bin', 'node'), `../Cellar/node/${version}/bin/node`)
}

function relink(link: string, to: string): void {
  rmSync(link, { force: true })
  symlinkSync(to, link)
}

const says = (node: string) => execFileSync(node, [], { encoding: 'utf8' }).trim()

describe('the Node written into what runs later', () => {
  it('is the keg’s opt link, which still runs Node once the versioned folder is gone', () => {
    const keg = brew('26.14.0_2')
    const written = lastingNode(keg.execPath, { PATH: `${keg.bin}:/usr/bin` })
    expect(written).toBe(join(keg.prefix, 'opt', 'node', 'bin', 'node'))
    expect(says(written)).toBe('26.14.0_2')

    keg.upgrade('26.15.0')
    // The file this process started from is gone, as the agents' hooks found.
    expect(nodeStillThere(keg.execPath)).toBe(false)
    expect(() => says(keg.execPath)).toThrow()
    // What was written runs, on the Node Homebrew put in its place.
    expect(says(written)).toBe('26.15.0')
  })

  it('is the `node` on PATH that links to it, where there is no keg', () => {
    const root = tmp('tade-node-')
    const real = join(root, 'versions', '22.18.0', 'bin', 'node')
    mkdirSync(join(root, 'versions', '22.18.0', 'bin'), { recursive: true })
    writeFileSync(real, '#!/bin/sh\necho 22.18.0\n')
    chmodSync(real, 0o755)
    mkdirSync(join(root, 'bin'))
    symlinkSync(real, join(root, 'bin', 'node'))
    expect(lastingNode(real, { PATH: join(root, 'bin') })).toBe(join(root, 'bin', 'node'))
  })

  it('is never a different Node that happens to be on PATH', () => {
    const keg = brew('26.14.0_2')
    // The opt link has moved on to a newer keg while this one is still installed.
    install(keg.prefix, '26.15.0')
    install(join(keg.prefix, 'other'), '20.0.0')
    expect(lastingNode(keg.execPath, { PATH: join(keg.prefix, 'other', 'bin') })).toBe(keg.execPath)
  })

  it('is the file it started from where nothing stabler leads to it', () => {
    const root = tmp('tade-node-')
    const real = join(root, 'node')
    writeFileSync(real, '#!/bin/sh\n')
    chmodSync(real, 0o755)
    expect(lastingNode(real, { PATH: root })).toBe(real)
    expect(lastingNode(real, {})).toBe(real)
  })

  it('is the Node there is now, where the one it started from was already upgraded away', () => {
    const keg = brew('26.14.0_2')
    keg.upgrade('26.15.0')
    const written = lastingNode(keg.execPath, { PATH: keg.bin })
    expect(written).toBe(join(keg.prefix, 'opt', 'node', 'bin', 'node'))
    expect(says(written)).toBe('26.15.0')
  })
})

describe('a keg’s link', () => {
  it('is the opt path of the same formula, whatever its prefix or version', () => {
    expect(kegLink('/opt/homebrew/Cellar/node/26.14.0_2/bin/node')).toBe(
      '/opt/homebrew/opt/node/bin/node',
    )
    expect(kegLink('/home/linuxbrew/.linuxbrew/Cellar/node@22/22.18.0/bin/node')).toBe(
      '/home/linuxbrew/.linuxbrew/opt/node@22/bin/node',
    )
    expect(kegLink('/usr/local/bin/node')).toBeNull()
  })
})

describe('a command written down before an upgrade', () => {
  it('runs again through the keg’s link, and anything else is left as it was', () => {
    const keg = brew('26.14.0_2')
    keg.upgrade('26.15.0')
    expect(revivedCommand(keg.execPath)).toBe(join(keg.prefix, 'opt', 'node', 'bin', 'node'))
    const still = join(keg.prefix, 'Cellar', 'node', '26.15.0', 'bin', 'node')
    expect(revivedCommand(still)).toBe(still)
    expect(revivedCommand('zsh')).toBe('zsh')
    // A keg whose formula is gone altogether has nothing to revive it with.
    unlinkSync(join(keg.prefix, 'opt', 'node'))
    expect(revivedCommand(keg.execPath)).toBe(keg.execPath)
  })
})
