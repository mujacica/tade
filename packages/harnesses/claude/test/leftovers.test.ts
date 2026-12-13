import { spawnSync } from 'node:child_process'
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { conversationFilesOf, liveSessions, scratchesIn } from '../src/leftovers.ts'
import { filedAs } from '../src/scratch.ts'
import { sessionIdFor } from '../src/transcript.ts'

// What Claude Code leaves on the disk past an agent, as the disk sweep is
// told it: every session's temporary folder, whether Claude Code says one is
// open, and where a task's conversation is. Real folders, laid out as Claude
// Code lays them out; nothing here deletes anything.

const OPEN = '3c73779f-f18e-5295-bbc1-d16efce0b207'
const SHUT = '43528bf2-5ebb-5ad0-8d3c-8db8f6c4d8fd'

/** A pid nothing has any more: a process that ran and ended. */
function endedPid(): number {
  const ran = spawnSync('sh', ['-c', 'echo $$'], { encoding: 'utf8' })
  return Number(ran.stdout.trim())
}

function world() {
  const base = tmp('tade-cc-left-tmp-')
  const config = tmp('tade-cc-left-config-')
  const filed = join(base, `claude-${process.getuid?.()}`, filedAs('/Users/me/shop'))
  for (const id of [OPEN, SHUT]) mkdirSync(join(filed, id, 'scratchpad'), { recursive: true })
  // What an agent put in the base that is no session's.
  mkdirSync(join(base, `claude-${process.getuid?.()}`, 'chrome-9300'))
  mkdirSync(join(filed, 'not-a-session'))
  mkdirSync(join(config, 'sessions'))
  const said = (pid: number, sessionId: string) =>
    writeFileSync(join(config, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId }))
  said(process.pid, OPEN)
  said(endedPid(), SHUT)
  return { base, config, filed }
}

describe('the temporary folders Claude Code gave its sessions', () => {
  it('are every session-named folder, with which ones a running process has open', async () => {
    const { base, config, filed } = world()
    const found = await scratchesIn({ CLAUDE_CODE_TMPDIR: base }, config)
    expect(found.map((one) => one.session).sort()).toEqual([SHUT, OPEN].sort())
    expect(found.find((one) => one.session === OPEN)).toMatchObject({
      folder: join(filed, OPEN),
      live: true,
    })
    expect(found.find((one) => one.session === SHUT)?.live).toBe(false)
  })

  it('were last touched when anything near their top was, not when the folder itself was', async () => {
    const { base, config, filed } = world()
    const long = new Date(Date.now() - 10 * 86_400_000)
    for (const path of [join(filed, SHUT, 'scratchpad'), join(filed, SHUT)])
      utimesSync(path, long, long)
    let [shut] = (await scratchesIn({ CLAUDE_CODE_TMPDIR: base }, config)).filter(
      (one) => one.session === SHUT,
    )
    expect(shut?.touched).toBeLessThan(Date.now() - 9 * 86_400_000)
    // A background command still writing its output, two levels down.
    writeFileSync(join(filed, SHUT, 'scratchpad', 'out.log'), 'still going')
    utimesSync(join(filed, SHUT, 'scratchpad'), long, long)
    utimesSync(join(filed, SHUT), long, long)
    ;[shut] = (await scratchesIn({ CLAUDE_CODE_TMPDIR: base }, config)).filter(
      (one) => one.session === SHUT,
    )
    expect(shut?.touched).toBeGreaterThan(Date.now() - 60_000)
  })

  it('are none where the base was never made, and a half-written record is no session', async () => {
    const config = tmp('tade-cc-left-config-')
    expect(await scratchesIn({ CLAUDE_CODE_TMPDIR: join(config, 'nowhere') }, config)).toEqual([])
    mkdirSync(join(config, 'sessions'))
    writeFileSync(join(config, 'sessions', `${process.pid}.json`), '{"pid": 1, "sessi')
    expect(await liveSessions(config)).toEqual(new Set())
  })
})

describe('the files a task’s conversation is kept in', () => {
  it('are its record and the folder beside it, in every folder it worked in, and nobody else’s', async () => {
    const config = tmp('tade-cc-left-config-')
    const session = sessionIdFor('shop/refunds')
    const here = join(config, 'projects', '-Users-me-shop')
    const there = join(config, 'projects', '-Users-me--tade-worktrees-shop-refunds')
    mkdirSync(join(here, session, 'subagents'), { recursive: true })
    mkdirSync(there, { recursive: true })
    writeFileSync(join(here, `${session}.jsonl`), '{}\n')
    writeFileSync(join(there, `${session}.jsonl.gz`), '')
    writeFileSync(join(here, `${sessionIdFor('shop/returns')}.jsonl`), '{}\n')
    expect((await conversationFilesOf('shop/refunds', config)).sort()).toEqual(
      [
        join(here, `${session}.jsonl`),
        join(here, session),
        join(there, `${session}.jsonl.gz`),
      ].sort(),
    )
    expect(await conversationFilesOf('shop/nothing', config)).toEqual([])
  })
})
