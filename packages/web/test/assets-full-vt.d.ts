// What a full terminal's VT and follow answer (`src/assets/full-vt.js`, `src/assets/next/shell-full.js`),
// for `full-vt.test.ts`; and the shell screen's words for an agent's screen that is only watched.

declare module '*/assets/full-vt.js' {
  export const SCROLLBACK: number
  export interface VtFrame {
    reset: number
    rev: number
    all: number
    top: number
    cols: number
    rows: number
    own: boolean
    cursor: { line: number; column: number; shown: boolean }
    lines: [number, string][]
    touched: number[]
  }
  export function vtOf(opts: { cols: number; rows: number; answer?: (bytes: string) => void }): {
    print(text: string): void
    resize(cols: number, rows: number): void
    frame(): VtFrame
    modes(): {
      cursorKeys: boolean
      paste: boolean
      cursor: boolean
      wrap: boolean
      origin: boolean
    }
    size(): { cols: number; rows: number }
  }
}

declare module '*/assets/next/shell-full.js' {
  export function rawPathOf(one: { id: string; since: number }): string
  export function repaintOf(screen: {
    rows: readonly string[]
    height: number
    cursor: { line: number; column: number }
  }): string
  export function fullOf(opts: {
    one: { id: string; since: number }
    drawn(held: unknown, changed: unknown): void
    over(why: string, said: string): void
    lost(is: boolean): void
    source?(path: string): unknown
    vt?(): Promise<{ vtOf: unknown }>
    later?(does: () => void, ms: number): unknown
  }): { resized(cols: number, rows: number): void; keyed(bytes: string): string; close(): void }
}
