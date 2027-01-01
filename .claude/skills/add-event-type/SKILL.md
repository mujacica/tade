---
name: add-event-type
description: Add a new kind of event to the journal (lane_adopted, usage, tade_opened...). Use when something happens that "what happened here?" should be able to answer later.
---

# Adding a kind of event

The journal is the only thing that remembers, so an event that is not in it is invisible forever —
and one that is in it has to be worth reading months later.

| File | What to add |
|---|---|
| `packages/core/src/events.ts` | the name in `EventType`, and its `DEFAULT_URGENCY` |
| `packages/core/src/summary.ts` | how it reads in "what has this agent been doing" |
| `packages/core/src/history.ts` | only if it changes what a task *is* (waiting, state) |

`DEFAULT_URGENCY` is a `Record<EventType, Urgency>`, so the compiler will make you choose one.
Nothing else will: a type missing from `summary.ts` silently reads as nothing at all.

## Choosing the urgency

- `blocking` — a human is being waited on right now. Never dropped under backpressure, and speaks.
- `notable` — worth knowing, worth an earcon. Also the threshold at which the journal fsyncs.
- `routine` — kept for the record and read back later (`usage` is here, so spend can be summed).
- `trace` — the first thing dropped when a subscriber falls behind. Anything high-frequency.

## Rules

- **Detail is for reading back, not for reconstructing state.** Status is derived from git and the
  drivers; the journal explains *why*, and nothing should need it to work out *what*.
- **No raw lane output.** It lives in the lane's scrollback. The journal records sampled byte
  counts, so a chatty agent cannot bloat it.
- **Say what happened, not what you concluded.** `lane_exited` with a reason a human can act on
  ("the driver could not find it again") beats a boolean nobody can interpret later.
- **A detail's name means one thing on every type.** `theirs` is the person's alone, and hides a line
  from every company's orchestrator, an agent and telemetry (`mayRead`); used on `task_created` for
  "they asked for it", it hid each new task from the orchestrator that made it. Grep the name first.
  What one may do end to end is held by `cli/test/thread-tools-owned.test.ts`, over a real workbench.
- Append after the thing happened, never before: an event for something that then failed is worse
  than no event.
- **Only whoever holds the home appends**, because `seq` is counted in its memory: a terminal
  appending beside an open window hands out a number twice. A process that does not hold it takes
  the lock where it can (`withShellJournal`) and otherwise hands the line to the holder — the one
  door built for that is the config-change spool (`recordConfigChanges`), which takes
  `config_changed` and nothing else.
- **A line a stranger can cause is bounded where it is written**, never by urgency or compaction:
  a webhook delivery that did not verify is anybody on the internet, and so may a repeat of one that
  did be, so `hook_rung` refusals and repeats are one line a minute per source carrying the count
  (`REFUSED_EVERY_MS`, `hooked.ts`), and only a new delivery that verified is a line each. A detail with a list in it (`woke`) needs its own `Told`
  variant in `@tade/web`'s `serving.ts`, whose other lines are flat.
- Old journals keep working. Anything reading events handles a type it has never seen by ignoring
  it, so adding one is never a migration.
- **A line about several things names each in its detail, and every fold keyed by task has to be
  taught it.** `leftovers_reported` is written on the *reporting* task; before D4 it named an item
  per parked task it made, and `proposalsIn` reads a proposal per item — so `decideProposal`, which
  looked a proposal up by its own task's lines (`events({ task })`), found nothing until it read the
  reports too; only the window test caught it. Grep for
  `events({ task` before choosing which task a line is on. A line the window must fold from the
  whole journal rather than its 500-line tail goes in `QUEUE_READS` (`app/src/histories.ts`).

## What the journal may forget

The journal keeps what only it remembers, and forgets the samples when there is no room. Everything
folds over all of `events.jsonl` — `spendFrom`, `runtimeFrom`, `statsFrom`, the briefing — so its
size is what every statistic costs to read, and 86% of it was a byte count per lane per second that
nothing anywhere reads back: 232,324 of 270,784 lines, 42 MB of 54, in eleven days.

| File | What it holds |
|---|---|
| `packages/core/src/journal.ts` | the rules, pure: `SAMPLED_TYPES`, `isSample`, `sampledThatFit` |
| `packages/workbench/src/compact.ts` | the file work: `compactJournal`, and `weighJournal` for `tade logs --size` |
| `packages/workbench/src/events.ts` | when it runs (before the file is opened for appending), and the `journal_compacted` line |
| `packages/core/src/config.ts` | `journal.max_mb`, 16 by default |

