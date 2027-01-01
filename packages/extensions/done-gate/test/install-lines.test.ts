import { posix } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mcpInstall, PLAYWRIGHT_MCP_AT } from '../src/checker.ts'
import { AXE_CORE, PLAYWRIGHT_AT, runnerInstall, shellWord, wholeInstall } from '../src/shots.ts'

describe('the done-gate install lines', () => {
  it('quotes the runner folder on Mac and Linux without changing the steps', () => {
    const dir = "/tmp/Tade Home's runner"
    const playwright = posix.join(dir, 'node_modules', '.bin', 'playwright')
    const mcp = posix.join(dir, 'node_modules', '.bin', 'playwright-mcp')
    for (const platform of ['darwin', 'linux'] as const) {
      expect(runnerInstall(dir, platform)).toBe(
        `npm install --prefix ${shellWord(dir)} playwright@${PLAYWRIGHT_AT} axe-core@${AXE_CORE} && ${shellWord(playwright)} install chromium`,
      )
      expect(wholeInstall(dir, PLAYWRIGHT_MCP_AT, platform)).toBe(
        [
          `npm install --prefix ${shellWord(dir)} playwright@${PLAYWRIGHT_AT} axe-core@${AXE_CORE} @playwright/mcp@${PLAYWRIGHT_MCP_AT}`,
          `${shellWord(playwright)} install chromium`,
          `${shellWord(mcp)} install-browser --only-shell chromium`,
        ].join(' && '),
      )
      expect(mcpInstall(dir)).toBe(
        `npm install --prefix ${shellWord(dir)} @playwright/mcp@${PLAYWRIGHT_MCP_AT}`,
      )
    }
  })

  it('builds both Install button lines for PowerShell, with quotes and a failing-step stop', () => {
    const dir = String.raw`C:\Tade Home's runner`
    const runner = runnerInstall(dir, 'win32')
    const whole = wholeInstall(dir, PLAYWRIGHT_MCP_AT, 'win32')
    for (const line of [runner, whole]) {
      expect(line).toContain("& 'npm' 'install' '--prefix'")
      expect(line).toContain(String.raw`C:\Tade Home''s runner`)
      expect(line).not.toContain('&&')
      expect(line).toContain('if ($LASTEXITCODE -eq 0)')
      expect(line).toContain("Write-Error -ErrorAction Continue 'install step failed'")
    }
    expect(runner).toContain('playwright.cmd')
    expect(whole).toContain('playwright.cmd')
    expect(whole).toContain('playwright-mcp.cmd')
  })
})
