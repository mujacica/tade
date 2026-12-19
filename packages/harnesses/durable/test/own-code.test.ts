import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import {
  CodeWatch,
  type CodeWatchDeps,
  codeLoads,
  codeStamp,
  QUIET_AT_MOST_MS,
} from '../src/own-code.ts'

// The agent host held its agents for a day on the code it started on, so a model that wrote the
// tool prefix twice (`mcp__pi__mcp__pi__checks_run`) was answered `tool_unavailable` four hours
// after the harness learned that spelling. A host now starts again on its code once it changed,
// settled, loads and its agents are between turns.

function watching(over: Partial<CodeWatchDeps> & { code: { stamp: string } }) {
  const said: string[] = []
  let at = 0
  const deps: CodeWatchDeps = {
    stamp: async () => over.code.stamp,
    loads: over.loads ?? (async () => null),
    quiet: over.quiet ?? (() => true),
    now: () => at,
    log: (text) => said.push(text),
  }
  return {
    watch: new CodeWatch(deps),
    said,
    later: (ms: number) => {
      at += ms
    },
  }
}

describe('CodeWatch', () => {
  it('owes nothing while the code is what it started on', async () => {
    const code = { stamp: 'a' }
    const { watch } = watching({ code })
    await watch.begin()
    expect(await watch.look()).toBe(false)
    expect(await watch.look()).toBe(false)
  })

  it('starts again once a change is settled across two looks, and not on the first', async () => {
    const code = { stamp: 'a' }
    const { watch } = watching({ code })
    await watch.begin()
    code.stamp = 'b'
    expect(await watch.look()).toBe(false)
    expect(await watch.look()).toBe(true)
  })

  it('waits while the code is still changing', async () => {
    const code = { stamp: 'a' }
    const { watch } = watching({ code })
    await watch.begin()
    code.stamp = 'b'
    expect(await watch.look()).toBe(false)
    code.stamp = 'c'
    expect(await watch.look()).toBe(false)
    expect(await watch.look()).toBe(true)
  })

  it('owes nothing when the code was put back as it started', async () => {
    const code = { stamp: 'a' }
    const { watch } = watching({ code })
    await watch.begin()
    code.stamp = 'b'
    await watch.look()
    code.stamp = 'a'
    expect(await watch.look()).toBe(false)
    expect(await watch.look()).toBe(false)
  })

  it('keeps the code it runs where the new code does not load, said once, until it changes again', async () => {
    const code = { stamp: 'a' }
    let loads = 0
    const { watch, said } = watching({
      code,
      loads: async () => {
        loads++
        return code.stamp === 'b' ? 'SyntaxError: Unexpected token' : null
      },
    })
    await watch.begin()
    code.stamp = 'b'
    await watch.look()
    expect(await watch.look()).toBe(false)
    expect(await watch.look()).toBe(false)
    expect(loads).toBe(1)
    expect(said).toEqual([
      'its code changed but does not load, so it keeps the code it started on: SyntaxError: Unexpected token',
    ])
    code.stamp = 'c'
    await watch.look()
    expect(await watch.look()).toBe(true)
  })

  it('waits for its agents to be between turns, but not for ever', async () => {
    const code = { stamp: 'a' }
    const { watch, later } = watching({ code, quiet: () => false })
    await watch.begin()
    code.stamp = 'b'
    await watch.look()
    expect(await watch.look()).toBe(false)
    later(QUIET_AT_MOST_MS)
    expect(await watch.look()).toBe(true)
  })

  it('never looks again where it could not read the code it started on', async () => {
    const said: string[] = []
    const failing = new CodeWatch({
      stamp: async () => {
        throw new Error('EACCES')
      },
      loads: async () => null,
      quiet: () => true,
      now: () => 0,
      log: (text) => said.push(text),
    })
    await failing.begin()
    expect(await failing.look()).toBe(false)
    expect(said[0]).toContain('could not read its own code')
  })
})

describe('codeStamp', () => {
  it('changes when a file under a root changes, is added or goes, and not otherwise', async () => {
    const root = tmp('tade-own-code-')
    mkdirSync(join(root, 'src', 'deep'), { recursive: true })
    writeFileSync(join(root, 'src', 'a.ts'), 'one')
    const roots = [join(root, 'src'), join(root, 'gone')]
    const first = await codeStamp(roots)
    expect(await codeStamp(roots)).toBe(first)

    writeFileSync(join(root, 'src', 'deep', 'b.ts'), 'two')
    const added = await codeStamp(roots)
    expect(added).not.toBe(first)

    writeFileSync(join(root, 'src', 'a.ts'), 'uno')
    utimesSync(join(root, 'src', 'a.ts'), 1, 2)
    expect(await codeStamp(roots)).not.toBe(added)
  })

  it('reads nothing under node_modules', async () => {
    const root = tmp('tade-own-code-')
    mkdirSync(join(root, 'node_modules', 'x'), { recursive: true })
    const first = await codeStamp([root])
    writeFileSync(join(root, 'node_modules', 'x', 'index.js'), '')
    expect(await codeStamp([root])).toBe(first)
  })
})

describe('codeLoads', () => {
  it('says why code on disk does not load, and nothing where it does', async () => {
    const dir = tmp('tade-own-code-')
    // As the host's own package is: `.ts` is stripped of its types as a module.
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n')
    const good = join(dir, 'good.ts')
    writeFileSync(good, 'export const one: number = 1\n')
    const broken = join(dir, 'broken.ts')
    writeFileSync(broken, 'export const one: number = \n')
    const importsMissing = join(dir, 'missing.ts')
    writeFileSync(importsMissing, "import { nope } from './good.ts'\nexport { nope }\n")

    expect(await codeLoads(good, [pathToFileURL(good).href])).toBeNull()
    expect(await codeLoads(broken, [])).toMatch(/SyntaxError/)
    expect(await codeLoads(good, [pathToFileURL(importsMissing).href])).toMatch(
      /does not provide an export named 'nope'/,
    )
  }, 30_000)
})
