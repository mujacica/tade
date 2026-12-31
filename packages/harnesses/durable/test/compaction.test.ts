import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider, fauxText } from '@earendil-works/pi-ai/providers/faux'
import { createRegistry, Harness } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { COMPACT_ROOM, compactionAt, compactionFor } from '../src/compaction.ts'
import { readLaunch } from '../src/launch.ts'
import { openLaunchRoot } from '../src/resume.ts'

const context = BACKGROUND_CONTEXT
const opened: Harness[] = []
afterEach(async () => {
  for (const harness of opened.splice(0)) await harness.close(context)
})

const launchOf = (cwd: string, compactAt?: number) =>
  readLaunch(
    new DurableAdapter({ runDir: tmp('tade-compact-run-') }).launchSpec({
      run: 'tade/compact/agent',
      task: 'tade/compact',
      cwd,
      prompt: '',
      model: { provider: 'faux', id: 'big' },
      ...(compactAt ? { compactAt } : {}),
    }).args[1] as string,
  )

describe('the size a conversation is summarised at', () => {
  it('is that size whatever the window holds', () => {
    for (const window of [400_000, 1_000_000]) {
      const policy = compactionAt(200_000, window)
      const { reserveTokens = 0, backgroundTokens = 0 } = policy ?? {}
      expect(window - reserveTokens - backgroundTokens).toBe(200_000)
    }
  })

  it('is Pi Durable’s own where none is set, the window is unknown, or it is too small', () => {
    expect(compactionAt(null, 1_000_000)).toBeUndefined()
    expect(compactionAt(0, 1_000_000)).toBeUndefined()
    expect(compactionAt(200_000, null)).toBeUndefined()
    expect(compactionAt(200_000, 200_000)).toBeUndefined()
    expect(compactionAt(200_000, 200_000 + COMPACT_ROOM)).toBeUndefined()
  })

  it('follows the model it is on, a name with slashes of its own included', () => {
    const windows = (_provider: string, id: string) => (id === 'maker/big' ? 1_000_000 : 100_000)
    const big = compactionFor(200_000, 'router/maker/big', windows)
    expect(Object.keys(big?.compaction?.modelOverrides ?? {})).toEqual(['router/maker/big'])
    expect(compactionFor(200_000, 'router/maker/small', windows)).toBeUndefined()
    expect(compactionFor(200_000, null, windows)).toBeUndefined()
  })

  it('is in the launch the agent reads, and absent where it was not given', () => {
    expect(launchOf(tmp('tade-compact-'), 200_000).compactAt).toBe(200_000)
    expect(launchOf(tmp('tade-compact-')).compactAt).toBeNull()
  })
})

describe('a conversation past its limit, on a window it is nowhere near filling', () => {
  /** How many of three long turns' requests asked for a summary. */
  async function summaries(compactAt?: number): Promise<number> {
    const cwd = tmp('tade-compact-')
    const launch = launchOf(cwd, compactAt)
    const faux = fauxProvider({
      provider: 'faux',
      models: [{ id: 'big', contextWindow: 1_000_000 }],
    })
    const models = createModels()
    models.setProvider(faux.provider)
    faux.setResponses(
      Array.from({ length: 12 }, () => () => fauxAssistantMessage(fauxText('noted'))),
    )
    const harness = await Harness.open(
      await openNodeSqliteStorage(launch.store),
      {
        models: () => models,
        registry: createRegistry(),
        env: ({ cwd: at }) => new NodeExecutionEnv({ cwd: at ?? cwd }),
        settings: () =>
          compactionFor(
            launch.compactAt,
            'faux/big',
            (provider, id) => models.getModel(provider, id)?.contextWindow,
          ),
      },
      context,
    )
    opened.push(harness)
    const root = await openLaunchRoot(harness, launch, cwd, context)
    for (let turn = 0; turn < 3; turn++) {
      const one = await root.submit(
        { type: 'input', content: `${turn} ${'word '.repeat(40_000)}` },
        context,
      )
      await one.wait(context)
    }
    return faux.state.callCount - 3
  }

  it('is summarised', async () => {
    expect(await summaries(60_000)).toBeGreaterThan(0)
  })

  it('is not, where nothing set a limit', async () => {
    expect(await summaries()).toBe(0)
  })
})
