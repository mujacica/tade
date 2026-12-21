import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { askStartCredential } from '../src/start-credential.ts'

it('distinguishes missing, unreadable and present OpenRouter auth without reaching a provider', async () => {
  const cwd = tmp('tade-start-credential-')
  const env = { PATH: process.env.PATH, HOME: cwd, PI_CODING_AGENT_DIR: cwd, PI_OFFLINE: '1' }
  const auth = join(cwd, 'auth.json')
  const check = () =>
    askStartCredential({ provider: 'openrouter', modelId: 'vendor/small' }, auth, env, {}, cwd)
  expect(await check()).toEqual({
    kind: 'blocked',
    because: 'openrouter has no credential for the selected route',
  })
  writeFileSync(auth, '{broken', { mode: 0o600 })
  expect(await check()).toEqual({
    kind: 'blocked',
    because: 'could not verify the credential for openrouter',
  })
  writeFileSync(
    auth,
    JSON.stringify({ openrouter: { type: 'api_key', key: 'fake-selected-test-key' } }),
    { mode: 0o600 },
  )
  expect(await check()).toEqual({ kind: 'ready', unknownQuota: true })
}, 15_000)
