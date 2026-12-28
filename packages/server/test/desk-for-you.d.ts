// The server desk's `desk/for-you.js`, as its test reads it: a browser module
// has no types of its own, so they are said here, as the web Desk's tests do.

declare module '*/desk/for-you.js' {
  import type { Glance, GlanceProject, GlanceQueued, GlanceTask } from '@tade/protocol/glance'

  export interface Place {
    view: string
    only: string[]
    project: string | null
    step: string | null
    find: string
    /** The laptop chosen on the rail (`?m=`); null for this server. */
    machine?: string | null
  }
  export interface Proposal {
    id: string
    integration: string
    name: string | null
    author: string | null
    words: string | null
  }
  export interface Row {
    key: string
    group: string
    kind: 'task' | 'queued' | 'proposal' | 'request' | 'blueprint' | 'node'
    project: string | null
    task?: GlanceTask
    queued?: GlanceQueued
    proposal?: Proposal
    request?: { item: string; project: string; work: { task: string }[] }
    blueprint?: { project: string; applied: string | null; was: string; one: BlueprintProposal }
    node?: LostNode
  }
  export interface BlueprintProposal {
    id: string
    text: string
    by: string
    why: string
    at?: string
  }
  export interface Blueprints {
    project: string
    applied: string | null
    was: string
    open: BlueprintProposal[]
  }
  export interface LostNode {
    name: string
    lostAt: string
    provider: string
    boxes: {
      task: string
      state: 'moved' | 'moving' | 'waits'
      to: string | null
      why: string | null
    }[]
  }
  export interface Named {
    task: string
    seq: number | null
    ts: string | null
    type: string | null
    text: string | null
  }
  export interface Agent extends Named {
    mark: GlanceTask['mark'] | null
    title?: string | null
    unsure?: true
  }
  export function agentsOf(
    named: Named[],
    glance: Glance | null,
  ): { live: Agent[]; finished: Agent[]; count: number | null }
  export function lostWaiting(nodes: LostNode[] | null | undefined): LostNode[]
  export function lostLine(node: LostNode): string
  export function wordOf(
    group: { word?: string; core?: string },
    words: Record<string, string>,
  ): string
  export const MARK_WORDS: Record<GlanceTask['mark'], string>
  export const MARK_LOOK: Record<GlanceTask['mark'], [string, string]>
  export function toldOf(
    standing: { queued: { task: string; told: string; cut: number }[] } | null,
    task: string,
  ): string
  export function scheduleSays(
    one: { when: string; paused: boolean; next: string | null; kind: string; prompt?: string },
    clock: (at: string) => string,
  ): { when: string; told: string }
  export const FOR_YOU: { key: string; word?: string; core?: string }[]
  export const VIEWS: string[]
  export function placeFrom(search: string): Place
  export function historyPath(place: Place): string
  export function searchOf(place: Place): string
  export function inFilter(only: string[], project: string | null): boolean
  export function nameOf(task: string): string
  export function keyedThreadOf(conversation: string): string | null
  export function conversationTitleOf(
    conversation: string,
    user: string,
    titles?: ReadonlyMap<string, string>,
  ): string
  export function asksOf(task: GlanceTask): boolean
  export function shownWhole(approval: GlanceTask['approval']): boolean
  export function forYouOf(
    glance: Glance | null,
    proposals: Proposal[],
    only: string[],
    requests?: { item: string; project: string; work: { task: string }[] }[],
    server?: { blueprints?: Blueprints[]; lost?: LostNode[] },
  ): {
    sections: { key: string; word?: string; core?: string; rows: Row[] }[]
    count: number
    outside: number
  }
  export function projectsOf(
    glance: Glance | null,
    only: string[],
  ): { projects: GlanceProject[]; outside: number }
  export function projectScreenOf(
    glance: Glance | null,
    name: string | null,
  ): {
    project: GlanceProject
    asks: GlanceTask[]
    working: GlanceTask[]
    stuck: GlanceTask[]
    queue: GlanceQueued[]
    next: string | null
    blocked: GlanceQueued | null
    held: (GlanceQueued | GlanceTask)[]
  } | null
}
