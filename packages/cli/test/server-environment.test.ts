import { ExtensionHost } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { describe, expect, it } from 'vitest'
import { environmentExtension, setupPrompt } from '../src/server-environment.ts'

// The tools a server's orchestrator and agents propose an environment with.
// Proposing is all they do: the fake here records what it was handed.

type Proposed = { project: string; text: string; by: string; why: string }

function tools() {
  const proposed: Proposed[] = []
  return {
    proposed,
    tools: {
      async propose(project: string, text: string, meta: { by: string; why: string }) {
        proposed.push({ project, text, ...meta })
        return { id: `p-${proposed.length}aaaaaa` }
      },
    },
  }
}

extensionConformance(() => environmentExtension(tools().tools), {})

async function hosted(fake = tools()) {
  const host = await ExtensionHost.load({
    builtin: [environmentExtension(fake.tools)],
    config: { extensions: {}, projects: { demo: { root: '/nonexistent/demo' } } },
    home: '/nonexistent',
    env: {},
  })
  return { host, proposed: fake.proposed }
}

describe('proposing an environment', () => {
  it("is an agent's for its own project, by its task", async () => {
    const { host, proposed } = await hosted()
    const answer = await host.call(
      'environment_propose',
      { yaml: 'test: pnpm test\n', why: 'the tests passed in my box' },
      { caller: { kind: 'agent', task: 'demo/setup', project: 'demo', cwd: '/' } },
    )
    expect(proposed).toEqual([
      {
        project: 'demo',
        text: 'test: pnpm test\n',
        by: 'demo/setup',
        why: 'the tests passed in my box',
      },
    ])
    expect(answer.text).toContain('A person applies it')
  })

  it('is refused in words without a blueprint or a why', async () => {
    const { host, proposed } = await hosted()
    const caller = { caller: { kind: 'orchestrator' as const } }
    await expect(
      host.call('environment_propose', { project: 'demo', yaml: ' ', why: 'x' }, caller),
    ).rejects.toThrow(/YAML/)
    await expect(
      host.call('environment_propose', { project: 'demo', yaml: 'test: x', why: '' }, caller),
    ).rejects.toThrow(/why/)
    expect(proposed).toEqual([])
  })

  it('setting one up is the orchestrator’s alone', async () => {
    const { host } = await hosted()
    await expect(
      host.call(
        'environment_setup',
        { project: 'demo' },
        { caller: { kind: 'agent', task: 'demo/a', project: 'demo', cwd: '/' } },
      ),
    ).rejects.toThrow(/not offered to agents/)
    expect(setupPrompt('demo')).toContain('environment_propose')
    expect(setupPrompt('demo')).toContain('never apply')
  })
})
