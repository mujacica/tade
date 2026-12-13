import { describe, expect, it } from 'vitest'
import { answerAgentTool } from '../src/agent-tools.ts'
import {
  PREVIEW_FROM_BOX,
  previewFromBox,
  RECORD_FROM_BOX,
  recordFromBox,
} from '../src/shown-from-box.ts'

// What a boxed agent shows people, answered where its server is: a port of its
// box as a preview, and what its test recorded kept with the task. The server's
// halves (`Previews`, `Recordings`) have their own tests; this is what the
// agent is told, and what it is refused.

const call = (input: Record<string, unknown>) => ({ task: 'demo/ui', input })

describe('tade_preview', () => {
  it('serves a port and tells the agent where, for its review', async () => {
    const asked: unknown[] = []
    const said = await previewFromBox(
      {
        preview: async (task, port, label) => {
          asked.push([task, port, label])
          return { url: 'https://pabc.preview.example.com/' }
        },
      },
      call({ port: 5173, label: 'the checkout' }),
    )
    expect(asked).toEqual([['demo/ui', 5173, 'the checkout']])
    expect(said).toContain('https://pabc.preview.example.com/')
    expect(said).toContain('Put the address in your review')
  })

  it('takes one down, and says when there was none', async () => {
    const boxed = { unpreview: async (_task: string, port: number) => port === 5173 }
    expect(await previewFromBox(boxed, call({ port: 5173, close: true }))).toMatch(/taken down/)
    expect(await previewFromBox(boxed, call({ port: 3000, close: true }))).toMatch(/no preview/)
  })

  it('throws, in words, for a port that is no number and where nothing serves previews', async () => {
    await expect(previewFromBox({}, call({ port: '5173' }))).rejects.toThrow(/pass port/)
    await expect(previewFromBox({}, call({ port: 5173 }))).rejects.toThrow(/serves no previews/)
  })
})

describe('tade_record', () => {
  it('keeps the files and tells the agent the address to link', async () => {
    const said = await recordFromBox(
      {
        keep: async (_task, paths) => ({
          files: paths.map((one) => one.split('/').at(-1) as string),
          at: 'https://tade.example.com/desk/tasks/demo/ui#recording-r1',
        }),
      },
      call({ paths: ['test-results/a/video.webm', 'test-results/a/trace.zip'] }),
    )
    expect(said).toContain('Kept 2 files (video.webm, trace.zip)')
    expect(said).toContain('#recording-r1')
  })

  it('throws, in words, for paths that are not a list of paths and where nothing keeps them', async () => {
    await expect(
      recordFromBox({ keep: async () => ({ files: [], at: '' }) }, call({ paths: 'x' })),
    ).rejects.toThrow(/pass paths/)
    await expect(recordFromBox({}, call({ paths: ['x.webm'] }))).rejects.toThrow(
      /keeps no recordings/,
    )
  })
})

describe('answering an agent’s call', () => {
  it('hands both to whatever holds the boxes, and to no extension', async () => {
    const deps = {
      home: '/nowhere',
      log: { append: async () => ({}) },
      held: { agents: { preview: async () => ({ url: 'https://p.example.com/' }) } },
      extensions: {
        call: async () => {
          throw new Error('an extension was asked')
        },
      },
    }
    const base = { run: 'r_1', task: 'demo/ui', cwd: '/w', callId: 'c1' } as const
    expect(
      await answerAgentTool(deps, {
        ...base,
        tool: PREVIEW_FROM_BOX,
        input: { port: 5173 },
      } as never),
    ).toContain('https://p.example.com/')
    await expect(
      answerAgentTool(deps, {
        ...base,
        tool: RECORD_FROM_BOX,
        input: { paths: ['v.webm'] },
      } as never),
    ).rejects.toThrow(/keeps no recordings/)
  })
})
