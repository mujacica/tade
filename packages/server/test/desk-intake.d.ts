// The server desk's `desk/intake.js`, as its test reads it: a browser module
// has no types of its own, so they are said here, as the other desk tests do.

declare module '*/desk/intake.js' {
  import type { DeskIntakeRow, IntakeCheck } from '../src/desk-intake.ts'

  export const INTAKE_GROUPS: { key: string; word: string }[]
  export const WAITING: string[]
  export const STATE_LOOK: Record<string, [string, string]>
  export const ACT_WORDS: Record<string, string>
  export function groupOf(row: DeskIntakeRow): 'waiting' | 'refused' | 'working' | 'finished'
  export function sourceChips(rows: DeskIntakeRow[]): { source: string; title: string; n: number }[]
  export function intakeOf(
    rows: DeskIntakeRow[] | null,
    only?: string | null,
  ): {
    sections: { key: string; word: string; rows: DeskIntakeRow[] }[]
    waiting: number
    outside: number
  }
  export function waitingRequests(rows: DeskIntakeRow[] | null | undefined): DeskIntakeRow[]
  export function actsOf(row: DeskIntakeRow): { act: string; off: string | null; word: string }[]
  export function requestLine(row: DeskIntakeRow): string
  export const requestName: (row: DeskIntakeRow) => string
  export const requestFrom: (row: DeskIntakeRow) => string
  export function startsAs(row: DeskIntakeRow): string
  export function checkMark(check: IntakeCheck): [string, string]
}
