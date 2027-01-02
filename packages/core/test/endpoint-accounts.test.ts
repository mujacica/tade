import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  type Config,
  credentialAt,
  ENDPOINT,
  endpointAccount,
  endpointAt,
  endpointRefused,
  headersIn,
  mayBeSent,
  parseConfig,
  providerOf,
  settingReach,
} from '../src/index.ts'

// An account that is an OpenAI-compatible server of the person's own (`accounts.<name>.kind:
// endpoint`): what may be written of one, and what is read back. Every name and key is made up.

const KEY = 'sk-made-up-9876'

function config(text: string): Config {
  const read = parseConfig(text)
  if (!read.ok) throw new Error(read.issues.map((one) => `${one.path}: ${one.message}`).join('\n'))
  return read.config
}
const issue = (text: string) => {
  const read = parseConfig(text)
  return read.ok ? null : read.issues[0]
}
const account = (more: string) =>
  `accounts:\n  local: { harness: durable, kind: endpoint${more === '' ? '' : `, ${more}`} }\n`

describe('an endpoint account in the config', () => {
  it('is its address, its key, its headers and its models', () => {
    const read = config(
      account(
        `endpoint: 'https://llm.example.com/v1/', key: ${KEY}, headers: { X-Team: a }, model: qwen3, models: [qwen3, glm-5]`,
      ),
    )
    expect(read.accounts.local).toMatchObject({
      kind: ENDPOINT,
      key: KEY,
      headers: { 'X-Team': 'a' },
      model: 'qwen3',
      models: ['qwen3', 'glm-5'],
    })
    expect(providerOf(read.accounts.local as never)).toBe(ENDPOINT)
  })

  it('needs an address that is one, and says which key is wrong', () => {
    expect(issue(account(''))?.path).toBe('accounts.local.endpoint')
    expect(issue(account('endpoint: llm.example.com'))?.path).toBe('accounts.local.endpoint')
    expect(issue(account("endpoint: 'https://me:pw@llm.example.com/v1'"))?.message).toContain(
      'no name or password',
    )
    expect(issue(account("endpoint: 'https://a.example/v1', headers: { Host: b }"))?.path).toMatch(
      /^accounts\.local\.headers/,
    )
  })

  it('takes none of what is only an endpoint’s on another kind of account', () => {
    for (const more of ["endpoint: 'https://a.example/v1'", 'headers: { X-A: b }', 'model: qwen3'])
      expect(issue(`accounts:\n  work: { harness: durable, ${more} }\n`)?.path).toMatch(
        /^accounts\.work\./,
      )
  })

  it('has a key and headers no words reach, nor its address', () => {
    for (const path of ['accounts.local.key', 'accounts.local.headers', 'accounts.local.headers.X'])
      expect(credentialAt(path), path).toBe(true)
    expect(settingReach('accounts.local.endpoint').reach).toBe('never')
  })

  it('carries only the projects that link it, once any does', () => {
    const read = config(
      `${account("endpoint: 'https://a.example/v1'")}projects:\n  shop: { root: /s, links: [{ account: local }] }\n  tides: { root: /t, links: [{ account: default }] }\n`,
    )
    expect(mayBeSent(read, 'shop', 'local')).toBe(true)
    expect(mayBeSent(read, 'tides', 'local')).toBe(false)
  })
})

describe('what somebody types', () => {
  it('is kept as where the calls go from, whatever call’s path was pasted', () => {
    for (const said of [
      'https://a.example/v1',
      'https://a.example/v1/',
      'https://a.example/v1/chat/completions',
      'https://a.example/v1/models/',
    ])
      expect(endpointAt(said)).toBe('https://a.example/v1')
    expect(endpointRefused('http://localhost:11434/v1')).toBeNull()
    expect(endpointRefused('ftp://a.example')).toContain('https://')
    expect(endpointRefused('https://a.example/v1?key=x')).toContain('ends at its path')
  })

  it('is a header a line, refused without repeating a value', () => {
    expect(headersIn(['X-Team: a: b', '', 'Authorization: Basic x'])).toEqual({
      'X-Team': 'a: b',
      Authorization: 'Basic x',
    })
    for (const lines of [
      [KEY],
      [`Host: ${KEY}`],
      [`X-A: ${KEY}`, `x-a: ${KEY}`],
      [`X-A: ${KEY}é\u0000`],
    ]) {
      const why = (() => {
        try {
          headersIn(lines)
          return ''
        } catch (err) {
          return (err as Error).message
        }
      })()
      expect(why, lines.join()).not.toBe('')
      expect(why).not.toContain(KEY)
    }
  })
})

describe('reading one to send with', () => {
  it('is what the file says now, and words where it cannot', () => {
    const home = tmp('tade-endpoint-read-')
    expect(() => endpointAccount(home, 'local')).toThrow('could not be read')
    const write = (text: string) => writeFileSync(join(home, 'config.yaml'), text)
    write(account(`endpoint: 'https://a.example/v1', key: ${KEY}`))
    expect(endpointAccount(home, 'local')).toEqual({
      endpoint: 'https://a.example/v1',
      headers: {},
      key: KEY,
      model: null,
      models: [],
    })
    write(account("endpoint: 'https://b.example/v1'"))
    expect(endpointAccount(home, 'local')).toMatchObject({
      endpoint: 'https://b.example/v1',
      key: null,
    })
    write('accounts: {}\n')
    expect(() => endpointAccount(home, 'local')).toThrow('no custom endpoint here any more')
    write(account(`key: ${KEY}`))
    const why = (() => {
      try {
        endpointAccount(home, 'local')
      } catch (err) {
        return (err as Error).message
      }
    })()
    expect(why).toContain('does not load')
    expect(why).not.toContain(KEY)
  })
})
