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
    approval?: RailApproval | null
    asked?: RailAsked | null
  }
  export interface RailApproval {
    id: string
    tool: string
    command: string | null
    notShown: number
  }
  export interface RailAsked {
    id: string
    kind: 'permission' | 'question' | 'plan'
    says: string
    questions: {
      ask: string
      header: string | null
      many: boolean
      options: { label: string; detail: string | null }[]
    }[]
    pressable: boolean
    why: string | null
  }
  export interface RailPress {
    verb: string
    word: string
    sure: boolean
    allow?: boolean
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
      agentsMore?: number
    }[]
    projectsMore?: number
    talk: { who: 'person' | 'tade'; text: string; at: string | null }[] | null
    talkMore?: number
  }
  export interface RailTurn {
    id: string
    at: string | null
    kind: 'sent' | 'reply' | 'tool'
    text: string | null
    tool: string | null
    brief: string | null
    outcome: 'ok' | 'failed' | 'none' | 'unknown' | null
    more: boolean
  }
  export interface RailLook {
    task: string
    here: boolean
    screen: {
      lines: string[]
      at: string
      above: number
      cut: number
      taken: number
    } | null
    why: 'no agent' | 'not read yet' | 'could not read' | 'not here' | null
    conversation: {
      rev: string
      turns: RailTurn[] | null
      more: number
      earlier: boolean
      taken: number
    } | null
    unread: 'not read yet' | 'could not read' | null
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
  export function projectsOf(
    place: RailPlace,
  ): { name: string; agents: RailAgent[]; more: number }[]
  export function leftOutOf(place: RailPlace): string[]
  export function talkMoreOf(place: RailPlace): string | null
  export function agentsMoreOf(project: { more: number }): string | null
  export function answeredByOne(asked: RailAsked): boolean
  export function pickedWith(picks: number[][], asked: RailAsked, at: number, n: number): number[][]
  export function picksReady(asked: RailAsked, picks: number[][]): boolean
  export function sheetOf(agent: RailAgent): RailAsked | null
  export interface RailRead {
    name: 'work' | 'work text' | 'work find'
    task: string
    n: number | null
    query: string
  }
  export function readOfPath(method: string, path: string): RailRead | null
  export function readAnswer(readed: { body: string | null; refused: string | null } | null): {
    status: number
    body: any
  }
  export function lookOfPath(
    method: string,
    path: string,
  ): { task: string; seen: string | null } | null
  export function lookAnswer(viewed: { agent: RailLook | null; refused: string | null } | null): {
    status: number
    body: any
  }
  export function pressesOf(agent: RailAgent): RailPress[]
  export function shownWhole(approval: RailApproval | null | undefined): boolean
  export function waitsOn(
    agent: RailAgent,
  ): { tool: string; command: string | null; whole: boolean } | null
  export function choicesOf(
    agent: RailAgent,
  ): { verb: 'reply'; word: string; detail: string | null; picks: number[][] }[]
  export function choicesWhy(agent: RailAgent): string | null
  export function steerable(agent: RailAgent): boolean
  export const STEER_MOST: number
  export const TELL_MOST: number
  export function wordsRefusal(text: string, most: number): string | null
  export function bodyOf(
    verb: string,
    place: RailPlace,
    agent: RailAgent,
    key: string,
    press?: { allow?: boolean; picks?: number[][]; said?: string },
  ): Record<string, unknown> | null
  export function answerOf(acted: {
    outcome: { did: boolean; rev: string; said: string } | null
    refused: string | null
  }): { ok: boolean; said: string }
}
