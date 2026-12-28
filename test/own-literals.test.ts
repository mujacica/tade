import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'
import { describe, expect, it } from 'vitest'
import { literalsIn } from '../packages/core/src/own-literals.ts'

// The strings an installed Tade reads out of its own source with no TypeScript
// beside it (`own-literals.ts`), held to what TypeScript reads out of the same
// files: one read wrong is a sentence that goes on naming Tade where it may not.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Every string and template, in the order they begin, a template's pieces joined by a mark. */
function parsed(path: string, source: string): string[] {
  const found: [number, string][] = []
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  const look = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) found.push([node.getStart(), node.text])
    else if (ts.isTemplateExpression(node) || ts.isTemplateLiteralTypeNode(node)) {
      const pieces = [node.head.text, ...node.templateSpans.map((one) => one.literal.text)]
      found.push([node.getStart(), pieces.join('\0')])
    }
    ts.forEachChild(node, look)
  }
  look(file)
  return found.sort((a, b) => a[0] - b[0]).map(([, text]) => text)
}

describe('the strings of a source file', () => {
  it('are what TypeScript reads, in every file Tade ships', () => {
    const files = execFileSync('git', ['ls-files', 'packages/*.ts'], {
      cwd: ROOT,
      encoding: 'utf8',
    })
      .split('\n')
      .filter((path) => path.includes('/src/'))
    expect(files.length).toBeGreaterThan(1_000)
    const wrong = files.filter((path) => {
      const source = readFileSync(join(ROOT, path), 'utf8')
      const read = literalsIn(source).map((pieces) => pieces.join('\0'))
      return JSON.stringify(read) !== JSON.stringify(parsed(path, source))
    })
    expect(wrong).toEqual([])
  }, 120_000)

  it('are not a comment’s, nor a regular expression’s', () => {
    expect(literalsIn("// 'no'\nconst a = 'yes' /* \"no\" */\nx.replace(/'no'/g, b / 2)")).toEqual([
      ['yes'],
    ])
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a template, as a source file has one
    expect(literalsIn('`a ${b ? `c ${d}` : "e"} f`')).toEqual([['a ', ' f'], ['c ', ''], ['e']])
  })
})
