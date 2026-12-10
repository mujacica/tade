import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { declarationProblems, neededPrograms } from '@tade/core/programs'
import { afterAll, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { DEFAULT_PROVIDER, SANDBOX_PROVIDERS, sandboxesDeclared } from '../src/providers.ts'

// What the sandbox providers run reaches the Programs list a person reads:
// every registered provider is asked, and the one a linked node runs with is
// the one in use.

const homes: string[] = []
afterAll(() => {
  for (const home of homes) rmSync(home, { recursive: true, force: true })
})

describe('sandboxesDeclared', () => {
  it('reads declarations every provider makes in full', () => {
    const home = tmp('tade-node-declared-')
    homes.push(home)
    for (const make of Object.values(SANDBOX_PROVIDERS)) {
      expect(declarationProblems(make({ root: home }).programs)).toEqual([])
    }
  })

  it('asks every provider, and none is in use where no node is linked', () => {
    const home = tmp('tade-node-declared-')
    homes.push(home)
    const declared = sandboxesDeclared(home)
    expect(declared.map((one) => one.what)).toEqual(
      Object.keys(SANDBOX_PROVIDERS).map((id) => `the ${id} sandbox`),
    )
    expect(declared.every((one) => !one.inUse)).toBe(true)
    const runsc = neededPrograms(declared).find((one) => one.command === 'runsc')
    expect(runsc?.inUse).toBe(false)
  })

  it('makes runsc needed once a node is linked here, and builds nothing to say so', () => {
    const home = tmp('tade-node-declared-')
    homes.push(home)
    mkdirSync(`${home}/master`)
    const declared = sandboxesDeclared(home)
    expect(declared.filter((one) => one.inUse).map((one) => one.what)).toEqual([
      `the ${DEFAULT_PROVIDER} sandbox`,
    ])
    const runsc = neededPrograms(declared).find((one) => one.command === 'runsc')
    expect(runsc).toMatchObject({ inUse: true, optional: false })
    expect(runsc?.needed.map((one) => one.what)).toEqual(['the gvisor sandbox'])
    expect(existsSync(`${home}/boxes`)).toBe(false)
  })
})
