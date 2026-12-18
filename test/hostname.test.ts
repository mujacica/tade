import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from './fixtures/mkrepo.ts'

// A machine's host name never reaches anything Tade publishes.
//
// It did: the Mac dials the server, so the server knew the Mac by nothing but
// its host name — a serial number and the router's domain — and named it that
// way in a merge it proposed for two machines' parted `main`. The merge went to
// a public forge as a branch, a title, a body and ten commit messages, and a
// forge keeps a closed pull request's head ref for good. Now a machine is
// called by the name the person gave it (`machine.name`, or the kind of machine
// it is), and that name is what crosses the link.
//
// The host here is a placeholder the shape of the real one; the real one is
// never written in this repository.

const HOST = vi.hoisted(() => 'SERIAL7Q2X.laptop.example')

vi.mock('node:os', async (original) => {
  const os = await original<typeof import('node:os')>()
  const hostname = () => HOST
  return { ...os, hostname, default: { ...os, hostname } }
})

const {
  hostNameIn,
  INTAKE_SAYINGS,
  intakeSays,
  loadConfig,
  machineLabel,
  machineNameByDefault,
  nameThisMachine,
} = await import('../packages/core/src/index.ts')
const { intakeMachine } = await import('../packages/workbench/src/intake.ts')

const { scrub } = await import('../packages/telemetry/src/shape.ts')

const ROOT = fileURLToPath(new URL('..', import.meta.url))

afterEach(() => nameThisMachine(undefined))

describe("a machine's host name", () => {
  it('is what the placeholder host is, so every check below is about it', () => {
    expect(hostNameIn(HOST)).toBe(true)
    expect(hostNameIn(machineLabel(HOST))).toBe(true)
    expect(hostNameIn('serial7q2x')).toBe(true)
    expect(hostNameIn("Merge ipax's main into main")).toBe(false)
  })

  it('is not what this machine is called, named or not', async () => {
    expect(machineLabel()).toBe(machineNameByDefault())
    expect(hostNameIn(machineLabel())).toBe(false)
    const path = join(tmp('tade-name-'), 'config.yaml')
    writeFileSync(path, 'machine:\n  name: studio\n')
    const loaded = await loadConfig(path)
    expect(loaded.ok).toBe(true)
    expect(machineLabel()).toBe('studio')
  })

  it('refuses a name a ref namespace or another meaning would trip over', async () => {
    for (const name of ['origin', 'Has Spaces', 'x'.repeat(25)]) {
      const path = join(tmp('tade-name-'), 'config.yaml')
      writeFileSync(path, `machine:\n  name: ${JSON.stringify(name)}\n`)
      const loaded = await loadConfig(path)
      expect(loaded.ok, name).toBe(false)
    }
  })

  it('is in no status posted back to a tracker, even one allowed to name the machine', () => {
    for (const saying of INTAKE_SAYINGS) {
      const text = intakeSays(saying, { names: true, task: 'tade/fix', machine: intakeMachine() })
      expect(hostNameIn(text), text).toBe(false)
    }
  })

  it("is in nothing telemetry sends, said in Tade's own words or not", () => {
    const said = scrub(`pushing to ${HOST}'s mirror, and serial7q2x-laptop-example's`, '')
    expect(hostNameIn(said), said).toBe(false)
  })

  it('is refused where a review is opened, in a branch, a title or a body', () => {
    expect(hostNameIn('tade/merge-serial7q2x-laptop-example-main-016b01a')).toBe(true)
    expect(hostNameIn(`Merge this machine's main and ${HOST}'s main`)).toBe(true)
    expect(hostNameIn('tade/merge-main-016b01a')).toBe(false)
  })

  it('is read in one file, and only to refuse it', () => {
    // However `node:os` is reached — imported by name, awaited, as a namespace
    // or a default — a file that has it and asks it for `hostname` is a reader.
    // A URL's `.hostname` is a property, never called, so it is not one.
    const os = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"](?:node:)?os['"]/
    const readsHostName = (text: string): boolean =>
      os.test(text) &&
      (/\{[^}]*\bhostname\b[^}]*\}\s*(?:from\b|=)/.test(text) ||
        /\.hostname\s*\(|\[\s*['"]hostname['"]\s*\]/.test(text))
    const readers: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'test') continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (entry.name.endsWith('.ts')) {
          const text = readFileSync(path, 'utf8')
          if (readsHostName(text)) {
            readers.push(relative(ROOT, path))
          }
        }
      }
    }
    walk(join(ROOT, 'packages'))
    // And once more, by the home network's door: its `.local` name is the
    // address mDNS answers on this network, carried by its certificate and its
    // pairing link, and never by anything sent past it.
    expect(readers.sort()).toEqual([
      'packages/core/src/host-names.ts',
      'packages/web/src/local-name.ts',
    ])
  })
})
