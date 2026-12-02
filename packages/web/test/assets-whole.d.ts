// The rule for a command not shown whole, added to what `assets.d.ts` says of `acts.js`.
declare module '*/assets/acts.js' {
  export const NOT_WHOLE: string
  export function shownWhole(task: unknown): boolean
  export function answersFor(
    task: unknown,
    may: boolean,
  ): { allow: boolean; deny: boolean; said: string }
}
