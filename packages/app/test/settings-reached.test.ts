import { stripTerminalSequences } from '@earendil-works/pi-tui'
import type { FolderReport } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import type { PanelContext } from '../src/panels/context.ts'
import { isOtherFolders, reachedLines } from '../src/panels/settings/reached.ts'
import { settingsClick, settingsPanel } from '../src/panels/settings/state.ts'
import { skinFor } from '../src/skin.ts'

// What a linked project's agents reached for, under its Other folders row on Settings › Projects:
// a row each with Allow, and Block while it is only reported — the web's project page lists the
// same (`away-settings-page.test.ts`). The fold is `@tade/core`'s `folder-reports.ts`.

const ctx = {
  skin: skinFor({}, false),
  pointer: { hover: null, pressed: null },
} as unknown as PanelContext

const report = (over: Partial<FolderReport> = {}): FolderReport => ({
  task: 'ledger/fix',
  place: 'project',
  name: 'tides',
  program: 'cat',
  path: '/src/tides/notes.md',
  blocked: false,
  at: 1,
  ...over,
})

const drawn = (reports: readonly FolderReport[] | 'unavailable', blocking = false) =>
  reachedLines(reports, 'ledger', blocking, ctx, 72)
const text = (reports: readonly FolderReport[] | 'unavailable', blocking = false) =>
  drawn(reports, blocking).map((line) => stripTerminalSequences(line.text).trimEnd())
const controls = (reports: readonly FolderReport[], blocking = false) =>
  drawn(reports, blocking).flatMap((line) =>
    line.hits.flatMap((one) => (one.target.kind === 'control' ? [one.target.id] : [])),
  )

describe('what a project’s agents reached for, in Settings', () => {
  it('is drawn under the Other folders row of a project, and no other', () => {
    expect(isOtherFolders('projects.ledger.other_folders')).toBe('ledger')
    expect(isOtherFolders('projects.ledger.allow.folders')).toBeNull()
  })

  it('lists each with its path, Allow beside it, and Block while it is only reported', () => {
    const lines = text([
      report(),
      report({ name: 'Tade’s web page', path: 'http://127.0.0.1:7777' }),
    ])
    expect(lines[0]).toMatch(/^ Reached outside +\[ Block \]$/)
    expect(lines[1]).toMatch(/^ {3}tides, by cat \(reported, not stopped\) +\[ Allow \]$/)
    expect(lines[2]).toBe('     /src/tides/notes.md')
    // Tade's web page is no folder to let through.
    expect(lines[3]).not.toContain('Allow')
    expect(controls([report()])).toEqual([
      'reached-block:ledger:',
      'reached-allow:ledger:/src/tides/notes.md',
    ])
  })

  it('offers no Block once blocking is on, and says nothing reached and could not read apart', () => {
    expect(controls([report({ blocked: true })], true)).toEqual([
      'reached-allow:ledger:/src/tides/notes.md',
    ])
    expect(text([])[1]).toBe('   Nothing, since its links were made.')
    expect(text('unavailable')[1]).toBe('   What its agents reached for could not be read now.')
  })

  it('is pressed as an act the settings wire writes, the page staying', () => {
    const id = 'reached-allow:ledger:/src/tides/notes.md'
    const panel = settingsPanel('projects')
    expect(settingsClick(panel, id, { settings: [] })).toMatchObject({ submit: true, choice: id })
    expect(settingsClick(panel, 'reached-block:ledger:', { settings: [] })).toMatchObject({
      submit: true,
      choice: 'reached-block:ledger:',
    })
  })
})
