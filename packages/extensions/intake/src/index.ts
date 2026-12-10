// The package's public surface. `linear-issue.ts` is deliberately not here: it
// is the pure half of a door, and its names are the ordinary ones every source
// wants — `candidateOf`, `revisionOf`, `requesterOf` — so a barrel is exactly
// where they would collide. Its own test imports it by path.
export * from './extension.ts'
export * from './github.ts'
export * from './linear.ts'
export * from './linear-api.ts'
