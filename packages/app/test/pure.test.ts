import { readFileSync } from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
// The compiler as a library, for its parser: `typescript` 7 ships no API
// (`test/dead-keys.test.ts` says why the 6 compatibility package is the one).
import ts from '@typescript/typescript6'
import { describe, expect, it } from 'vitest'

// The window's drawing is pure, and this is what holds it there.
//
// "The pure files are pure" was a rule about each file: no `node:` import in
// `view.ts`. It said nothing about what they import, and that is where Node
// came in — `model.ts` reached `@tade/core`'s barrel, and through it `fs`,
// `crypto` and `child_process`. So what is held is the closure: every file of
// ours the drawing and the keys reach, in whichever package it is.

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const SRC = join(ROOT, 'packages/app/src')

/** Where a frame is drawn and a key or a press is answered. */
const ROOTS = [
  'commands.ts',
  'highlight.ts',
  'hits.ts',
  'keymap.ts',
  'keys.ts',
  'layout.ts',
  'model.ts',
  'panels.ts',
  'scroll.ts',
  'skin.ts',
  'ui.ts',
  'view.ts',
  'view/last-frame.ts',
]

/** What a file imports at run time: only `import type` is free of it. */
function importsOf(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS,
  )
  const out: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
      out.push((node.moduleSpecifier as ts.StringLiteral).text)
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier) {
      out.push((node.moduleSpecifier as ts.StringLiteral).text)
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      out.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return out
}

/** Each file of ours that is reached, by the file that first imported it; and what else is asked for. */
function walk() {
  const via = new Map<string, string | null>(ROOTS.map((one) => [join(SRC, one), null]))
  const queue = [...via.keys()]
  const node: string[] = []
  const bare = new Map<string, string>()
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    for (const spec of importsOf(file)) {
      let to: string
      if (isBuiltin(spec)) {
        node.push(`${chain(via, file)} → ${spec}`)
        continue
      } else if (spec.startsWith('.')) to = join(dirname(file), spec)
      else if (spec.startsWith('@tade/')) to = createRequire(file).resolve(spec)
      else {
        bare.set(spec, chain(via, file))
        continue
      }
      if (via.has(to)) continue
      via.set(to, file)
      queue.push(to)
    }
  }
  return { via, node, bare }
}

/** How a file came to be reached: what to cut. */
function chain(via: ReadonlyMap<string, string | null>, file: string): string {
  const out: string[] = []
  for (let at: string | null | undefined = file; at; at = via.get(at)) {
    out.unshift(relative(ROOT, at))
  }
  return out.join(' → ')
}

describe('the window’s drawing', () => {
  const { via, node, bare } = walk()

  it('imports nothing of Node, anywhere it reaches', () => {
    expect(node, node.join('\n')).toEqual([])
  })

  it('reaches no barrel that brings the machine with it', () => {
    for (const barrel of ['packages/core/src/index.ts', 'packages/web/src/index.ts']) {
      const file = join(ROOT, barrel)
      expect(via.has(file) ? chain(via, file) : null, barrel).toBeNull()
    }
    // pi-tui's own barrel loads its renderer, and Node with it.
    for (const spec of ['@earendil-works/pi-tui', '@earendil-works/pi-tui/dist/tui.js'])
      expect(bare.get(spec), spec).toBeUndefined()
  })

  it('reaches the view and the panels, so nothing here passes by looking at nothing', () => {
    expect(via.size).toBeGreaterThan(100)
    expect([...bare.keys()].some((spec) => spec.startsWith('@earendil-works/pi-tui/dist/'))).toBe(
      true,
    )
  })
})
