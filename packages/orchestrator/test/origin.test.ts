import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { type Arm, AWAY_WORDS, cameFromAway, LOCAL, THEIR_WORDS, wordsHeading } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { SCOPE } from '../src/host-scope.ts'
import {
  allowMethod,
  allowTool,
  canBeArmed,
  REMOTE_METHODS,
  REMOTE_TOOLS,
  waiting,
  writtenBy,
} from '../src/origin.ts'
import { orchestratorTools } from '../src/tools-extension.ts'

// What a turn's words may reach, over the whole of both tables.
//
// **Both tables are asserted against the real lists**, which is the half of
// this that keeps working after everybody who wrote it has forgotten: a tool
// or a method added without a line is a failure here, and at runtime an
// unnamed one is refused. So the two directions a mistake can go are both
// caught — a capability that silently stopped working, and one that silently
// arrived.

/** A turn whose device has gone: what `narrowed` leaves it. */
const gone: Arm = { how: 'remote', device: 'a1b2c3d4e5f60718' }

/** The `ToolHost`'s own method names, read out of the files that declare them. */
function methodNames(): string[] {
  const read = (file: string): string =>
    readFileSync(fileURLToPath(new URL(`../src/${file}`, import.meta.url)), 'utf8')
  // The keys of the one `methods` record, which are quoted `thing/verb` pairs
  // at a known depth. Read rather than exported, because the record is built
  // inside `listen` out of closures over its options — and a second exported
  // list of the same names is the thing this test exists to prevent. The
  // approval, document, lesson, persona, template, update, schedule, note, server, thread, job
  // and remote methods are spread into it from their own files, one level up.
  const keys = (source: string, depth: number): string[] =>
    [...source.matchAll(new RegExp(`^ {${depth}}'([a-z]+\\/[a-z-]+)':`, 'gm'))].map(
      (found) => found[1] ?? '',
    )
  return [
    ...keys(read('tool-host.ts'), 6),
    ...[
      'host-approvals.ts',
      'host-documents.ts',
      'host-inbox.ts',
      'host-lessons.ts',
      'host-personas.ts',
      'host-templates.ts',
      'host-machine.ts',
      'host-queue.ts',
      'host-notes.ts',
      'host-servers.ts',
      'host-threads.ts',
      'host-jobs.ts',
    ].flatMap((file) => keys(read(file), 4)),
  ]
}

