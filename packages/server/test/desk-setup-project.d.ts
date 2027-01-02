// The server desk's `desk/setup-project.js`, as its test reads it: its words,
// said here because a browser module has no types of its own.

declare module '*/desk/setup-project.js' {
  export function weighs(kilobytes: number | null): string
  export function listSaid(
    found: { shown: readonly unknown[]; of: number; complete: boolean },
    find: string,
  ): string
}
