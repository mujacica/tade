import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Unsupported } from '@tade/sandboxes-core'
import { afterAll, describe, expect, it } from 'vitest'
import { NoneProvider } from '../src/index.ts'

// What the shared suite does not ask of a provider with no boundary: where its
// folder is not there yet, cannot be read, or is asked about a box it never made.
const base = mkdtempSync(join(tmpdir(), 'tade-sandboxes-none-own-'))
afterAll(() => {
  chmodSync(base, 0o700)
  rmSync(base, { recursive: true, force: true })
})

describe('boxes that contain nothing', () => {
  it('make their folder on the first box, and list none before it', async () => {
    const provider = new NoneProvider({ root: join(base, 'later', 'boxes') })
    expect(await provider.list()).toEqual([])
    const box = await provider.create({ id: 'first', task: 'suite/none', env: {}, egress: null })
    expect((await provider.list()).map((one) => one.id)).toEqual(['first'])
    await box.destroy()
  })

  it('find no box they never made', async () => {
    const provider = new NoneProvider({ root: join(base, 'empty') })
    expect(await provider.reopen('never-made')).toBeNull()
  })

  it('say a folder they cannot read, rather than listing no boxes', async (ctx) => {
    if (process.getuid?.() === 0) ctx.skip('root reads every folder, so there is nothing to refuse')
    const root = join(base, 'unreadable')
    const provider = new NoneProvider({ root })
    const box = await provider.create({ id: 'hidden', task: 'suite/none', env: {}, egress: null })
    chmodSync(root, 0o000)
    try {
      await expect(provider.list()).rejects.toThrow(/EACCES/)
    } finally {
      chmodSync(root, 0o700)
    }
    await box.destroy()
  })

  it('refuse a box.json that is not one, rather than reading it as no box', async () => {
    const root = join(base, 'broken')
    const provider = new NoneProvider({ root })
    const box = await provider.create({ id: 'broken', task: 'suite/none', env: {}, egress: null })
    writeFileSync(join(root, 'broken', 'box.json'), '{not json')
    await expect(provider.reopen('broken')).rejects.toThrow(SyntaxError)
    await box.destroy()
  })

  it('write only inside the box’s own folder', async () => {
    const provider = new NoneProvider({ root: join(base, 'writes') })
    const box = await provider.create({ id: 'w', task: 'suite/none', env: {}, egress: null })
    await expect(box.write('../../escaped.txt', 'x')).rejects.toThrow(/outside the box’s folder/)
    await box.destroy()
  })

  it('cannot pause or resume, and say why', async () => {
    const provider = new NoneProvider({ root: join(base, 'pauses') })
    const box = await provider.create({ id: 'p', task: 'suite/none', env: {}, egress: null })
    await expect(box.pause()).rejects.toThrow(Unsupported)
    await expect(box.resume()).rejects.toThrow(/none cannot resume a box: /)
    await box.destroy()
  })
})
