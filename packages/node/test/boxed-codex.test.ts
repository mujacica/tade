import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PLACEHOLDER, ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { afterAll, describe, expect, it } from 'vitest'
import { fakeOpenAi } from '../../egress/test/fakes/openai.ts'
import { BOXED_HARNESSES, type BoxedHarness, boxedHarness, codexHome } from '../src/harnesses.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'
import { canSupervise } from '../src/supervised.ts'

// Codex in a box (design §7.3) on an OpenAI key: its home under the box's
// folder, its model at the proxy's OpenAI route by a provider of its own in
// that home's `config.toml`, and the placeholder for a key, which the proxy
// strips and replaces outside the box. The `codex` here is a fake that does
// what the real one does with that configuration — reads its home's config,
// and calls the Responses API at the provider's base URL with the key its
// `env_key` names — against a stand-in for OpenAI. Never a real key, account
// or provider.

const dir = mkdtempSync(join(tmpdir(), 'tade-boxed-codex-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const KEY = 'sk-proj-FAKE-boxed-codex'

const CODEX = join(dir, 'codex')
writeFileSync(
  CODEX,
  [
    `#!${process.execPath}`,
    "const fs = require('node:fs')",
    "const http = require('node:http')",
    'const home = process.env.CODEX_HOME',
    "const config = fs.readFileSync(home + '/config.toml', 'utf8')",
    'const provider = /^model_provider = "([^"]+)"/m.exec(config)[1]',
    "const at = config.indexOf('[model_providers.' + provider + ']')",
    'const base = /base_url = "([^"]+)"/.exec(config.slice(at))[1]',
    'const keyName = /env_key = "([^"]+)"/.exec(config.slice(at))[1]',
    "const body = JSON.stringify({ model: 'gpt-5.5', input: 'say ok', stream: true })",
    "const req = http.request(base + '/responses', {",
    "  method: 'POST',",
    "  headers: { authorization: 'Bearer ' + process.env[keyName], 'content-type': 'application/json' },",
    '}, (res) => {',
    "  let got = ''",
    "  res.on('data', (d) => (got += d))",
    "  res.on('end', () => {",
    "    console.log('home=' + home)",
    "    console.log('key=' + process.env[keyName] + ' codex-key=' + process.env.CODEX_API_KEY)",
    "    console.log('answered ' + res.statusCode + (got.includes('response.completed') ? ' completed' : ''))",
    '    setInterval(() => {}, 1000)',
    '  })',
    '})',
    "req.on('error', (e) => console.log('failed ' + e.message))",
    'req.end(body)',
    '',
  ].join('\n'),
)
chmodSync(CODEX, 0o755)

const codex = BOXED_HARNESSES.codex as BoxedHarness
const HARNESSES: Record<string, BoxedHarness> = {
  ...BOXED_HARNESSES,
  codex: { ...codex, adapter: (at) => codex.adapter({ ...at, bin: CODEX }) },
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

describe('Codex in a box', () => {
  it('runs on the OpenAI key route only, and says why where it cannot', () => {
    expect(boxedHarness('codex', 'openai').routes).toEqual(['openai'])
    expect(() => boxedHarness('codex', 'anthropic')).toThrow(
      'codex cannot run on the anthropic route: Codex runs on an OpenAI key',
    )
  })

  it('is told the proxy’s route as a provider of its own, and nothing of a key', () => {
    const config = codex.files({ kind: 'openai' }, 'http://127.0.0.1:4100')['codex/config.toml']
    expect(config).toContain('model_provider = "tade"')
    expect(config).toContain('[model_providers.tade]')
    expect(config).toContain('base_url = "http://127.0.0.1:4100/openai/v1"')
    expect(config).toContain('env_key = "OPENAI_API_KEY"')
    expect(config).toContain('wire_api = "responses"')
    expect(config).not.toContain(KEY)
  })

  it('reaches its model through the node’s proxy, which puts the key on outside the box', async () => {
    const model = await fakeOpenAi({ key: KEY })
    const home = join(dir, 'node')
    const node = await NodeAgent.open({
      home,
      name: 'boxed-codex',
      provider: 'none',
      secret: (name) => (name === 'openai' ? KEY : undefined),
      routes: withUpstreams(ROUTES, { openai: model.url }),
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
      harnesses: HARNESSES,
    })
    const box = `codex-${process.pid}`
    let shown = ''
    try {
      const ask = nodeHandler(node, () => undefined).ask
      await ask('start', {
        box,
        task: 'tade/codex',
        person: null,
        harness: 'codex',
        route: 'openai',
      })
      await ask('launch', { box, lane: 'tade/codex/agent', prompt: 'say ok', cols: 120, rows: 40 })
      node.attach(
        'tade/codex/agent',
        'watch',
        (data) => (shown += new TextDecoder().decode(data)),
        () => {},
      )
      await expect.poll(() => shown, { timeout: 20_000 }).toContain('answered')
      expect(shown).toContain('answered 200 completed')
      // Its home is the box's, under the folder the node reads its threads in.
      const folder = canSupervise(home, box)
      expect(shown).toContain(`home=${codexHome(folder)}`)
      expect(readFileSync(join(codexHome(folder), 'config.toml'), 'utf8')).not.toContain(KEY)
      // In the box: the placeholder, never the key.
      expect(shown).toContain(`key=${PLACEHOLDER} codex-key=${PLACEHOLDER}`)
      expect(shown).not.toContain(KEY)
      // Outside it: the key, on the one call it made.
      expect(model.heard.map((one) => one.path)).toEqual(['/v1/responses'])
      expect(model.heard[0]?.headers.authorization).toBe(`Bearer ${KEY}`)
      // And the proxy wrote what it cost, as Codex's on OpenAI.
      await expect.poll(() => node.read(['usage'])).toHaveLength(1)
      const [usage] = await node.read(['usage'])
      expect(usage).toMatchObject({
        task: 'tade/codex',
        detail: { provider: 'openai', harness: 'codex' },
      })
    } catch (cause) {
      ;(cause as Error).message += `\n--- its screen ---\n${shown.slice(-4000)}`
      throw cause
    } finally {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
      await model.close()
    }
  }, 60_000)
})
