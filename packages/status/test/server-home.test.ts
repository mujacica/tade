import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SERVER_MARK, serverHomeSays } from '../src/server-home.ts'

// Whether a home is a Tade Server's, read in place: `cli/test/server-home.test.ts`
// holds every command that refuses one, through the binary; this holds the
// answer itself — which home is called a server's, which is not, and that a
// look that failed is never passed off as "not a server's".

describe('a home a question is asked of', () => {
  it('is a server’s where the server left its mark, and says what reads it instead', async () => {
    const home = tmp('tade-status-server-home-')
    writeFileSync(join(home, SERVER_MARK), '{}\n')
    const said = await serverHomeSays(home, 'tade spend')
    expect(said).toContain(`${home} is a Tade Server's home`)
    expect(said).toContain('`tade spend` reads')
    expect(said).toContain(`tade server status --home ${home}`)
    expect(said).toContain(`tade server log --home ${home}`)
    // Asked by nobody in particular, it is `tade status` that will not answer.
    expect(await serverHomeSays(home)).toContain('`tade status` reads')
  })

  it('is not a server’s where there is no mark, or no home at all', async () => {
    const home = tmp('tade-status-plain-home-')
    expect(await serverHomeSays(home)).toBeNull()
    expect(await serverHomeSays(join(home, 'never-made'))).toBeNull()
    // A file where the home should be is no home of a server's either.
    writeFileSync(join(home, 'a-file'), '')
    expect(await serverHomeSays(join(home, 'a-file'))).toBeNull()
  })

  it('is not called a server’s where this user may not look, so the config reader says why', async (ctx) => {
    if (process.getuid?.() === 0) ctx.skip('root looks into every folder')
    const home = tmp('tade-status-shut-home-')
    writeFileSync(join(home, SERVER_MARK), '{}\n')
    chmodSync(home, 0o000)
    try {
      expect(await serverHomeSays(home)).toBeNull()
    } finally {
      chmodSync(home, 0o700)
    }
  })

  it('throws a look that failed for any other reason, rather than answer not a server’s', async () => {
    // A name longer than any path may be: neither missing nor shut, a look that could not be made.
    const home = join(tmp('tade-status-long-home-'), 'x'.repeat(5_000))
    await expect(serverHomeSays(home)).rejects.toThrow(/ENAMETOOLONG/)
  })
})
