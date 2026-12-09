import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { dropMountPoint, hostImage, makeMountPoint } from '../src/image.ts'
import { GvisorProvider } from '../src/index.ts'

// What a box is shown of the node's (`SandboxSpec.shared`) is mounted at a
// point made in the shared image, and that point goes with the box — never
// one another box still has, nor the image's own folders.

const dir = mkdtempSync(join(tmpdir(), 'tade-gv-mounts-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('a mount point in the image', () => {
  const host = join(dir, 'host')
  const image = hostImage(join(dir, 'image'), { node: '/opt/node' })
  mkdirSync(join(host, 'a', 'mine'), { recursive: true })
  mkdirSync(join(host, 'a', 'theirs'), { recursive: true })

  it('is made in the image at the folder’s own path', () => {
    makeMountPoint(image.root, join(host, 'a', 'mine'))
    expect(existsSync(join(image.root, host, 'a', 'mine'))).toBe(true)
  })

  it('goes with the folders above it left empty, and stops at one another box still uses', () => {
    makeMountPoint(image.root, join(host, 'a', 'theirs'))
    dropMountPoint(image, join(host, 'a', 'mine'), new Set([join(host, 'a', 'theirs')]))
    expect(existsSync(join(image.root, host, 'a', 'mine'))).toBe(false)
    expect(existsSync(join(image.root, host, 'a', 'theirs'))).toBe(true)
    // Asked to go while another box has it: kept.
    dropMountPoint(image, join(host, 'a', 'theirs'), new Set([join(host, 'a', 'theirs')]))
    expect(existsSync(join(image.root, host, 'a', 'theirs'))).toBe(true)
    dropMountPoint(image, join(host, 'a', 'theirs'), new Set())
    expect(existsSync(join(image.root, host))).toBe(false)
  })

  it('never takes out the image’s own folders, or one above them', () => {
    mkdirSync(join(image.root, 'opt', 'node', 'x'), { recursive: true })
    dropMountPoint(image, '/opt/node/x', new Set())
    expect(existsSync(join(image.root, 'opt', 'node'))).toBe(true)
    dropMountPoint(image, '/home', new Set())
    dropMountPoint(image, '/run/tade/egress', new Set())
    expect(existsSync(join(image.root, 'home'))).toBe(true)
    expect(existsSync(join(image.root, 'run', 'tade', 'egress'))).toBe(true)
  })
})

describe('a gVisor box shown what is not a folder', () => {
  // Refused before runsc is asked anything, so this runs where runsc cannot.
  const provider = new GvisorProvider({ root: join(dir, 'gv-refused'), cgroup: 'off' })
  const spec = (path: string) => ({
    id: `refused-${process.pid}`,
    task: 'suite/mounts',
    env: {},
    egress: null,
    shared: [{ path }],
  })

  it('is refused, and nothing is made for it', async () => {
    const file = join(dir, 'one-file.txt')
    writeFileSync(file, 'a file\n')
    await expect(provider.create(spec(file))).rejects.toThrow(/not a file/)
    expect(existsSync(join(dir, 'gv-refused', 'boxes'))).toBe(false)
  })
})

describe('a gVisor box’s mount points', () => {
  it('go when it is destroyed, and another live box’s stay', async (ctx) => {
    const provider = new GvisorProvider({ root: join(dir, 'gv'), cgroup: 'off' })
    const probe = await provider.probe()
    if (!probe.ok) ctx.skip(`runsc cannot make a box here: ${probe.reason}`)
    const shared = join(dir, 'shared')
    const own = (name: string) => join(dir, 'own', name)
    for (const one of [shared, own('one'), own('two')]) mkdirSync(one, { recursive: true })
    const image = join(dir, 'gv', 'image')
    const box = (name: string) =>
      provider.create({
        id: `mounts-${name}-${process.pid}`,
        task: 'suite/mounts',
        env: {},
        egress: null,
        shared: [{ path: shared }, { path: own(name), writable: true }],
      })
    const one = await box('one')
    const two = await box('two')
    try {
      await one.destroy()
      expect(existsSync(join(image, own('one')))).toBe(false)
      expect(existsSync(join(image, own('two')))).toBe(true)
      expect(existsSync(join(image, shared))).toBe(true)
      // The box still there is still shown what it was.
      writeFileSync(join(shared, 'seen.txt'), 'yes\n')
      const ran = await two.exec(['cat', join(shared, 'seen.txt')])
      expect(ran.stdout).toBe('yes\n')
    } finally {
      await one.destroy()
      await two.destroy()
    }
    expect(existsSync(join(image, shared))).toBe(false)
    expect(existsSync(join(image, own('two')))).toBe(false)
    expect(existsSync(join(image, 'usr'))).toBe(true)
  }, 120_000)
})
