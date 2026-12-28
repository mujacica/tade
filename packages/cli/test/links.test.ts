import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

// `tade links`, as the binary, with nobody at the terminal: it says what a change would stop and
// saves nothing, because the press that saves it is a person's.

describe('tade links', () => {
  let home: string
  const tade = (...args: string[]): Promise<{ code: number | null; out: string; err: string }> =>
    new Promise((resolve) => {
      const env = { ...process.env, TADE_HOME: home, HOME: home, TADE_NO_GH: '1' }
      const child = spawn(process.execPath, [bin, ...args], { env })
      let out = ''
      let err = ''
      child.stdout.setEncoding('utf8').on('data', (d: string) => {
        out += d
      })
      child.stderr.setEncoding('utf8').on('data', (d: string) => {
        err += d
      })
      child.on('exit', (code) => resolve({ code, out, err }))
    })
  const file = () => readFileSync(join(home, 'config.yaml'), 'utf8')

  beforeEach(() => {
    home = tmp('tade-cli-links-')
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'accounts:',
        '  northwind: { harness: durable }',
        '  spare: { harness: durable, every_project: true }',
        'projects:',
        '  ledger: { root: /src/ledger, links: [{ account: northwind }] }',
        '  tides: { root: /src/tides }',
        '',
      ].join('\n'),
    )
  })

  it('lists each project’s accounts, and which may see every project', async () => {
    const said = JSON.parse((await tade('links', '--json')).out)
    expect(said).toEqual({
      projects: [
        { project: 'ledger', links: ['northwind'] },
        { project: 'tides', links: null },
      ],
      everyProject: ['spare'],
    })
    expect((await tade('links')).out).toContain('may see every project: spare')
  })

  it('says what a change means and saves nothing with nobody there to press', async () => {
    const before = file()
    for (const args of [
      ['links', 'add', 'tides', 'spare'],
      ['links', 'clear', 'ledger'],
      ['accounts', 'every-project', 'northwind', 'on'],
    ]) {
      const ran = await tade(...args)
      expect(ran.out, args.join(' ')).toMatch(/stops because of it/)
      expect(ran.err).toContain('Nothing was saved')
    }
    expect(file()).toBe(before)
  }, 60_000)
})
