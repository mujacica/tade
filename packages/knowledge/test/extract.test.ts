import { describe, expect, it } from 'vitest'
import { extract, langOf, normalisePath } from '../src/extract.ts'

/** A template placeholder, spelt so the linter does not take it for a mistake. */
const dollar = (text: string) => text.replaceAll('@{', '${')

describe('what a file says about its neighbours', () => {
  it('reads symbols and imports with the line each was on', () => {
    const facts = extract(
      'src/a.ts',
      "import { x } from './x'\nexport async function foo() {}\nexport class Bar {}\nexport interface Baz {}\nexport const LIMIT = 3\nconst lazy = await import('./lazy')\n",
    )
    expect(facts.symbols).toEqual([
      { name: 'foo', kind: 'function', line: 2 },
      { name: 'Bar', kind: 'class', line: 3 },
      { name: 'Baz', kind: 'interface', line: 4 },
      { name: 'LIMIT', kind: 'const', line: 5 },
    ])
    expect(facts.imports).toEqual([
      { spec: './x', line: 1 },
      { spec: './lazy', line: 6 },
    ])
  })

  it('reads python, go and rust the same way', () => {
    expect(
      extract(
        'a.py',
        'import os\nfrom a.b import c\nclass K:\n    def m(self):\n        pass\ndef f():\n    pass\n',
      ),
    ).toMatchObject({
      imports: [{ spec: 'os' }, { spec: 'a.b' }],
      symbols: [
        { name: 'K', kind: 'class' },
        { name: 'm', kind: 'method' },
        { name: 'f', kind: 'function' },
      ],
    })
    const go = extract(
      'a.go',
      'import (\n\t"fmt"\n\tx "a/b"\n)\nfunc Do() {}\nfunc (s *S) Run() {}\ntype S struct {}\n',
    )
    expect(go.imports.map((i) => i.spec)).toEqual(['fmt', 'a/b'])
    expect(go.symbols.map((s) => `${s.kind}:${s.name}`)).toEqual([
      'function:Do',
      'method:Run',
      'struct:S',
    ])
    expect(extract('a.rs', 'use std::io;\npub async fn go() {}\npub struct T;\n')).toMatchObject({
      imports: [{ spec: 'std::io' }],
      symbols: [{ name: 'go' }, { name: 'T', kind: 'struct' }],
    })
  })

  it('says nothing of a file it does not read, one too big, or a binary', () => {
    expect(langOf('image.png')).toBeNull()
    expect(extract('image.png', 'function x() {}')).toEqual({
      symbols: [],
      imports: [],
      signals: [],
    })
    expect(extract('a.ts', `export function x() {}\0`).symbols).toEqual([])
    expect(extract('a.ts', `${' '.repeat(600 * 1024)}export function x() {}`).symbols).toEqual([])
  })
})