describe('what a narrowed turn may reach', () => {
  it('names every one of Tade’s own tools, and no tool that does not exist', () => {
    // **Tade's own, which is not the same as every tool the orchestrator has.**
    // `orchestratorTools` also registers whatever an *extension* shipped, by
    // the name that extension chose — so the list is read with none of those
    // in the environment, and the ones that would have been there are refused
    // by name at runtime (below) rather than being in a table Tade cannot
    // write ahead of time.
    const listed = process.env.TADE_EXTENSION_TOOLS
    delete process.env.TADE_EXTENSION_TOOLS
    try {
      // One with something kept from it reads files with a tool of its own, and has no terminals.
      const tools = [false, true].flatMap((scoped) =>
        orchestratorTools({ intake: true, scoped }).map((tool) => tool.name),
      )
      expect(Object.keys(REMOTE_TOOLS).sort()).toEqual([...new Set(tools)].sort())
    } finally {
      if (listed !== undefined) process.env.TADE_EXTENSION_TOOLS = listed
    }
  })

  it('refuses an extension’s tool, whose name Tade did not choose', () => {
    // An extension is code somebody turned on, with tools named by whoever
    // wrote it: a credential, a forge, a deploy. None of them is in the table
    // and none of them can be, so the default has to be no.
    for (const tool of ['sentry_issue', 'review_open', 'deps_update', 'checks_run']) {
      expect(allowTool(tool, gone).ok).toBe(false)
    }
  })

  it('names every one of the host’s methods, and no method that does not exist', () => {
    const methods = methodNames()
    expect(methods.length).toBeGreaterThan(20)
    expect(Object.keys(REMOTE_METHODS).sort()).toEqual([...methods].sort())
  })

  it('says what each method is about, or an orchestrator of one company is refused it', () => {
    expect(Object.keys(SCOPE).sort()).toEqual([...methodNames()].sort())
  })

  it('refuses a tool it has never heard of, which is every tool of the harness’s own', () => {
    // The names that reach the gate are whatever the harness registered: pi's
    // own `bash`, `write` and `edit` never touch Tade's code at all. Allowing
    // by default would make every one of them reachable from a phone.
    for (const tool of ['bash', 'write', 'edit', 'read', 'powershell', 'tade_future_tool']) {
      const said = allowTool(tool, gone)
      expect(said.ok).toBe(false)
      if (!said.ok) expect(said.said).toContain('needs the person at the machine')
    }
  })

  it('asks nothing of a local turn, which is what keeps the window unchanged', () => {
    for (const tool of ['bash', 'tade_setting_change', 'tade_run_start', 'anything']) {
      expect(allowTool(tool, LOCAL)).toEqual({ ok: true })
    }
    expect(allowMethod('config/change', LOCAL)).toEqual({ ok: true })
  })

  it('answers the person’s own device as the keyboard, and tells the model the words are theirs', () => {
    // A paired phone is the person: every gate as local, the record still the
    // device's, and the words under the heading their own go under.
    const yours: Arm = { how: 'owner', device: 'a1b2c3d4e5f60718', theirs: true }
    for (const tool of ['bash', 'tade_setting_change', 'tade_run_start']) {
      expect(allowTool(tool, yours)).toEqual({ ok: true })
    }
    expect(allowMethod('config/change', yours)).toEqual({ ok: true })
    expect(writtenBy(yours, 'orchestrator')).toBe('device a1b2c3d4e5f60718')
    expect(cameFromAway(yours)).toContain('their own words')
    expect(wordsHeading(yours)).toBe(THEIR_WORDS)
    expect(wordsHeading(gone)).toBe(AWAY_WORDS)
    expect(wordsHeading(LOCAL)).toBe(THEIR_WORDS)
  })

  it('opens every tool and method to the person’s own phone that a narrowed turn is kept from', () => {
    // Every `local` line is held because the words might not be the person's;
    // a paired phone is them, so not one of those holds for it —
    // `tade_project_sync` and the rest included. A turn whose device has gone
    // is refused each one.
    const yours: Arm = { how: 'owner', device: 'a1b2c3d4e5f60718', theirs: true }
    const held = Object.entries(REMOTE_TOOLS).filter(([, reach]) => reach.kind === 'local')
    expect(held.map(([tool]) => tool)).toContain('tade_project_sync')
    for (const [tool] of held) {
      expect(allowTool(tool, yours), tool).toEqual({ ok: true })
      expect(allowTool(tool, gone).ok, tool).toBe(false)
    }
    const kept = Object.entries(REMOTE_METHODS).filter(([, m]) => m.kind === 'local')
    expect(kept.map(([method]) => method)).toContain('project/sync')
    for (const [method] of kept) {
      expect(allowMethod(method, yours), method).toEqual({ ok: true })
      expect(allowMethod(method, gone).ok, method).toBe(false)
    }
    // And what a narrowed one is told says where the person can do it.
    const refused = allowTool('tade_project_sync', gone)
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.said).toContain('on a device they paired')
  })

  it('lets a narrowed turn read, and nothing else', () => {
    // What a device could once be granted — answering, steering, tidying,
    // starting — is refused like the rest, each with why.
    expect(allowTool('tade_status', gone).ok).toBe(true)
    expect(allowMethod('status/read', gone).ok).toBe(true)
    expect(allowMethod('origin/allow', gone).ok).toBe(true)
    for (const tool of ['tade_approve', 'tade_steer', 'tade_remember', 'tade_park']) {
      expect(allowTool(tool, gone).ok, tool).toBe(false)
    }
    for (const method of [
      'worker/decide',
      'worker/steer',
      'memory/remember',
      'worker/stop',
      'task/park',
      'queue/change',
      'worker/start',
      'config/change',
    ]) {
      expect(allowMethod(method, gone).ok, method).toBe(false)
    }
    expect(allowMethod('worker/steer', gone)).toEqual({
      ok: false,
      said: '`worker/steer`: a steer reaches an agent running here, and a note every agent here, as the person’s own words, and those agents have a shell, needs the person at the machine, or on a device they paired. Nothing this device asks for can do it, so say that rather than trying another way.',
    })
    // A method nobody declared is refused rather than waved through.
    expect(allowMethod('future/method', gone).ok).toBe(false)
  })

  it('writes a narrowed turn’s note down as the device, never as the orchestrator', () => {
    expect(writtenBy(gone, 'orchestrator')).toBe('device a1b2c3d4e5f60718')
    expect(writtenBy(LOCAL, 'orchestrator')).toBe('orchestrator')
    expect(writtenBy(LOCAL, '')).toBe('tade')
  })

  it('shows a waiting approval’s name and never the command it is holding', () => {
    const held = [
      {
        run: 'sentry/flake/agent',
        task: 'sentry/flake',
        requestId: 'perm_1',
        tool: 'bash',
        summary: 'bash: rm -rf /Users/testperson/work/sentry/node_modules',
        tier: 'hard',
        rule: 'force',
        reason: 'deletes a folder',
        at: 1,
      },
    ]
    const shown = waiting(held)
    expect(shown).toEqual([
      { run: 'sentry/flake/agent', task: 'sentry/flake', request: 'perm_1', tool: 'bash', at: 1 },
    ])
    const words = JSON.stringify(shown)
    expect(words).not.toContain('rm -rf')
    expect(words).not.toContain('/Users/')
    expect(words).not.toContain('summary')
  })
})

