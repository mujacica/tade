import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import type { Integration } from '@tade/integrations-core'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { followIntegrationKeys, integrationsAt, remake } from '../src/integrations-live.ts'
import { Server } from '../src/server.ts'
import { Surfaces } from '../src/surfaces.ts'

// An integration's keys changed on the desk: it is made again and held in
// place of the one it had, with nothing started again (`integrations-live.ts`,
// `Surfaces.replace`). Against the scripted platform and fake holders; never a
// real Slack, Linear or Jira.

const open: Array<{ close(): Promise<void> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

/** What a holder was handed, in order: a name and the integration, or null for taken away. */
function holder() {
  const got: Array<[string, Integration | null]> = []
  return {
    got,
    replace: async (name: string, one: Integration | null) => void got.push([name, one]),
  }
}

describe('which integration a changed key is read by', () => {
  it('is said for every key the server makes one from, and none for anybody else’s', () => {
    expect(integrationsAt('extensions.intake.slack_token')).toEqual(['slack'])
    expect(integrationsAt('extensions.intake.slack_app_token')).toEqual(['slack'])
    expect(integrationsAt('extensions.intake.slack.reactions.working')).toEqual(['slack'])
    expect(integrationsAt('extensions.intake.linear_agent_client_secret')).toEqual(['linear'])
    expect(integrationsAt('extensions.intake.jira_api_token')).toEqual(['jira'])
    // A webhook's secret is read by the door at every delivery, so nothing is made again for it.
    expect(integrationsAt('extensions.intake.slack_signing_secret')).toEqual([])
    expect(integrationsAt('extensions.jev.key')).toEqual([])
  })
})

describe('an integration made again from the config as it is now', () => {
  it('is made with the kept key, taken away when it is gone, and what half its keys lack is said', async () => {
    const home = tmp('tade-integrations-live-')
    const configPath = join(home, 'config.yaml')
    const said: string[] = []
    const held = holder()
    const opts = {
      configPath,
      env: {},
      holder: held,
      subscribe: () => () => {},
      said: (one: string) => said.push(one),
    }

    writeFileSync(configPath, 'extensions:\n  intake:\n    slack_token: xoxb-1111-2222-FAKEFAKE\n')
    await remake('slack', opts)
    expect(held.got.map(([name, one]) => [name, one?.name ?? null])).toEqual([['slack', 'slack']])
    expect(said.at(-1)).toBe('slack: its keys changed, so it was made again. Nothing restarted.')

    writeFileSync(configPath, 'extensions: {}\n')
    await remake('slack', opts)
    expect(held.got.at(-1)).toEqual(['slack', null])
    expect(said.at(-1)).toBe('slack: its keys are gone, so it is no longer held.')

    writeFileSync(
      configPath,
      'extensions:\n  intake:\n    linear_agent_client_id: abcdefabcdefabcdef\n',
    )
    await remake('linear', opts)
    expect(held.got.at(-1)).toEqual(['linear', null])
    expect(said.at(-1)).toMatch(/^linear was not started: Linear’s app needs both/)
  })

  it('follows the journal’s config_changed, and only for a key it reads', async () => {
    const home = tmp('tade-integrations-live-')
    const configPath = join(home, 'config.yaml')
    writeFileSync(configPath, 'extensions:\n  intake:\n    slack_token: xoxb-1111-2222-FAKEFAKE\n')
    let listener: ((event: TadeEvent) => void) | null = null
    const held = holder()
    const said: string[] = []
    const stop = followIntegrationKeys({
      configPath,
      env: {},
      holder: held,
      subscribe: (one) => {
        listener = one
        return () => {
          listener = null
        }
      },
      said: (one) => said.push(one),
    })
    const changed = (path: string) =>
      listener?.({ type: 'config_changed', detail: { path, by: 'desk' } } as unknown as TadeEvent)
    changed('extensions.jev.key')
    changed('extensions.intake.slack_token')
    // Made again one at a time, in the order the keys moved.
    for (let i = 0; i < 50 && held.got.length === 0; i++)
      await new Promise((done) => setTimeout(done, 5))
    expect(held.got.map(([name]) => name)).toEqual(['slack'])
    stop()
    expect(listener).toBeNull()
  })
})

describe('the server’s surfaces, given another of an integration', () => {
  it('let the old one go, close its connection, and hear on the new one', async () => {
    const s = await Server.open({
      home: tmp('tade-integrations-replace-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
    })
    open.push(s)
    const surfaces = new Surfaces({
      append: (input) => s.append(input),
      subscribe: (listener, types) => s.journal.subscribe(listener, { types: [...types] }),
      conversations: s.conversations,
      turns: s.turns,
      act: async () => ({ outcome: null, again: false, refused: 'not in this test' }),
      was: () => null,
      people: () => s.users,
      doings: () => () => {},
      lines: (types, task) => s.journal.range({ where: { types, task }, order: 'asc', limit: 100 }),
      origin: () => null,
      trouble: () => {},
    })
    surfaces.start()
    open.push(surfaces)
    const before = new ScriptedIntegration()
    await surfaces.add(before)
    expect(before.calls).toContain('connect')
    // Holding a second of the same name is refused: only `replace` takes one's place.
    await expect(surfaces.add(new ScriptedIntegration())).rejects.toThrow('already holds')

    // What the old one listens with, as the platform sees it.
    const listening = (one: ScriptedIntegration) =>
      (one as unknown as { hearing: Set<unknown> }).hearing.size
    expect(listening(before)).toBe(1)
    const after = new ScriptedIntegration()
    await surfaces.replace('scripted', after)
    // Closed before the new one connected: two sockets never hear one workspace.
    expect(listening(before)).toBe(0)
    expect(after.calls).toContain('connect')
    expect(listening(after)).toBe(1)
    expect(surfaces.holding()).toEqual(['scripted'])
    // Its keys gone: let go, and nothing of that name is held.
    await surfaces.replace('scripted', null)
    expect(surfaces.holding()).toEqual([])
  })
})
