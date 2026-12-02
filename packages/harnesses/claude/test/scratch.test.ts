import { chmodSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { filedAs, scratchFor } from '../src/scratch.ts'
import { sessionIdFor } from '../src/transcript.ts'

// Which temporary folder is one Claude Code session's alone. What this names is
// deleted with its task, so every case that is not exactly that folder is here.

const TASK = 'shop/refunds'

function world() {
  const base = realpathSync(tmp('tade-cc-tmp-'))
  const cwd = realpathSync(tmp('tade-cc-cwd-'))
  const ours = join(base, `claude-${process.getuid?.()}`)
  const filed = join(ours, filedAs(cwd))
  const own = join(filed, sessionIdFor(TASK))
  const ask = () => scratchFor(TASK, cwd, { CLAUDE_CODE_TMPDIR: base })
  return { base, cwd, ours, filed, own, ask }
}

describe('the temporary folder of a Claude Code session', () => {
  it('is its own folder, under the folder it works in', async () => {
    const { own, filed, ask } = world()
    expect(await ask()).toBeNull()
    mkdirSync(own, { recursive: true })
    mkdirSync(join(filed, sessionIdFor('shop/returns')))
    expect(await ask()).toBe(own)
  })

  it('is found by the real path of both folders, however either was named', async () => {
    const { base, cwd, own } = world()
    mkdirSync(own, { recursive: true })
    const links = tmp('tade-cc-links-')
    symlinkSync(base, join(links, 'tmp'))
    symlinkSync(cwd, join(links, 'cwd'))
    const env = { CLAUDE_CODE_TMPDIR: join(links, 'tmp') }
    expect(await scratchFor(TASK, join(links, 'cwd'), env)).toBe(own)
  })

  it('is under the system’s temporary folder, read as Claude Code reads it', async () => {
    const { base, cwd, own } = world()
    mkdirSync(own, { recursive: true })
    for (const name of ['TMPDIR', 'TMP', 'TEMP']) {
      expect(await scratchFor(TASK, cwd, { [name]: base }), name).toBe(own)
    }
    const empty = tmp('tade-cc-empty-')
    expect(await scratchFor(TASK, cwd, { TMPDIR: empty, TMP: base })).toBeNull()
    expect(await scratchFor(TASK, cwd, { TMPDIR: '', TMP: base })).toBe(own)
    // Told where by its own setting, it looks nowhere else.
    expect(await scratchFor(TASK, cwd, { CLAUDE_CODE_TMPDIR: empty, TMPDIR: base })).toBeNull()
  })

  it('is still found in /tmp, where an older Claude Code put it, and two are left alone', async () => {
    const { base, cwd, own } = world()
    const ours = join(realpathSync('/tmp'), `claude-${process.getuid?.()}`)
    const filed = join(ours, filedAs(cwd))
    const old = join(filed, sessionIdFor(TASK))
    mkdirSync(old, { recursive: true, mode: 0o700 })
    try {
      const env = { TMPDIR: base }
      expect(await scratchFor(TASK, cwd, env)).toBe(old)
      expect(await scratchFor('shop/returns', cwd, env)).toBeNull()
      mkdirSync(own, { recursive: true })
      await expect(scratchFor(TASK, cwd, env)).rejects.toThrow('both are left alone')
      // With no $TMPDIR the two places are one.
      expect(await scratchFor(TASK, cwd, {})).toBe(old)
    } finally {
      // Never the folder above it, which other sessions share.
      rmSync(filed, { recursive: true, force: true })
    }
  })

  it('is never reached through a link, at any step down to it', async () => {
    const elsewhere = tmp('tade-cc-elsewhere-')
    const { own, filed, ask } = world()
    mkdirSync(filed, { recursive: true })
    symlinkSync(elsewhere, own)
    await expect(ask()).rejects.toThrow('is not a folder')

    const second = world()
    mkdirSync(second.ours)
    mkdirSync(join(elsewhere, sessionIdFor(TASK)))
    symlinkSync(elsewhere, second.filed)
    await expect(second.ask()).rejects.toThrow('is not a folder')

    const third = world()
    mkdirSync(join(elsewhere, filedAs(third.cwd), sessionIdFor(TASK)), { recursive: true })
    symlinkSync(elsewhere, third.ours)
    await expect(third.ask()).rejects.toThrow('is not a folder')
  })

  it('is not a file that has its name', async () => {
    const { own, filed, ask } = world()
    mkdirSync(filed, { recursive: true })
    writeFileSync(own, '')
    await expect(ask()).rejects.toThrow('is not a folder')
  })

  it.skipIf(process.getuid?.() === 0)(
    'is not said to be missing where nobody could look',
    async () => {
      const { own, filed, ask } = world()
      mkdirSync(own, { recursive: true })
      chmodSync(filed, 0o000)
      await expect(ask())
        .rejects.toThrow('EACCES')
        .finally(() => chmodSync(filed, 0o700))
    },
  )

  it('is filed under a long folder the way Claude Code cuts one: 200 characters and a hash', () => {
    expect(filedAs('/Users/me/.tade worktrees/a')).toBe('-Users-me--tade-worktrees-a')
    const long = `/${'a'.repeat(250)}`
    expect(filedAs(long)).toMatch(/^-a{199}-[0-9a-z]+$/)
    expect(filedAs(`${long}b`)).not.toBe(filedAs(`${long}c`))
  })
})
