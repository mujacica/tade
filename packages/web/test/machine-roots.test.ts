import { afterEach, describe, expect, it } from 'vitest'
import { FALLBACK_ROOTS, pathRoots, usePathRoots, withoutPaths } from '../src/fields.ts'
import { machineRoots } from '../src/machine-roots.ts'
import { closeAll, start } from './harness.ts'

afterEach(closeAll)

const entry = (name: string, folder = true, symlink = false) => ({
  name,
  isDirectory: () => folder,
  isSymbolicLink: () => symlink,
})

describe('the machine roots read at server start', () => {
  it('takes actual top-level folders, lowercased, and ignores plain files', () => {
    let reads = 0
    const roots = machineRoots(
      () => {},
      () => {
        reads += 1
        return [
          entry('Users'),
          entry('srv2'),
          entry('Volumes', false, true),
          entry('api', false),
          entry('organizations', false),
        ]
      },
    )
    expect(reads).toBe(1)
    expect([...roots].sort()).toEqual(['srv2', 'users', 'volumes'])
  })

  it('uses the injected set when the server starts', async () => {
    const before = pathRoots()
    try {
      await start({}, { roots: new Set(['srv2']) })
      expect(withoutPaths('read /srv2/private/key')).toBe('read …')
      expect(withoutPaths('see /api/v1/users')).toBe('see /api/v1/users')
    } finally {
      usePathRoots(before)
    }
  })

  it('reports a failed read and falls back to the old generous list', () => {
    const warnings: unknown[] = []
    const roots = machineRoots(
      (error) => warnings.push(error),
      () => {
        throw new Error('cannot read /')
      },
    )
    expect(roots).toBe(FALLBACK_ROOTS)
    expect(warnings).toHaveLength(1)
  })
})
