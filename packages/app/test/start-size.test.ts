import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { startSizes } from '../src/start-size-route.ts'

const config = ConfigSchema.parse({
  workers: {
    default: 'deep',
    sizes: { small: { model: 'flash', thinking: 'low' }, medium: 'sol' },
    routes: {
      flash: { harness: 'durable', provider: 'mistral', model: 'mistral-flash' },
      sol: { harness: 'durable', model: 'openrouter/openai/sol' },
      deep: { harness: 'durable', provider: 'anthropic', model: 'opus' },
    },
  },
  projects: {
    pinned: { root: '/pinned', worker: 'deep' },
    linked: {
      root: '/linked',
      links: [
        { account: 'default', model: 'opus', for: ['large'] },
        { account: 'default', model: 'sonnet', when: 'full' },
      ],
    },
  },
})

describe('what a start size will run on', () => {
  it('shows a model for every size, falling back to the launch route when unset', () => {
    expect(startSizes(config, { project: 'app', role: 'act' })).toEqual([
      { size: 'small', model: 'mistral/mistral-flash' },
      { size: 'medium', model: 'openrouter/openai/sol' },
      { size: 'large', model: 'anthropic/opus' },
    ])
  })

  it('does not promise cheaper models when the project pins a route', () => {
    expect(startSizes(config, { project: 'pinned', role: 'act' }).map((one) => one.model)).toEqual([
      'anthropic/opus',
      'anthropic/opus',
      'anthropic/opus',
    ])
  })

  it('shows a linked project’s links in the order they are tried, and no route', () => {
    const own = 'your own sign-in'
    expect(startSizes(config, { project: 'linked', role: 'act' }).map((one) => one.model)).toEqual([
      `${own} · sonnet`,
      `${own} · sonnet`,
      `${own} · opus, then ${own} · sonnet when the plans before it are full`,
    ])
  })
})
