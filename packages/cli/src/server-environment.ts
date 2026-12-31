import type { ExtensionWorkbench, TadeExtension, ToolContext } from '@tade/extensions-core'

// The tools a Tade Server's orchestrator and agents propose a project's
// environment with (design §14.2): `environment_propose` writes a blueprint
// for a person to apply — never applies one — and `environment_setup` puts an
// agent to work out what a project's environment is. A server's, handed to its
// held Tade through `also` as intake is: a local Tade builds no environments.
//
// **Proposing is all either may do.** What is applied is a person's press,
// from their desk signed in with their passkey (the desk's Setup), so a blueprint an
// agent read out of a README somebody else wrote never runs unasked.

export interface EnvironmentTools {
  /** A blueprint proposed for `project` (`Environments.propose`): its id; thrown, in words, where it is not one. */
  propose(project: string, text: string, meta: { by: string; why: string }): Promise<{ id: string }>
}

/** What an agent put to work on a project's environment is told. */
export function setupPrompt(project: string): string {
  return [
    `Work out ${project}'s environment: what a fresh box needs installed before its tests can run, and the line that runs them.`,
    'Read how the project installs and tests itself — its README, its CI workflows, its lockfiles — and try each line in your box until the tests pass.',
    'Then propose it with environment_propose: a blueprint in YAML with `install` (lines run once, in the checkout), `test` (the line that proves it),',
    '`keys` (the lockfiles whose change makes it a new environment), and `egress` (each `host:port` the install has to reach, such as registry.npmjs.org:443).',
    'You never apply it: a person does. Say in `why` what you tried and what passed. If the tests cannot pass in a box, say so rather than weakening the test line.',
  ].join('\n')
}

/**
 * An agent put to work out `project`'s environment and propose it: the task
 * it started. The orchestrator's tool and the desk's Setup both start it here.
 */
export async function environmentSetupStart(
  tade: Pick<ExtensionWorkbench, 'startAgent'>,
  project: string,
  by: string,
): Promise<string> {
  const started = await tade.startAgent({
    project,
    title: `Work out ${project}'s environment`,
    prompt: setupPrompt(project),
    by,
  })
  return started.task
}

/** Whose a proposal is: the agent's task, or the orchestrator. */
const byOf = (ctx: ToolContext) => (ctx.caller.kind === 'agent' ? ctx.caller.task : ctx.caller.kind)

export function environmentExtension(tools: EnvironmentTools): TadeExtension {
  return {
    name: 'environment',
    title: 'Environments',
    description:
      "Propose what a project's agents' boxes are made from — install and test lines — for a person to apply.",
    summary: 'Sets up agents’ machines',
    icon: 'package',
    workflow: [
      'An agent works out how a project installs and tests itself, and proposes it',
      'You apply it on the desk; the server builds it and runs its tests once',
      'Every agent on the project then starts in a box with it all installed',
    ],
    tools: [
      {
        name: 'environment_propose',
        description:
          "Propose a project's environment (tade.env.yaml) for a person to apply: `install` lines, the `test` line that proves it, `keys` (lockfiles) and `egress` (host:port the install reaches). Never applies it; refused in words where it is not a blueprint or says nothing new.",
        for: ['orchestrator', 'agent'],
        parameters: {
          type: 'object',
          properties: {
            project: {
              type: 'string',
              description: 'the project, by name; yours where you are an agent',
            },
            yaml: { type: 'string', description: 'the blueprint, as YAML' },
            why: {
              type: 'string',
              description: 'what you tried and what passed, for the person who applies it',
            },
          },
          required: ['yaml', 'why'],
        },
        async run(input, ctx) {
          const project =
            typeof input.project === 'string' && input.project !== ''
              ? ctx.project(input.project).name
              : ctx.caller.kind === 'agent'
                ? ctx.caller.project
                : ctx.project(null).name
          const yaml = typeof input.yaml === 'string' ? input.yaml : ''
          const why = typeof input.why === 'string' ? input.why : ''
          if (yaml.trim() === '') throw new Error('say the blueprint, as YAML')
          if (why.trim() === '') throw new Error('say why: what you tried and what passed')
          const made = await tools.propose(project, yaml, { by: byOf(ctx), why })
          return {
            text: `Proposed ${project}'s environment (${made.id}). A person applies it on the desk; until then its agents start in a plain box.`,
            data: { id: made.id },
          }
        },
      },
      {
        name: 'environment_setup',
        description:
          "Put an agent to work out a project's environment and propose it (it never applies it). Use when a project has none, or its build failed and needs another look.",
        for: ['orchestrator'],
        parameters: {
          type: 'object',
          properties: { project: { type: 'string', description: 'the project, by name' } },
          required: ['project'],
        },
        async run(input, ctx) {
          if (!ctx.tade) throw new Error('there is no Tade running to put an agent to work')
          const project = ctx.project(typeof input.project === 'string' ? input.project : null).name
          const task = await environmentSetupStart(ctx.tade, project, 'orchestrator')
          return { text: `Started ${task} to work out ${project}'s environment and propose it.` }
        },
      },
    ],
  }
}
