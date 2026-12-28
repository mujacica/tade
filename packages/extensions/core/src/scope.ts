import type { Caller, ExtensionContext, ExtensionWorkbench, ProjectRef } from './port.ts'

// What a tool sees of the projects, by who is calling it.
//
// An agent is aware of its own project and no other: a call of its own is
// handed that one project, a window with that project's work in it, and is
// refused where it names another — in the words it would read if there were no
// such project, so a refusal says nothing about what else is open here. The
// orchestrator, a person and the command line see every project, as they did.
//
// The host does this for every tool, before the tool runs (`ExtensionHost.call`),
// so a tool written later is held to it unwritten. What only a tool knows is
// left to it, through `agentProject`: whose a line in Tade's own records is, or
// an issue in somebody else's service.

/** Said of another project and of one that never was alike. */
export const NO_SUCH_PROJECT = 'there is no such project here'
/** Said of another project's task and of one that never was alike. */
export const NO_SUCH_TASK = 'there is no such task here'

/** The project a call is confined to: an agent's own, or null where every project may be read. */
export function agentProject(ctx: ExtensionContext | { caller: Caller }): string | null {
  if (!('caller' in ctx) || ctx.caller.kind !== 'agent' || ctx.caller.pressed) return null
  return ctx.caller.project
}

/** Whether a task is one of a project's, by its id. */
export function taskIn(project: string, task: string): boolean {
  return task.startsWith(`${project}/`)
}

/**
 * Why a call may not be made: its input names a project or a task that is not
 * the agent's. Any other `project` is refused, whether or not there is one, so
 * the answer never says which names are taken. `elsewhere` is for a tool whose
 * `project` may be something of its own: then only those of these `names` are.
 */
export function namesAnother(
  input: Readonly<Record<string, unknown>>,
  own: string,
  elsewhere: { names: readonly string[] } | null = null,
): string | null {
  const { project, task } = input
  if (typeof project === 'string' && project !== '' && project !== own) {
    if (elsewhere === null || elsewhere.names.includes(project)) return NO_SUCH_PROJECT
  }
  if (typeof task === 'string' && task.includes('/') && !taskIn(own, task)) return NO_SUCH_TASK
  return null
}

/** The project an agent's call may be about: its own, by name or unsaid. */
export function ownProject(
  projects: readonly ProjectRef[],
  own: string,
  wanted?: string | null,
): ProjectRef {
  if (wanted && wanted !== own) throw new Error(NO_SUCH_PROJECT)
  const found = projects.find((project) => project.name === own)
  if (!found) throw new Error(`there is no project called ${own} here`)
  return found
}

/** The window as an agent's call sees it: its own project's lanes and agents, and work started there. */
export function windowIn(project: string, tade: ExtensionWorkbench): ExtensionWorkbench {
  return {
    ...tade,
    lanes: () => tade.lanes().filter((lane) => taskIn(project, lane.task)),
    agents: () => tade.agents().filter((agent) => agent.project === project),
    ...(tade.wrote
      ? {
          wrote: () =>
            new Map([...(tade.wrote?.() ?? [])].filter(([task]) => taskIn(project, task))),
        }
      : {}),
    startAgent: async (request) => {
      if (request.project !== project) throw new Error(NO_SUCH_PROJECT)
      return tade.startAgent(request)
    },
  }
}
