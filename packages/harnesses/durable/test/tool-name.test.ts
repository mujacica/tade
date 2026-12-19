import { describe, expect, it } from 'vitest'
import { piToolName } from '../vendor/pi-claude-code/stream.ts'

// Claude Code offers Pi's tools as `mcp__pi__<name>`. A model once called `mcp_pi__checks_run` —
// one underscore short — and Pi Durable answered `tool_unavailable`, a harness fault, for a tool
// it had all along. The name resolves to the offered tool instead.
describe('piToolName', () => {
  const offered = new Set(['checks_run', 'bash', 'mcp_pi_search'])

  it('takes the offered prefix off, and leaves a bare name as it is', () => {
    expect(piToolName('mcp__pi__checks_run', offered)).toBe('checks_run')
    expect(piToolName('bash', offered)).toBe('bash')
  })

  it('resolves a misspelt prefix to the tool it names when that tool is offered', () => {
    expect(piToolName('mcp_pi__checks_run', offered)).toBe('checks_run')
    expect(piToolName('mcp__pi_checks_run', offered)).toBe('checks_run')
    expect(piToolName('mcp_pi_bash', offered)).toBe('bash')
  })

  it('never takes a name that is itself offered for a misspelling', () => {
    // A brokered server called `pi` names its tools `mcp_pi_<tool>`.
    expect(piToolName('mcp_pi_search', offered)).toBe('mcp_pi_search')
  })

  it('leaves a name nothing offered alone, so Pi says it is not there', () => {
    expect(piToolName('mcp_pi__no_such_tool', offered)).toBe('mcp_pi__no_such_tool')
    expect(piToolName('mcp_pi__checks_run')).toBe('mcp_pi__checks_run')
  })
})
