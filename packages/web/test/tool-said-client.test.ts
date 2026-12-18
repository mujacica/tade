import * as core from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import {
  answerShown,
  errorSaid,
  parsedJson,
  tableIn,
  tableLines,
  tableSaid,
  tabularOf,
} from '../src/assets/tool-said.js'

// The page's copy of `@tade/core`'s `tool-said.ts` (a browser cannot import a
// `.ts`), held to it by running the same answers through both: a table reads
// `N rows · columns` over the same aligned lines, and an error the same sentence.

const ANSWERS = [
  '[{"project_id":"web","kind":"error","n":12},{"project_id":"api","kind":"warn","n":3}]',
  '{"columns":["a","b"],"rows":[[1,"x"],[22,"yy"]]}',
  '{"columns":[{"name":"id"}],"rows":[{"id":1},{"id":2},{"id":3}]}',
  '{"rows":[{"a":1}]}',
  '[{"a":1},{"a":2},{"a":3',
  '[{"a":{"nested":true}}]',
  '[1,2,3]',
  'plain words, no table',
  '{"ok":true}',
  JSON.stringify(Array.from({ length: 12 }, (_, n) => ({ n, said: 'x'.repeat(n * 3) }))),
]

const ERRORS = [
  'The query failed: {"errors":[{"message":"column \\"x\\" does not exist"}]}',
  '{"error":{"code":400,"message":"{\\"detail\\":\\"bad cursor\\"}"}}',
  '\n\nconnection refused\nat line 2',
  'answered 401: {"error_description":"token expired"}',
  '',
]

describe('a tool’s answer, on the page as in the window', () => {
  it('reads the same JSON, cut short or whole', () => {
    for (const text of ANSWERS) expect(parsedJson(text), text).toEqual(core.parsedJson(text))
  })

  it('is the same table, said and laid out the same', () => {
    for (const text of ANSWERS) {
      const page = tableIn(text)
      const window = core.tableIn(text)
      expect(page, text).toEqual(window)
      if (page === null || window === null) continue
      expect(tableSaid(page.table, page.cut)).toBe(core.tableSaid(window.table, window.cut))
      expect(tableLines(page.table, page.cut)).toEqual(core.tableLines(window.table, window.cut))
    }
    expect(tabularOf([{ a: 1 }])).toEqual(core.tabularOf([{ a: 1 }]))
  })

  it('says an error as the same one sentence', () => {
    for (const text of ERRORS) expect(errorSaid(text), text).toBe(core.errorSaid(text))
  })

  it('draws a table as its count over its lines, an error as its sentence, and words as they came', () => {
    const table = answerShown(ANSWERS[0] ?? '')
    expect(table.kind).toBe('table')
    expect(table.head).toBe('2 rows · project_id, kind, n')
    expect(table.lines?.[0]).toBe('project_id  kind   n')
    const failed = answerShown(ERRORS[0] ?? '', true)
    expect(failed).toMatchObject({ kind: 'error', head: 'column "x" does not exist', more: true })
    expect(answerShown('plain words', false)).toMatchObject({ kind: 'text', lines: null })
    expect(answerShown('one line', true)).toMatchObject({
      kind: 'error',
      head: 'one line',
      more: false,
    })
  })
})
