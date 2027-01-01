import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assetFor, engineProblem, installLine } from '../src/engine.ts'
import { installOf } from '../src/extension.ts'

describe('Impeccable install availability', () => {
  it('offers the pinned line on Mac and Linux, and no Windows install with a reason', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tade-imp-install-'))
    try {
      const path = join(home, "Tade Home's impeccable")
      const ctx = { home, settings: { impeccable: path } } as never
      for (const [platform, arch] of [
        ['darwin', 'arm64'],
        ['linux', 'x64'],
      ] as const) {
        const asset = assetFor(platform, arch)
        expect(asset).not.toBeNull()
        expect(installOf(ctx, platform, arch)).toEqual({
          title: 'Install Impeccable',
          command: installLine(path, asset ?? ''),
        })
      }
      expect(installOf(ctx, 'win32', 'x64')).toBeNull()
      expect(await engineProblem(ctx, 'win32', 'x64')).toBe(
        'Impeccable publishes no engine for win32-x64',
      )
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})
