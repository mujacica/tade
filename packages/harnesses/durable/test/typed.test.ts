import { PERSON_ANSWERED_TOOL } from '@tade/harnesses-core/agent-tools'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { tadeSpecs } from '../src/tools.ts'

// The person answering a durable agent on its own line. The lane is Tade's own program, so it
// hears that itself and says `typed_in_lane` (`lane.ts`, on Enter); the supervisor's handling of
// the signal is tested in the workbench (`person-answered.test.ts`). What is held here is that
// the two halves agree: a harness that says it hears typing is one whose agent is never told to
// call `tade_person_answered` (`composeAgentPrompt`), so it is not handed the tool either.

describe('a durable agent answered on its own line', () => {
  it('is heard by its lane, so its agent is neither told of nor given tade_person_answered', () => {
    const adapter = new DurableAdapter({
      runDir: tmp('tade-durable-typed-'),
      home: tmp('tade-typed-'),
    })
    expect(adapter.capabilities.typed).toBe(true)
    expect(tadeSpecs([]).map((one) => one.name)).not.toContain(PERSON_ANSWERED_TOOL.name)
  })
})
