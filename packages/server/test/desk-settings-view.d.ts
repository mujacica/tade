// The server desk's `desk/settings.js`, as its test reads it: a browser
// module has no types of its own, so they are said here, as `desk-for-you.d.ts` does.

declare module '*/desk/settings.js' {
  import type { DeskPage, DeskSetting } from '../src/settings.ts'

  export function nowSaid(row: DeskSetting): string
  export function valueSaid(row: DeskSetting): string
  export function choicesOf(row: DeskSetting): string[] | null
  export function choiceSaid(row: DeskSetting, option: string): string
  export function rowsByPath(
    groups: readonly { settings: DeskSetting[] }[],
  ): Map<string, { row: DeskSetting }>
  export interface Filled {
    sections: { title: string; rows: DeskSetting[]; folded: DeskSetting[] }[]
    advanced: DeskSetting[]
    all: DeskSetting[]
    changed: DeskSetting[]
    safety: DeskSetting[]
  }
  export function pageRows(page: DeskPage, by: Map<string, { row: DeskSetting }>): Filled
  export function summaryOf(filled: Filled, most?: number): DeskSetting[]
  export function lineOf(filled: Filled): string
  export function whoMaySaid(row: DeskSetting): string
  export function changeSaid(change: {
    at: string
    by: string
    actor?: string
    was: string
    now: string
    said?: string
  }): string
  export const DESK_PAGES: readonly { view: string; title: string; means: string; words: string }[]
  export function pagesFound(stems: readonly string[]): typeof DESK_PAGES
}
