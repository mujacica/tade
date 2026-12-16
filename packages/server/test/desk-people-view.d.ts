// The server desk's `desk/people-view.js`, as its test reads it: a browser
// module has no types of its own, so they are said here, as `desk-for-you.d.ts` does.

declare module '*/desk/people-view.js' {
  export function roleChanges(
    role: string,
  ): Array<{ role: 'admin' | 'member' | 'viewer'; label: string }>
}
