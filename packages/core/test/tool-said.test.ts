import { describe, expect, it } from 'vitest'
import { thinkingSaid } from '../src/talk-words.ts'
import {
  errorSaid,
  nextCallLine,
  nextCallSaid,
  parsedJson,
  tableIn,
  tableLines,
  tableSaid,
  tabularOf,
  toolCalled,
  toolSaid,
} from '../src/tool-said.ts'

// A call as a person reads it, whatever server it came from: the names here are made up, and
// nothing in what is tested knows any real one.

describe('a tool by its name', () => {
  it('says a brokered tool by its server and its name in words', () => {
    expect(toolSaid('mcp_tracker_search_issues')).toBe('tracker · search issues')
    expect(toolCalled('mcp_tracker_search_issues')).toEqual({
      server: 'tracker',
      name: 'search issues',
    })
  })

  it('takes the server it is told, a dash in it included', () => {
    expect(toolSaid('mcp_ledger_db_rows_get', { server: 'ledger-db' })).toBe('ledger-db · rows get')
  })

  it('prefers the title its server gives it', () => {
    expect(toolSaid('mcp_tracker_search_issues', { server: 'tracker', title: 'Find issues' })).toBe(
      'tracker · Find issues',
    )
  })

  it("reads a client's own MCP name the same way", () => {
    expect(toolSaid('mcp__tracker__search_issues')).toBe('tracker · search issues')
    expect(toolSaid('mcp__host__mcp_tracker_search_issues')).toBe('tracker · search issues')
  })

  it("leaves Tade's own and a harness's own as they read", () => {
    expect(toolSaid('tade_task_create')).toBe('task create')
    expect(toolSaid('Read')).toBe('Read')
    expect(toolSaid('mcp_')).toBe('mcp')
  })
})

describe('JSON cut short', () => {
  it('reads what is whole as it is', () => {
    expect(parsedJson('{"a":1}')).toEqual({ value: { a: 1 }, cut: false })
    expect(parsedJson('not json')).toBeNull()
  })

  it('closes off a cut answer and says it was cut', () => {
    const read = parsedJson('{"columns":["a","b"],"rows":[[1,"x"],[2,"y')
    expect(read?.cut).toBe(true)
    expect(read?.value).toEqual({
      columns: ['a', 'b'],
      rows: [
        [1, 'x'],
        [2, 'y'],
      ],
    })
  })
})

describe('a table', () => {
  const answer = {
    columns: ['region', 'kind', 'n'],
    rows: [
      ['north', 'widget', 18],
      ['south', 'gadget', 2530],
    ],
  }

  it('is columns and rows, or a list of flat records', () => {
    expect(tabularOf(answer)?.columns).toEqual(['region', 'kind', 'n'])
    expect(
      tabularOf([
        { id: 1, name: 'a' },
        { id: 2, extra: true },
      ]),
    ).toEqual({
      columns: ['id', 'name', 'extra'],
      rows: [
        [1, 'a', undefined],
        [2, undefined, true],
      ],
    })
    expect(tabularOf({ rows: [{ a: 1 }] })?.columns).toEqual(['a'])
  })

  it('is not a list of anything else', () => {
    expect(tabularOf([1, 2])).toBeNull()
    expect(tabularOf([{ nested: { a: 1 } }])).toBeNull()
    expect(tabularOf([])).toBeNull()
    expect(tabularOf({ id: 'x' })).toBeNull()
  })

  it('says how many rows of which columns, and a floor where it was cut', () => {
    expect(tableSaid({ columns: ['a', 'b'], rows: [[1, 2]] })).toBe('1 row · a, b')
    const cut = tableIn('{"columns":["a"],"rows":[[1],[2],[3')
    expect(cut && tableSaid(cut.table, cut.cut)).toBe('≥3 rows · a')
  })

  it('lays out aligned, cuts a wide cell and counts what it left out', () => {
    const lines = tableLines(answer)
    expect(lines).toEqual(['region  kind    n', 'north   widget  18', 'south   gadget  2530'])
    const many = { columns: ['n'], rows: Array.from({ length: 10 }, (_, i) => [i]) }
    expect(tableLines(many, false, 3).at(-1)).toBe('… 7 more rows')
    const wide = tableLines({ columns: ['w'], rows: [['x'.repeat(40)]] })
    expect(wide[1]?.endsWith('…')).toBe(true)
    expect(wide[1]?.length).toBe(24)
  })
})

describe('an error', () => {
  it('says the innermost message of an envelope after the words that passed it on', () => {
    const text =
      'POST /rows answered 400 failed: the store answered 400 for it: {"result":null,"success":false,"errors":[{"code":7,"message":"no column called kind"}]}'
    expect(errorSaid(text)).toBe('no column called kind')
  })

  it('reads an envelope that was cut, and one that is the whole error', () => {
    expect(errorSaid('{"error":{"detail":"rate limited","status":429}}')).toBe('rate limited')
    expect(errorSaid('failed: {"errors":[{"message":"bad input","extra":"cut sh')).toBe('bad input')
  })

  it('leaves prose as its first line', () => {
    expect(errorSaid('\nPOST /rows answered 400 invalid: that is not allowed\nmore')).toBe(
      'POST /rows answered 400 invalid: that is not allowed',
    )
    expect(errorSaid('a [bracket] with no JSON in it')).toBe('a [bracket] with no JSON in it')
  })
})

describe('a call still being written', () => {
  it('says what it is about to do by its tool, in words, whoever lent it', () => {
    expect(nextCallSaid('bash')).toBe('about to run a command')
    expect(nextCallSaid('tade_plan')).toBe('about to plan the work')
    expect(nextCallLine('edit')).toBe('About to edit a file')
    expect(nextCallSaid('mcp_tracker_search_issues')).toBe('about to use tracker · search issues')
    expect(nextCallSaid('mcp_x_y', 'Tracker · Find issues')).toBe(
      'about to use Tracker · Find issues',
    )
    expect(nextCallSaid('')).toBe('about to use a tool')
  })

  it('takes the place of thinking', () => {
    expect(thinkingSaid(12, false, nextCallSaid('bash'))).toBe('about to run a command · 12s')
  })
})
