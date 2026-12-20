// A setup board's row (`assets/setup-row.js`) and this laptop's board
// (`next/setup-board.js`), as their tests read them: browser modules have no
// types of their own, so they are said here, as `assets.d.ts` does.

declare module '*/assets/setup-row.js' {
  export type SetupState = 'done' | 'todo' | 'failed' | 'locked'
  export const SETUP_MARK: Record<SetupState, string>
  export const SETUP_TONE: Record<SetupState, string>
  export const SETUP_STATE: Record<SetupState, string>
  export function setupState(known: {
    done: boolean
    failed?: string | null
    locked?: string | null
  }): SetupState
  export function setupPress(state: SetupState, connection?: boolean): string | null
}

declare module '*/next/setup-board.js' {
  export interface BoardRow {
    key: string
    name: string
    said: string
    tone: string
    url: string
    to: { page: string; at: string } | null
    state: string
    presses: object[]
  }
  export interface BoardPart {
    key: string
    title: string
    said: string
    rows: BoardRow[]
    presses: Array<{ words: string; post: unknown; to?: { page: string; at: string } }>
  }
  export function setupBoard(
    away: unknown,
    accounts: unknown,
    places: unknown,
  ): { page: 'setup'; parts: BoardPart[] }
}
