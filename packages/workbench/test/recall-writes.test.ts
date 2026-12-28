import { join } from 'node:path'
import type { LaneId } from '@tade/core'
import { ECHO_CHILD } from '@tade/drivers-core/conformance'
import { afterEach, describe, expect, it } from 'vitest'
import { durableWrote } from '../../../test/fixtures/durable.ts'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Workbench } from '../src/workbench.ts'

// Whose an uncommitted file is, after a restart.
//
// What an agent wrote was only what this window saw its harness say, so a window opened again
// held nothing, and every file an agent had left uncommitted in a shared checkout read as
// "nobody Tade can say" to the own-diff check and the conflict forecast. Its harness's own
// record still says, so opening reads it back.

describe('what an agent wrote before the window opened', () => {
  let tade: Workbench | null = null
  afterEach(async () => {
    await tade?.close().catch(() => {})
    tade = null
  })

  it('is read back out of its harness’s record on opening', async () => {
    const home = tmp('tade-recall-writes-')
    const first = await Workbench.open({ home })
    await first.spawn({
      id: 'app/refunds/agent' as LaneId,
      task: 'app/refunds',
      kind: 'agent',
      cwd: home,
      command: process.execPath,
      args: [ECHO_CHILD],
    })
    await first.close()
    await durableWrote(home, 'app/refunds', home, join(home, 'src/a.ts'))

    tade = await Workbench.open({ home })
    const wrote = tade.workers.wrote().get('app/refunds') ?? []
    expect(wrote.map((one) => one.path)).toEqual([join(home, 'src/a.ts')])
  })
})
