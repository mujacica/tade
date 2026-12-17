// The server desk's `desk/grants.js`, as its test reads it: a browser module
// has no types of its own, so they are said here, as the other desk tests do.

declare module '*/desk/grants.js' {
  import type {
    DeskGrantChannel,
    DeskGrantProject,
    GrantPerson,
    GrantSince,
  } from '../src/desk-grants.ts'

  export const LEVEL_WORDS: Record<'none' | 'read' | 'start', string>
  export function namedOn(project: DeskGrantProject): GrantPerson[]
  export function projectLine(project: DeskGrantProject): string
  export function channelLine(channel: DeskGrantChannel): string
  export function pressedOf(
    person: GrantPerson,
    project: DeskGrantProject,
  ): 'none' | 'read' | 'start' | null
  export function daySaid(at: string): string
  export function whenSaid(since: GrantSince): string
  export function sinceSaid(since: GrantSince): string
  export function personNote(person: GrantPerson, project: DeskGrantProject): string
  export function projectsTyped(text: string | null | undefined): string[]
  export function whoSaid(person: { id: string; name: string | null; role: string }): string
  export function calledOf(person: { id: string; name: string | null; role: string }): string
  export function couldPath(user: string, project: string, channel: string | null): string
}
