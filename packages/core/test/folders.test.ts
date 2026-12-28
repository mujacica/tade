import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { type Config, ConfigSchema } from '../src/config.ts'
import { parseConfig } from '../src/config-file.ts'
import {
  type FoldersOf,
  foldersOf,
  foldersSaid,
  otherFolders,
  placeOf,
  realPath,
  STARTUP_FILES,
} from '../src/folders.ts'
import { settingReach } from '../src/reach.ts'
import { settingsOf } from '../src/settings.ts'

// Which folders an agent of a linked project is kept from. Every folder, file and name is made up
// and in a temporary folder: the person's own are never looked at.

const made: string[] = []
afterEach(() => {
  for (const one of made.splice(0)) rmSync(one, { recursive: true, force: true })
})

function world(over: Record<string, unknown> = {}) {
  const person = realPath(tmp('tade-folders-'))
  made.push(person)
  const put = (path: string, text = '') => {
    mkdirSync(dirname(join(person, path)), { recursive: true })
    writeFileSync(join(person, path), text)
  }
  put('ledger/a.txt')
  put('tides/b.txt')
  put('.tade/config.yaml')
  const config: Config = ConfigSchema.parse({
    accounts: { northwind: { harness: 'durable' }, bluefin: { harness: 'durable' } },
    projects: {
      ledger: { root: join(person, 'ledger'), links: [{ account: 'northwind' }], ...over },
      tides: { root: join(person, 'tides') },
    },
  })
  const of: FoldersOf = {
    home: join(person, '.tade'),
    person,
    project: 'ledger',
    task: 'ledger/fix',
    cwd: join(person, 'ledger'),
    account: 'northwind',
  }
  return { person, put, config, of, at: (path: string) => join(person, path) }
}

const kindsAt = (folders: ReturnType<typeof foldersOf>, path: string) =>
  placeOf(folders, path)?.kind ?? null

describe('what an agent of a linked project is kept from', () => {
  it('is other projects, Tade’s home, other accounts and the shell’s startup files', () => {
    const { config, of, at } = world()
    const folders = foldersOf(config, of)
    expect(kindsAt(folders, at('tides/b.txt'))).toBe('project')
    expect(kindsAt(folders, at('.tade/config.yaml'))).toBe('home')
    expect(kindsAt(folders, at('.tade/accounts/bluefin/x'))).toBe('account')
    expect(kindsAt(folders, at('.claude/x'))).toBe('account')
    for (const file of STARTUP_FILES) expect(kindsAt(folders, at(file)), file).toBe('startup')
    expect(kindsAt(folders, at('ledger/a.txt'))).toBeNull()
    expect(kindsAt(folders, at('tides-notes/x'))).toBeNull()
    expect(folders.ports).toEqual([7654, 7655])
  })

  it('leaves it its own: its folder, its task’s files, its project’s documents', () => {
    const { config, of, at } = world()
    const open = foldersOf(config, of).open.filter((one) => one.write)
    expect(open.map((one) => one.path)).toEqual(
      expect.arrayContaining([
        at('ledger'),
        at('.tade/projects/ledger/tasks/fix'),
        at('.tade/projects/ledger/documents'),
      ]),
    )
    expect(open.map((one) => one.path)).not.toContain(at('.tade'))
  })

  it('names a place by where it really is, as well as by the link to it', () => {
    const { config, of, at, put } = world()
    put('dotfiles/zshenv')
    symlinkSync(at('dotfiles/zshenv'), at('.zshenv'))
    const paths = foldersOf(config, of).kept.map((one) => one.path)
    expect(paths).toContain(at('.zshenv'))
    expect(paths).toContain(at('dotfiles/zshenv'))
  })

  it('knows another project’s worktrees, and takes no word of a worktree’s own for what is open', () => {
    const { config, of, at, put } = world()
    put('tides/.git/worktrees/w/gitdir', `${at('elsewhere/tides-w')}/.git\n`)
    put('elsewhere/tides-w/.git')
    put('trees/ledger-w/.git', `gitdir: ${at('tides/.git/worktrees/w')}\n`)
    const folders = foldersOf(config, { ...of, cwd: at('trees/ledger-w') })
    expect(placeOf(folders, at('elsewhere/tides-w/x'))?.name).toBe('tides')
    expect(folders.open.some((one) => one.path.startsWith(at('tides')))).toBe(false)
  })

  it('does not keep it from a project its own is inside of, and says which', () => {
    const { config, of, person } = world()
    const wide = { ...config, projects: { ...config.projects, dotfiles: { root: person } } }
    const folders = foldersOf(wide as Config, of)
    expect(folders.around).toEqual(['dotfiles'])
    expect(folders.kept.some((one) => one.path === person)).toBe(false)
  })

  it('has what the person allowed', () => {
    const { of, person, at } = world()
    const { config } = world({ allow: { folders: [at('tides')] } })
    expect(foldersOf(config, { ...of, person }).open).toContainEqual({
      path: at('tides'),
      write: true,
    })
  })
})

describe('what becomes of it', () => {
  it('is reported where a project has links, and left alone where it has none', () => {
    const { config } = world()
    expect(otherFolders(config, 'ledger')).toBe('report')
    expect(otherFolders(config, 'tides')).toBe('off')
    expect(otherFolders(world({ other_folders: 'block' }).config, 'ledger')).toBe('block')
  })

  it('is said as it is: nothing stopped while reporting, and nothing at all on Linux', () => {
    const { config } = world()
    const block = world({ other_folders: 'block' }).config
    expect(foldersSaid(config, 'ledger', 'darwin')).toContain('nothing is stopped until you')
    expect(foldersSaid(block, 'ledger', 'darwin')).toContain('are blocked from')
    for (const one of [config, block])
      expect(foldersSaid(one, 'ledger', 'linux')).toContain('nothing is blocked or reported')
  })

  it('is the person’s alone to change, and said to do nothing without links', () => {
    expect(settingReach('projects.ledger.other_folders').reach).toBe('never')
    expect(settingReach('projects.ledger.allow.folders').reach).toBe('never')
    const rows = settingsOf(world().config).flatMap((group) => group.settings)
    expect(
      rows.filter((one) => one.path.endsWith('.other_folders')).map((one) => one.path),
    ).toEqual(['projects.ledger.other_folders'])
    const idle = parseConfig('projects:\n  tides: { root: /t, other_folders: block }\n')
    expect(idle.ok ? idle.warnings.join() : '').toContain(
      'projects.tides.other_folders does nothing',
    )
    const near = 'projects:\n  tides: { root: /t, links: [], allow: { folders: [src] } }\n'
    expect(parseConfig(near).ok).toBe(false)
  })
})
