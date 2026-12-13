import { describe, expect, it } from 'vitest'
import {
  BUILD_MINUTES,
  blueprintYaml,
  buildMsOf,
  environmentHash,
  limitsOf,
  parseBlueprint,
  REBUILD_AFTER_MS,
  rebuildDue,
} from '../src/blueprint.ts'

const read = (text: string) => {
  const got = parseBlueprint(text)
  if (!got.ok) throw new Error(got.why)
  return got.blueprint
}

describe('a blueprint', () => {
  it('is read from its YAML, with its defaults', () => {
    const blueprint = read('install:\n  - pnpm install --frozen-lockfile\ntest: pnpm test\n')
    expect(blueprint).toEqual({
      install: ['pnpm install --frozen-lockfile'],
      test: 'pnpm test',
      rebuild: 'weekly',
    })
  })

  it('is refused in words: no test, a key that is not one, a tunnel that is not one, not YAML', () => {
    expect(parseBlueprint('install: [make]\n')).toMatchObject({
      ok: false,
      why: expect.stringMatching(/test/),
    })
    expect(parseBlueprint('test: x\ncolour: blue\n')).toMatchObject({ ok: false })
    expect(parseBlueprint('test: x\negress: ["https://registry.npmjs.org"]\n')).toMatchObject({
      ok: false,
      why: expect.stringMatching(/^egress\.0: a host in lower case and a port/),
    })
    expect(parseBlueprint('test: x\nkeys: ["../secret"]\n')).toMatchObject({ ok: false })
    expect(parseBlueprint('test: [unclosed\n')).toMatchObject({
      ok: false,
      why: expect.stringMatching(/not YAML/),
    })
    expect(parseBlueprint('- a list\n')).toMatchObject({ ok: false })
  })

  it('hashes the same however it is written, and differently for anything that changes what is built', () => {
    const one = read('test: pnpm test\ninstall: [pnpm install]\nkeys: [pnpm-lock.yaml]\n')
    const two = read('keys:\n  - pnpm-lock.yaml\ninstall:\n  - pnpm install\ntest: pnpm test\n')
    const lock = { 'pnpm-lock.yaml': 'lockfile v9\n' }
    const at = (blueprint: typeof one, on = 'ipax', keys: Record<string, string> = lock) =>
      environmentHash(blueprint, { on, keys })
    expect(at(one)).toMatch(/^[0-9a-f]{64}$/)
    expect(at(one)).toBe(at(two))
    expect(blueprintYaml(one)).toBe(blueprintYaml(two))
    expect(at(one, 'node-2')).not.toBe(at(one))
    expect(at(one, 'ipax', { 'pnpm-lock.yaml': 'lockfile v9, changed\n' })).not.toBe(at(one))
    expect(
      at(read('test: pnpm test\ninstall: [pnpm install, make]\nkeys: [pnpm-lock.yaml]\n')),
    ).not.toBe(at(one))
    // A key's content that is not there is part of what it is, not nothing.
    expect(at(one, 'ipax', {})).not.toBe(at(one))
  })

  it('is due again after a week, unless it says never', () => {
    const weekly = read('test: t\n')
    const never = read('test: t\nrebuild: never\n')
    const built = '2026-12-01T00:00:00.000Z'
    const later = Date.parse(built) + REBUILD_AFTER_MS
    expect(rebuildDue(weekly, built, later - 1)).toBe(false)
    expect(rebuildDue(weekly, built, later)).toBe(true)
    expect(rebuildDue(never, built, later * 2)).toBe(false)
  })

  it('says its limits as a box takes them', () => {
    expect(limitsOf(read('test: t\nlimits: { cpus: 4, memory: 8 }\n'))).toEqual({
      cpus: 4,
      memoryBytes: 8 * 1024 ** 3,
    })
    expect(limitsOf(read('test: t\n'))).toBeNull()
    expect(limitsOf(read('test: t\nlimits: { minutes: 90 }\n'))).toBeNull()
  })

  it('says how long a build may take: an hour unless said, at most four', () => {
    expect(BUILD_MINUTES).toBe(60)
    expect(buildMsOf(read('test: t\n'))).toBe(60 * 60_000)
    expect(buildMsOf(read('test: t\nlimits: { minutes: 90 }\n'))).toBe(90 * 60_000)
    expect(parseBlueprint('test: t\nlimits: { minutes: 241 }\n')).toMatchObject({ ok: false })
    expect(parseBlueprint('test: t\nlimits: { minutes: 1.5 }\n')).toMatchObject({ ok: false })
  })
})
