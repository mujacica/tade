// The server desk's `desk/settings-view.js`, as its test reads it: a browser
// module has no types of its own, so they are said here, as `desk-for-you.d.ts` does.

declare module '*/desk/settings-view.js' {
  import type { DeskGroup, DeskSetting } from '../src/settings.ts'

  export function wordsOf(group: DeskGroup, row: DeskSetting): string
  export function settingsFound(groups: DeskGroup[], find: string): DeskGroup[]
  export function nowSaid(row: DeskSetting): string
  export function choicesOf(row: DeskSetting): string[] | null
  export function choiceSaid(row: DeskSetting, option: string): string
}
