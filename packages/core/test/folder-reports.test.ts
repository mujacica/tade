import { describe, expect, it } from 'vitest'
import {
  allowedWith,
  FOLDER_REPORTS_MOST,
  folderReports,
  lettable,
  reportSaid,
} from '../src/folder-reports.ts'

// What a linked project's agents reached for outside it, as its settings list it beside Allow and
// Block (`folder-reports.ts`). The lines are the journal's `folder_reached`, as `workers.ts`
// writes them.

const line = (
  task: string,
  name: string,
  path: string,
  at: number,
  over: { blocked?: boolean; program?: string; place?: string } = {},
) => ({
  type: 'folder_reached',
  task,
  at,
  detail: {
    place: over.place ?? 'project',
    name,
    program: over.program ?? 'cat',
    path,
    blocked: over.blocked ?? false,
    theirs: true,
  },
})

const NONE = { projects: { ledger: { root: '/src/ledger' } } }

describe('what a project’s agents reached for', () => {
  it('is its own project’s, each place and program once at its newest, newest first', () => {
    const reports = folderReports(
      [
        line('ledger/fix', 'tides', '/src/tides/a', 1),
        line('ledger/fix', 'tides', '/src/tides/b', 3),
        line('ledger/fix', 'harbor', '/src/harbor/x', 2, { blocked: true }),
        line('tides/x', 'ledger', '/src/ledger/y', 4),
        { type: 'said', task: 'ledger/fix', at: 5, detail: {} },
      ],
      NONE,
      'ledger',
    )
    expect(reports.map((one) => [one.name, one.path, one.blocked])).toEqual([
      ['tides', '/src/tides/b', false],
      ['harbor', '/src/harbor/x', true],
    ])
    expect(reportSaid(reports[0] as never)).toBe('tides, by cat (reported, not stopped)')
    expect(reportSaid(reports[1] as never)).toBe('harbor, by cat (blocked)')
  })

  it('leaves out what was let through since, a folder or a file in it', () => {
    const config = {
      projects: { ledger: { root: '/src/ledger', allow: { folders: ['/src/tides/'] } } },
    }
    const reports = folderReports(
      [
        line('ledger/fix', 'tides', '/src/tides/a', 1),
        line('ledger/fix', 'tides-two', '/src/tides-two/a', 2),
      ],
      config as never,
      'ledger',
    )
    expect(reports.map((one) => one.path)).toEqual(['/src/tides-two/a'])
  })

  it('lists at most the newest few', () => {
    const many = Array.from({ length: FOLDER_REPORTS_MOST + 5 }, (_, n) =>
      line('ledger/fix', `p${n}`, `/src/p${n}`, n),
    )
    const reports = folderReports(many, NONE, 'ledger')
    expect(reports).toHaveLength(FOLDER_REPORTS_MOST)
    expect(reports[0]?.name).toBe(`p${FOLDER_REPORTS_MOST + 4}`)
  })

  it('takes the one written later of two at the same moment', () => {
    const reports = folderReports(
      [line('ledger/fix', 'a', '/a', 0), line('ledger/fix', 'b', '/b', 0)],
      NONE,
      'ledger',
    )
    expect(reports.map((one) => one.name)).toEqual(['b', 'a'])
  })
})

describe('Allow', () => {
  it('lets a whole path through, never Tade’s web page or one a list would split', () => {
    expect(lettable({ path: '/src/tides/a' })).toBe(true)
    expect(lettable({ path: '~/notes' })).toBe(true)
    expect(lettable({ path: 'http://127.0.0.1:7777' })).toBe(false)
    expect(lettable({ path: '/src/my tides' })).toBe(false)
    expect(lettable({ path: '/src/a,b' })).toBe(false)
  })

  it('writes the list with it once, sorted, as its row reads a list', () => {
    expect(allowedWith(['/z', '/a'], '/m')).toBe('/a /m /z')
    expect(allowedWith(['/a'], '/a')).toBe('/a')
  })
})
