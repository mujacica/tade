import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Settings } from '../../src/wire/settings.ts'

// Settings › Intake is offered only where something here reads a source: a
// loaded watch that declares one (`WatchOffer.intake`) — a declared
// capability, never the name of an extension. A Tade Server's held Tade loads
// intake's watches; a window that loads none takes no work from outside, and a
// page of grants there would be settings it accepts and ignores.
//
// Built by hand, as `settings-harness.test.ts` is: what is under test is which
// groups one subject answers, not a keystroke.

function settingsWith(watches: readonly { id: string; intake: string | null }[] | null): Settings {
  const wire = {
    opts: {
      config: ConfigSchema.parse({}),
      client: { capabilitiesOf: () => null },
      extensions: watches === null ? null : { secrets: () => [], watches: () => watches },
    },
    state: initialState(),
  } as unknown as Wiring
  return new Settings(wire, {} as never)
}

const ids = (settings: Settings) => settings.rows().map((group) => group.id)

describe('the Intake group on the Settings page', () => {
  it('is there where a loaded watch reads a source', () => {
    const settings = settingsWith([
      { id: 'reviews.github', intake: null },
      { id: 'intake.github', intake: 'github' },
    ])
    expect(ids(settings)).toContain('intake')
  })

  it('is not there where no watch reads one, or nothing runs extensions at all', () => {
    expect(ids(settingsWith([{ id: 'reviews.github', intake: null }]))).not.toContain('intake')
    expect(ids(settingsWith([]))).not.toContain('intake')
    expect(ids(settingsWith(null))).not.toContain('intake')
    // Everything else is still offered.
    expect(ids(settingsWith(null))).toContain('agents')
  })
})
