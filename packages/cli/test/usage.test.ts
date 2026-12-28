import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))
const DAY = 86_400_000

function tade(
  home: string,
  args: string[] = [],
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, 'usage', ...args], {
      env: { ...process.env, TADE_HOME: home, HOME: home },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('exit', (code) => resolve({ code, stdout, stderr }))
  })
}

function writeJournal(home: string): void {
  const now = Date.now()
  const lines = [
    { type: 'panel_opened', days: 1, detail: { panel: 'evaluations', surface: 'tui' } },
    {
      type: 'panel_opened',
      days: 45,
      detail: { panel: 'settings', category: 'voice', surface: 'tui' },
    },
    { type: 'panel_opened', days: 45, detail: { panel: 'branches', surface: 'away' } },
    { type: 'tool_call', days: 1, detail: { tool: 'tade_template_use' } },
    { type: 'task_created', days: 45, detail: { persona: 'researcher' } },
  ].map((one, seq) => ({
    seq: seq + 1,
    ts: new Date(now - one.days * DAY).toISOString(),
    type: one.type,
    urgency: one.type === 'panel_opened' ? 'trace' : 'routine',
    task: null,
    lane: null,
    run: null,
    detail: one.detail,
  }))
  writeFileSync(
    join(home, 'events.jsonl'),
    `${lines.map((one) => JSON.stringify(one)).join('\n')}\n`,
  )
}

describe('tade usage', () => {
  it('prints the feature ledger as JSON and as text', async () => {
    const home = tmp('tade-cli-usage-')
    writeJournal(home)

    const json = await tade(home, ['--json'])
    expect(json.code).toBe(0)
    expect(json.stderr).toBe('')
    const report = JSON.parse(json.stdout) as {
      generatedAt: string
      windows: { recent: { days: number }; previous: { days: number } }
      features: { id: string; measures: { id: string; recent: number; previous: number }[] }[]
      panels: { id: string; recent: number; previous: number }[]
    }
    expect(report.windows.recent.days).toBe(30)
    expect(report.windows.previous.days).toBe(60)
    expect(Number.isNaN(Date.parse(report.generatedAt))).toBe(false)
    const measure = (feature: string, id: string) =>
      report.features.find((one) => one.id === feature)?.measures.find((one) => one.id === id)
    expect(measure('evaluations', 'opens')).toMatchObject({ recent: 1, previous: 0 })
    expect(measure('voice', 'opens')).toMatchObject({ recent: 0, previous: 1 })
    expect(measure('branches', 'opens')).toMatchObject({ recent: 0, previous: 1 })
    expect(measure('templates', 'tools')).toMatchObject({ recent: 1, previous: 0 })
    expect(measure('personas', 'tasks')).toMatchObject({ recent: 0, previous: 1 })
    expect(report.panels.find((one) => one.id === 'evaluations')).toMatchObject({
      recent: 1,
      previous: 0,
    })

    const text = await tade(home)
    expect(text.code).toBe(0)
    expect(text.stdout).toContain('Feature  Use, last 30 days (31–90 in brackets)')
    expect(text.stdout).toContain('Evaluations  panel opens 1 (0)')
    expect(text.stdout).toContain('Voice  panel opens 0 (1)')
    expect(text.stdout).toContain('Panels  evaluations 1 (0)')
  }, 30_000)
})
