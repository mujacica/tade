// The server desk's `desk/rail.js`, as its test reads it: a browser module has
// no types of its own, so they are said here.

declare module '*/desk/rail.js' {
  export const HERE: 'here'
  export interface RailAgent {
    task: string
    title: string | null
    mark: string
    reason: string
    movedAt: string | null
    rev: string | null
    queued: boolean
    parked: boolean
    can: string[]
    cannot: { verb: string; why: string }[]
  }
  export interface RailPlace {
    id: string
    name: string
    kind: 'this' | 'server' | 'local'
    state: 'live' | 'stale' | 'down'
    asOf: string | null
    said: string | null
    inbox: number | null
    rev: number | null
    verbs: string[]
    projects: {
      name: string
      title: string | null
      rev: string | null
      can: string[]
      cannot: { verb: string; why: string }[]
      agents: RailAgent[]
    }[]
    talk: { who: 'person' | 'tade'; text: string; at: string | null }[] | null
  }
  export function markOf(mark: string): { words: string; glyph: string; tone: string }
  export function monogram(name: string): string
  export function badgeOf(n: number | null | undefined): { dot: boolean; text: string } | null
  export function tilesOf(
    places: RailPlace[],
    chosen: string,
    here: number | null,
    now?: number,
  ): {
    id: string
    name: string
    mono: string
    state: string
    on: boolean
    badge: { dot: boolean; text: string } | null
    label: string
  }[]
  export function elsewhere(places: RailPlace[], chosen: string, here: number | null): number
  export function heardAt(asOf: string | null, now?: number): string
  export function standingOf(place: RailPlace, now?: number): string
  export function projectsOf(place: RailPlace): { name: string; agents: RailAgent[] }[]
  export function pressesOf(agent: RailAgent): { verb: string; word: string; sure: boolean }[]
  export function bodyOf(
    verb: string,
    place: RailPlace,
    agent: RailAgent,
    key: string,
  ): Record<string, unknown> | null
  export function answerOf(acted: {
    outcome: { did: boolean; rev: string; said: string } | null
    refused: string | null
  }): { ok: boolean; said: string }
}
