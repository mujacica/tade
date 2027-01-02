import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { type Config, ConfigSchema, PROJECT_ENV_FILE, TADE } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { projectBash } from '../src/project-bash.ts'

// The command an orchestrator runs about one project, really run. Every value is made up.

const project = (env: object) => {
  const root = realpathSync(tmp('tade-project-bash-'))
  mkdirSync(join(root, '.claude'))
  writeFileSync(join(root, PROJECT_ENV_FILE), JSON.stringify({ env }))
  return root
}
const shop = project({ API_TOKEN: 'shop-made-up-token', NODE_OPTIONS: '--made-up' })
const ledger = project({ API_TOKEN: 'ledger-made-up-token' })
const both = { projects: { shop: { root: shop }, ledger: { root: ledger } } }

const asked = (config: Config | string, orchestrator = TADE) => {
  const tool = projectBash({
    config: () => config,
    orchestrator,
    env: { PATH: process.env.PATH, API_TOKEN: 'machine-made-up' },
  })
  return async (args: object) => {
    const done = (await tool.execute(
      args as never,
      {} as never,
      BACKGROUND_CONTEXT,
    )) as unknown as {
      output: { text: string }[]
      isError?: boolean
    }
    return { text: done.output.map((one) => one.text).join(''), failed: done.isError === true }
  }
}

describe('a command an orchestrator runs about a project', () => {
  const run = asked(ConfigSchema.parse(both))

  it('runs in its folder with its variables, and no other project’s', async () => {
    expect((await run({ project: 'shop', command: 'pwd' })).text).toBe(shop)
    const length = async (name: string) =>
      (await run({ project: name, command: 'printf %s "$API_TOKEN" | wc -c' })).text.trim()
    expect(await length('shop')).toBe(String('shop-made-up-token'.length))
    expect(await length('ledger')).toBe(String('ledger-made-up-token'.length))
  })

  it('says a value it printed as its name, on either stream', async () => {
    const said = await run({ project: 'shop', command: 'echo "a $API_TOKEN"; env >&2' })
    expect(said.text).toContain('a $API_TOKEN')
    expect(said.text).not.toContain('made-up')
  })

  it('names them where it is asked for no command', async () => {
    const { text } = await run({ project: 'shop' })
    expect(text).toContain('API_TOKEN')
    expect(text).toContain('NODE_OPTIONS, which Tade does not set')
    expect(text).not.toContain('made-up')
  })

  it('says how one failed, and stops one at its time', async () => {
    expect(await run({ project: 'shop', command: 'echo no; exit 3' })).toEqual({
      text: 'no\nIt ended with code 3.',
      failed: true,
    })
    const late = await run({ project: 'shop', command: 'sleep 30', timeout: 0.2 })
    expect(late.failed).toBe(true)
    expect(late.text).toContain('It was stopped after 0.2 seconds.')
  })

  it('is refused for a project it may not hear of, in the words for one that is not there', async () => {
    const config = ConfigSchema.parse({
      orchestrator: { per_company: true },
      groups: { northwind: { company: true } },
      projects: { shop: { root: shop, group: 'northwind' }, ledger: { root: ledger } },
    })
    const mine = asked(config, 'northwind')
    expect((await mine({ project: 'shop', command: 'echo yes' })).text).toBe('yes')
    await expect(mine({ project: 'ledger', command: 'echo yes' })).rejects.toThrow(
      'there is no project called ledger',
    )
    await expect(mine({ project: 'nope', command: 'echo yes' })).rejects.toThrow(
      'there is no project called nope',
    )
    await expect(asked('it does not load')({ project: 'shop' })).rejects.toThrow('does not load')
  })
})
