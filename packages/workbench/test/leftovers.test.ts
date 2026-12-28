import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { leftoverListsIn, undecidedProposals } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { answerAgentTool } from '../src/agent-tools.ts'
import { LEFTOVERS } from '../src/leftovers.ts'
import { readTaskFile } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'

// An agent reporting what it found and did not fix, through the door every
// harness sends `tade_leftovers` and `tade_done`'s `leftovers` to — against a
// real workbench on a real repository: the report written down once on the
// reporting task, as items on its one list, and nothing made or started.

const LAN = {
  title: 'bind: lan refuses the phone’s own LAN address',
  where: 'packages/web/src/listeners.ts:88',
  why: 'outside this task',
  sure: 'certain',
}
const DEBIAN = {
  title: 'on Debian the speech step says brew install whisper-cpp',
  where: 'tade setup on Debian',
  why: 'the speech step is not what this task changes',
  sure: 'likely',
}

describe('what an agent left, reported to Tade', () => {
  let home: string
  let tade: Workbench

  beforeEach(async () => {
    const repo = mkrepo()
    home = tmp('tade-leftovers-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  tade:\n    root: ${repo.root}\n`)
    tade = await Workbench.open({ home, version: '9.9.9' })
    await tade.createTask({ project: 'tade', slug: 'remote-headless-linux', intent: 'a server' })
  })

  afterEach(async () => {
    await tade.close().catch(() => {})
  })

  const report = (input: Record<string, unknown>, task = 'tade/remote-headless-linux') =>
    answerAgentTool(
      { home, log: tade.log, tasks: () => tade },
      { run: 'r1', task, cwd: home, tool: LEFTOVERS, input, callId: 'c1' },
    )

  it('writes each report down once, on the reporting task, as items on its one list', async () => {
    const said = await report({ items: [LAN, DEBIAN], finishing: true })
    expect(said).toBe(
      'What you left is put to the orchestrator on your list as #1 and #2, and nothing starts on them until it decides, so do not fix them yourself now.',
    )
    const lines = await tade.log.read({ types: ['leftovers_reported'] })
    expect(lines).toEqual([
      expect.objectContaining({
        task: 'tade/remote-headless-linux',
        run: 'r1',
        urgency: 'notable',
        detail: { items: [LAN, DEBIAN], finishing: true },
      }),
    ])
    // Nothing is made: no task, no context file, no proposal each.
    expect(undecidedProposals(await tade.log.read({}))).toEqual([])
    expect(await tade.log.read({ types: ['task_created'] })).toHaveLength(1)
    expect(await readTaskFile(home, 'tade/bind-lan-refuses-the-phone-s-own-lan')).toBeNull()
    const [list] = leftoverListsIn(await tade.log.read({}))
    expect(list?.items.map((one) => [one.n, one.title])).toEqual([
      [1, LAN.title],
      [2, DEBIAN.title],
    ])
  })

  it('says back what the rule settled, and what is open elsewhere already', async () => {
    await tade.createTask({ project: 'tade', slug: 'away-cookie', intent: 'cookies' })
    await report({ items: [LAN] }, 'tade/away-cookie')
    const said = await report({
      items: [
        { ...LAN, title: 'the LAN bind is refused' },
        { ...DEBIAN, sure: 'unsure' },
      ],
    })
    expect(said).toBe(
      'Left by rule, being unsure with no file and line: #2. Report it again with a file and line if you can find one. Already open elsewhere: #1 (the same place as tade/away-cookie #1).',
    )
  })

  it('writes none of a report twice, however it is sent again', async () => {
    await report({ items: [LAN] })
    // `tade_leftovers` before finishing, then `tade_done` with the same list.
    const again = await report({ items: [{ ...LAN, title: LAN.title.toUpperCase() }, DEBIAN] })
    expect(again).toContain('on your list as #2')
    expect(again).toContain('Already reported: "BIND: LAN REFUSES THE PHONE’S OWN LAN ADDRESS".')
    expect(await report({ items: [DEBIAN] })).toBe(
      'Already reported: "on Debian the speech step says brew install whisper-cpp".',
    )
    expect(await tade.log.read({ types: ['leftovers_reported'] })).toHaveLength(2)
  })

  it('refuses a report missing what makes an item findable, and writes nothing', async () => {
    await expect(report({ items: [LAN, { ...DEBIAN, where: '' }] })).rejects.toThrow(
      'item 2 has no where',
    )
    await expect(report({ items: [LAN] }, 'chats/3')).rejects.toThrow(
      'only an agent working on a task',
    )
    expect(await tade.log.read({ types: ['leftovers_reported'] })).toEqual([])
    expect(await readTaskFile(home, 'tade/bind-lan-refuses-the-phone-s-own-lan')).toBeNull()
  })
})
