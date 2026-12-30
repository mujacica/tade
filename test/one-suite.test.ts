import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SLOT_ENV, slotHolders, takeMachineSlot } from '@tade/checks-core'
import { describe, expect, it } from 'vitest'
import { tmp } from './fixtures/mkrepo.ts'
import { FULL_ENV, NARROW, takeTurn } from './one-suite.ts'

// The suite's own guard: a full suite typed into a shell is refused unless a
// person asked for it, and then waits for the same turn on this machine as one
// Tade started; a narrow one does neither.

const turn = (home: string, over: Partial<Parameters<typeof takeTurn>[0]> = {}) => {
  const said: string[] = []
  const taking = takeTurn({
    files: NARROW + 1,
    watch: false,
    root: '/work/mine',
    env: { TADE_HOME: home, [FULL_ENV]: '1' },
    say: (line) => said.push(line),
    everyMs: 10,
    ...over,
  })
  return { taking, said }
}

describe('a full suite nobody asked for', () => {
  it('is refused, saying what to run instead, and takes nothing', async () => {
    const home = tmp('tade-suite-')
    for (const asked of [{}, { [FULL_ENV]: '0' }]) {
      const { taking } = turn(home, { env: { TADE_HOME: home, ...asked } })
      await expect(taking).rejects.toThrow(/CI runs it on every pull request.*vitest run <file>/)
    }
    expect(await slotHolders(home)).toEqual([])
  })

  it('goes straight through on CI, where the machine is its own', async () => {
    const home = tmp('tade-suite-')
    const { taking, said } = turn(home, { env: { TADE_HOME: home, CI: 'true' } })
    await (await taking)()
    expect(said).toEqual([])
  })
})

describe('a full suite takes its turn on the machine', () => {
  it('holds a slot while it runs and gives it back at teardown', async () => {
    const home = tmp('tade-suite-')
    const release = await turn(home).taking
    expect((await slotHolders(home)).map((one) => one.where)).toEqual(['/work/mine'])
    await release()
    expect(await slotHolders(home)).toEqual([])
  })

  it('waits behind a suite somewhere else, saying whose, and starts when it ends', async () => {
    const home = tmp('tade-suite-')
    const other = await takeMachineSlot(home, 1, { what: 'tests', where: '/work/other' })
    setTimeout(() => {
      if (!('held' in other)) void other.release()
    }, 80)
    const { taking, said } = turn(home)
    const release = await taking
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('tests in /work/other')
    expect(said[0]).toContain('vitest run <file>')
    await release()
  })

  it('fails rather than starting beside it when its wait runs out', async () => {
    const home = tmp('tade-suite-')
    await takeMachineSlot(home, 1, { what: 'tests', where: '/work/other' })
    await expect(turn(home, { waitMs: 30 }).taking).rejects.toThrow(/tests in \/work\/other/)
  })

  it('reads how many suites the machine runs from Tade’s own config', async () => {
    const home = tmp('tade-suite-')
    writeFileSync(join(home, 'config.yaml'), 'checks:\n  suites: 2\n')
    await takeMachineSlot(home, 2, { what: 'tests', where: '/work/other' })
    const release = await turn(home, { waitMs: 0 }).taking
    expect(await slotHolders(home)).toHaveLength(2)
    await release()
  })
})

describe('what goes straight through', () => {
  it('a narrow run, a watch, and a suite inside a run that already holds its slot', async () => {
    const home = tmp('tade-suite-')
    const held = await takeMachineSlot(home, 1, { what: 'tests', where: '/work/tade' })
    if ('held' in held) throw new Error('the slot should have been free')
    for (const over of [
      { files: NARROW },
      { watch: true },
      { env: { TADE_HOME: home, [SLOT_ENV]: held.path } },
    ]) {
      const { taking, said } = turn(home, { ...over, waitMs: 0 })
      await (await taking)()
      expect(said).toEqual([])
    }
    // And nothing of theirs was taken: the one slot is still the run's.
    expect((await slotHolders(home)).map((one) => one.where)).toEqual(['/work/tade'])
  })

  it('a home that cannot be written, which is said rather than failing the suite', async () => {
    const file = join(tmp('tade-suite-'), 'not-a-folder')
    writeFileSync(file, '')
    const { taking, said } = turn(file)
    await (await taking)()
    expect(said.join('')).toContain('runs without waiting')
  })

  it('a slot named in the environment that nobody holds any more is no pass', async () => {
    const home = tmp('tade-suite-')
    const gone = await takeMachineSlot(home, 1, { what: 'tests', where: '/work/tade' })
    if ('held' in gone) throw new Error('the slot should have been free')
    await gone.release()
    const release = await turn(home, {
      env: { TADE_HOME: home, [SLOT_ENV]: gone.path, [FULL_ENV]: '1' },
    }).taking
    expect((await slotHolders(home)).map((one) => one.where)).toEqual(['/work/mine'])
    await release()
  })
})
