import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// `tade disk` through the real binary: the ledger's looks in a journal, folded
// into growth since yesterday by folder and by agent.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))
const HOUR = 3_600_000
const GB = 1e9

function tade(
  home: string,
  args: string[] = [],
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, 'disk', ...args], {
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
  const looks = [
    { hours: 30, tree: 1, checkout: 5 },
    { hours: 1, tree: 4, checkout: 6 },
  ].map((one, seq) => ({
    seq: seq + 1,
    ts: new Date(now - one.hours * HOUR).toISOString(),
    type: 'disk_measured',
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail: {
      folders: [
        { path: '/w/shop-a', bytes: one.tree * GB, kind: 'work', tasks: ['shop/a'], shared: false },
        {
          path: '/code/shop',
          bytes: one.checkout * GB,
          kind: 'work',
          tasks: ['shop/b'],
          shared: true,
        },
      ],
    },
  }))
  writeFileSync(
    join(home, 'events.jsonl'),
    `${looks.map((one) => JSON.stringify(one)).join('\n')}\n`,
  )
}

describe('tade disk', () => {
  it('prints the growth since yesterday by folder and by agent, as text and as JSON', async () => {
    const home = tmp('tade-cli-disk-')
    writeJournal(home)
    const text = await tade(home)
    expect(text.code).toBe(0)
    expect(text.stdout).toContain('Growth since yesterday (1 looks)')
    expect(text.stdout).toMatch(/\+2\.8 GiB .* \/w\/shop-a {2}\(shop\/a\)/)
    expect(text.stdout).toContain('(shared: shop/b)')
    expect(text.stdout).toMatch(/\+2\.8 GiB {2}shop\/a/)
    expect(text.stdout).toContain('shop/b, and shares 1 folder(s)')

    const json = await tade(home, ['--json'])
    const ledger = JSON.parse(json.stdout) as {
      folders: { path: string; grew: number }[]
      agents: { task: string; grew: number }[]
    }
    expect(ledger.folders[0]).toMatchObject({ path: '/w/shop-a', grew: 3 * GB })
    expect(ledger.agents.find((one) => one.task === 'shop/b')?.grew).toBe(0)
  })

  it('says nothing was measured rather than nought, and refuses a span that is not one', async () => {
    const home = tmp('tade-cli-disk-')
    const empty = await tade(home)
    expect(empty.code).toBe(0)
    expect(empty.stdout).toContain('Nothing measured since yesterday')
    const bad = await tade(home, ['--hours', 'soon'])
    expect(bad.code).toBe(2)
    expect(bad.stderr).toContain('--hours must be')
  })
})
