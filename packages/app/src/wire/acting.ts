// The person's words an act from another machine of theirs carries, while it
// runs here (`acts.ts`).
//
// A setting in the `asked` tier needs a line of the person's naming it
// (`namedBy`), and with one conversation on every machine the person may
// have typed it on another: the turn ran where they typed, and its act runs
// here. So the act carries that machine's `said` lines — the person's own,
// read out of its journal there and never anything a model wrote — and while
// it runs, `saidLately` reads them beside this machine's own, as the
// workbench's `theirLine` does, and what it changes is written down as the
// orchestrator's *via* that machine. The store is the workbench's, under both.

export { actingFor, byActing, quotedWords } from '@tade/workbench/carried-words'
