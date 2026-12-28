import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, type TadeEvent } from '@tade/core'
import { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { DiskLedgerWatch, LEDGER_EVERY_MS, workspaceIn } from '../../src/wire/disk-ledger.ts'

// The disk ledger's looks, against a real workbench, a real home and a real
// `du`. Only which agents are running is handed in: starting one is not what
// is being tested, and the ledger asks nothing else of them.

const opened: Workbench[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close().catch(() => {})
})

async function world(opts: { workspace: 'checkout' | 'worktree'; soft: number; shared?: string }) {
  const repo = mkrepo()
  const config = ConfigSchema.parse({
    projects: {
      shop: {
        root: repo.root,
        workspace: opts.workspace,
        builds: opts.shared ? { shared: opts.shared } : undefined,
      },
    },
    disk: { agent_soft_gb: opts.soft },
  })
  writeFileSync(join(repo.home, 'config.yaml'), `projects:\n  shop:\n    root: ${repo.root}\n`)
  const bench = await Workbench.open({ home: repo.home })
  opened.push(bench)
  const tree = tmp('tade-ledger-tree-')
  const derived = tmp('tade-ledger-dd-')
  const build = join(derived, 'Shop-abc')
  mkdirSync(build)
  writeFileSync(
    join(build, 'info.plist'),
    `<plist><dict><key>WorkspacePath</key>\n\t<string>${tree}/Shop.xcodeproj</string></dict></plist>`,
  )
  mkdirSync(join(derived, 'ModuleCache.noindex'))
  const client = Object.assign(Object.create(bench) as Workbench, {
    runs: () => [{ task: 'shop/a' }],
  })
  const wire = {
    opts: { config, home: repo.home, client },
    live: { worktreeOf: (task: string) => (task === 'shop/a' ? tree : null) },
    now: () => 0,
  } as unknown as Wiring
  const lines = async (type: TadeEvent['type']) => bench.events({ types: [type] })
  return { tree, build, watch: new DiskLedgerWatch(wire, { derived }), lines }
}

describe('the disk ledger’s looks', () => {
  it('sizes where an agent works and what it built, and writes it down as its own', async () => {
    const w = await world({ workspace: 'worktree', soft: 10 })
    writeFileSync(join(w.tree, 'big'), 'x'.repeat(300_000))
    await w.watch.look()
    const [line] = await w.lines('disk_measured')
    const folders = line?.detail.folders as { path: string; bytes: number; kind: string }[]
    expect(folders.map((one) => one.kind).sort()).toEqual(['build', 'work'])
    const work = folders.find((one) => one.kind === 'work')
    expect(work).toMatchObject({ tasks: ['shop/a'], shared: false })
    expect(work?.bytes).toBeGreaterThan(250_000)
  })

  it('asks in the Inbox once when an agent’s own folders grew past the soft cap', async () => {
    const w = await world({ workspace: 'worktree', soft: 0.0001 })
    await w.watch.look()
    writeFileSync(join(w.tree, 'big'), 'x'.repeat(300_000))
    await w.watch.look()
    await w.watch.look()
    const asked = await w.lines('question_asked')
    expect(asked).toHaveLength(1)
    expect(asked[0]?.task).toBe('shop/a')
    expect(asked[0]?.detail.id).toBe('disk-cap:shop/a')
    expect(String(asked[0]?.detail.question)).toContain('Nothing was stopped')
  })

  it('never asks about an agent in the shared checkout, whose growth is nobody’s', async () => {
    const w = await world({ workspace: 'checkout', soft: 0.0001 })
    await w.watch.look()
    writeFileSync(join(w.tree, 'big'), 'x'.repeat(300_000))
    await w.watch.look()
    const [, second] = await w.lines('disk_measured')
    expect(second?.detail.folders).toContainEqual(
      expect.objectContaining({ kind: 'work', shared: true }),
    )
    expect(await w.lines('question_asked')).toEqual([])
  })

  it('measures a project’s shared build folder without charging its growth to one agent', async () => {
    const shared = tmp('tade-ledger-shared-')
    const w = await world({ workspace: 'worktree', soft: 0.0001, shared })
    const build = join(shared, 'DerivedData')
    mkdirSync(build)
    await w.watch.look()
    writeFileSync(join(build, 'big'), 'x'.repeat(300_000))
    await w.watch.look()
    const [, second] = await w.lines('disk_measured')
    expect(second?.detail.folders).toContainEqual(
      expect.objectContaining({
        path: build,
        kind: 'build',
        tasks: ['shop/a'],
        shared: true,
      }),
    )
    const measured = ((second?.detail.folders ?? []) as { path: string; bytes: number }[]).find(
      (one) => one.path === build,
    )
    expect(measured?.bytes).toBeGreaterThan(250_000)
    expect(await w.lines('question_asked')).toEqual([])
  })

  it('looks an hour after the window opens, and hourly after', () => {
    const watch = new DiskLedgerWatch({} as Wiring)
    expect(watch.due(0)).toBe(false)
    expect(watch.due(LEDGER_EVERY_MS - 1)).toBe(false)
    expect(watch.due(LEDGER_EVERY_MS)).toBe(true)
    expect(watch.due(LEDGER_EVERY_MS + 1)).toBe(false)
    expect(workspaceIn('<key>Other</key>')).toBeNull()
  })
})
