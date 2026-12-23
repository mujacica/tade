import { batchOf, said, saidIndexConformance } from '@tade/journal-index-core/said-conformance'
import { expect, it } from 'vitest'
import { makeScriptedSaidIndex } from '../src/index.ts'

saidIndexConformance('scripted', async () => makeScriptedSaidIndex())

it('fails the one put it was told to, then holds what it is given', async () => {
  const index = makeScriptedSaidIndex()
  index.failNextPut(new Error('disk full'))
  await expect(index.put(batchOf([said(1, 'words')]))).rejects.toThrow('disk full')
  await index.put(batchOf([said(1, 'words')]))
  expect(await index.read('agent:pay/fix')).toEqual({ record: 'r1', through: 1 })
  expect(index.calls).toEqual(['put', 'put', 'read'])
})
