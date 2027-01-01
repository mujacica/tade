// What `box-files.js` answers (`src/assets/next/box-files.js`), for `box-files.test.ts`: the
// pictures and files beside the words of an agent's box and a thread's.

declare module '*/assets/next/box-files.js' {
  export interface Lifted {
    files: readonly unknown[]
    back(): void
  }
  export interface BoxFiles {
    clip: unknown
    strip: unknown
    picker: unknown
    into(field: unknown, input: unknown, ...rest: unknown[]): BoxFiles
    take(list: readonly unknown[]): void
    pasted(event: unknown): boolean
    count(): number
    ids(): Promise<string[] | null>
    clear(): void
    at(place: string): void
    lift(): Lifted
    send<T extends { ok: boolean }>(
      go: (ids: string[]) => Promise<T>,
      lifted?: Lifted | null,
    ): Promise<T | { ok: false }>
  }
  export function boxFilesOf(
    ctx: {
      ask(method: string, path: string, body: Record<string, unknown>): Promise<unknown>
      sentence(answer: unknown): string
    },
    came: unknown,
    changed?: () => void,
  ): BoxFiles
}