- **Only the samples may go, named by type and never by urgency.** `SAMPLED_TYPES` is `output`,
  `input` and `panel_opened`. The first two are samples of bytes still in the lane's scrollback,
  carrying `{bytes: N}`; an old byte count answers no question anybody can ask. A panel open is a
  trace sample for `tade usage`: after compaction its counts are printed as lower bounds (`≥`), never
  as a claim that the dropped opens did not happen. All are `trace`, and reading urgency as the list
  is silently destructive: urgency says what is dropped when a *subscriber* falls behind, which is a
  different question. `commit_seen`
  and `check_ran` are written once precisely because `git log` and a worktree's `checks.jsonl` cannot
  answer again. So the list is the list: nothing outside it is droppable, and adding to it is a line
  somebody argues for.
- **Two kinds are folded, never dropped, and never on the newest day.** `usage`
  and a `schedule_fired` with no task and nothing proposed (`FOLDED_TYPES`, `foldKeyOf`,
  `core/src/journal.ts`) are written as one line with the counts added — usage exactly as `UsageFold`
  merges it (a quarter hour, one run, every fact the same), a schedule's empty runs one line a day
  carrying `times`, the newest day left as it was. They were 278 MB of a laptop's 484 MB, 13 folded,
  and every total the same. **Anything that counts a schedule's runs counts `firedTimes`, never
  lines.** A journal that folded lines it had served begins a new epoch, by the feed rules a Tade
  Server's held journal and its nodes keep (`core/src/feeds.ts`: who a journal is, which life of it,
  the hash chain); no local Tade keeps a copy of another's any more. Nothing on the newest day (over
  the lines that travel) is folded and no group spans two days, so a reader that holds the newest
  day holds every line a later fold touches.
- **What opening the journal says about it stops standing at the next open** (`OPEN_SAID`,
  `core/src/standing.ts`): every open looks again and says again what holds, so a size or a failed
  compaction from a window before is not a problem now. Begin a new open-time warning with one of
  those prefixes, or it is listed for ever — ipax listed "2243.9 MB" for nine days at 14.
- **A journal with nothing left to drop says so rather than shrinking.** Over the ceiling with only
  records in it, compaction writes a `warning` naming what those lines are — a commit, a check, a
  turn, something you said — and deletes none of them. What it cannot bound is about a megabyte a
  day, and that is said out loud instead of met by deleting a record to hit a number. A compaction
  that dropped nothing says nothing at all: `journal_compacted` is written only when something went,
  or a line per window open is the journal growing to record that it is not growing.
- **Under the ceiling the whole check is one `stat`.** Over it, the kept lines go to a temp file,
  are fsync'd and only then renamed over the journal, so a crash anywhere before the rename leaves
  it exactly as it was. The caller holds the home lock: this rewrites the truth, and two writers
  would interleave.
- **A compaction has to be worth `LEAST_GAIN` (3%) of the file, and deciding not to reads nothing.**
  A journal whose record alone is over the ceiling can never get under it, and before this every
  open that found a new sample rewrote 54 MB to reclaim 0.5 (14 of 26 opens). The look that decides
  is remembered in `events.jsonl.survey` — derived, safe to delete — keyed on the file's size and
  inode: every byte appended since could be a sample, and fitting never takes more than the file is
  over by plus a line, so the smaller of those bounds the gain without a read. Declining is always
  safe, which is why a stale or odd survey may only ever make it decline, never drop.
- **Not a roll.** Rolling bounds the file and not the fold, and both ways out are worse: readers
  that do not follow it, so every total silently gets smaller on the day it happens — the one
  failure this codebase names as worse than no statistic at all — or readers that do, and the fold
  is exactly as long as it was.
- **The samples are cheaper at the source too.** A lane's output is summarised every
  `DEFAULT_OUTPUT_SAMPLE_MS` (`workbench/src/registry.ts`; 30s, was 1s), a thirtieth of the lines
  for the same trace. It paces nothing live — `lastOutputAt` is set on every chunk, so liveness,
  stall detection and the window's own idea of activity are unchanged.
- **The index is the one file that is always safe to delete**, and say so wherever somebody with a
  full disk will be looking: `tade logs --size`, the Journal settings group's `about`, and the top of
  `event-index.ts`. It is derived, roughly twice the journal (110 MB against 54), and rebuilt
  whenever it disagrees with the file — so `rm events.jsonl.db*` costs one rebuild on the next open.
  A compaction is not a disagreement: it hands back the lines it dropped (`Compaction.gone`) and the
  index forgets those rows by number and type, then is held to the file by `maxSeq` **and** row
  count — the newest line is always kept, so `maxSeq` alone still agrees with a file the index no
  longer describes. Anything else that disagrees is `rebuild()`, which builds the three secondary
  indexes after the rows (4.1–4.7 s → under 1 s over 136k events) and empties the write-ahead log.
  An index that cannot be built is no index — reads scan the file — never an empty one.
