---
name: change-task-state
description: Change how Tade derives a task's state (queued/working/blocked/review/merged/failed/parked) — adding a rule, a new probe signal, or a threshold. Use when status reports the wrong state for some situation.
---

# Changing task-state derivation

State is derived by one pure function, `deriveState(bundle)` in
`packages/core/src/state.ts`. Nothing else decides state.

## Rules of the road

- Keep it pure: no I/O, no `Date.now()` (use `bundle.now`), no async, no mutation of the input.
- Rules are evaluated **top to bottom, first match wins**. The order encodes priority:
  merged → parked → worktree missing → pending permission → looping failures →
  live agent (running / idle) → dead agent → no agent.
- **An agent between turns with work of its own still running is `working`**, never waiting on
  you: its harness says what it left (`AgentSignal.background`, declared by
  `capabilities.background` — `false` for Pi Durable, which runs every command to its end inside
  the turn), and work past its `until` is over. Only a question or an
  approval up in its lane outranks it.
- Every returned state carries a short `reason`. Status output and the orchestrator read it aloud,
  so keep it under ~40 characters and concrete ("wants approval: npm i stripe@15").
- `blocked` means "waiting on a human". `review` means "stopped, needs eyes" and requires
  commits ahead **and** a clean tree **and** tests not failing. Don't blur these. **`review` is
  never finished**: only `task_done` or a merge is, so `markOf` (`core/src/mark.ts`) draws it as
  stopped, or idle while its lane lives.
- **A task sharing the checkout (`bundle.shared`) goes through `deriveShared`**, which never reads
  the files or commits: they are every agent's. Its state is its agent's alone — a rule about dirty
  files or commits belongs in `deriveState` only.
- **Stopped on purpose is read from the journal, never an exit code** (`stoppedFrom`): a stop and a
  crash exit alike. With nothing changed it is `failed` for `STOPPED_REASON`, which `markOf` draws as
  stopped and no surface calls trouble; with its commits squash-merged and files left it is `merged`
  (`GitSnapshot.landed`). A crash is neither, whatever it left.
- **Finished is not a state, and a review closed unmerged is not one either.** `merged` is read
  off git or the review; what ends a task is `task_done`, by its own done rule (`ruleMet`,
  `core/src/done.ts`). A task that ends when its review is merged *or closed* has the `settled`
  rule: the review extension's standing `settled` watch asks the forge — the only thing holding
  the credential, a server's App included — about the tasks `settling` lists, and writes a
  `review_settled` line through `ExtensionWorkbench.settled`; the window's rule reads it
  (`settledFrom`) and writes `task_done`. On a server it is a task's default (`createTask` where
  the workbench is boxed), and a finished boxed agent's box goes whatever `close_when_done` says
  (`app/src/wire/close-when-done.ts`), its work brought back first (design §8.3).

## Steps

1. Write the failing case(s) first in `packages/core/test/state.test.ts`. The file is one
   table (`cases`); add a row with a descriptive `name`, the probe inputs, `want`, and a `reason`
   regex. Include the ugly neighbours of your case (dirty + green tests, dead + dirty, stale adopted).
2. If the rule needs a new input, add the field to `ProbeBundle` (and, if it comes from a probe,
   to the relevant schema in `packages/core/src/model.ts`). Default it in the test helper so the
   existing rows are untouched.
3. Change `deriveState`. Put the rule at the right priority, not at the end by default.
4. Tunables go in `Thresholds`, never as inline literals.
5. `pnpm test packages/core/test/state.test.ts`, then `pnpm check`.
6. If the meaning of a state changed, say it where it is read: the `reason` strings and the brief.
