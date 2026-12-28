import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../src/config.ts'
import {
  BUILDS_IDLE_MS,
  buildFolderKept,
  buildLockPath,
  buildsIn,
  buildsPrelude,
  buildsTold,
  sharedBuildsFor,
  USED_STAMP,
} from '../src/shared-builds.ts'

// A project's shared build folder, as rules: what each declared tool is
// handed, the lock it waits for, and what the sweep may never take.

const NOW = Date.UTC(2026, 11, 28)

function handed() {
  return sharedBuildsFor({
    home: '/h/.tade',
    shared: '/b/app',
    node: '/usr/bin/node',
    script: '/t/build-lock.ts',
    task: 'app/fix',
  })
}

describe('projects.<name>.builds.shared', () => {
  it('is a full path or one under ~, kept as written', () => {
    const read = (shared: string) =>
      ConfigSchema.safeParse({ projects: { app: { root: '/r', builds: { shared } } } })
    expect(read('~/builds/app').data?.projects.app?.builds?.shared).toBe('~/builds/app')
    expect(read('/b/app').success).toBe(true)
    const bad = read('builds/app')
    expect(bad.success).toBe(false)
    expect(bad.error?.issues[0]?.path).toEqual(['projects', 'app', 'builds', 'shared'])
  })
})

describe('what an agent is handed', () => {
  it('sets each declared variable, and locks only the tool that does not lock its own folder', () => {
    const { env, handed: tools } = handed()
    expect(env).toEqual({ CARGO_TARGET_DIR: '/b/app/cargo' })
    const xcode = tools.tools.find((one) => one.program === 'xcodebuild')
    expect(xcode).toMatchObject({ option: '-derivedDataPath', folder: '/b/app/DerivedData' })
    expect(xcode?.lock).toBe(buildLockPath('/h/.tade', '/b/app/DerivedData'))
    expect(xcode?.lock?.startsWith('/h/.tade/builds/')).toBe(true)
    expect(tools.tools.find((one) => one.program === 'cargo')?.lock).toBeNull()
  })

  it('is one lock per folder', () => {
    expect(buildLockPath('/h', '/b/x')).toBe(buildLockPath('/h', '/b/./x'))
    expect(buildLockPath('/h', '/b/x')).not.toBe(buildLockPath('/h', '/b/y'))
  })

  it('reads back what was written, none for nothing, and throws on what Tade never writes', () => {
    const { handed: tools } = handed()
    expect(buildsIn(JSON.stringify(tools))).toEqual(tools)
    expect(buildsIn(undefined)).toBeNull()
    expect(() => buildsIn('{')).toThrow(/does not read/)
    expect(() => buildsIn('[]')).toThrow(/not what Tade writes/)
    // A program name that is not a word is never made a shell function.
    const odd = { ...tools, tools: [{ ...tools.tools[0], program: 'x; rm -rf ~' }] }
    expect(buildsIn(JSON.stringify(odd))?.tools).toEqual([])
  })

  it('is a function per tool in front of the command, and nothing for none', () => {
    expect(buildsPrelude(null)).toBe('')
    const line = buildsPrelude(handed().handed)
    expect(line.endsWith('\n')).toBe(true)
    expect(line.split('\n')).toHaveLength(2)
    expect(line).toContain('xcodebuild(){ local a; for a in')
    expect(line).toContain("'/t/build-lock.ts'")
    expect(line).toContain("-- xcodebuild '-derivedDataPath' '/b/app/DerivedData' \"$@\"")
    expect(line).toContain(`cargo(){ mkdir -p -- '/b/app/cargo'`)
    expect(line).toContain(`'/b/app/cargo/${USED_STAMP}'`)
  })

  it('is told, with every folder in it', () => {
    const said = buildsTold('/b/app')
    expect(said).toContain('`xcodebuild` is given `-derivedDataPath /b/app/DerivedData`')
    expect(said).toContain('`CARGO_TARGET_DIR` is /b/app/cargo')
    expect(said).toContain('waits its turn')
  })
})

describe('what the sweep may take', () => {
  it('never a folder no build Tade handed it stamped, however old', () => {
    expect(buildFolderKept({ stamped: false, held: null, touched: 0 }, NOW)).toContain(USED_STAMP)
  })

  it('never one somebody is building in', () => {
    expect(buildFolderKept({ stamped: true, held: 'app/fix', touched: 0 }, NOW)).toBe(
      'app/fix is building in it',
    )
  })

  it('never one built in within the day, and one idle for a day', () => {
    const day = (touched: number) => buildFolderKept({ stamped: true, held: null, touched }, NOW)
    expect(day(NOW - BUILDS_IDLE_MS + 1)).not.toBeNull()
    expect(day(NOW - BUILDS_IDLE_MS)).toBeNull()
  })
})
