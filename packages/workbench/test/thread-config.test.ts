import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Workbench } from '../src/workbench.ts'

// A channel's config outlives the channel only as something to unset. At open,
// beside every other config warning, Tade says which answers it is reading past.

let client: Workbench | null = null
afterEach(async () => {
  await client?.close()
  client = null
})

describe('channel config at open', () => {
  it('says which channel settings are ignored because their channel is not here', async () => {
    const home = tmp('tade-thread-config-')
    client = await Workbench.open({ home })
    await client.log.append({
      type: 'place_made',
      detail: { place: 'channel:keep', name: 'Keep', said: 'make Keep', by: 'you' },
    })
    await client.close()
    client = null
    writeFileSync(
      join(home, 'config.yaml'),
      'channels:\n  keep:\n    model: small\n  gone:\n    model: small\n',
    )

    client = await Workbench.open({ home })
    const warnings = await client.events({ types: ['warning'] })
    const said = warnings.map((one) => String(one.detail.message))

    expect(said).toContain('config.yaml: channels.gone is ignored: #gone is gone or was never made')
    expect(said.some((one) => one.includes('channels.keep'))).toBe(false)
  })
})
