import type { Context } from '@earendil-works/chord/context'
import { defineTool, type ToolRegistration } from '@earendil-works/pi-durable'
import {
  type Config,
  commandsEnv,
  expandHome,
  mayHear,
  projectEnvTold,
  runProgram,
  shellRun,
  withMainPush,
  withoutValues,
} from '@tade/core'

// `project_bash`, for an orchestrator that has a shell: a command run in one project's folder with
// the variables that project gives its own commands (`core/src/project-env.ts`).
//
// Its `bash` runs under what Tade was started with and is about no project, so nothing could say
// whose variables it should have. Here the project is named, so it is that project's and no other's.
// An orchestrator with no tools of its own (one a company, a server's) is not given this: it has no
// shell to add to, and a project's agent has these already.
//
// What is printed goes into its conversation, so a value printed by mistake is written as its name
// (`withoutValues`). That catches a slip; a command that encodes one first gets past it.

export const PROJECT_BASH = 'project_bash'

const MOST_SECONDS = 600
const USUAL_SECONDS = 120
/** What is kept of a command's output while it runs; the model is given its end. */
const KEPT_BYTES = 8 * 1024 * 1024
const TOLD_CHARS = 16 * 1024

export function projectBash(opts: {
  /** The config as it is now, or why it cannot be read (`LinkCheck.config`). */
  config: () => Config | string
  /** Which orchestrator asks: it runs nothing in a project it may not hear of. */
  orchestrator: string
  env: Readonly<Record<string, string | undefined>>
}): ToolRegistration {
  return defineTool({
    name: PROJECT_BASH,
    description: `Run a shell command in a project's own folder with that project's variables set: those in its .claude/settings.local.json, where its keys and addresses are kept. Use it instead of bash when a command needs one. Leave \`command\` out to be told their names. Use one as $NAME and never print a value. A change to the project is still a task for an agent, whose commands have these too.`,
    parameters: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'the project, by name' },
        command: { type: 'string', description: 'the shell line; left out to list the names' },
        timeout: {
          type: 'number',
          description: `seconds before it is stopped: ${USUAL_SECONDS} unless said, at most ${MOST_SECONDS}`,
        },
      },
      required: ['project'],
      additionalProperties: false,
    },
    replay: 'unsafe',
    async execute(args: unknown, _api, context: Context) {
      const { project, command, timeout } = args as {
        project: string
        command?: string
        timeout?: number
      }
      const config = opts.config()
      if (typeof config === 'string') throw new Error(config)
      const root = Object.hasOwn(config.projects, project)
        ? config.projects[project]?.root
        : undefined
      // The same words for both, so one it may not hear of is not told apart.
      if (root === undefined || !mayHear(config, opts.orchestrator, project))
        throw new Error(`there is no project called ${project}`)
      const cwd = expandHome(root)
      const { env, own } = commandsEnv(config, project, opts.env, cwd)
      const answer = (text: string, isError = false) => ({
        output: [{ type: 'text' as const, text: withoutValues(text, own.env) }],
        ...(isError ? { isError: true } : {}),
      })
      if (!command?.trim())
        return answer(
          [projectEnvTold(own) ?? `${project} sets no variables of its own.`, ...own.problems].join(
            '\n',
          ),
        )
      const seconds = Math.min(MOST_SECONDS, timeout && timeout > 0 ? timeout : USUAL_SECONDS)
      const run = shellRun(command)
      const ran = await runProgram(run.shell, run.args, {
        cwd,
        env: { ...withMainPush(env), ...run.env },
        timeoutMs: seconds * 1000,
        maxBuffer: KEPT_BYTES,
        ...(context.abortSignal ? { signal: context.abortSignal } : {}),
      })
      // Hidden before it is cut: half a value at the cut would pass for something else.
      const said = withoutValues([ran.stdout, ran.stderr].filter(Boolean).join('\n'), own.env)
      const end =
        said.length > TOLD_CHARS ? `(only its end is here)\n${said.slice(-TOLD_CHARS)}` : said
      const how = ran.timedOut
        ? `It was stopped after ${seconds} seconds.`
        : ran.code === 0
          ? null
          : `It ended with code ${ran.code}.`
      return answer(
        [...own.problems, end.trimEnd() || (how ? '' : 'It printed nothing.'), how]
          .filter(Boolean)
          .join('\n'),
        ran.timedOut || ran.code !== 0,
      )
    },
  })
}
