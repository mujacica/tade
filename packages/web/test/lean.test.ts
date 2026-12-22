import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import { parseAst } from 'vitest/node'
import { assetsDir, lean, readAssets } from '../src/assets.ts'

// What is left out of a script or a sheet as it is sent (`lean`). A comment is
// nothing a browser runs, so what must hold is that nothing else went with them.

/** A program as what it says: no position, and nothing of how it was spelt. */
function said(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(said)
  if (node === null || typeof node !== 'object' || node instanceof RegExp) return String(node)
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key]) => !['start', 'end', 'range', 'loc'].includes(key))
      .map(([key, value]) => [key, said(value)]),
  )
}

/** A sheet as what it says: no comment, and any white space as one space. */
const sheet = (text: string) =>
  text
    .replaceAll(/\/\*[\s\S]*?\*\//g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim()

describe('what is sent of a script or a sheet', () => {
  it('is the same program, for every file there is', async () => {
    const assets = await readAssets()
    let seen = 0
    for (const [name, one] of assets) {
      if (!name.endsWith('.js')) continue
      const was = await readFile(join(assetsDir(), name), 'utf8')
      const is = one.bytes.toString('utf8')
      expect(said(parseAst(is)), name).toEqual(said(parseAst(was)))
      seen += 1
    }
    expect(seen).toBeGreaterThan(50)
  })

  it('is the same rules, for every sheet there is', async () => {
    for (const [name, one] of await readAssets()) {
      if (!name.endsWith('.css')) continue
      const was = await readFile(join(assetsDir(), name), 'utf8')
      expect(sheet(one.bytes.toString('utf8')), name).toBe(sheet(was))
    }
  })

  it('keeps each line on its own number, so an error names the line it is on', async () => {
    for (const [name, one] of await readAssets()) {
      if (!/\.(?:js|css)$/.test(name)) continue
      const was = await readFile(join(assetsDir(), name), 'utf8')
      expect(one.bytes.toString('utf8').split('\n').length, name).toBe(was.split('\n').length)
    }
  })

  it('leaves out a comment’s lines and the indent, and nothing after a statement', () => {
    expect(lean('// why\nlet a = 1 // kept\n  /** one */\n  /*\n   * two\n   */\n  a += 1\n')).toBe(
      '\nlet a = 1 // kept\n\n\n\n\na += 1\n',
    )
  })

  it('is said to be wrong of a text that starts a line with a mark', () => {
    // What the first test is for: the one thing this must not do, and is told of.
    const text = 'const a = `\n// not a comment\n`\n'
    expect(said(parseAst(lean(text)))).not.toEqual(said(parseAst(text)))
  })

  it('costs the window nothing it would be seen to wait for', async () => {
    const texts = await Promise.all(
      [...(await readAssets()).keys()]
        .filter((name) => /\.(?:js|css)$/.test(name))
        .map((name) => readFile(join(assetsDir(), name), 'utf8')),
    )
    const work = () => {
      for (const text of texts) lean(text)
    }
    let least = Number.POSITIVE_INFINITY
    for (let round = 0; round < 5; round += 1) {
      const from = performance.now()
      work()
      least = Math.min(least, performance.now() - from)
    }
    // A busy machine only adds time; the quickest round is the one it moved least.
    expect(least).toBeLessThan(50)
  })
})
