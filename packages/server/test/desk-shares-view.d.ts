// The server desk's `desk/shares.js`, as its test reads it: a browser module
// has no types of its own, so they are said here, as `desk-grants.d.ts` does.

declare module '*/desk/shares.js' {
  import type { MyShare, SharedWithYou } from '../src/desk-shares.ts'

  export function daySaid(at: string): string
  export function howSaid(one: { comments: boolean }): string
  export function opensSaid(one: { document: string | null; changes: boolean }): string
  export function withYouLine(one: SharedWithYou): string
  export function asleepSaid(one: { live: boolean }, place?: string): string | null
  export function mineLine(one: MyShare): string
  export function pickable<P extends { id: string }>(people: readonly P[], one: MyShare): P[]
  export function daysOffered(days: number, mostDays: number): number[]
  export function diffLines(words: string): Array<{ line: string; kind: '' | 'is-add' | 'is-del' }>
  export function refusalSaid(status: number, why?: string): string
  export function changesSaid(page: { all: number; added: number; removed: number }): string
  export function queryOf(params: Record<string, string>): string
}
