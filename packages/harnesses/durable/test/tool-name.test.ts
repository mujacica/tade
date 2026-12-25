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

  it('resolves a prefix written twice to the tool it names when that tool is offered', () => {
    // A model once called `mcp__pi__mcp__pi__read`, and Pi was asked for `mcp__pi__read`.
    const tools = new Set(['read', 'checks_run'])
    expect(piToolName('mcp__pi__mcp__pi__read', tools)).toBe('read')
    expect(piToolName('mcp__pi__mcp_pi__checks_run', tools)).toBe('checks_run')
    expect(piToolName('mcp_pi__mcp__pi__read', tools)).toBe('read')
    expect(piToolName('mcp__pi__mcp__pi__nothing', tools)).toBe('mcp__pi__nothing')
  })

  it("resolves one offered server's prefix in front of another offered tool to that tool", () => {
    // A model once called `mcp_unsampled_jev_review`: Tade's `jev_review` under the prefix of
    // the brokered `unsampled` server whose tools it was also offered.
    const tools = new Set(['jev_review', 'mcp_unsampled_meter_get', 'mcp_my_server_list'])
    expect(piToolName('mcp__pi__mcp_unsampled_jev_review', tools)).toBe('jev_review')
    expect(piToolName('mcp_my_server_jev_review', tools)).toBe('jev_review')
    // Only a prefix some offered tool has: an unknown server's is left for Pi to refuse.
    expect(piToolName('mcp_linear_jev_review', tools)).toBe('mcp_linear_jev_review')
    expect(piToolName('mcp_unsampled_nothing', tools)).toBe('mcp_unsampled_nothing')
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
