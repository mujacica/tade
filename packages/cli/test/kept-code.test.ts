import { execFile } from 'node:child_process'
import { cpSync, mkdirSync, symlinkSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// A running Tade goes on with the code it started with (`core/src/kept-code.ts`). On 2 January
// 2027 a commit changed both halves of the journal's thread under an open window: the old half
// started the new one, and every read came back as something that was no list.
//
// Run for real, in a copy of the source, because the files have to change under it.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const LEFT_OUT = new Set(['.vite', '.bin', 'dist', 'test', 'samples'])

/** Every package's source, its links to the others with it, and the packages they install. */
function copied(): string {
  const root = tmp('tade-kept-')
  const packages = join(ROOT, 'packages')
  cpSync(packages, join(root, 'packages'), {
    recursive: true,
    verbatimSymlinks: true,
    filter: (path) => !LEFT_OUT.has(basename(path)),
  })
  const fixture = 'packages/cli/test/fixtures/kept-halves.ts'
  mkdirSync(join(root, 'packages/cli/test/fixtures'), { recursive: true })
  mkdirSync(join(root, 'test/fixtures'), { recursive: true })
  cpSync(join(ROOT, fixture), join(root, fixture))
  cpSync(join(ROOT, 'test/fixtures/png.ts'), join(root, 'test/fixtures/png.ts'))
  cpSync(join(ROOT, 'package.json'), join(root, 'package.json'))
  symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'))
  return root
}

async function asked(how: 'kept' | 'disk') {
  const root = copied()
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [join(root, 'packages/cli/test/fixtures/kept-halves.ts'), how, tmp('tade-kept-home-')],
    { timeout: 120_000 },
  )
  return JSON.parse(stdout.trim().split('\n').at(-1) ?? '')
}

describe.skipIf(process.platform === 'win32')('a Tade whose files change under it', () => {
  it('is answered by the half it started with, from every thread and its status process', async () => {
    expect(await asked('kept')).toEqual({
      trouble: null,
      journal: ['run_started', 'run_exited'],
      runtime: true,
      cleaning: 100_000,
      pictures: [0],
      emulators: 'held',
      record: [],
      work: [],
      status: true,
      late: true,
    })
  })

  it('fails the read, and never hands on what is no list, where it kept nothing', async () => {
    const said = await asked('disk')
    expect(said.journal).toEqual({
      failed: 'reading the journal answered with no list of lines',
    })
    expect(said.runtime).toBe(false)
    expect(said.late).toBe(false)
  })
})
