import { journalIndexConformance, row } from '@tade/journal-index-core/conformance'
import { expect, it } from 'vitest'
import { makeScriptedIndex } from '../src/index.ts'

journalIndexConformance('scripted', async () => makeScriptedIndex())

it('fails the one append it was told to, then holds what it is given', async () => {
  const index = makeScriptedIndex()
  index.failNextAppend(new Error('disk full'))
  await expect(index.append([row(1)])).rejects.toThrow('disk full')
  await index.append([row(1)])
  expect(await index.last()).toBe(1)
  expect(index.calls).toEqual(['append', 'append', 'last'])
})
