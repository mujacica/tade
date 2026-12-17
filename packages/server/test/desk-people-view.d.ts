// The server desk's `desk/people.js`, as its test reads it: a browser module
// has no types of its own, so they are said here, as `desk-grants.d.ts` does.

declare module '*/desk/people.js' {
  interface Person {
    id: string
    role: string
    name: string | null
    linked: string[]
    active: boolean
    devices: Array<{ revoked: boolean }>
    tade: { running: boolean; again: string | null }
    roles: Array<{ role: string; refused: string | null }>
  }
  interface Reach {
    project: string
    restricted: boolean
    granted: 'read' | 'start' | null
    reaches: 'read' | 'start' | null
    locked: string | null
  }
  export const ROLE_WORDS: Record<string, string>
  export function platformOf(identity: string): string
  export function accountOf(identity: string): string
  export function initialsOf(person: { id: string; name: string | null }): string
  export function accountsOf(
    linked: string[],
  ): Array<{ platform: string; identity: string | null; account: string | null }>
  export function personLine(person: Person): string
  export function filtersOf(users: Person[]): Array<{ key: string; word: string; n: number }>
  export function shown(person: Person, filter: string, find: string): boolean
  export function roleNote(person: Person): string | null
  export function seatLine(seat: { kept: string[]; said: string; unread: string | null }): string
  export function tadeLine(tade: { running: boolean }): string
  export function deviceLine(device: {
    kind: string
    linked: string
    revoked: boolean
    login: string | null
  }): string
  export function reachLine(reach: Reach): { mark: string; said: string; by: string }
  export function reachPressed(reach: Reach): string | null
}
