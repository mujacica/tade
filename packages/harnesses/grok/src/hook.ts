// The hook as agents launched before 4 Dec 2026 were handed it, kept so that
// theirs keep working until they are started again: what a launch hands an
// agent now is `hook.mjs`, which is the whole of it (why is said there).
// Named by a variable, since `hook.mjs` is plain JavaScript with no types for
// tsc to find.
const entry = './hook.mjs'
await import(entry)
