import { readFileSync } from 'node:fs'
import * as core from '@tade/core/call-words'
import { toolCalled } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import { COPY, wordsSource } from '../scripts/call-words.ts'
import * as copy from '../src/assets/call-words.js'
import * as said from '../src/assets/tool-said.js'

// An agent's work on the away view says its calls in the words its lane in the
// window does, from a generated copy of `@tade/core`'s `call-words.ts`, since a
// browser cannot import a `.ts` file. Here the committed copy is held to what
// the generator makes from the core file now, and both to the same words.

const CALLS: [string, unknown][] = [
  ['bash', { command: 'cd /w && sed -n 1,75p packages/app/src/view/last-frame.ts | head -40' }],
  ['bash', { command: 'rg -n "main|now" packages/app/src/view.ts | head -40' }],
  ['bash', { command: 'pnpm vitest run packages/web/test/desk-work.test.ts' }],
  ['bash', { command: 'git status --short' }],
  ['bash', { command: 'ls packages/web/src' }],
  ['bash', { command: 'cat > notes.md <<EOF\nhello\nEOF' }],
  ['read', { path: '/w/packages/app/src/view/main.ts', offset: 40, limit: 20 }],
  ['edit', { path: '/w/a.ts', oldText: 'a', newText: 'b' }],
  ['write', { path: '/w/m.ts', content: 'x' }],
  ['grep', { pattern: 'harnessError', path: 'dist' }],
  ['tade_done', { summary: 'did it' }],
  ['mcp__pi__checks_run', { related: true, paths: ['a.ts'] }],
  ['mcp_linear_search_issues', { query: 'login' }],
  ['webfetch', { url: 'https://example.com/a/b' }],
]

describe('the page’s copy of the call words', () => {
  it('is what the generator makes from the core file today', () => {
    // If this fails: `node packages/web/scripts/call-words.ts`, and commit the copy.
    expect(readFileSync(COPY, 'utf8')).toBe(wordsSource())
  })

  it('names a tool as the core does', () => {
    for (const [tool] of CALLS) expect(said.toolCalled(tool), tool).toEqual(toolCalled(tool))
    const known = { server: 'my-server', title: null }
    expect(said.toolCalled('mcp_my_server_go', known)).toEqual(
      toolCalled('mcp_my_server_go', known),
    )
  })

  it('says each call, and a stretch of them, in the same words', () => {
    const each = CALLS.map(([tool, input]) => {
      const kind = core.kindOf(tool)
      expect(copy.kindOf(tool), tool).toBe(kind)
      // The path as the lane hands it in: said from where it works.
      const at = (input as { path?: string }).path?.replace(/^\/w\//, '') ?? ''
      const words = core.callWords(tool, input, kind, at)
      expect(copy.callWords(tool, input, kind, at), tool).toEqual(words)
      return { kind, words, state: 'ok' as const }
    })
    expect(copy.runSummary(each)).toBe(core.runSummary(each))
    // As the lane folds a stretch: two files by name, more by count.
    expect(core.runSummary(each)).toMatch(
      /^Read last-frame\.ts and main\.ts, searched 2 times, ran 2 commands, listed 1 folder/,
    )
    const reads = ['a.ts', 'b.ts', 'c.ts'].map((path) => ({
      kind: 'read' as const,
      words: core.callWords('read', { path }, 'read', path),
      state: 'ok' as const,
    }))
    expect(copy.runSummary(reads)).toBe('Read 3 files')
  })

  it('folds the same chatter, and says the same figures', () => {
    for (const text of ['Let me check how X works.', 'The bug is in X.', 'Okay.'])
      expect(copy.chatter(text)).toBe(core.chatter(text))
    for (const ms of [0, 36_000, 910_000, 4 * 3_600_000]) expect(copy.took(ms)).toBe(core.took(ms))
    for (const n of [950, 4_000, 78_000, 4_000_000])
      expect(copy.tokensSaid(n)).toBe(core.tokensSaid(n))
    expect(core.took(910_000)).toBe('15m 10s')
    expect(core.tokensSaid(4_000_000)).toBe('4.0M')
  })
})