describe('the signals that tie one repository to another', () => {
  it('reads what a manifest publishes and what it depends on', () => {
    const signals = extract(
      'package.json',
      '{\n  "name": "@acme/ledger",\n  "dependencies": { "left-pad": "1" }\n}',
    ).signals
    expect(signals).toContainEqual({
      kind: 'package',
      key: 'npm:@acme/ledger',
      role: 'provides',
      line: 2,
    })
    expect(signals).toContainEqual({ kind: 'package', key: 'npm:left-pad', role: 'uses', line: 3 })
  })

  it('does not publish a private package, and does not choke on a manifest that is not JSON', () => {
    expect(extract('package.json', '{"name":"x","private":true}').signals).toEqual([])
    expect(extract('package.json', '{ nope').signals).toEqual([])
  })

  it('reads go modules and python requirements', () => {
    const go = extract(
      'go.mod',
      'module github.com/acme/ledger\n\nrequire (\n\tgithub.com/acme/util v1.2.3\n)\n',
    ).signals
    expect(go).toContainEqual({
      kind: 'package',
      key: 'go:github.com/acme/ledger',
      role: 'provides',
      line: 1,
    })
    expect(go).toContainEqual({
      kind: 'package',
      key: 'go:github.com/acme/util',
      role: 'uses',
      line: 4,
    })
    expect(
      extract('requirements.txt', 'Acme_Ledger==1.0\n# no\nrequests>=2\n').signals.map(
        (s) => s.key,
      ),
    ).toEqual(['py:acme-ledger', 'py:requests'])
  })

  it('matches a route declared with a route called, whatever the host and the parameter are called', () => {
    const served = extract(
      's.ts',
      "app.get('/ledger/entries/:id', handler)\napp.get('/health', ok)\n",
    ).signals
    expect(served).toEqual([{ kind: 'route', key: '/ledger/entries/*', role: 'provides', line: 1 }])
    const called = extract(
      'c.ts',
      dollar('const r = await fetch(`http://ledger.internal/ledger/entries/@{id}?x=1`)\n'),
    ).signals
    expect(called).toEqual([{ kind: 'route', key: '/ledger/entries/*', role: 'uses', line: 1 }])
  })

  it('normalises a path, and refuses one too general to mean anything', () => {
    expect(normalisePath(dollar('https://x.io/api/users/@{id}?a=1'))).toBe('/api/users/*')
    expect(normalisePath(dollar('@{BASE}/ledger/entries'))).toBe('/ledger/entries')
    expect(normalisePath('/api/{id}/items')).toBe('/api/*/items')
    expect(normalisePath('/')).toBeNull()
    expect(normalisePath('/health')).toBeNull()
    expect(normalisePath('/health/:id')).toBeNull()
    expect(normalisePath('/a')).toBeNull()
    expect(normalisePath('no-slash')).toBeNull()
  })

  it('reads services, topics, variables, tables and images', () => {
    expect(extract('a.proto', 'service Ledger {\n}\n').signals).toEqual([
      { kind: 'grpc', key: 'Ledger', role: 'shares', line: 1 },
    ])
    expect(
      extract('a.go', 'pb.RegisterLedgerServer(s, x)\nc := pb.NewLedgerClient(conn)\n').signals,
    ).toEqual([
      { kind: 'grpc', key: 'Ledger', role: 'provides', line: 1 },
      { kind: 'grpc', key: 'Ledger', role: 'uses', line: 2 },
    ])
    expect(
      extract('a.ts', "bus.publish('orders.created', e)\nbus.subscribe('orders.created', h)\n")
        .signals,
    ).toEqual([
      { kind: 'topic', key: 'orders.created', role: 'provides', line: 1 },
      { kind: 'topic', key: 'orders.created', role: 'uses', line: 2 },
    ])
    const env = extract(
      'a.ts',
      'process.env.LEDGER_URL\nprocess.env.NODE_ENV\nprocess.env.PORT\nprocess.env["PAY_KEY"]\n',
    ).signals
    expect(env.map((s) => s.key)).toEqual(['LEDGER_URL', 'PAY_KEY'])
    const sql = extract(
      'm.sql',
      'CREATE TABLE IF NOT EXISTS entries (id int);\nselect * from accounts join entries on 1;\n',
    ).signals
    expect(sql).toContainEqual({ kind: 'table', key: 'entries', role: 'provides', line: 1 })
    expect(sql).toContainEqual({ kind: 'table', key: 'accounts', role: 'uses', line: 2 })
    const docker = extract(
      'Dockerfile',
      'FROM node:22 AS build\nFROM build\nFROM scratch\nFROM ghcr.io/acme/base:1\n',
    ).signals
    expect(docker.map((s) => s.key)).toEqual(['node', 'ghcr.io/acme/base'])
    const ci = extract(
      '.github/workflows/x.yml',
      'steps:\n  - run: docker build -t ghcr.io/acme/ledger:latest .\n',
    ).signals
    expect(ci).toEqual([{ kind: 'image', key: 'ghcr.io/acme/ledger', role: 'provides', line: 2 }])
  })
})
