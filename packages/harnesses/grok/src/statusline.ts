// The status line as agents launched before 4 Dec 2026 were handed it, kept so
// that theirs keep drawing until they are started again: what an account's
// folder names now is `statusline.mjs`, which is the whole of it (why is said
// there). Named by a variable, since `statusline.mjs` is plain JavaScript with
// no types for tsc to find.
const entry = './statusline.mjs'
await import(entry)
