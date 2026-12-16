import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'

// `tade eval`: the judge's own eval, a candidate judge asked again only where
// one is set up, and a ceiling that is a number above nought.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

function tade(
  home: string,
  args: string[],
): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      env: { ...process.env, TADE_HOME: home, HOME: home },
    })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      out += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      err += chunk
    })
    child.on('exit', (code) => resolve({ code, out, err }))
  })
}

describe('tade eval', () => {
  let home: string

  beforeEach(() => {
    const repo = mkrepo()
    home = tmp('tade-eval-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
  })

  it('asks no judge that is not set up', async () => {
    const judged = await tade(home, ['eval', 'judge', '--ceiling', '1'])
    expect(judged.code).toBe(1)
    expect(judged.err).toMatch(/TYPESAFE_API_KEY|needs setup/)
  })

  it('says a ceiling of nought rather than asking for nothing', async () => {
    const free = await tade(home, ['eval', 'judge', '--ceiling', '0'])
    expect(free.code).toBe(2)
    expect(free.err).toMatch(/--ceiling is a number above nought/)
  })

  it('no longer replays work: run and show are gone', async () => {
    const run = await tade(home, ['eval', 'run', 'app', '--harness', 'pi', '--ceiling', '2'])
    expect(run.code).not.toBe(0)
  })
})
