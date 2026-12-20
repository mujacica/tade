import { existsSync, readdirSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import {
  archiveConversation,
  archivePath,
  openedDir,
  readableStore,
  storePath,
} from '../src/record.ts'
import { aTurn, type Stored, stored } from './stored.ts'

// Reading a removed task's conversation decompresses its archive; that copy is Tade's to take
// away, in Tade's own folder and never the system's temp, once its archive has gone or changed.

const open: Stored[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

async function archived(runDir: string, task: string): Promise<void> {
  const one = await stored(storePath(runDir, task), tmp('tade-archive-read-'), aTurn('c', 'Kept.'))
  await one.turn('what did you find')
  await one.close()
  expect(await archiveConversation(runDir, task)).toBe(true)
}

const tempCopies = () => readdirSync(tmpdir()).filter((one) => one.startsWith('tade-archived-'))

describe('reading an archived conversation', () => {
  it('decompresses it into the archive’s own folder, and once', async () => {
    const runDir = tmp('tade-archive-read-run-')
    await archived(runDir, 'demo/a')
    const before = tempCopies()
    const first = await readableStore(runDir, 'demo/a')
    expect(first?.startsWith(openedDir(runDir))).toBe(true)
    expect(await readableStore(runDir, 'demo/a')).toBe(first)
    expect(tempCopies()).toEqual(before)
  })

  it('takes away a copy whose archive is gone or was written again', async () => {
    const runDir = tmp('tade-archive-read-run-')
    await archived(runDir, 'demo/a')
    await archived(runDir, 'demo/b')
    const a = await readableStore(runDir, 'demo/a')
    const b = await readableStore(runDir, 'demo/b')
    expect(a && existsSync(a)).toBe(true)
    expect(b && existsSync(b)).toBe(true)

    // The sweep lets go of a's archive; b's is written again.
    rmSync(archivePath(runDir, 'demo/a'))
    const later = new Date(Date.now() + 60_000)
    utimesSync(archivePath(runDir, 'demo/b'), later, later)

    expect(await readableStore(runDir, 'demo/a')).toBeNull()
    expect(existsSync(a as string)).toBe(false)
    const again = await readableStore(runDir, 'demo/b')
    expect(again).not.toBe(b)
    expect(existsSync(b as string)).toBe(false)
    expect(readdirSync(openedDir(runDir))).toEqual([(again as string).split('/').pop()])
  })
})
