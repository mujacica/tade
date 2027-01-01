import { execFileSync } from 'node:child_process'
import { recordAttribution } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { gitEnv, mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { changedFiles, workOf } from '../src/changes.ts'

// What one task changed in a checkout it shares: its commits by their trailer,
// and those Tade recorded as its where a trailer may not say so.

describe('the files a task changed in a shared checkout', () => {
  it('are those of the commits that are its, and nobody else’s', async () => {
    const repo = mkrepo()
    const base = repo.head()
    repo.commit('one\n\nTade-Task: app/x', { 'signed.ts': '1' })
    repo.commit('by hand', { 'hand.ts': '1' })
    const sha = repo.commit('says nothing', { 'recorded.ts': '1' })
    const ctx = {
      home: repo.home,
      exec: async (command: string, args: readonly string[], options?: { cwd?: string }) => ({
        code: 0,
        stdout: execFileSync(command, [...args], {
          cwd: options?.cwd,
          env: gitEnv() as NodeJS.ProcessEnv,
          encoding: 'utf8',
        }),
        stderr: '',
      }),
    }
    const files = async () => {
      const work = await workOf(ctx, repo.root, 'app/x', { worktree: repo.root, base })
      expect(work).toMatchObject({ root: repo.root, shared: true, gone: false })
      return (await changedFiles(ctx, repo.root, 'app/x', work.commits)).sort()
    }
    expect(await files()).toEqual(['signed.ts'])
    await recordAttribution(repo.home, [{ kind: 'commit', sha, task: 'app/x' }])
    expect(await files()).toEqual(['recorded.ts', 'signed.ts'])
  })
})
