import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { linking } from '../src/commands/links.ts'
import { run } from '../src/program.ts'

// `tade accounts add --endpoint`, and saying when each account is used, over a real workbench in
// this worker. Every name is made up, and nothing is asked of any server (`PI_OFFLINE`).

let saved: NodeJS.ProcessEnv
let home: string
beforeEach(() => {
  saved = { ...process.env }
  home = tmp('tade-cli-endpoint-')
  writeFileSync(join(home, 'config.yaml'), `projects:\n  shop: { root: ${mkrepo().root} }\n`)
})
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})

async function tade(...args: string[]) {
  Object.assign(process.env, { HOME: home, TADE_HOME: home, TADE_NO_GH: '1' })
  const out: string[] = []
  const err: string[] = []
  const code = await run(['node', 'tade', ...args, '-c', join(home, 'config.yaml')], {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  })
  return { code, out: out.join('\n'), err: err.join('\n') }
}
const file = () => parse(readFileSync(join(home, 'config.yaml'), 'utf8'))
const add = (...more: string[]) =>
  tade(
    'accounts',
    'add',
    'local',
    '--endpoint',
    'http://127.0.0.1:9/v1/chat/completions',
    '--model',
    'qwen3',
    ...more,
  )

describe('tade accounts add --endpoint', () => {
  it('writes the account, and that everything else stays where it was', async () => {
    const said = await add('--header', 'X-Team: made-up-value', '--header', 'X-Org: b')
    expect(said.code, said.err).toBe(0)
    expect(file().accounts.local).toMatchObject({
      kind: 'endpoint',
      endpoint: 'http://127.0.0.1:9/v1',
      model: 'qwen3',
      headers: { 'X-Team': 'made-up-value', 'X-Org': 'b' },
    })
    expect(file().workers.accounts.durable).toBe('default')
    expect(file().orchestrator.account).toBe('default')
    expect(said.out).toContain('stay on your own sign-in')
    expect(said.out).not.toContain('made-up-value')
    // Nor in what was written down of it.
    expect(readFileSync(join(home, 'events.jsonl'), 'utf8')).not.toContain('made-up-value')
  }, 60_000)

  it('refuses an address that is none, and headers without one, writing nothing', async () => {
    const bad = await tade('accounts', 'add', 'local', '--endpoint', 'somewhere')
    expect(bad.code).not.toBe(0)
    expect(bad.err).toContain('whole address')
    const none = await tade('accounts', 'add', 'local', '--header', 'X-A: b')
    expect(none.code).not.toBe(0)
    expect(none.err).toContain('--endpoint')
    expect(file().accounts).toBeUndefined()
  }, 60_000)

  it('changes one where it is, and no other kind', async () => {
    await add()
    const moved = await tade(
      'accounts',
      'endpoint',
      'local',
      'http://127.0.0.1:8/v1',
      '--model',
      'glm',
    )
    expect(moved.code, moved.err).toBe(0)
    expect(file().accounts.local).toMatchObject({ endpoint: 'http://127.0.0.1:8/v1', model: 'glm' })
    const not = await tade('accounts', 'endpoint', 'nobody', 'http://127.0.0.1:8/v1')
    expect(not.code).not.toBe(0)
  }, 60_000)
})

describe('saying when an account is used', () => {
  it('is the orchestrator’s own, and where it goes on', async () => {
    await add()
    const said = await tade('accounts', 'orchestrator', 'default', '--when-full', 'local')
    expect(said.code, said.err).toBe(0)
    expect(file().orchestrator).toMatchObject({ account: 'default', when_full: ['local'] })
    const none = await tade('accounts', 'orchestrator', '--no-when-full')
    expect(none.code, none.err).toBe(0)
    expect(file().orchestrator.when_full).toBeUndefined()
  }, 60_000)

  it('is a link’s', async () => {
    await add()
    const path = join(home, 'config.yaml')
    writeFileSync(
      path,
      readFileSync(path, 'utf8').replace(
        /shop: \{ (root: [^ ]+) \}/,
        'shop: { $1, links: [{ account: default }, { account: local, model: qwen3 }] }',
      ),
    )
    const listed = async () => {
      const out: string[] = []
      await run(['node', 'tade', 'links'], { out: (line) => out.push(line), err: () => {} })
      return out.join('\n')
    }
    expect(await listed()).toContain('never by itself: say when')
    const said: string[] = []
    const change = { do: 'when', project: 'shop', row: 2, when: 'full' } as const
    const io = { out: (line: string) => said.push(line), err: (line: string) => said.push(line) }
    await linking(io, () => {}, change, { interactive: true, ask: async () => true } as never)
    expect(file().projects.shop.links[1], said.join('\n')).toMatchObject({
      account: 'local',
      when: 'full',
    })
    expect(await listed()).toContain('when the plans before it are full')
  }, 60_000)
})
