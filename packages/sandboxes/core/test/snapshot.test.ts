import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { Executed, Sandbox } from '../src/port.ts'
import { TarSnapshots, tmpScratch } from '../src/snapshot.ts'

// What no real box can be made to do on cue: run tar, say why it failed, and
// then be unable to run anything at all — so the `rm` that tidies up after it
// throws `spawn rm ENOENT`. A provider's own tests cannot get here.
const base = mkdtempSync(join(tmpdir(), 'tade-sandboxes-snapshot-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

const failed = (stderr: string): Executed => ({ code: 2, stdout: '', stderr, timedOut: false })

/** A box whose tar fails as `tar` says, and that cannot run `rm` at all. */
function lostBox(tar: Executed): Sandbox {
  const box = {
    info: { id: 'lost', task: 'suite/snapshot', workdir: '/work', user: { home: '/home/box' } },
    exec: async (argv: readonly string[]) => {
      if (argv[0] === 'tar') return tar
      throw new Error(`spawn ${argv[0]} ENOENT`)
    },
    read: async () => new Uint8Array(),
    write: async () => {},
  }
  return box as unknown as Sandbox
}

describe('a filesystem snapshot of a box that can no longer run programs', () => {
  it('says tar’s words when it could not be taken, with the clean-up that failed beside them', async () => {
    const dir = join(base, 'take')
    const snapshots = new TarSnapshots({ dir, provider: 'stub', scratch: tmpScratch })
    const box = lostBox(failed('tar: ./shut.txt: Cannot open: Permission denied\n'))
    await expect(snapshots.take(box, 'base')).rejects.toThrow(
      /^a snapshot of lost could not be taken: tar: \.\/shut\.txt: Cannot open: Permission denied \(and \/tmp\/tade-snapshot\.tar could not be taken away: spawn rm ENOENT\)$/,
    )
    expect(readdirSync(dir)).toEqual([])
  })

  it('says tar’s words when it could not be put back, with the clean-up that failed beside them', async () => {
    const dir = join(base, 'restore')
    mkdirSync(join(dir, 'base'), { recursive: true })
    writeFileSync(join(dir, 'base', 'home.tar'), 'not a tar at all\n')
    writeFileSync(join(dir, 'base', 'work.tar'), 'not a tar at all\n')
    writeFileSync(join(dir, 'base', 'snapshot.json'), JSON.stringify({ id: 'base' }))
    const snapshots = new TarSnapshots({ dir, provider: 'stub', scratch: tmpScratch })
    const box = lostBox(failed('tar: This does not look like a tar archive\n'))
    await expect(snapshots.restore(box, 'base')).rejects.toThrow(
      /^the snapshot base could not be put back: tar: This does not look like a tar archive \(and \/tmp\/tade-snapshot\.tar could not be taken away: spawn rm ENOENT\)$/,
    )
  })
})
