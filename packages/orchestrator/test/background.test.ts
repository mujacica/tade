import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { JobStartAsk, JobsHost } from '../src/host-jobs.ts'
import { ToolHost } from '../src/tool-host.ts'

// `tade_background`, through the real tool and the real socket: what the model
// passes reaches the window's runner as it took it, and with no window open it
// is refused in words rather than started where nobody could say it ended.

type Tool = {
  name: string
  run(p: Record<string, unknown>, id: string, ctx: unknown): Promise<unknown>
}

let host: ToolHost | null = null
afterEach(async () => {
  await host?.close()
  host = null
  delete process.env.TADE_SOCKET
  vi.resetModules()
})

async function background(jobs?: JobsHost): Promise<Tool> {
  const path = join(tmp('tade-background-tools-'), 'tools.sock')
  host = await ToolHost.listen({
    tade: { config: ConfigSchema.parse({}) } as Workbench,
    path,
    ...(jobs ? { jobs } : {}),
  })
  vi.resetModules()
  process.env.TADE_SOCKET = path
  const loaded = (await import('../src/tools-extension.ts')) as {
    orchestratorTools(o?: unknown): Tool[]
  }
  const found = loaded.orchestratorTools({}).find((one) => one.name === 'tade_background')
  if (!found) throw new Error('no tade_background')
  return found
}

describe('tade_background', () => {
  it('starts, stops and lists through the window, as the model asked', async () => {
    const asked: JobStartAsk[] = []
    const stopped: string[] = []
    const tool = await background({
      start: async (ask: JobStartAsk) => {
        asked.push(ask)
        return 'started background job j-abc123'
      },
      stop: async (job: string) => {
        stopped.push(job)
        return `stopped ${job}`
      },
      list: async (all: boolean) => (all ? 'every one' : 'the running ones'),
    })
    const said = JSON.stringify(
      await tool.run(
        {
          act: 'start',
          kind: 'command',
          what: 'Run the tests',
          command: 'pnpm test',
          minutes: 4.5,
        },
        'c1',
        {},
      ),
    )
    expect(said).toContain('j-abc123')
    expect(asked).toEqual([
      { kind: 'command', what: 'Run the tests', command: 'pnpm test', minutes: 5 },
    ])
    await tool.run(
      { act: 'start', kind: 'helper', what: 'Disk', prompt: 'what filled it?' },
      'c2',
      {},
    )
    expect(asked[1]).toEqual({ kind: 'helper', what: 'Disk', prompt: 'what filled it?' })
    await tool.run({ act: 'stop', job: 'j-abc123' }, 'c3', {})
    expect(stopped).toEqual(['j-abc123'])
    expect(JSON.stringify(await tool.run({ act: 'list', all: true }, 'c4', {}))).toContain(
      'every one',
    )
    await expect(tool.run({ act: 'nonsense' }, 'c5', {})).rejects.toThrow('act is one of')
  })

  it('refuses with no window to run it, saying what to do instead', async () => {
    const tool = await background()
    await expect(
      tool.run({ act: 'start', kind: 'command', what: 'x', command: 'true' }, 'c1', {}),
    ).rejects.toThrow('run it in the foreground')
  })
})