describe('a harness that cannot be narrowed', () => {
  const why = { permissionGate: 'cannot hold a call', nativeExtensions: 'has no place for those' }

  it('is refused, and the refusal is the harness’s own words', () => {
    const noGate = canBeArmed({ permissionGate: false, nativeExtensions: true, why })
    expect(noGate.ok).toBe(false)
    if (!noGate.ok) expect(noGate.why).toBe('cannot hold a call')
    const noOwnTools = canBeArmed({ permissionGate: true, nativeExtensions: false, why })
    expect(noOwnTools.ok).toBe(false)
    if (!noOwnTools.ok) expect(noOwnTools.why).toBe('has no place for those')
  })

  it('says something even where the harness declared no sentence', () => {
    const said = canBeArmed({ permissionGate: false, nativeExtensions: false, why: {} })
    expect(said.ok).toBe(false)
    if (!said.ok) expect(said.why).not.toBe('')
  })

  it('is allowed only when both are declared', () => {
    expect(canBeArmed({ permissionGate: true, nativeExtensions: true, why: {} })).toEqual({
      ok: true,
    })
  })
})

describe('a turn of a user on a team’s Tade Server', () => {
  const as = (role?: 'admin' | 'member' | 'viewer'): Arm => ({
    how: 'owner',
    device: 'a1b2c3d4e5f60718',
    theirs: true,
    ...(role ? { role } : {}),
  })

  it('reaches what the keyboard does for the owner and an admin', () => {
    for (const arm of [as(), as('admin')]) {
      expect(allowMethod('config/change', arm)).toEqual({ ok: true })
      expect(allowMethod('task/create', arm)).toEqual({ ok: true })
      expect(allowTool('tade_setting_change', arm)).toEqual({ ok: true })
    }
  })

  it('lets a member start and steer work, and refuses what is everybody’s', () => {
    expect(allowMethod('task/create', as('member'))).toEqual({ ok: true })
    expect(allowMethod('worker/steer', as('member'))).toEqual({ ok: true })
    expect(allowTool('tade_task_create', as('member'))).toEqual({ ok: true })
    for (const method of ['config/change', 'project/configure', 'watch/change', 'worker/account']) {
      const refused = allowMethod(method, as('member'))
      expect(refused.ok).toBe(false)
      expect(refused.ok ? '' : refused.said).toMatch(/an admin’s/)
    }
    expect(allowTool('tade_setting_change', as('member')).ok).toBe(false)
  })

  it('lets a viewer read and nothing else', () => {
    expect(allowMethod('status/read', as('viewer'))).toEqual({ ok: true })
    expect(allowTool('tade_status', as('viewer'))).toEqual({ ok: true })
    const refused = allowMethod('task/create', as('viewer'))
    expect(refused.ok ? '' : refused.said).toMatch(/a viewer on this Tade Server only reads/)
    expect(allowTool('tade_task_create', as('viewer')).ok).toBe(false)
  })
})
