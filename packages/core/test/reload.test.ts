import { describe, expect, it } from 'vitest'
import {
  RELOADING_AWAY,
  RELOADING_CLOSES,
  reloadingStopsJobs,
  reloadWarning,
  terminalsOpen,
} from '../src/reload.ts'

describe('the reload warning shared by the window and Away', () => {
  it('names the terminals and says agents keep working', () => {
    expect(terminalsOpen(1)).toBe('1 terminal is open in this window.')
    expect(terminalsOpen(3)).toBe('3 terminals are open in this window.')
    expect(reloadWarning(3)).toBe(`3 terminals are open in this window. ${RELOADING_CLOSES}`)
  })

  it('says what carries on when no terminal closes, and what Away says while reconnecting', () => {
    expect(reloadWarning(0)).toBe('Agents keep working, and the conversation carries on.')
    expect(RELOADING_AWAY).toContain('Reloading…')
    expect(RELOADING_AWAY).toContain('reconnects by itself')
  })

  it('names every background job a reload stops, and says nothing with none', () => {
    expect(reloadingStopsJobs([])).toBe('')
    expect(
      reloadingStopsJobs([
        { id: 'j-build', what: 'Build the docs', command: null, agent: null },
        { id: 'j-test', what: '', command: 'pnpm test', agent: null },
        { id: 'j-find', what: '', command: null, agent: 'here/find' },
        { id: 'j-other', what: '', command: null, agent: null },
      ]),
    ).toBe(
      'Reloading stops 4 background jobs: Build the docs (j-build), pnpm test (j-test), here/find (j-find), j-other',
    )
    expect(
      reloadingStopsJobs([{ id: 'j-build', what: 'Build the docs', command: null, agent: null }]),
    ).toBe('Reloading stops 1 background job: Build the docs (j-build)')
  })
})
