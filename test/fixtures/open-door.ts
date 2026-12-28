import type { Door, Holds } from '../../packages/core/src/index.ts'

// What an extension's context has where a test is not about links: a door that lets everything
// out, as a home with no links does, and a task that holds its own project.

export const OPEN_DOOR: Door = { inUse: () => false, why: async () => null, pass: async () => {} }

export const UNLINKED = {
  outside: OPEN_DOOR,
  holds: async (task: string): Promise<Holds> => ({ projects: [task.split('/')[0] ?? ''] }),
}
