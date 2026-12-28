import { execFile } from 'node:child_process'
import { mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { fenceIn, fencePrelude, fenceSaid, searchFenceFor, within } from '../src/search-fence.ts'

// The search fence, run in a real bash: the check is meant to run after the
// shell expanded the command, so only a shell can say whether it holds.

const run = promisify(execFile)

function world() {
  const root = realpathSync(tmp('tade-fence-'))
  const home = join(root, 'home')
  const mine = join(root, 'mine')
  const theirs = join(root, 'theirs')
  for (const dir of [join(home, 'notes'), mine, theirs]) mkdirSync(dir, { recursive: true })
  const fence = searchFenceFor({
    home,
    projects: { mine, theirs },
    project: 'mine',
    own: [mine],
  })
  return { root, home, mine, theirs, fence }
}

async function bash(prelude: string, command: string, cwd: string) {
  return run('/bin/bash', ['-c', `${prelude}${command}`], { cwd }).then(
    () => ({ code: 0, err: '' }),
    (err: { code: number; stderr: string }) => ({ code: err.code, err: err.stderr }),
  )
}

describe('the search fence', () => {
  it('fences the disk, the home folder, the cloud folders and other projects, never its own', () => {
    const w = world()
    const paths = w.fence.map((one) => one.path)
    expect(paths).toContain('/')
    expect(paths).toContain(w.home)
    expect(paths).toContain(join(w.home, 'Library', 'CloudStorage'))
    expect(paths).toContain(join(w.home, 'Library', 'Mobile Documents'))
    expect(paths).toContain(w.theirs)
    expect(paths).not.toContain(w.mine)
    expect(within(join(w.mine, 'a'), w.mine)).toBe(true)
    expect(within(`${w.mine}x`, w.mine)).toBe(false)
  })

  it('travels through the environment and back, and says so of one that does not read', () => {
    const w = world()
    expect(fenceIn(fenceSaid(w.fence))).toEqual(w.fence)
    expect(fenceIn(undefined)).toEqual([])
    expect(() => fenceIn('not json')).toThrow(/does not read/)
    expect(() => fenceIn('{}')).toThrow(/not a list/)
    expect(fenceIn('[["relative","x"]]')).toEqual([])
    expect(fencePrelude([])).toBe('')
  })

  it('refuses a recursive read from a fenced root, saying why, after the shell expanded it', async () => {
    const w = world()
    const pre = fencePrelude(w.fence)
    const refused = await bash(pre, 'rg -g "*.ts" foo $(dirname /x)/..', w.mine)
    expect(refused.code).toBe(2)
    expect(refused.err).toContain('Tade refused a recursive rg from /: it is the whole disk')
    expect((await bash(pre, `grep -rn foo ${w.home}`, w.mine)).err).toContain('your home folder')
    expect((await bash(pre, 'rg foo ../theirs/', w.mine)).err).toContain('project theirs')
    expect((await bash(pre, `du -sh ${w.root}`, w.mine)).err).toContain(`it holds ${w.home}`)
    expect((await bash(pre, 'cd /; find', w.mine)).code).toBe(2)
  })

  it('lets through a folder named beneath one, its own project, and what is not recursive', async () => {
    const w = world()
    const pre = fencePrelude(w.fence)
    for (const command of [
      `rg foo ${join(w.home, 'notes')}`,
      'rg foo .',
      `grep foo ${w.home}/notes/none`,
      'ls /',
      `find ${join(w.home, 'notes')}`,
    ]) {
      expect((await bash(pre, command, w.mine)).err, command).not.toContain('Tade refused')
    }
  })
})
