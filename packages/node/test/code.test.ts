import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { HOOK_PATH, MCP_PATH, STATUSLINE_PATH } from '@tade/harnesses-claude/adapter'
import {
  HOOK_PATH as CODEX_HOOK_PATH,
  MCP_PATH as CODEX_MCP_PATH,
} from '@tade/harnesses-codex/adapter'
import { COMPAT_PATH, EXTENSION_PATH, piBinary } from '@tade/harnesses-pi/adapter'
import { describe, expect, it } from 'vitest'
import { boxCode, isCheckout, isShown, TADE_ROOT } from '../src/code.ts'

// What a box is shown of Tade (`code.ts`) is enough for what runs in it: every
// file the boxed harnesses' lines run, and everything those import, is inside
// it. Read off the source, so a new import of a package not shown fails here
// rather than as a hook that cannot load inside a box. Whether a box can see
// anything else is `node.test.ts`'s, on gVisor.

/** What runs inside a box: Claude Code's and Codex's hooks and tool servers, Claude Code's status line, pi's extension. */
const IN_BOX = [
  HOOK_PATH,
  STATUSLINE_PATH,
  MCP_PATH,
  CODEX_HOOK_PATH,
  CODEX_MCP_PATH,
  EXTENSION_PATH,
  COMPAT_PATH,
]

const IMPORTS =
  /(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g

/** Where a bare specifier is installed, seen from `from`: its folder, through the links. */
function installed(from: string, name: string): string {
  for (let at = dirname(from); ; at = dirname(at)) {
    const there = join(at, 'node_modules', name)
    if (existsSync(there)) return realpathSync(there)
    if (dirname(at) === at) throw new Error(`${name} is not installed above ${from}`)
  }
}

/** A Tade package's subpath, by its own exports map. */
function exported(folder: string, sub: string): string {
  const { exports } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as {
    exports: Record<string, string>
  }
  const key = sub ? `./${sub}` : '.'
  const exact = exports[key]
  if (exact) return join(folder, exact)
  const any = exports['./*']
  if (any) return join(folder, any.replace('*', sub))
  throw new Error(`${folder} does not export ${key}`)
}

/** Every file reached from `entries`, and every third-party package's folder. */
function closure(entries: readonly string[]): { files: string[]; packages: string[] } {
  const files = new Set<string>()
  const packages = new Set<string>()
  const queue = [...entries]
  while (queue.length > 0) {
    const file = realpathSync(queue.pop() as string)
    if (files.has(file)) continue
    files.add(file)
    for (const found of readFileSync(file, 'utf8').matchAll(IMPORTS)) {
      const spec = (found[1] ?? found[2] ?? found[3]) as string
      if (spec.startsWith('node:')) continue
      if (spec.startsWith('.')) {
        queue.push(resolve(dirname(file), spec))
        continue
      }
      const parts = spec.split('/')
      const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] as string)
      const sub = parts.slice(spec.startsWith('@') ? 2 : 1).join('/')
      const folder = installed(file, name)
      if (name.startsWith('@tade/')) queue.push(exported(folder, sub))
      else packages.add(folder)
    }
  }
  return { files: [...files], packages: [...packages] }
}

describe('what a box is shown of Tade', () => {
  const shown = boxCode()

  it('holds every file its harnesses run there, and everything those import', () => {
    const { files, packages } = closure(IN_BOX)
    expect(files.length).toBeGreaterThan(IN_BOX.length)
    expect(files.filter((file) => !isShown(shown, file))).toEqual([])
    expect(packages.filter((folder) => !isShown(shown, folder))).toEqual([])
  })

  it('holds pi itself, which a boxed pi is launched as', () => {
    expect(isShown(shown, realpathSync(piBinary()))).toBe(true)
  })

  it('is, in a checkout, the packages and the dependencies, never the checkout around them', () => {
    expect(isCheckout(TADE_ROOT)).toBe(true)
    expect(shown.map((one) => one.path)).toEqual(
      expect.arrayContaining([
        join(TADE_ROOT, 'packages', 'harnesses', 'claude'),
        join(TADE_ROOT, 'node_modules'),
      ]),
    )
    expect(isShown(shown, join(TADE_ROOT, 'package.json'))).toBe(false)
    expect(shown.every((one) => !one.writable)).toBe(true)
    for (const outside of ['.git', 'scripts', 'test', '.claude', 'packages/server']) {
      expect(isShown(shown, join(TADE_ROOT, outside))).toBe(false)
    }
    expect(isShown(shown, TADE_ROOT)).toBe(false)
  })

  // The published package is the program and nothing else, and its manifest
  // is what `tade-sh/…` resolves against.
  it('is, installed, the whole package, and pi beside it where an install hoisted it', () => {
    const at = mkdtempSync(join(tmpdir(), 'tade-code-'))
    try {
      const root = join(at, 'tade-sh')
      mkdirSync(join(root, 'node_modules'), { recursive: true })
      mkdirSync(join(at, 'node_modules'))
      const paths = (pi: string) => boxCode(root, pi).map((one) => one.path)
      expect(paths(join(root, 'node_modules'))).toEqual([root])
      expect(paths(join(at, 'node_modules'))).toEqual([root, join(at, 'node_modules')])
    } finally {
      rmSync(at, { recursive: true, force: true })
    }
  })
})
