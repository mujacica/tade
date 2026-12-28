import { delimiter } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  claudeHas,
  claudeRow,
  defaultOf,
  fakeClaude,
  OPUS_56,
  SONNET_55,
} from '../../../test/fixtures/fake-claude.ts'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { claudeModelOn } from '../src/claude-model.ts'

// The exact model something that starts `claude` itself is to ask for, off its account's own list.

const SONNET_56 = claudeRow('sonnet', 'claude-sonnet-5-6', 'Sonnet 5.6')
const LONG = claudeRow('sonnet[1m]', 'claude-sonnet-5-6[1m]', 'Sonnet 5.6 with 1M context')

// The account is asked for its list here, by a `claude` that is a script.
const { PI_OFFLINE } = process.env
beforeEach(() => {
  delete process.env.PI_OFFLINE
})
afterEach(() => {
  if (PI_OFFLINE !== undefined) process.env.PI_OFFLINE = PI_OFFLINE
})

function world(rows: readonly Record<string, unknown>[] | null) {
  const claude = fakeClaude()
  const folder = tmp('tade-model-account-')
  claudeHas(folder, 'team@example.com', rows)
  const home = tmp('tade-model-home-')
  const { accounts } = ConfigSchema.parse({ accounts: { team: { harness: 'durable', folder } } })
  const env = { PATH: `${claude.bin}${delimiter}${process.env.PATH}`, HOME: tmp('tade-model-own-') }
  const on = (said: string) => claudeModelOn({ home, accounts, account: 'team', said, env })
  return { on, folder }
}

describe('a Claude model on an account', () => {
  it('is the newest of a line that account has, by its id and never the alias', async () => {
    const one = world([defaultOf(OPUS_56), OPUS_56, SONNET_55, SONNET_56])
    expect(await one.on('sonnet')).toEqual({
      ok: true,
      id: 'claude-sonnet-5-6',
      ask: 'claude-sonnet-5-6',
    })
    expect(await one.on('claude-sonnet-5-5')).toMatchObject({ id: 'claude-sonnet-5-5' })
    expect(await one.on('claude-code/claude-sonnet-5-5')).toMatchObject({ id: 'claude-sonnet-5-5' })
    expect(await one.on('default')).toMatchObject({ id: 'claude-opus-5-6' })
  })

  it('is asked for by the route the account gave it', async () => {
    expect(await world([LONG]).on('sonnet')).toEqual({
      ok: true,
      id: 'claude-sonnet-5-6',
      ask: 'claude-sonnet-5-6[1m]',
    })
  })

  it('is refused where the account has none like it, with what it has', async () => {
    const found = await world([OPUS_56]).on('sonnet')
    expect(found.ok === false && found.why).toMatch(
      /^team does not have sonnet\. It has .*Opus 5\.6/,
    )
  })

  it('is refused by a line nobody can place, where the list was never read', async () => {
    const one = world(null)
    const found = await one.on('sonnet')
    expect(found.ok === false && found.why).toContain('never read')
    // Written out whole, nothing says it is wrong.
    expect(await one.on('claude-sonnet-5-5')).toMatchObject({ ok: true, ask: 'claude-sonnet-5-5' })
  })
})
