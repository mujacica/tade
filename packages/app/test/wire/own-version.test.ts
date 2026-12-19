import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { countEveryRead } from '../../../../test/fixtures/reads.ts'
import { LOOK_EVERY_MS, OwnVersion, ownManifest } from '../../src/wire/own-version.ts'

// What the away view's restart bar follows: the version of Tade on disk, never
// a commit. A real checkout, committed to the way agents commit to Tade's own.

/** One look, as the beat makes it, waited for: the versions it told. */
async function look(own: OwnVersion, at: number): Promise<string[]> {
  const told: string[] = []
  own.beat(at, (version) => told.push(version))
  await own.settled()
  return told
}

describe('a restart owed by a new version of Tade', () => {
  it('is not owed by ordinary commits to its checkout, code included', async () => {
    const repo = mkrepo()
    repo.commit('a tade-shaped tree', {
      'package.json': '{ "name": "tade", "version": "0.5.0" }\n',
      'packages/app/src/wire/updates.ts': 'export const a = 1\n',
    })
    const own = new OwnVersion(join(repo.root, 'package.json'))
    await own.begin()
    expect(own.startedAs()).toBe('0.5.0')

    for (let i = 0; i < 5; i++) {
      repo.commit(`an agent's commit ${i}`, {
        'packages/app/src/wire/updates.ts': `export const a = ${i + 2}\n`,
        // Even the manifest, as long as the version stays.
        'package.json': `{ "name": "tade", "version": "0.5.0", "n": ${i} }\n`,
      })
      expect(await look(own, (i + 1) * LOOK_EVERY_MS)).toEqual([])
    }
    expect(own.newer()).toBeNull()
  })

  it('is owed after a real update, told once for each new version', async () => {
    const dir = tmp('tade-own-version-')
    const manifest = join(dir, 'package.json')
    writeFileSync(manifest, '{ "version": "0.5.0" }\n')
    const own = new OwnVersion(manifest)
    await own.begin()

    writeFileSync(manifest, '{ "version": "0.6.0" }\n')
    expect(await look(own, 0)).toEqual(['0.6.0'])
    writeFileSync(manifest, '{ "version": "0.7.0" }\n')
    // A minute has not passed since the last look: not read yet.
    expect(await look(own, LOOK_EVERY_MS - 1)).toEqual([])
    expect(await look(own, LOOK_EVERY_MS)).toEqual(['0.7.0'])
    expect(own.newer()).toBe('0.7.0')
    // The same version is never told twice, however often it is read.
    expect(await look(own, 2 * LOOK_EVERY_MS)).toEqual([])
    expect(await look(own, 3 * LOOK_EVERY_MS)).toEqual([])
  })

  it('reads nothing of a manifest that has not changed since the last look', async () => {
    const dir = tmp('tade-own-version-')
    const manifest = join(dir, 'package.json')
    writeFileSync(manifest, '{ "version": "0.5.0" }\n')
    const own = new OwnVersion(manifest)
    await own.begin()
    const reads = countEveryRead()
    try {
      for (let i = 0; i < 5; i++) expect(await look(own, i * LOOK_EVERY_MS)).toEqual([])
      expect(reads.byPath().get(manifest) ?? 0).toBe(0)
      // Changed, it is read again — and told.
      writeFileSync(manifest, '{ "version": "0.6.0", "moved": true }\n')
      expect(await look(own, 5 * LOOK_EVERY_MS)).toEqual(['0.6.0'])
      expect(reads.byPath().get(manifest) ?? 0).toBeGreaterThan(0)
    } finally {
      reads.stop()
    }
  })

  it('says nothing while the manifest is half written or gone, and reads it again', async () => {
    const dir = tmp('tade-own-version-')
    const manifest = join(dir, 'package.json')
    writeFileSync(manifest, '{ "version": "0.5.0" }\n')
    const own = new OwnVersion(manifest)
    await own.begin()
    writeFileSync(manifest, '{ "vers')
    expect(await look(own, 0)).toEqual([])
    writeFileSync(manifest, '{ "version": "0.6.0" }\n')
    expect(await look(own, LOOK_EVERY_MS)).toEqual(['0.6.0'])
  })

  it('never looks where the version it started as could not be read', async () => {
    const own = new OwnVersion(join(tmp('tade-own-version-'), 'package.json'))
    await own.begin()
    expect(own.startedAs()).toBeNull()
    expect(await look(own, 0)).toEqual([])
  })

  it('reads the root manifest, three levels above the package', () => {
    expect(ownManifest('file:///work/tade/packages/app/src/wire/own-version.ts')).toBe(
      '/work/tade/package.json',
    )
    expect(ownManifest('file:///opt/tade/packages/app/src/wire/own-version.js')).toBe(
      '/opt/tade/package.json',
    )
  })
})
