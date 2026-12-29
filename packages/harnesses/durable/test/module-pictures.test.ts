import { describe, expect, it } from 'vitest'
import { durableTool } from '../src/modules.ts'

// A picture in a module's tool's answer, handed on as one: read as words alone, the model was
// given an empty answer for a picture the person had sent it.

const answering = async (
  content: { type: string; text?: string; data?: string; mimeType?: string }[],
) => {
  const tool = durableTool(
    { name: 'look', description: '', parameters: {}, execute: async () => ({ content }) },
    { cwd: '/', warn: () => {} },
  ) as unknown as { execute(args: unknown, api: object, context: object): Promise<unknown> }
  return tool.execute({}, { callId: 'c1' }, {})
}
const PICTURE = { type: 'image', data: 'AAAA', mimeType: 'image/png' }

describe('a tool of a module', () => {
  it('answers with its picture, and with the words beside it', async () => {
    expect(await answering([PICTURE])).toEqual({ output: [PICTURE] })
    const both = [{ type: 'text', text: 'as sent' }, PICTURE]
    expect(await answering(both)).toEqual({ output: both })
  })

  it('answers in words as before, a part that is neither left out', async () => {
    const said = [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }, { type: 'image' }]
    expect(await answering(said)).toEqual({ output: [{ type: 'text', text: 'one\ntwo' }] })
  })
})
